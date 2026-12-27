// Simple 96 in-app relay helper.
//
// What this code can do inside the app:
//   1. Direct peer-to-peer first (STUN only), so most calls never
//      touch a relay at all.
//   2. TURN relay only as fallback, when the direct path fails.
//   3. ICE restart / reconnect when a call drops mid-way.
//   4. Adaptive bitrate from live network stats, so weak networks
//      use less relay data instead of breaking.
//   5. A per-user relay usage counter with a monthly cap warning,
//      so one user cannot silently burn the shared free pool.
//
// Honest limit: app code alone cannot be a TURN server for other
// networks. A phone/browser cannot accept relay traffic for other
// people. When both sides are behind strict NAT, a server relay
// (today Cloudflare TURN, later Oracle coturn) is still required.
// This helper makes sure that server relay is used rarely and
// cheaply; it does not replace it.
(function (global) {
  "use strict";

  // Fair-share warning cap per user per month. The shared free
  // relay pool is 1,000 GB/month; warning at 1 GB keeps 1,000
  // users inside the pool. Warning only, calls are never cut.
  var RELAY_MONTHLY_CAP_BYTES = 1000 * 1000 * 1000;
  var MAX_RESTARTS = 3;
  // 10s is only a backstop if no ICE state arrives; recovery is
  // normally driven by the connection state itself.
  var DIRECT_TIMEOUT_MS = 10000;
  var DISCONNECTED_GRACE_MS = 4000;
  var REBUILD_AFTER_MS = 15000;
  var ADAPT_HOLD_MS = 7000;
  var VIDEO_FLOOR_BITRATE = 250000;

  function isTurnUrl(url) {
    return typeof url === "string" && /^turns?:/i.test(url);
  }

  function serverUrls(server) {
    if (!server) return [];
    return Array.isArray(server.urls) ? server.urls : [server.urls];
  }

  function hasTurn(servers) {
    return (servers || []).some(function (server) {
      return serverUrls(server).some(isTurnUrl);
    });
  }

  // Direct-first server list: keep STUN, drop TURN. If that would
  // leave nothing, keep the original list (better a relay call
  // than no call).
  function directServers(servers) {
    var direct = [];
    (servers || []).forEach(function (server) {
      var urls = serverUrls(server).filter(function (url) {
        return !isTurnUrl(url);
      });
      if (urls.length) {
        var copy = {};
        Object.keys(server).forEach(function (key) { copy[key] = server[key]; });
        copy.urls = urls.length === 1 ? urls[0] : urls;
        delete copy.username;
        delete copy.credential;
        direct.push(copy);
      }
    });
    return direct.length ? direct : (servers || []);
  }

  // Starting bitrate from the device network hint. Caps match the
  // relay budget: video 600 kbps, audio 32 kbps at best.
  function initialBitrates(connection) {
    var video = 600000;
    var audio = 32000;
    if (connection) {
      if (connection.saveData) { video = 250000; audio = 24000; }
      var type = connection.effectiveType || "";
      if (type === "slow-2g" || type === "2g") { video = VIDEO_FLOOR_BITRATE; audio = 16000; }
      else if (type === "3g") { video = Math.min(video, 400000); }
      if (typeof connection.downlink === "number" && connection.downlink > 0) {
        // Use at most half the estimated downlink for sending.
        var half = Math.floor(connection.downlink * 1000000 / 2);
        if (half > 0) video = Math.min(video, Math.max(VIDEO_FLOOR_BITRATE, half));
      }
    }
    return { video: video, audio: audio };
  }

  // 0 means audio-only: below the 250 kbps video floor, pause
  // video instead of sending unusable, data-burning frames.
  var VIDEO_TIERS = [0, VIDEO_FLOOR_BITRATE, 400000, 600000];
  var AUDIO_TIERS = [16000, 24000, 32000];

  function tierStep(tiers, current, direction) {
    var index = 0;
    tiers.forEach(function (tier, i) { if (current >= tier) index = i; });
    index = Math.max(0, Math.min(tiers.length - 1, index + direction));
    return tiers[index];
  }

  // Adapt from live stats: step down on loss/high RTT/low available
  // bitrate, step up slowly when the path is clean. Never above cap.
  function adaptBitrate(kind, current, stats) {
    var tiers = kind === "video" ? VIDEO_TIERS : AUDIO_TIERS;
    stats = stats || {};
    var loss = typeof stats.packetLossRatio === "number" ? stats.packetLossRatio : 0;
    var rtt = typeof stats.rttSeconds === "number" ? stats.rttSeconds : 0;
    var available = typeof stats.availableOutgoingBitrate === "number"
      ? stats.availableOutgoingBitrate : 0;
    if (loss > 0.08 || rtt > 0.6 || (available > 0 && available < current * 0.8)) {
      return tierStep(tiers, current, -1);
    }
    if (loss < 0.01 && rtt > 0 && rtt < 0.25 &&
        (available === 0 || available > current * 1.6)) {
      return tierStep(tiers, current, 1);
    }
    return current;
  }

  function monthKey(date) {
    var d = date || new Date();
    return d.getUTCFullYear() + "-" + String(d.getUTCMonth() + 1).padStart(2, "0");
  }

  // Usage record {month, bytes, warned}. A new month resets it.
  function addUsage(record, bytes, date) {
    var month = monthKey(date);
    var next = (!record || record.month !== month)
      ? { month: month, bytes: 0, warned: "" }
      : { month: month, bytes: record.bytes || 0, warned: record.warned || "" };
    if (typeof bytes === "number" && bytes > 0) next.bytes += bytes;
    return next;
  }

  function usageLevel(record, capBytes) {
    var cap = capBytes || RELAY_MONTHLY_CAP_BYTES;
    var bytes = record && typeof record.bytes === "number" ? record.bytes : 0;
    var ratio = cap > 0 ? bytes / cap : 0;
    return {
      bytes: bytes,
      capBytes: cap,
      ratio: ratio,
      warn: ratio >= 0.8 && ratio < 1,
      over: ratio >= 1,
    };
  }

  function formatBytes(bytes) {
    if (!bytes || bytes < 1000) return Math.round(bytes || 0) + " B";
    if (bytes < 1000 * 1000) return (bytes / 1000).toFixed(0) + " KB";
    if (bytes < 1000 * 1000 * 1000) return (bytes / 1000000).toFixed(1) + " MB";
    return (bytes / 1000000000).toFixed(2) + " GB";
  }

  function shouldRestart(restarts, state) {
    if (restarts >= MAX_RESTARTS) return false;
    return state === "failed" || state === "disconnected" || state === "timeout";
  }

  function restartDelayMs(restarts, reason) {
    // A failed ICE state is final for that path: restart with
    // TURN immediately, no backoff wait. Other retries back off.
    if (reason === "failed") return 0;
    return Math.min(4000, 1000 * Math.pow(2, restarts));
  }

  // State-driven recovery decision. elapsedMs is how long the
  // peer has been unhealthy. Returns one action only, so a
  // single controller can own every recovery timer.
  function recoveryAction(state, elapsedMs, restarts) {
    var elapsed = typeof elapsedMs === "number" ? elapsedMs : 0;
    if (state === "connected" || state === "completed" ||
        state === "closed") return "none";
    if (elapsed >= REBUILD_AFTER_MS) return "rebuild";
    if (state === "failed") {
      return restarts >= MAX_RESTARTS ? "rebuild" : "restart-turn";
    }
    if (state === "disconnected") {
      return elapsed >= DISCONNECTED_GRACE_MS ? "restart-turn" : "wait";
    }
    // new/checking: 10s backstop only.
    if (elapsed >= DIRECT_TIMEOUT_MS) return "restart-turn";
    return "wait";
  }

  // Perfect-negotiation roles, same on both devices: the
  // smaller username is polite and rolls back on glare; the
  // impolite side ignores the colliding offer. A restart or
  // rebuild offer is only made from the stable state.
  function isPolite(myUsername, peerUsername) {
    return String(myUsername || "") < String(peerUsername || "");
  }
  function offerCollision(signalingState, makingOffer) {
    return !!makingOffer || signalingState !== "stable";
  }
  function shouldAcceptOffer(polite, signalingState, makingOffer) {
    if (!offerCollision(signalingState, makingOffer)) return true;
    return !!polite;
  }
  function canOffer(signalingState, makingOffer) {
    return signalingState === "stable" && !makingOffer;
  }

  // Stats adaptation hold: change bitrate at most once per
  // hold window, so quality does not flap every stats tick.
  function adaptDue(lastAdaptAt, now) {
    if (!lastAdaptAt) return true;
    return now - lastAdaptAt >= ADAPT_HOLD_MS;
  }

  var api = {
    RELAY_MONTHLY_CAP_BYTES: RELAY_MONTHLY_CAP_BYTES,
    MAX_RESTARTS: MAX_RESTARTS,
    DIRECT_TIMEOUT_MS: DIRECT_TIMEOUT_MS,
    DISCONNECTED_GRACE_MS: DISCONNECTED_GRACE_MS,
    REBUILD_AFTER_MS: REBUILD_AFTER_MS,
    ADAPT_HOLD_MS: ADAPT_HOLD_MS,
    VIDEO_FLOOR_BITRATE: VIDEO_FLOOR_BITRATE,
    isTurnUrl: isTurnUrl,
    hasTurn: hasTurn,
    directServers: directServers,
    initialBitrates: initialBitrates,
    adaptBitrate: adaptBitrate,
    monthKey: monthKey,
    addUsage: addUsage,
    usageLevel: usageLevel,
    formatBytes: formatBytes,
    shouldRestart: shouldRestart,
    restartDelayMs: restartDelayMs,
    recoveryAction: recoveryAction,
    isPolite: isPolite,
    offerCollision: offerCollision,
    shouldAcceptOffer: shouldAcceptOffer,
    canOffer: canOffer,
    adaptDue: adaptDue,
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.Simple96Relay = api;
})(typeof window !== "undefined" ? window : globalThis);
