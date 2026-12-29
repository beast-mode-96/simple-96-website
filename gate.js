// Simple 96 gate: inside pages (app, dashboard) open only with a
// signed session token for the saved username on this browser.
// Runs in <head>, before the page body renders, so nothing inside
// is shown before the redirect. Refresh stays signed in (Sultan
// 2026-12-26) because the token survives refresh; it is minted
// only after a server-verified device proof (signed register
// proof + mandatory 96 check on log in / sign up / recover, or a
// server-confirmed live connection in the app). A plain storage
// edit cannot mint it: the token carries this phone's device-key
// signature, and the gate re-checks that signature plus the
// server-registered public key for the username. Honest limit:
// this gate guards the local pages only; the server separately
// verifies a device signature on register, live connection and
// send, so a forged local token can never act as the username
// on the server. Offline, the signature check still runs and
// only the server-key re-check waits for the next online load.
(function () {
  "use strict";
  var username = "";
  var session = "";
  var signedOut = "";
  var keypair = null;
  var server = "";
  try {
    username = localStorage.getItem("simple96_username") || "";
    session = localStorage.getItem("simple96_session") || "";
    signedOut = localStorage.getItem("simple96_signed_out") || "";
    keypair = JSON.parse(
      localStorage.getItem("simple96_device_keypair") || "null");
    server = localStorage.getItem("simple96_server") || "";
  } catch (error) {}
  var name = String(username).trim().toLowerCase();
  var validName = /^[a-z0-9][a-z0-9._]{1,18}[a-z0-9]$/.test(name) &&
    name.indexOf("..") === -1;
  function base64UrlToBytes(text) {
    var padded = String(text).replace(/-/g, "+").replace(/_/g, "/");
    while (padded.length % 4) padded += "=";
    var binary = atob(padded);
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }
  // Token shape: base64url(JSON {u, iat}) + "." + base64url(sig),
  // sig = device-key ECDSA signature over
  // "simple96-session|<username>|<iat>". The old boolean "1" and
  // any hand-edited value fail this parse and never open the gate.
  var token = null;
  try {
    var parts = String(session).split(".");
    if (parts.length === 2 && parts[0] && parts[1]) {
      var payload = JSON.parse(new TextDecoder().decode(
        base64UrlToBytes(parts[0])));
      if (payload && payload.u === name &&
          typeof payload.iat === "number" && payload.iat > 0) {
        token = { iat: payload.iat, signature: parts[1] };
      }
    }
  } catch (error) {}
  var hasDevice = !!(keypair && keypair.publicKey &&
    keypair.publicKey.x && keypair.publicKey.y);
  var signedUp = validName && !!token && hasDevice &&
    signedOut !== "1";
  // Pre-paint exact app view so refresh never flashes Chats.
  try {
    if (/\/app(?:\.html)?$/.test(location.pathname)) {
      var navState = {};
      try { navState = JSON.parse(localStorage.getItem("simple96_nav_state") || "{}") || {}; } catch (e) {}
      var routeView = String(location.hash || "").replace(/^#/, "").split("/")[0];
      var views = ["chats", "chat", "calls", "contacts", "settings", "info"];
      var restoreView = views.indexOf(routeView) !== -1 ? routeView
        : views.indexOf(navState.view) !== -1 ? navState.view
        : localStorage.getItem("simple96_view");
      if (views.indexOf(restoreView) !== -1) {
        document.documentElement.setAttribute("data-restore-view", restoreView);
      }
    }
  } catch (error) {}
  if (!signedUp) {
    var contact = new URLSearchParams(location.search).get("contact");
    var query = [];
    if (contact) query.push("contact=" + encodeURIComponent(contact));
    // A saved account that never signed out (including a legacy
    // pre-token session) goes home for one server-verified device
    // proof, which mints the signed token and returns here. No
    // saved account, or an explicit sign out, stays on welcome
    // for the one-button fingerprint log in.
    if (validName && hasDevice && signedOut !== "1") {
      query.push("return=" +
        (/\/dashboard(?:\.html)?$/.test(location.pathname)
          ? "dashboard" : "app"));
    }
    location.replace("index.html" +
      (query.length ? "?" + query.join("&") : ""));
    return;
  }

  // Async re-check, after the synchronous token-shape gate: the
  // signature must verify with this phone's device public key,
  // and that key must be the one the server has registered for
  // the username. A token signed by any other key (storage edit
  // with a fresh keypair) fails the server-key match, the token
  // is cleared, and the page goes home. A network failure is not
  // a mismatch: offline refresh keeps the locally verified
  // session and the server check runs again on the next load.
  function rejectSession() {
    try { localStorage.removeItem("simple96_session"); }
    catch (error) {}
    location.replace("index.html");
  }
  try {
    crypto.subtle.importKey("jwk", {
      kty: "EC", crv: "P-256",
      x: keypair.publicKey.x, y: keypair.publicKey.y,
    }, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"])
      .then(function (publicKey) {
        return crypto.subtle.verify(
          { name: "ECDSA", hash: "SHA-256" }, publicKey,
          base64UrlToBytes(token.signature),
          new TextEncoder().encode(
            "simple96-session|" + name + "|" + token.iat));
      })
      .then(function (signatureOk) {
        if (!signatureOk) { rejectSession(); return null; }
        // One server-key check per browser session per token:
        // refresh stays request-light, a new/forged token is
        // always checked against the server record.
        var verifiedMark = "simple96_session_verified:" +
          token.signature.slice(0, 24);
        try {
          if (sessionStorage.getItem(verifiedMark) === name) {
            return null;
          }
        } catch (error) {}
        var base = (server ||
          "https://simple-96-signaling.sultanramzanrana.workers.dev")
          .replace(/\/+$/, "");
        return fetch(base + "/lookup?username=" +
          encodeURIComponent(name))
          .then(function (response) { return response.json(); })
          .then(function (json) {
            if (!json || !json.ok || !json.publicKey ||
                json.publicKey.x !== keypair.publicKey.x ||
                json.publicKey.y !== keypair.publicKey.y) {
              rejectSession();
              return;
            }
            try { sessionStorage.setItem(verifiedMark, name); }
            catch (error) {}
          })
          .catch(function () { /* offline: keep local session */ });
      })
      .catch(function () { rejectSession(); });
  } catch (error) { rejectSession(); }

  // Fresh-version check: a restored/back-forward or long-open page
  // reloads once when a newer build is live. Hash, login, view and
  // Calls category stay in place; the session guard stops loops.
  var currentVersion = "";
  try {
    currentVersion = new URL(document.currentScript.src)
      .searchParams.get("v") || "";
  } catch (error) {}
  var checkingVersion = false;
  var lastVersionCheck = Date.now(); // first paint: zero extra requests
  function checkForNewVersion() {
    if (!currentVersion || checkingVersion ||
        Date.now() - lastVersionCheck < 300000) return;
    checkingVersion = true;
    lastVersionCheck = Date.now();
    fetch(location.pathname, { cache: "no-store",
      credentials: "same-origin" })
      .then(function (response) { return response.text(); })
      .then(function (html) {
        var match = html.match(/gate\.js\?v=([A-Za-z0-9_-]+)/);
        if (!match || match[1] === currentVersion) return;
        var guard = "";
        try { guard = sessionStorage.getItem("simple96_reloaded_for") || ""; }
        catch (error) {}
        if (guard === match[1]) return;
        try { sessionStorage.setItem("simple96_reloaded_for", match[1]); }
        catch (error) {}
        location.reload();
      })
      .catch(function () {})
      .then(function () { checkingVersion = false; });
  }
  window.addEventListener("pageshow", checkForNewVersion);
  document.addEventListener("visibilitychange", function () {
    if (!document.hidden) checkForNewVersion();
  });
})();
