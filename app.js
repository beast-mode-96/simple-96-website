// Simple 96 web app: text messages, audio calls, video calls and
// group calls and current location only. No group chat. Messages stay on this phone; the connection
// service only introduces devices to each other and stores nothing.
// Calls go directly between devices. Customer wording stays plain:
// no technical words ever reach the page.
(function () {
  var NAME_KEY = "simple96_username";
  var MSG_KEY = "simple96_messages";
  var SERVER_KEY = "simple96_server";
  var DEVICE_KEY = "simple96_device_id";
  var KEYPAIR_KEY = "simple96_device_keypair";
  var API96_KEY = "simple96_api96_device";
  var SESSION_KEY = "simple96_session";
  var DISPLAY_KEY = "simple96_display_name";
  var PHONE_KEY = "simple96_phone";
  var GMAIL_KEY = "simple96_connected_gmail";
  var API96_BASE = "https://msr4096.com";
  var SHARES_KEY = "simple96_key_shares";

  var serverUrl = "";
  var socket = null;
  var peers = {}; // username -> RTCPeerConnection, one per call member
  var peerMeta = {}; // username -> relay helper state per peer
  var pendingIncoming = {}; // unanswered incoming call per contact
  var localStream = null;

  function normalize(raw) { return String(raw || "").trim().toLowerCase(); }
  // Profile shows the person's real account name, never the app
  // name (Sultan 2026-12-26: profile said "Simple 96 @sultan").
  function displayName() {
    var saved = "";
    try { saved = localStorage.getItem(DISPLAY_KEY) || ""; } catch (error) {}
    var field = document.getElementById("signup-name");
    var typed = field ? field.value.trim() : "";
    var username = "";
    try { username = localStorage.getItem(NAME_KEY) || ""; } catch (error) {}
    return saved || typed || username || "Your name";
  }
  function paintProfile() {
    var username = "";
    try { username = localStorage.getItem(NAME_KEY) || ""; } catch (error) {}
    var display = displayName();
    var field = document.getElementById("signup-name");
    if (field && !field.value.trim() && display !== username && display !== "Your name") field.value = display;
    // Profile rows (Sultan 2026-12-26): Name, Username, Phone,
    // Gmail, Registered phone. Phone/Gmail stay on this phone
    // only and show masked.
    function row(id, text) {
      var el = document.getElementById(id);
      if (el) el.textContent = text;
    }
    function saved(key) {
      try { return localStorage.getItem(key) || ""; } catch (e) { return ""; }
    }
    var phone = saved(PHONE_KEY).replace(/[^\d+]/g, "");
    var gmail = saved(GMAIL_KEY);
    var nameInput = document.getElementById("edit-name");
    if (nameInput && nameInput.readOnly) nameInput.value = display;
    var userInput = document.getElementById("edit-username");
    if (userInput && userInput.readOnly) userInput.value = username ? "@" + username : "";
    var phoneInput = document.getElementById("edit-phone");
    if (phoneInput && phoneInput.readOnly) phoneInput.value = phone.length > 4
      ? phone.slice(0, phone.length - 7) + " ••• " + phone.slice(-4)
      : (phone || "Not saved on this phone");
    row("profile-gmail-row", gmail.indexOf("@") > 0
      ? gmail.charAt(0) + "•••@" + gmail.split("@")[1]
      : "Not saved on this phone");
    row("profile-device-row", saved(API96_KEY)
      ? "This phone · Registered" : "This phone");
    // Older accounts were made before phone/Gmail were saved on
    // the device: offer to add them here (verified below).
  }
  function loadOwnName() {
    var username = "";
    try { username = localStorage.getItem(NAME_KEY) || ""; } catch (error) {}
    if (!username || !validateUsername(username).ok) return;
    // Request budget: name already on device, no lookup per load.
    try { if (localStorage.getItem(DISPLAY_KEY)) return; } catch (error) {}
    var base = (localStorage.getItem(SERVER_KEY) || "https://simple-96-signaling.sultanramzanrana.workers.dev").replace(/\/+$/, "");
    fetch(base + "/lookup?username=" + encodeURIComponent(username))
      .then(function (response) { return response.json(); })
      .then(function (json) {
        if (json && json.ok && json.name) {
          try { localStorage.setItem(DISPLAY_KEY, json.name); } catch (error) {}
          paintProfile();
        }
      }).catch(function () {});
  }

  function validateUsername(raw) {
    var name = normalize(raw);
    if (name.length < 3 || name.length > 20) {
      return { ok: false, reason: "Username must be 3 to 20 characters." };
    }
    if (!/^[a-z0-9][a-z0-9._]*[a-z0-9]$/.test(name) || name.indexOf("..") !== -1) {
      return { ok: false, reason: "Use letters, numbers, dots or underscores, starting and ending with a letter or number." };
    }
    if (["admin","administrator","support","simple96","msr4096","system","root","help","official","security"].indexOf(name)!==-1) return { ok: false, reason: "That username is reserved. Choose another." };
    return { ok: true, username: name };
  }

  function deviceId() {
    var id = localStorage.getItem(DEVICE_KEY);
    if (!id) {
      id = "device-" + Math.random().toString(36).slice(2, 12);
      localStorage.setItem(DEVICE_KEY, id);
    }
    return id;
  }


  function myUsername() { return normalize(localStorage.getItem(NAME_KEY) || ""); }

  // Simple 96 block list. A blocked sender's text, location and
  // call signals are refused.
  var BLOCKED_KEY = "simple96_blocked";
  function blockedList() {
    try {
      var list = JSON.parse(localStorage.getItem(BLOCKED_KEY) || "[]");
      return Array.isArray(list) ? list : [];
    } catch (error) { return []; }
  }
  function isBlocked(username) {
    return blockedList().indexOf(normalize(username)) !== -1;
  }
  function setBlocked(username, blocked) {
    var name = normalize(username);
    var list = blockedList().filter(function (item) { return item !== name; });
    if (blocked) list.push(name);
    try { localStorage.setItem(BLOCKED_KEY, JSON.stringify(list)); }
    catch (error) {}
    updateBlockButton();
  }
  // Platform block: signed to the server, which keeps only a
  // hashed pair and refuses the blocked sender/caller for text,
  // location and calls. Local list is just this phone's view.
  var BLOCKED_HASHES_KEY = "simple96_blocked_hashes";
  function blockTargetHash(username) {
    return crypto.subtle.digest("SHA-256", new TextEncoder().encode(
      "simple96-block-target:" + normalize(username))).then(function (digest) {
      return "sha256:" + Array.from(new Uint8Array(digest)).map(function (byte) {
        return byte.toString(16).padStart(2, "0");
      }).join("");
    });
  }
  function blockedHashes() {
    try {
      var list = JSON.parse(localStorage.getItem(BLOCKED_HASHES_KEY) || "[]");
      return Array.isArray(list) ? list : [];
    } catch (error) { return []; }
  }
  function saveBlockedHashes(list) {
    try { localStorage.setItem(BLOCKED_HASHES_KEY, JSON.stringify(list)); }
    catch (error) {}
  }
  function postBlock(contact, blocked) {
    var username = myUsername();
    var payload = JSON.stringify(["simple96", "block", username,
      normalize(contact), blocked === true]);
    return signPayload(payload).then(function (signature) {
      var base = serverUrl || findBase();
      return fetch(base + "/block", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username: username, target: normalize(contact),
          blocked: blocked === true, signature: signature }),
      }).then(function (response) { return response.json(); });
    }).then(function (json) {
      if (!json || !json.ok) throw new Error("block failed");
      return blockTargetHash(contact).then(function (hash) {
        var list = blockedHashes().filter(function (item) { return item !== hash; });
        if (blocked) list.push(hash);
        saveBlockedHashes(list);
      });
    });
  }
  var blockSyncDone = false;
  function syncBlocks() {
    if (blockSyncDone) return;
    // Lightweight: local blocks apply instantly and the server
    // enforces blocks anyway; full sync at most once a day.
    try {
      var lastSync = Number(localStorage.getItem("simple96_block_sync_at") || 0);
      if (Date.now() - lastSync < 86400000) { blockSyncDone = true; return; }
    } catch (error) {}
    blockSyncDone = true;
    var username = myUsername();
    if (!validateUsername(username).ok) return;
    var payload = JSON.stringify(["simple96", "block-sync", username]);
    signPayload(payload).then(function (signature) {
      var base = serverUrl || findBase();
      return fetch(base + "/block/sync", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username: username, signature: signature }),
      }).then(function (response) { return response.json(); });
    }).then(function (json) {
      if (!json || !json.ok || !Array.isArray(json.hashes)) return;
      try { localStorage.setItem("simple96_block_sync_at", String(Date.now())); } catch (error) {}
      saveBlockedHashes(json.hashes);
      // Match hashes against names this phone already knows; the
      // server never sends a plain block list.
      var candidates = {};
      blockedList().forEach(function (name) { candidates[name] = true; });
      try {
        JSON.parse(localStorage.getItem(MSG_KEY) || "[]").forEach(function (item) {
          if (item.from) candidates[normalize(item.from)] = true;
          if (item.to) candidates[normalize(item.to)] = true;
        });
        JSON.parse(localStorage.getItem("simple96_favorites") || "[]")
          .forEach(function (name) { candidates[normalize(name)] = true; });
      } catch (error) {}
      var contactEl = document.getElementById("contact");
      if (contactEl && contactEl.value) candidates[normalize(contactEl.value)] = true;
      delete candidates[username];
      var names = Object.keys(candidates).filter(function (name) {
        return validateUsername(name).ok;
      });
      return Promise.all(names.map(function (name) {
        return blockTargetHash(name).then(function (hash) {
          return { name: name, hash: hash };
        });
      })).then(function (pairs) {
        var matched = pairs.filter(function (pair) {
          return json.hashes.indexOf(pair.hash) !== -1;
        }).map(function (pair) { return pair.name; });
        // Local-only blocks from before platform block move up.
        var localOnly = blockedList().filter(function (name) {
          return matched.indexOf(name) === -1;
        });
        var merged = matched.concat(localOnly);
        try { localStorage.setItem(BLOCKED_KEY, JSON.stringify(merged)); }
        catch (error) {}
        updateBlockButton();
        refreshPresence();
        var chain = Promise.resolve();
        localOnly.forEach(function (name) {
          chain = chain.then(function () {
            return postBlock(name, true).catch(function () {});
          });
        });
        return chain;
      });
    }).catch(function () { blockSyncDone = false; });
  }
  function updateBlockButton() {
    var button = document.getElementById("block-contact");
    if (!button) return;
    var contact = normalize(document.getElementById("contact").value);
    var blocked = Boolean(contact && isBlocked(contact));
    var label = blocked ? "Unblock @" + contact
      : contact ? "Block @" + contact : "Block contact";
    button.classList.toggle("is-blocked", blocked);
    var tick = button.querySelector(".block-icon-tick");
    var cross = button.querySelector(".block-icon-cross");
    if (tick) tick.hidden = blocked;
    if (cross) cross.hidden = !blocked;
    button.setAttribute("aria-pressed", blocked ? "true" : "false");
    button.setAttribute("aria-label", label);
    button.title = label;
    var labelNode = document.getElementById("block-contact-label");
    if (labelNode) labelNode.textContent = label;
    // A block synced from another login may only be known as a
    // hash until this contact is opened; match it then.
    if (contact && !blocked && blockedHashes().length &&
        updateBlockButton.checked !== contact) {
      updateBlockButton.checked = contact;
      blockTargetHash(contact).then(function (hash) {
        if (blockedHashes().indexOf(hash) !== -1 &&
            normalize(document.getElementById("contact").value) === contact) {
          setBlocked(contact, true);
          refreshPresence();
        }
      }).catch(function () {});
    }
  }

  // Presence: existing lookup online state, shown in chat header.
  var presenceTimer = null;
  var presenceCache = {}; // contact -> {at, online} 60s, no repeat checks
  function refreshPresence() {
    if (presenceTimer) clearTimeout(presenceTimer);
    presenceTimer = setTimeout(refreshPresenceNow, 350);
  }
  function refreshPresenceNow() {
    var contact = normalize(document.getElementById("contact").value);
    var subtitle = document.getElementById("chat-subtitle");
    if (!validateUsername(contact).ok) {
      subtitle.textContent = "Choose a contact to start.";
      return;
    }
    if (isBlocked(contact)) {
      subtitle.textContent = "Blocked on Simple 96.";
      return;
    }
    var cached = presenceCache[contact];
    if (cached && Date.now() - cached.at < 60000) {
      subtitle.textContent = cached.online ? "Online" : "User unavailable";
      return;
    }
    var base = (document.getElementById("server").value.trim() ||
      "https://simple-96-signaling.sultanramzanrana.workers.dev")
      .replace(/\/+$/, "");
    fetch(base + "/lookup?username=" + encodeURIComponent(contact))
      .then(function (response) { return response.json(); })
      .then(function (json) {
        if (normalize(document.getElementById("contact").value) !== contact) return;
        presenceCache[contact] = { at: Date.now(),
          online: Boolean(json && json.ok && json.online) };
        subtitle.textContent = presenceCache[contact].online
          ? "Online" : "User unavailable";
      })
      .catch(function () {
        if (normalize(document.getElementById("contact").value) === contact) {
          subtitle.textContent = "User unavailable";
        }
      });
  }

  // Device keypair: generated on this phone, the private key stays
  // on this phone and is never sent to the server. Only the public
  // key goes to the directory, and every register, send and live
  // connection is signed so nobody can act as this username.
  // Prototype limit: the private key is kept in browser storage,
  // not yet fingerprint-locked hardware (that is the 96 step).
  var keypairPromise = null;
  function deviceKeypair() {
    if (!keypairPromise) {
      keypairPromise = (function () {
        var saved = null;
        try { saved = JSON.parse(localStorage.getItem(KEYPAIR_KEY) || "null"); } catch (error) {}
        if (saved && saved.privateKey && saved.publicKey) {
          return Promise.all([
            crypto.subtle.importKey("jwk", saved.privateKey,
              { name: "ECDSA", namedCurve: "P-256" }, true, ["sign"]),
            crypto.subtle.importKey("jwk", saved.publicKey,
              { name: "ECDSA", namedCurve: "P-256" }, true, ["verify"]),
          ]).then(function (keys) {
            return { privateKey: keys[0], publicKey: keys[1], publicJwk: saved.publicKey };
          });
        }
        return crypto.subtle.generateKey(
          { name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"],
        ).then(function (pair) {
          return Promise.all([
            crypto.subtle.exportKey("jwk", pair.privateKey),
            crypto.subtle.exportKey("jwk", pair.publicKey),
          ]).then(function (jwks) {
            localStorage.setItem(KEYPAIR_KEY,
              JSON.stringify({ privateKey: jwks[0], publicKey: jwks[1] }));
            return { privateKey: pair.privateKey, publicKey: pair.publicKey, publicJwk: jwks[1] };
          });
        });
      })();
    }
    return keypairPromise;
  }

  function bytesToBase64Url(buffer) {
    var bytes = new Uint8Array(buffer);
    var binary = "";
    bytes.forEach(function (byte) { binary += String.fromCharCode(byte); });
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function signPayload(payload) {
    return deviceKeypair().then(function (pair) {
      return crypto.subtle.sign(
        { name: "ECDSA", hash: "SHA-256" },
        pair.privateKey,
        new TextEncoder().encode(payload),
      );
    }).then(bytesToBase64Url);
  }

  // Signed session token for the gate (never a boolean flag):
  // minted here only after the server confirms the live
  // connection, which it accepts only with a valid device-key
  // signature for this username. The gate re-verifies the
  // signature and the server-registered public key.
  function mintSession(username) {
    var iat = Date.now();
    var payload = btoa(JSON.stringify({ u: username, iat: iat }))
      .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    return signPayload("simple96-session|" + username + "|" + iat)
      .then(function (signature) {
        try {
          localStorage.setItem(SESSION_KEY,
            payload + "." + signature);
        } catch (error) {}
      })
      .catch(function () {});
  }

  // 96 background protection through the 96 API: register this
  // device and turn ignition on silently. Fail-soft by design:
  // if the 96 API is unreachable, text and calls keep working.
  function api96Post(path, body) {
    return fetch(API96_BASE + path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }).then(function (response) { return response.json(); });
  }

  function protect96() {
    return deviceKeypair().then(function (pair) {
      var savedId = null;
      try {
        var raw96 = localStorage.getItem(API96_KEY);
        var parsed96 = raw96 ? JSON.parse(raw96) : null;
        savedId = parsed96 && parsed96.id
          ? (parsed96.x === pair.publicJwk.x ? parsed96.id : null) : raw96;
      } catch (error) {
        savedId = localStorage.getItem(API96_KEY);
      }
      var challengeStep = savedId
        ? api96Post("/api96/device/challenge", { device_id: savedId })
            .then(function (result) {
              if (result && result.ok && result.challenge) {
                return { deviceId: savedId, challenge: result.challenge };
              }
              throw new Error("challenge refused");
            })
            .catch(function () { return null; })
        : Promise.resolve(null);
      return challengeStep.then(function (existing) {
        if (existing) return existing;
        return api96Post("/api96/device/register", {
          public_key_jwk: {
            kty: "EC", crv: "P-256",
            x: pair.publicJwk.x, y: pair.publicJwk.y,
          },
        }).then(function (result) {
          if (!result || !result.ok || !result.device_id || !result.challenge) {
            throw new Error("register refused");
          }
          localStorage.setItem(API96_KEY, JSON.stringify({ id: result.device_id, x: pair.publicJwk.x }));
          return { deviceId: result.device_id, challenge: result.challenge };
        });
      });
    }).then(function (step) {
      return signPayload("96-ignition|" + step.deviceId + "|" +
        step.challenge).then(function (signature) {
        return api96Post("/api96/ignition", {
          device_id: step.deviceId, challenge: step.challenge,
          signature: signature,
        });
      });
    }).then(function (result) {
      var badge = document.getElementById("protection-status");
      if (badge && result && result.ok && result.ignition === "on") {
        badge.textContent = "";
      }
      return result;
    }).catch(function () {
      // Fail-soft: never block the user, never show technical words.
      return null;
    });
  }

  function normalizeEmail(raw) { return String(raw || "").trim().toLowerCase(); }
  function normalizePhone(raw) { return String(raw || "").replace(/[\s\-()]/g, ""); }
  function isValidEmail(raw) {
    return /^[^\s@]+@gmail\.com$/.test(normalizeEmail(raw));
  }
  function isValidPhone(raw) {
    return /^\+[1-9]\d{7,14}$/.test(normalizePhone(raw));
  }
  function discoverHash(kind, rawValue) {
    var value = kind === "email" ? normalizeEmail(rawValue) : normalizePhone(rawValue);
    return crypto.subtle.digest("SHA-256",
      new TextEncoder().encode("simple96-discover:" + kind + ":" + value)
    ).then(function (digest) {
      return "sha256:" + Array.from(new Uint8Array(digest)).map(function (byte) {
        return byte.toString(16).padStart(2, "0");
      }).join("");
    });
  }
  // Phone/Gmail required: validated here, hashed here, only
  // the scrambled code is sent so friends can find this username.
  function signupDiscover() {
    var gmail = ""; var phone = "";
    try { gmail = localStorage.getItem(GMAIL_KEY) || ""; } catch (e) {}
    try { phone = localStorage.getItem(PHONE_KEY) || ""; } catch (e) {}
    if (!/^[^\s@]+@gmail\.com$/i.test(gmail)) {
      return Promise.reject(new Error("Gmail is required, like you@gmail.com."));
    }
    if (!/^\+[1-9]\d{7,14}$/.test(normalizePhone(phone))) {
      return Promise.reject(new Error("Phone number is required with country code, like +92 300 1234567."));
    }
    return Promise.all([
      discoverHash("email", gmail), discoverHash("phone", phone),
    ]).then(function (hashes) {
      return { emailHash: hashes[0], phoneHash: hashes[1] };
    });
  }

  function registerPayload(username) {
    // Phone/Gmail are not tied to your key: never in the signed
    // registration. They are a separate recovery entry only.
    var nameEl = document.getElementById("signup-name");
    return JSON.stringify(["simple96", "register", username, deviceId(),
      nameEl ? nameEl.value.trim() : ""]);
  }
  function saveDiscoverSeparate(username, discover) {
    if (!discover || (!discover.emailHash && !discover.phoneHash)) {
      return Promise.resolve();
    }
    var payload = JSON.stringify(["simple96", "discover-toggle", username,
      true, discover.emailHash, discover.phoneHash]);
    return signPayload(payload).then(function (signature) {
      var base = serverUrl || findBase();
      return fetch(base + "/discover/toggle", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username: username, enabled: true,
          emailHash: discover.emailHash, phoneHash: discover.phoneHash,
          signature: signature }),
      });
    }).catch(function () {});
  }

  function sendPayload(envelope) {
    return JSON.stringify([
      "simple96", "send", envelope.id, envelope.type,
      normalize(envelope.from), normalize(envelope.to),
      envelope.body === undefined ? null : envelope.body,
      envelope.signal === undefined ? null : envelope.signal,
    ]);
  }

  function eventsPayload(username, timestamp) {
    return JSON.stringify(["simple96", "events", username, timestamp]);
  }

  // End-to-end text encryption: ECDH between the two device keys,
  // AES-256-GCM per message. The relay sees only ciphertext.
  function ecdhPrivateKey() {
    var saved = JSON.parse(localStorage.getItem(KEYPAIR_KEY) || "null");
    var jwk = saved.privateKey;
    return crypto.subtle.importKey("jwk",
      { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y, d: jwk.d },
      { name: "ECDH", namedCurve: "P-256" }, false, ["deriveKey", "deriveBits"]);
  }

  function textContext(otherUsername) {
    var pair = [myUsername(), normalize(otherUsername)].sort();
    return "simple96-text:" + pair[0] + ":" + pair[1];
  }

  function deriveAesKey(publicJwk, otherUsername) {
    return Promise.all([
      ecdhPrivateKey(),
      crypto.subtle.importKey("jwk",
        { kty: "EC", crv: "P-256", x: publicJwk.x, y: publicJwk.y },
        { name: "ECDH", namedCurve: "P-256" }, false, []),
    ]).then(function (keys) {
      return crypto.subtle.deriveBits(
        { name: "ECDH", public: keys[1] }, keys[0], 256);
    }).then(function (secret) {
      return crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveKey"]);
    }).then(function (hkdfKey) {
      return crypto.subtle.deriveKey(
        {
          name: "HKDF", hash: "SHA-256",
          salt: new TextEncoder().encode("simple96-text-v1"),
          info: new TextEncoder().encode(textContext(otherUsername)),
        },
        hkdfKey,
        { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    });
  }

  function encryptText(recipientPublicJwk, plaintext, otherUsername) {
    return deriveAesKey(recipientPublicJwk, otherUsername).then(function (key) {
      var iv = crypto.getRandomValues(new Uint8Array(12));
      return crypto.subtle.encrypt(
        { name: "AES-GCM", iv: iv }, key,
        new TextEncoder().encode(plaintext),
      ).then(function (data) {
        return { e2e: 1, iv: bytesToBase64Url(iv.buffer), data: bytesToBase64Url(data) };
      });
    });
  }

  function base64UrlToBytes(value) {
    var text = String(value).replace(/-/g, "+").replace(/_/g, "/");
    var padded = text + "=".repeat((4 - (text.length % 4)) % 4);
    var binary = atob(padded);
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  function decryptText(senderPublicJwk, body, otherUsername) {
    return deriveAesKey(senderPublicJwk, otherUsername).then(function (key) {
      return crypto.subtle.decrypt(
        { name: "AES-GCM", iv: base64UrlToBytes(body.iv) }, key,
        base64UrlToBytes(body.data));
    }).then(function (plain) { return new TextDecoder().decode(plain); });
  }

  var publicKeyCache = {};
  try {
    publicKeyCache = JSON.parse(
      localStorage.getItem("simple96_public_keys") || "{}") || {};
  } catch (error) { publicKeyCache = {}; }
  function lookupPublicKey(username) {
    if (publicKeyCache[username]) return Promise.resolve(publicKeyCache[username]);
    return fetch(serverUrl + "/lookup?username=" + encodeURIComponent(username))
      .then(function (response) { return response.json(); })
      .then(function (json) {
        publicKeyCache[username] = json.publicKey || null;
        try {
          localStorage.setItem("simple96_public_keys",
            JSON.stringify(publicKeyCache));
        } catch (error) {}
        return publicKeyCache[username];
      })
      .catch(function () { return null; });
  }

  function loadMessages() {
    try { return JSON.parse(localStorage.getItem(MSG_KEY) || "[]"); }
    catch (error) { return []; }
  }

  function saveMessage(item) {
    if (!item.at) item.at = Date.now();
    var messages = loadMessages();
    messages.push(item);
    try {
      localStorage.setItem(MSG_KEY, JSON.stringify(messages));
    } catch (error) {
      setStatus("call-status", "This phone could not save the message. Free some space and try again.");
    }
    renderMessages();
    if (item.incoming && item.from) noteIncoming(item.from);
    scheduleDriveBackup();
  }


  // Chat backup: never with us. The server copy is deleted on
  // delivery (it stores nothing). This phone keeps an encrypted
  // backup in the user's own Gmail Drive app folder; it keeps
  // forming and we never delete it — only the user can.
  var BACKUP_KEY = "simple96_backup_key";
  var BACKUP_PENDING = "simple96_backup_pending";
  var backupTimer = null;
  function backupCryptoKey() {
    var saved = localStorage.getItem(BACKUP_KEY);
    if (saved) {
      return crypto.subtle.importKey("raw",
        Uint8Array.from(atob(saved), function (c) {
          return c.charCodeAt(0);
        }), "AES-GCM", true, ["encrypt", "decrypt"]);
    }
    return crypto.subtle.generateKey(
      { name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"])
      .then(function (key) {
        return crypto.subtle.exportKey("raw", key).then(function (raw) {
          localStorage.setItem(BACKUP_KEY, btoa(String.fromCharCode
            .apply(null, Array.from(new Uint8Array(raw)))));
          return key;
        });
      });
  }
  function encryptedBackupBlob() {
    var iv = crypto.getRandomValues(new Uint8Array(12));
    return backupCryptoKey().then(function (key) {
      return crypto.subtle.encrypt({ name: "AES-GCM", iv: iv }, key,
        new TextEncoder().encode(JSON.stringify(loadMessages())));
    }).then(function (cipher) {
      return JSON.stringify({ v: 1,
        iv: btoa(String.fromCharCode.apply(null, Array.from(iv))),
        data: btoa(String.fromCharCode.apply(null,
          Array.from(new Uint8Array(cipher)))) });
    });
  }
  function uploadDriveBackup(token, body) {
    var listUrl = "https://www.googleapis.com/drive/v3/files" +
      "?spaces=appDataFolder&q=name%3D%27simple96-backup.json%27" +
      "&fields=files(id)";
    return fetch(listUrl, { headers: {
      Authorization: "Bearer " + token } })
      .then(function (r) { return r.json(); })
      .then(function (json) {
        var existing = json && json.files && json.files[0];
        var url = existing
          ? "https://www.googleapis.com/upload/drive/v3/files/" +
            existing.id + "?uploadType=media"
          : "https://www.googleapis.com/upload/drive/v3/files" +
            "?uploadType=multipart";
        var payload = existing ? body : JSON.stringify({
          name: "simple96-backup.json", parents: ["appDataFolder"],
        });
        // Multipart create needs boundary parts; media update is
        // the steady path once the file exists.
        if (!existing) {
          var boundary = "simple96backup";
          payload = "--" + boundary + "\r\n" +
            "Content-Type: application/json; charset=UTF-8\r\n\r\n" +
            JSON.stringify({ name: "simple96-backup.json",
              parents: ["appDataFolder"] }) + "\r\n--" + boundary +
            "\r\nContent-Type: application/json\r\n\r\n" + body +
            "\r\n--" + boundary + "--";
          return fetch(url, { method: "POST", headers: {
            Authorization: "Bearer " + token,
            "Content-Type": "multipart/related; boundary=" + boundary,
          }, body: payload });
        }
        return fetch(url, { method: "PATCH", headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
        }, body: payload });
      });
  }
  function scheduleDriveBackup() {
    clearTimeout(backupTimer);
    backupTimer = setTimeout(function () {
      var token = null;
      try { token = sessionStorage.getItem("simple96_gmail_token"); }
      catch (error) {}
      if (!token) {
        try { localStorage.setItem(BACKUP_PENDING, "1"); }
        catch (error) {}
        return;
      }
      encryptedBackupBlob()
        .then(function (body) { return uploadDriveBackup(token, body); })
        .then(function (response) {
          if (response && response.ok) {
            localStorage.removeItem(BACKUP_PENDING);
          } else {
            localStorage.setItem(BACKUP_PENDING, "1");
          }
        }).catch(function () {
          try { localStorage.setItem(BACKUP_PENDING, "1"); }
          catch (error) {}
        });
    }, 1500);
  }

  function renderMessages() {
    var box = document.getElementById("messages");
    var messages = loadMessages();
    box.replaceChildren();
    if (!messages.length) {
      var empty = document.createElement("p");
      empty.className = "muted empty-state";
      empty.textContent = "No messages yet. Say hello — messages stay on this phone.";
      box.appendChild(empty);
      return;
    }
    var lastDay = "";
    var lastSender = "";
    messages.forEach(function (item) {
      var day = item.at ? new Date(item.at).toDateString() : "";
      if (day && day !== lastDay) {
        lastDay = day;
        var divider = document.createElement("div");
        divider.className = "date-divider";
        divider.textContent = day === new Date().toDateString()
          ? "Today" : new Date(item.at).toLocaleDateString();
        box.appendChild(divider);
      }
      var bubble = document.createElement("div");
      var sender = item.incoming ? item.from : "me";
      bubble.className = (item.incoming ? "bubble incoming" : "bubble") +
        (sender === lastSender ? " grouped" : "");
      lastSender = sender;
      if (item.kind === "location" && isValidLocation(item)) {
        var title = document.createElement("strong");
        title.textContent = "Current location";
        var link = document.createElement("a");
        link.href = "https://www.google.com/maps?q=" + item.lat + "," + item.lng;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.textContent = "Open in Maps";
        bubble.append(title, document.createElement("br"), link);
      } else {
        bubble.textContent = item.body;
      }
      var meta = document.createElement("small");
      var when = item.at
        ? new Date(item.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
        : "";
      meta.textContent = item.incoming
        ? "From @" + item.from + (when ? " · " + when : "")
        : "To @" + item.to + " · " +
          (item.delivered ? "✓✓ delivered" : "✓ waiting on this phone") +
          (when ? " · " + when : "");
      bubble.appendChild(meta);
      box.appendChild(bubble);
    });
    box.scrollTop = box.scrollHeight;
    if (typeof renderChatList === "function") renderChatList();
  }

  function setStatus(id, text, kind) {
    var el = document.getElementById(id);
    if (!el) return;
    el.textContent = text;
    el.classList.toggle("status-warning", kind === "warning");
    el.classList.toggle("status-success", kind === "success");
  }
  function newId() { return "m-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8); }

  function postJson(path, payload) {
    return fetch(serverUrl + path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    }).then(function (response) {
      return response.json().then(function (json) {
        return { status: response.status, json: json };
      });
    });
  }

  // One connection carries everything: messages and call signals
  // go on the existing live connection, not one HTTP request each
  // (Cloudflare free request budget). HTTP is fallback only.
  var sendWaiters = {};
  function sendEnvelopeOnce(envelope) {
    if (socket && socket.readyState === 1) {
      return new Promise(function (resolve) {
        var timer = setTimeout(function () {
          delete sendWaiters[envelope.id];
          resolve(postJson("/send", envelope));
        }, 8000);
        sendWaiters[envelope.id] = function (result) {
          clearTimeout(timer);
          resolve({ status: result.status,
            json: { ok: result.ok, reason: result.reason,
              stored: false, waking: result.waking === true,
              pushSent: result.pushSent === true } });
        };
        socket.send(JSON.stringify({ type: "send", envelope: envelope }));
      });
    }
    return postJson("/send", envelope);
  }

  // Waking retry: when the receiver is away the server sends a
  // push (type/from/callKind only, never content) and answers 409
  // waking. Text, location and a fresh call offer retry the exact
  // same envelope for about 20 seconds so it delivers as soon as
  // the receiver's phone wakes and connects. Nothing is stored.
  function isWakingRetryable(envelope) {
    if (envelope.type === "text" || envelope.type === "location") return true;
    var signal = envelope.signal || {};
    return (envelope.type === "audio-call" ||
      envelope.type === "video-call") &&
      signal.kind === "offer" && !signal.restart && !signal.rebuild;
  }
  function sendEnvelope(envelope) {
    return signPayload(sendPayload(envelope)).then(function (signature) {
      envelope.signature = signature;
      var deadline = Date.now() + 20000;
      var delays = [1000, 2000, 3000, 4000, 5000];
      function attempt(index) {
        return sendEnvelopeOnce(envelope).then(function (result) {
          var waking = result.status === 409 && result.json &&
            result.json.waking === true && isWakingRetryable(envelope);
          if (!waking) return result;
          var remaining = deadline - Date.now();
          if (remaining <= 0) return result;
          var delay = Math.min(
            delays[Math.min(index, delays.length - 1)], remaining);
          return new Promise(function (resolve) {
            setTimeout(resolve, delay);
          }).then(function () { return attempt(index + 1); });
        });
      }
      return attempt(0);
    });
  }

  var seenEnvelopeIds = {};
  var iceServers = [{ urls: "stun:stun.l.google.com:19302" }];
  function refreshIceServers() {
    if (!serverUrl) return Promise.resolve(iceServers);
    try {
      var cachedIce = JSON.parse(
        localStorage.getItem("simple96_ice") || "null");
      if (cachedIce && cachedIce.servers &&
          Date.now() - cachedIce.at < 12 * 60 * 60 * 1000) {
        iceServers = cachedIce.servers;
        return Promise.resolve(iceServers);
      }
    } catch (error) {}
    return fetch(serverUrl + "/ice")
      .then(function (response) { return response.json(); })
      .then(function (json) {
        if (json.iceServers && json.iceServers.length) {
          iceServers = json.iceServers;
          try {
            localStorage.setItem("simple96_ice", JSON.stringify(
              { at: Date.now(), servers: iceServers }));
          } catch (error) {}
        }
        return iceServers;
      })
      .catch(function () { return iceServers; });
  }

  var pendingIce = {}; // username -> candidates waiting for that peer
  function addIce(contact, candidate) {
    var pc = peers[contact];
    if (!pc || !pc.remoteDescription) {
      if (!pendingIce[contact]) pendingIce[contact] = [];
      pendingIce[contact].push(candidate);
      return;
    }
    pc.addIceCandidate(candidate).catch(function () {});
  }
  function flushIce(contact) {
    var pc = peers[contact];
    var queued = pendingIce[contact] || [];
    pendingIce[contact] = [];
    if (!pc) return;
    queued.forEach(function (candidate) {
      pc.addIceCandidate(candidate).catch(function () {});
    });
  }

  // One labelled tile per person in the call grid.
  function tileVideo(contact) {
    var grid = document.getElementById("call-grid");
    var tile = document.getElementById("tile-" + contact);
    if (!tile) {
      tile = document.createElement("figure");
      tile.className = "call-tile";
      tile.id = "tile-" + contact;
      var video = document.createElement("video");
      video.autoplay = true;
      video.playsInline = true;
      var label = document.createElement("figcaption");
      label.textContent = "@" + contact;
      tile.appendChild(video);
      tile.appendChild(label);
      grid.appendChild(tile);
    }
    return tile.querySelector("video");
  }


  // ---- In-app relay helper (relay.js) ----
  // Direct peer-to-peer first, TURN relay only when direct fails,
  // ICE restart on drop, adaptive bitrate, relay usage counter.
  // Honest limit: this code cannot be a TURN server for other
  // networks; the server relay stays the fallback.
  var Relay = window.Simple96Relay;
  var RELAY_USAGE_KEY = "simple96_relay_usage";

  function relayUsageRecord() {
    try {
      return JSON.parse(localStorage.getItem(RELAY_USAGE_KEY) || "null");
    } catch (error) { return null; }
  }
  // Internal counter only: works at the back on this phone.
  // Never shown in the app; no line, no warning for the customer.
  function saveRelayUsage(record) {
    try { localStorage.setItem(RELAY_USAGE_KEY, JSON.stringify(record)); }
    catch (error) {}
  }
  function addRelayBytes(bytes) {
    if (!Relay || !(bytes > 0)) return;
    var record = Relay.addUsage(relayUsageRecord(), bytes);
    var level = Relay.usageLevel(record);
    var mark = level.over ? "over" : (level.warn ? "warn" : "");
    if (mark && record.warned !== mark) record.warned = mark;
    saveRelayUsage(record);
  }

  function applyBitrate(pc) {
    if (!Relay || !pc.getSenders) return;
    var meta = null;
    Object.keys(peerMeta).forEach(function (name) {
      if (peers[name] === pc) meta = peerMeta[name];
    });
    pc.getSenders().forEach(function (sender) {
      if (!sender.track || !sender.getParameters || !sender.setParameters) return;
      try {
        var params = sender.getParameters();
        if (!params.encodings || !params.encodings.length) params.encodings = [{}];
        var start = Relay.initialBitrates(navigator.connection);
        var current = params.encodings[0].maxBitrate ||
          (sender.track.kind === "video" ? start.video : start.audio);
        // Audio-only state is stored as 0, not as a bitrate.
        if (sender.track.kind === "video" && meta && meta.audioOnly) current = 0;
        var next = meta && meta.stats
          ? Relay.adaptBitrate(sender.track.kind, current, meta.stats)
          : current;
        if (sender.track.kind === "video") {
          // Below the video floor: pause video, keep audio clear.
          params.encodings[0].active = next > 0;
          if (next > 0) params.encodings[0].maxBitrate = next;
          if (meta && meta.audioOnly !== (next === 0)) {
            meta.audioOnly = next === 0;
            setStatus("call-status", meta.audioOnly
              ? "Weak network: video paused, audio continues."
              : "Network better: video is back.");
          }
        } else {
          params.encodings[0].maxBitrate = next;
        }
        sender.setParameters(params).catch(function () {});
      } catch (error) {}
    });
  }

  function watchPeerStats(contact) {
    var meta = peerMeta[contact];
    var pc = peers[contact];
    if (!meta || !pc || meta.statsTimer) return;
    meta.statsTimer = setInterval(function () {
      if (!peers[contact] || peers[contact] !== pc) return;
      pc.getStats().then(function (report) {
        var pair = null, local = null, inbound = null;
        report.forEach(function (stat) {
          if (stat.type === "candidate-pair" &&
              (stat.nominated || stat.state === "succeeded") &&
              stat.bytesSent !== undefined) pair = stat;
          if (stat.type === "inbound-rtp" && stat.kind === "video") inbound = stat;
        });
        if (!pair) return;
        report.forEach(function (stat) {
          if (stat.id === pair.localCandidateId) local = stat;
        });
        var total = (pair.bytesSent || 0) + (pair.bytesReceived || 0);
        var relayed = local && local.candidateType === "relay";
        if (relayed && meta.lastRelayBytes !== undefined &&
            total > meta.lastRelayBytes) {
          addRelayBytes(total - meta.lastRelayBytes);
        }
        meta.lastRelayBytes = relayed ? total : meta.lastRelayBytes;
        meta.relayed = !!relayed;
        // Loss since the last stats tick, not since call start,
        // so old loss cannot keep quality down forever.
        var lost = inbound && inbound.packetsLost ? inbound.packetsLost : 0;
        var received = inbound && inbound.packetsReceived
          ? inbound.packetsReceived : 0;
        var lostDelta = Math.max(0, lost - (meta.prevLost || 0));
        var receivedDelta = Math.max(0, received - (meta.prevReceived || 0));
        meta.prevLost = lost;
        meta.prevReceived = received;
        meta.stats = {
          availableOutgoingBitrate: pair.availableOutgoingBitrate || 0,
          rttSeconds: pair.currentRoundTripTime || 0,
          packetLossRatio: (lostDelta + receivedDelta) > 0
            ? lostDelta / (lostDelta + receivedDelta) : 0,
        };
        // Hold each adaptation 7 seconds: no quality flapping,
        // no extra data from constant renegotiation.
        if (Relay.adaptDue(meta.lastAdaptAt, Date.now())) {
          meta.lastAdaptAt = Date.now();
          applyBitrate(pc);
        }
      }).catch(function () {});
    }, 4000);
  }

  // One recovery controller per peer: every recovery timer
  // (backstop, grace, restart, rebuild) goes through this one
  // slot, so timers can never stack up or fight each other.
  function scheduleRecovery(contact, delayMs, action) {
    var meta = peerMeta[contact];
    if (!meta) return;
    if (meta.recoveryTimer) clearTimeout(meta.recoveryTimer);
    meta.recoveryTimer = setTimeout(function () {
      meta.recoveryTimer = null;
      if (peers[contact] && peerMeta[contact] === meta) action();
    }, Math.max(0, delayMs));
  }
  function clearRecovery(meta) {
    if (meta && meta.recoveryTimer) clearTimeout(meta.recoveryTimer);
    if (meta) meta.recoveryTimer = null;
  }

  function clearPeerMeta(contact) {
    var meta = peerMeta[contact];
    if (meta) {
      if (meta.statsTimer) clearInterval(meta.statsTimer);
      clearRecovery(meta);
    }
    delete peerMeta[contact];
  }
  function clearAllPeerMeta() {
    Object.keys(peerMeta).forEach(clearPeerMeta);
  }

  function peerState(pc) {
    return pc.connectionState || pc.iceConnectionState || "new";
  }

  // State-driven recovery: disconnected waits 4s (it often
  // heals itself), failed restarts with TURN immediately,
  // still unhealthy after 15s rebuilds the peer, and 10s is
  // only a backstop when no state arrives at all.
  function armRecovery(contact) {
    var pc = peers[contact];
    var meta = peerMeta[contact];
    if (!pc || !meta || !Relay) return;
    var state = peerState(pc);
    if (state === "connected" || state === "completed") {
      meta.unhealthySince = 0;
      meta.restarts = 0;
      meta.recovering = false;
      clearRecovery(meta);
      watchPeerStats(contact);
      return;
    }
    if (state === "closed") { clearRecovery(meta); return; }
    if (!meta.unhealthySince) meta.unhealthySince = Date.now();
    var elapsed = Date.now() - meta.unhealthySince;
    var action = Relay.recoveryAction(state, elapsed, meta.restarts);
    if (action === "rebuild") { rebuildPeer(contact); return; }
    if (action === "restart-turn") { restartPeer(contact, state); return; }
    var nextAt = state === "disconnected"
      ? Relay.DISCONNECTED_GRACE_MS
      : (elapsed < Relay.DIRECT_TIMEOUT_MS
        ? Relay.DIRECT_TIMEOUT_MS : Relay.REBUILD_AFTER_MS);
    scheduleRecovery(contact, nextAt - elapsed, function () {
      armRecovery(contact);
    });
  }

  // ICE restart: offerer re-offers with the full server list
  // (TURN included), only from the stable state. Answerer asks
  // the offerer to restart instead, so a pair never offers twice.
  function restartPeer(contact, reason) {
    var pc = peers[contact];
    var meta = peerMeta[contact];
    if (!pc || !meta || !Relay || meta.recovering) return;
    if (!meta.isOfferer) {
      meta.recovering = true;
      sendEnvelope({
        id: newId(), type: meta.kind + "-call", from: myUsername(),
        to: contact,
        signal: { kind: "restart-request", callKind: meta.kind },
      });
      var elapsed = meta.unhealthySince
        ? Date.now() - meta.unhealthySince : 0;
      scheduleRecovery(contact,
        Relay.REBUILD_AFTER_MS - elapsed, function () {
          meta.recovering = false;
          armRecovery(contact);
        });
      return;
    }
    if (!Relay.canOffer(pc.signalingState, meta.makingOffer)) {
      // Glare guard: never offer over an unfinished negotiation.
      scheduleRecovery(contact, 500, function () {
        restartPeer(contact, reason);
      });
      return;
    }
    meta.recovering = true;
    meta.restarts += 1;
    meta.phase = "relay";
    setStatus("call-status", "Reconnecting with @" + contact + "…");
    scheduleRecovery(contact, Relay.restartDelayMs(meta.restarts - 1, reason),
      function () {
        try { pc.setConfiguration({ iceServers: iceServers }); } catch (e) {}
        meta.makingOffer = true;
        pc.createOffer({ iceRestart: true }).then(function (offer) {
          return pc.setLocalDescription(offer).then(function () {
            var signal = { kind: "offer", callKind: meta.kind,
              sdp: offer.sdp, restart: true };
            if (meta.group) signal.members = meta.group;
            return sendEnvelope({
              id: newId(), type: meta.kind + "-call", from: myUsername(),
              to: contact, signal: signal,
            });
          });
        }).catch(function () {}).then(function () {
          meta.makingOffer = false;
          meta.recovering = false;
          // Still unhealthy at 15s total: rebuild, do not loop.
          var elapsed = meta.unhealthySince
            ? Date.now() - meta.unhealthySince : 0;
          scheduleRecovery(contact,
            Relay.REBUILD_AFTER_MS - elapsed, function () {
              armRecovery(contact);
            });
        });
      });
  }

  // Last resort after 15s unhealthy: throw the peer away and
  // build a fresh one with TURN allowed from the start.
  function rebuildPeer(contact) {
    var meta = peerMeta[contact];
    if (!meta || meta.rebuilding) return;
    if (!meta.isOfferer) {
      meta.rebuilding = true;
      sendEnvelope({
        id: newId(), type: meta.kind + "-call", from: myUsername(),
        to: contact,
        signal: { kind: "rebuild-request", callKind: meta.kind },
      });
      scheduleRecovery(contact, 5000, function () {
        meta.rebuilding = false;
        setStatus("call-status", "Connection with @" + contact +
          " could not connect on this network. Try again.", "warning");
      });
      return;
    }
    var kind = meta.kind;
    var group = meta.group;
    meta.rebuilding = true;
    setStatus("call-status", "Reconnecting with @" + contact + "…");
    try { peers[contact].close(); } catch (e) {}
    delete peers[contact];
    clearPeerMeta(contact);
    pendingIce[contact] = [];
    var pc = ensurePeer(contact, kind, { fullIce: true });
    peerMeta[contact].isOfferer = true;
    peerMeta[contact].group = group;
    peerMeta[contact].phase = "relay";
    startMedia(kind).then(function (stream) {
      attachLocalTracks(pc, stream);
      peerMeta[contact].makingOffer = true;
      return pc.createOffer().then(function (offer) {
        return pc.setLocalDescription(offer).then(function () {
          var signal = { kind: "offer", callKind: kind,
            sdp: offer.sdp, rebuild: true };
          if (group) signal.members = group;
          return sendEnvelope({
            id: newId(), type: kind + "-call", from: myUsername(),
            to: contact, signal: signal,
          });
        });
      });
    }).catch(function () {}).then(function () {
      if (peerMeta[contact]) peerMeta[contact].makingOffer = false;
    });
  }

  function ensurePeer(contact, kind, options) {
    if (peers[contact]) return peers[contact];
    options = options || {};
    // Direct first: STUN only. TURN joins only on ICE restart
    // after the direct path fails, so relay data is spent rarely.
    // A rebuilt peer starts with the full list.
    var startServers = options.fullIce || !Relay
      ? iceServers : Relay.directServers(iceServers);
    var pc = new RTCPeerConnection({ iceServers: startServers });
    peers[contact] = pc;
    peerMeta[contact] = { kind: kind, group: null, isOfferer: false,
      phase: options.fullIce ? "relay" : "direct", restarts: 0,
      stats: null, relayed: false, makingOffer: false,
      ignoreOffer: false, recovering: false, rebuilding: false,
      unhealthySince: Date.now(), lastAdaptAt: 0, audioOnly: false,
      polite: Relay ? Relay.isPolite(myUsername(), contact) : false };
    // 10s backstop through the one recovery controller.
    if (Relay && Relay.hasTurn(iceServers)) armRecovery(contact);
    pc.onicecandidate = function (event) {
      if (event.candidate && serverUrl) {
        sendEnvelope({
          id: newId(), type: kind + "-call", from: myUsername(), to: contact,
          signal: { kind: "ice", callKind: kind, candidate: event.candidate.toJSON() },
        });
      }
    };
    pc.ontrack = function (event) {
      tileVideo(contact).srcObject = event.streams[0];
      setStatus("call-status", "Connected with @" + contact + ".");
    };
    pc.onconnectionstatechange = function () { armRecovery(contact); };
    pc.oniceconnectionstatechange = function () { armRecovery(contact); };
    return pc;
  }

  function attachLocalTracks(pc, stream) {
    stream.getTracks().forEach(function (track) {
      var already = pc.getSenders().some(function (sender) {
        return sender.track === track;
      });
      var sender = already ? null : pc.addTrack(track, stream);
      if (sender && sender.getParameters && sender.setParameters) {
        // Relay budget: cap send bitrate so free TURN lasts longer.
        // Video up to 600 kbps, audio up to 32 kbps, lower on weak
        // networks (relay helper), then adapted live from stats.
        try {
          var params = sender.getParameters();
          if (!params.encodings || !params.encodings.length) {
            params.encodings = [{}];
          }
          var start = Relay
            ? Relay.initialBitrates(navigator.connection)
            : { video: 600000, audio: 32000 };
          params.encodings[0].maxBitrate =
            track.kind === "video" ? start.video : start.audio;
          sender.setParameters(params).catch(function () {});
        } catch (error) { /* older browser: constraints still cap */ }
      }
    });
  }

  function startMedia(kind) {
    if (localStream && localStream.active &&
        (kind !== "video" || localStream.getVideoTracks().length)) {
      return Promise.resolve(localStream);
    }
    return navigator.mediaDevices
      .getUserMedia({
        audio: true,
        video: kind === "video" ? {
          width: { ideal: 640, max: 854 },
          height: { ideal: 480, max: 480 },
          frameRate: { ideal: 24, max: 30 },
        } : false,
      })
      .catch(function (error) {
        if (error.name === "NotAllowedError") {
          throw new Error("Microphone/camera permission is off. Allow it in your phone settings, then call again.");
        }
        if (error.name === "NotFoundError") {
          throw new Error("No microphone or camera was found on this phone.");
        }
        if (error.name === "NotReadableError") {
          throw new Error("Your microphone or camera is busy in another app.");
        }
        throw error;
      })
      .then(function (stream) {
        localStream = stream;
        var local = document.getElementById("local-video");
        local.srcObject = stream;
        if (kind === "video") local.classList.add("live");
        return stream;
      });
  }

  function setCallActive(active) {
    var ec=document.getElementById("end-call"); ec.disabled = !active; ec.hidden = !active;
  }

  function connected() {
    return serverUrl && socket && socket.readyState === WebSocket.OPEN;
  }

  function offerTo(contact, kind, group) {
    return startMedia(kind).then(function (stream) {
      var pc = ensurePeer(contact, kind);
      var meta = peerMeta[contact];
      if (meta) {
        meta.isOfferer = true;
        meta.group = group || null;
      }
      attachLocalTracks(pc, stream);
      if (Relay && !Relay.canOffer(pc.signalingState, meta.makingOffer)) {
        return { json: { ok: true } };
      }
      meta.makingOffer = true;
      return pc.createOffer().then(function (offer) {
        return pc.setLocalDescription(offer).then(function () {
          var signal = { kind: "offer", callKind: kind, sdp: offer.sdp };
          if (group) signal.members = group;
          return sendEnvelope({
            id: newId(), type: kind + "-call", from: myUsername(), to: contact,
            signal: signal,
          });
        });
      }).then(function (result) {
        meta.makingOffer = false;
        return result;
      }, function (error) {
        meta.makingOffer = false;
        throw error;
      });
    });
  }

  function startCall(kind) {
    var contact = normalize(document.getElementById("contact").value);
    if (!validateUsername(contact).ok) {
      setStatus("call-status", "Enter a valid contact username first.");
      return;
    }
    if (contact === myUsername()) {
      setStatus("call-status", "That is your own username.", "warning");
      return;
    }
    if (!connected()) {
      setStatus("call-status", "One moment, connecting. Try again.");
      return;
    }
    setCallActive(true);
    recordCall(contact, kind, "outgoing");
    setStatus("call-status", "Calling @" + contact + "… waiting for them to answer.");
    refreshIceServers()
      .then(function () { return offerTo(contact, kind, null); })
      .then(function (result) {
        if (!result.json.ok) {
          setStatus("call-status", "User unavailable");
        }
      })
      .catch(function (error) {
        setStatus("call-status", "Call failed to start: " + error.message);
      });
  }

  function parseGroupMembers() {
    var seen = {};
    return document.getElementById("group-members").value
      .split(/[\s,]+/)
      .map(normalize)
      .filter(function (name) {
        if (!name || seen[name] || name === myUsername()) return false;
        seen[name] = true;
        return validateUsername(name).ok;
      })
      .slice(0, 7);
  }

  function startGroupCall(kind) {
    var members = parseGroupMembers();
    if (members.length < 2) {
      setStatus("call-status",
        "Add at least two usernames for a group call, separated by commas.");
      return;
    }
    if (!connected()) {
      setStatus("call-status", "One moment, connecting. Try again.");
      return;
    }
    setCallActive(true);
    recordCall(members.join(", "), kind, "outgoing", true, members);
    var group = [myUsername()].concat(members);
    setStatus("call-status", "Group " + kind + " call with " +
      members.map(function (m) { return "@" + m; }).join(", ") + "…");
    refreshIceServers()
      .then(function () {
        return Promise.all(members.map(function (member) {
          return offerTo(member, kind, group).catch(function () { return null; });
        }));
      })
      .then(function (results) {
        var offline = members.filter(function (member, i) {
          return !results[i] || !results[i].json.ok;
        });
        if (offline.length) {
          setStatus("call-status", "Group call started. User unavailable: " +
            offline.map(function (m) { return "@" + m; }).join(", ") + ".");
        }
      })
      .catch(function (error) {
        setStatus("call-status", "Group call failed to start: " + error.message);
      });
  }

  function handleCallSignal(envelope) {
    var signal = envelope.signal || {};
    var kind = signal.callKind || (envelope.type === "video-call" ? "video" : "audio");
    if (signal.kind === "end") {
      // Caller hung up. Before we answered = missed call (the
      // history row already says Missed); after = call ended.
      var pending = pendingIncoming[envelope.from];
      var wasMissed = !!(pending && !pending.answered);
      if (pending) {
        clearTimeout(pending.timer);
        delete pendingIncoming[envelope.from];
      }
      if (peers[envelope.from]) {
        try { peers[envelope.from].close(); } catch (e) {}
        delete peers[envelope.from];
        clearPeerMeta(envelope.from);
      }
      if (!Object.keys(peers).length) {
        setCallActive(false);
        if (localStream) {
          localStream.getTracks().forEach(function (track) { track.stop(); });
          localStream = null;
        }
      }
      setStatus("call-status", wasMissed
        ? "Missed " + kind + " call from @" + envelope.from + "."
        : "Call ended.");
      return;
    }
    if (signal.kind === "restart-request" && peers[envelope.from]) {
      var rmeta = peerMeta[envelope.from];
      if (rmeta) rmeta.recovering = false;
      restartPeer(envelope.from, "failed");
      return;
    }
    if (signal.kind === "rebuild-request" && peers[envelope.from]) {
      var bmeta = peerMeta[envelope.from];
      if (bmeta) { bmeta.rebuilding = false; bmeta.recovering = false; }
      rebuildPeer(envelope.from);
      return;
    }
    if (signal.kind === "offer") {
      var existing = peers[envelope.from];
      var emeta = peerMeta[envelope.from];
      // Polite/impolite glare guard: on collision the polite
      // side rolls back and accepts, the impolite side ignores.
      var collision = existing && Relay &&
        Relay.offerCollision(existing.signalingState,
          emeta && emeta.makingOffer);
      if (collision && emeta && !Relay.shouldAcceptOffer(
          emeta.polite, existing.signalingState, emeta.makingOffer)) {
        emeta.ignoreOffer = true;
        return;
      }
      var isRestart = !!signal.restart && !!existing;
      var isRebuild = !!signal.rebuild;
      var group = Array.isArray(signal.members)
        ? signal.members.map(normalize).filter(function (name) {
            return validateUsername(name).ok;
          })
        : null;
      setCallActive(true);
      if (!isRestart && !isRebuild) {
        // Recorded as Missed first; upgraded to Incoming only
        // when the answer is actually sent. Permission denied,
        // no device, caller hangup or 30s timeout stays Missed.
        // A group call records once, not once per member offer.
        var groupAlready = group && Object.keys(pendingIncoming).some(
          function (name) { return pendingIncoming[name].group; });
        if (!groupAlready) {
          var entry = recordCall(envelope.from, kind, "missed", !!group, group);
          pendingIncoming[envelope.from] = {
            id: entry.id, kind: kind, group: !!group, answered: false,
            timer: setTimeout(function () {
              var waiting = pendingIncoming[envelope.from];
              if (!waiting || waiting.answered) return;
              delete pendingIncoming[envelope.from];
              sendEnvelope({
                id: newId(), type: kind + "-call", from: myUsername(),
                to: envelope.from, signal: { kind: "end", callKind: kind },
              }).catch(function () {});
              if (peers[envelope.from]) {
                try { peers[envelope.from].close(); } catch (e) {}
                delete peers[envelope.from];
                clearPeerMeta(envelope.from);
              }
              if (!Object.keys(peers).length) setCallActive(false);
              setStatus("call-status",
                "Missed " + kind + " call from @" + envelope.from + ".");
            }, 30000),
          };
        }
      }
      setStatus("call-status", isRestart || isRebuild
        ? "Reconnecting with @" + envelope.from + "…"
        : group
        ? "Group " + kind + " call from @" + envelope.from + " (" +
          group.length + " people). Joining…"
          : "Incoming " + kind + " call from @" + envelope.from + ". Answering…");
      startMedia(kind)
        .then(function (stream) {
          if (isRebuild && peers[envelope.from]) {
            try { peers[envelope.from].close(); } catch (e) {}
            delete peers[envelope.from];
            clearPeerMeta(envelope.from);
            pendingIce[envelope.from] = [];
          }
          var pc = ensurePeer(envelope.from, kind,
            { fullIce: isRestart || isRebuild });
          var meta = peerMeta[envelope.from];
          if (meta) meta.ignoreOffer = false;
          if (isRestart || isRebuild) {
            // Offerer fell back to relay: answer with TURN allowed.
            try { pc.setConfiguration({ iceServers: iceServers }); }
            catch (e) {}
            if (meta) meta.phase = "relay";
          }
          attachLocalTracks(pc, stream);
          var rollback = collision && pc.signalingState !== "stable"
            ? pc.setLocalDescription({ type: "rollback" }).catch(function () {})
            : Promise.resolve();
          return rollback
            .then(function () {
              return pc.setRemoteDescription({ type: "offer", sdp: signal.sdp });
            })
            .then(function () { flushIce(envelope.from); })
            .then(function () { return pc.createAnswer(); })
            .then(function (answer) {
              return pc.setLocalDescription(answer).then(function () {
                return sendEnvelope({
                  id: newId(), type: envelope.type, from: myUsername(), to: envelope.from,
                  signal: { kind: "answer", callKind: kind, sdp: answer.sdp },
                }).then(function (result) {
                  markIncomingAnswered(envelope.from);
                  return result;
                });
              });
            });
        })
        .then(function () {
          if (!group || isRestart || isRebuild) return;
          // Connect directly to every other member. Only the
          // smaller username offers, so a pair never offers twice.
          group.filter(function (member) {
            return member !== myUsername() && member !== envelope.from &&
              member > myUsername() && !peers[member];
          }).forEach(function (member) {
            offerTo(member, kind, group).catch(function () {});
          });
        })
        .catch(function (error) {
          // Could not answer (permission/device): stays Missed.
          var waiting = pendingIncoming[envelope.from];
          if (waiting && !waiting.answered) {
            clearTimeout(waiting.timer);
            delete pendingIncoming[envelope.from];
          }
          setStatus("call-status", "Could not answer the call: " + error.message);
        });
    } else if (signal.kind === "answer" && peers[envelope.from]) {
      var pc2 = peers[envelope.from];
      // Stable-only guard: an answer is only applied to our
      // own outstanding offer, never over a settled state.
      if (pc2.signalingState !== "have-local-offer") return;
      pc2.setRemoteDescription({ type: "answer", sdp: signal.sdp })
        .then(function () { flushIce(envelope.from); })
        .catch(function () {});
    } else if (signal.kind === "ice" && signal.candidate) {
      var imeta = peerMeta[envelope.from];
      if (imeta && imeta.ignoreOffer) return;
      addIce(envelope.from, signal.candidate);
    }
  }

  var AUDIT_KEY = "simple96_audit";
  function recordAudit(action, username) {
    try {
      var log = JSON.parse(localStorage.getItem(AUDIT_KEY) || "[]");
      if (!Array.isArray(log)) log = [];
      log.push({ action: action, username: username || "", at: Date.now() });
      localStorage.setItem(AUDIT_KEY, JSON.stringify(log.slice(-50)));
    } catch (error) {}
  }

  // Sign out: end the live session on this phone. Closes the relay
  // connection, every call peer and the microphone/camera stream,
  // clears in-memory keys/caches and the stored connection address,
  // and records an audit entry. The username, device key and
  // messages stay on this
  // device (identity and customer data, not a session) so the same
  // person can connect again. Idempotent: signing out while signed
  // out is an ok no-op.
  function signOut() {
    // Stop wake-up notifications for this device first (signed
    // unregister, then unsubscribe here), but never let a slow
    // network hold sign-out hostage.
    var unregister = unregisterPushNotifications(true)
      .catch(function () {});
    var timeout = new Promise(function (resolve) {
      setTimeout(resolve, 2000);
    });
    Promise.race([unregister, timeout]).then(finishSignOut);
  }
  function finishSignOut() {
    var username = myUsername();
    if (socket) {
      socket.onmessage = null;
      socket.onerror = null;
      socket.onclose = null;
      try { socket.close(); } catch (error) {}
      socket = null;
    }
    Object.keys(peers).forEach(function (name) {
      try { peers[name].close(); } catch (error) {}
    });
    peers = {};
    clearAllPeerMeta();
    pendingIce = {};
    publicKeyCache = {};
    seenEnvelopeIds = {};
    keypairPromise = null;
    if (localStream) {
      localStream.getTracks().forEach(function (track) { track.stop(); });
      localStream = null;
    }
    var local = document.getElementById("local-video");
    if (local) { local.srcObject = null; local.classList.remove("live"); }
    document.getElementById("call-grid").replaceChildren();
    setCallActive(false);
    serverUrl = "";
    try { localStorage.removeItem(SERVER_KEY); } catch (error) {}
    try { localStorage.removeItem(SESSION_KEY); } catch (error) {}
    try { localStorage.setItem("simple96_signed_out", "1"); } catch (error) {}
    recordAudit("signout", username);
    // After logout the welcome page opens the Log in tab clean,
    // never Sign up with old fields/warnings (Sultan 2026-12-26).
    try { localStorage.setItem("simple96_welcome_tab", "login"); }
    catch (error) {}
    setStatus("server-status",
      "Signed out.");
    setStatus("call-status", "Signed out.");
    location.replace("index.html#login");
  }
  // Sign out asks fingerprint first (Sultan 2026-12-26). Cancel or
  // no fingerprint = stay signed in, clear red warning, nothing torn
  // down. Only a confirmed fingerprint runs signOut().
  function signOutWithFingerprint() {
    var button = document.getElementById("sign-out");
    button.disabled = true;
    setStatus("server-status",
      "Confirm with your fingerprint to sign out…");
    window.Simple96Fingerprint.ask().then(function () {
      signOut();
    }).catch(function () {
      button.disabled = false;
      setStatus("server-status",
        "Fingerprint cancelled. You are still signed in.", "warning");
    });
  }
  document.getElementById("sign-out")
    .addEventListener("click", signOutWithFingerprint);

  document.getElementById("connect").addEventListener("click", function () {
    var username = myUsername();
    if (!validateUsername(username).ok) {
      setStatus("server-status", "Choose and check your username first.");
      return;
    }
    serverUrl = document.getElementById("server").value.trim().replace(/\/+$/, "");
    if (!serverUrl) {
      setStatus("server-status", "Could not connect. Try again.");
      return;
    }
    localStorage.setItem(SERVER_KEY, serverUrl);
    document.getElementById("connect").textContent = "Connecting…";
    setStatus("server-status", "Connecting…");
    // Request budget: already registered on this phone = connect
    // the one live connection only, no register/discover repeats.
    var alreadyRegistered = false;
    try {
      alreadyRegistered =
        localStorage.getItem("simple96_registered") === username;
    } catch (error) {}
    if (alreadyRegistered) {
      var ts0 = Date.now();
      signPayload(eventsPayload(username, ts0)).then(function (signature) {
        socket = new WebSocket(serverUrl.replace(/^http/, "ws") +
          "/events?username=" + encodeURIComponent(username) +
          "&ts=" + ts0 + "&sig=" + encodeURIComponent(signature));
        wireSocket(username);
      }).catch(function () {
        setStatus("server-status", "Could not connect. Try again.");
      });
      return;
    }
    Promise.all([deviceKeypair(), signupDiscover()]).then(function (ready) {
      var pair = ready[0];
      var discover = ready[1];
      return signPayload(registerPayload(username)).then(function (signature) {
        return postJson("/register", {
          username: username, deviceKeyId: deviceId(),
          name: document.getElementById("signup-name").value.trim() || displayName(),
          publicKey: pair.publicJwk,           signature: signature,
        });
      }).then(function (result) {
        saveDiscoverSeparate(username, discover);
        return result;
      });
    }).then(function (result) {
      if (socket) socket.close();
      var timestamp = Date.now();
      return signPayload(eventsPayload(username, timestamp)).then(function (signature) {
        var wsUrl = serverUrl.replace(/^http/, "ws") +
          "/events?username=" + encodeURIComponent(username) +
          "&ts=" + timestamp + "&sig=" + encodeURIComponent(signature);
        socket = new WebSocket(wsUrl);
        return result;
      });
    }).then(function (result) {
      try { localStorage.setItem("simple96_registered", username); }
      catch (error) {}
      wireSocket(username);
      if (result.status === 409) {
        setStatus("server-status", "Username @" + username + " is already registered. If it is yours on this phone, the connection will confirm it; if not, choose another name.");
      }
    }).catch(function (error) {
      document.getElementById("connect").textContent = "Connect";
      serverUrl = "";
      setStatus("server-status", error && /Gmail|Phone/.test(error.message)
        ? error.message
        : "Could not connect. Check your internet and try again.");
    });
  });

  function wireSocket(username) {
      socket.onmessage = function (event) {
        var envelope = JSON.parse(event.data);
        if (envelope.type === "send-result") {
          var waiter = sendWaiters[envelope.id];
          if (waiter) { delete sendWaiters[envelope.id]; waiter(envelope); }
          return;
        }
        if (envelope.id) {
          if (seenEnvelopeIds[envelope.id]) return;
          seenEnvelopeIds[envelope.id] = true;
        }
        if (envelope.from && isBlocked(envelope.from)) return;
        if (envelope.type === "connected") {
          syncBlocks();
          refreshPushSubscription();
          mintSession(username);
          document.getElementById("connect").textContent = "Connected";
          { const el = document.getElementById("server-status");
            const dot = document.createElement("span"); dot.className = "dot on";
            el.replaceChildren(dot, document.createTextNode(
              "Connected as @" + username + ". Messages stay on your phone.")); }
        } else if (envelope.type === "text") {
          if (envelope.body && envelope.body.e2e === 1) {
            lookupPublicKey(envelope.from).then(function (publicKey) {
              if (!publicKey) throw new Error("protection unavailable");
              return decryptText(publicKey, envelope.body, envelope.from);
            }).then(function (plain) {
              saveMessage({ from: envelope.from, body: plain, incoming: true });
            }).catch(function () {
              saveMessage({ from: envelope.from, body: "(encrypted message could not be opened on this phone)", incoming: true });
            });
          } else {
            saveMessage({ from: envelope.from, body: envelope.body, incoming: true });
          }
        } else if (envelope.type === "location") {
          var openLocation = function (place) {
            if (isValidLocation(place)) {
              saveMessage({ from: envelope.from, kind: "location",
                lat: place.lat, lng: place.lng, incoming: true });
            }
          };
          if (envelope.body && envelope.body.e2e === 1) {
            lookupPublicKey(envelope.from).then(function (publicKey) {
              if (!publicKey) throw new Error("protection unavailable");
              return decryptText(publicKey, envelope.body, envelope.from);
            }).then(function (plain) {
              openLocation(JSON.parse(plain));
            }).catch(function () {
              saveMessage({ from: envelope.from,
                body: "(location could not be opened on this phone)",
                incoming: true });
            });
          } else {
            openLocation(envelope.body);
          }
        } else if (envelope.type === "audio-call" || envelope.type === "video-call") {
          handleCallSignal(envelope);
        }
      };
      socket.onerror = function () {
        setStatus("server-status", "Connection lost. Messages stay on this phone.");
      };
      socket.onclose = function () {
        document.getElementById("connect").textContent = "Connect";
        if (serverUrl) {
          setStatus("server-status", "Disconnected.");
        }
      };
  }

  document.getElementById("check-name").addEventListener("click", function () {
    var check = validateUsername(document.getElementById("username").value);
    if (!check.ok) { setStatus("name-status", check.reason); return; }
    var mine = myUsername() === check.username;
    var base = (document.getElementById("server").value.trim() ||
      "https://simple-96-signaling.sultanramzanrana.workers.dev").replace(/\/+$/, "");
    setStatus("name-status", "Checking @" + check.username + "…");
    fetch(base + "/lookup?username=" + encodeURIComponent(check.username))
      .then(function (response) { return response.json(); })
      .then(function (json) {
        if (json && json.ok && !mine) {
          setStatus("name-status",
            "@" + check.username + " is already taken. Try another username.");
          return;
        }
        localStorage.setItem(NAME_KEY, check.username);
        setStatus("name-status", "@" + check.username +
          "");
      })
      .catch(function () {
        // Offline check must not block signup: save locally and let
        // Connect confirm the reservation.
        localStorage.setItem(NAME_KEY, check.username);
        setStatus("name-status", "@" + check.username +
          "");
      });
  });

  document.getElementById("share-name").addEventListener("click", function () {
    var username = myUsername();
    if (!validateUsername(username).ok) {
      setStatus("name-status", "Choose your username first.");
      return;
    }
    var link = location.origin + location.pathname + "?contact=" + encodeURIComponent(username);
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(link).then(function () {
        setStatus("name-status", "Your username link is copied. Share it with anyone who should reach you.");
      }).catch(function () { setStatus("name-status", link); });
    } else {
      setStatus("name-status", link);
    }
  });


  document.getElementById("end-call").addEventListener("click", function () {
    Object.keys(peers).forEach(function (name) {
      var meta = peerMeta[name];
      var waiting = pendingIncoming[name];
      if (waiting && !waiting.answered) {
        // Ending an unanswered incoming call = declined, not missed.
        updateCallDirection(waiting.id, "declined");
        clearTimeout(waiting.timer);
      }
      var pc = peers[name];
      var answered = pc && (pc.connectionState === "connected" ||
        pc.iceConnectionState === "connected" ||
        pc.iceConnectionState === "completed");
      var endSignal = { kind: "end",
        callKind: meta ? meta.kind : "audio" };
      // Outgoing call ended before any answer = missed for them,
      // so their phone can show a missed-call notification.
      // Declining an incoming call is not missed.
      if (!waiting && !answered) endSignal.missed = true;
      sendEnvelope({
        id: newId(), type: (meta ? meta.kind : "audio") + "-call",
        from: myUsername(), to: name,
        signal: endSignal,
      }).catch(function () {});
      peers[name].close();
    });
    pendingIncoming = {};
    peers = {};
    clearAllPeerMeta();
    pendingIce = {};
    document.getElementById("call-grid").replaceChildren();
    if (localStream) {
      localStream.getTracks().forEach(function (track) { track.stop(); });
      localStream = null;
    }
    var local = document.getElementById("local-video");
    local.srcObject = null;
    local.classList.remove("live");
    setCallActive(false);
    setStatus("call-status", "Call ended.");
  });

  // Send stays quiet until there is a real message to send.
  function syncSendButton() {
    document.getElementById("send").disabled =
      !document.getElementById("message").value.trim();
  }
  document.getElementById("message").addEventListener("input", syncSendButton);
  syncSendButton();
  document.getElementById("message").addEventListener("keydown", function (event) {
    if (event.key === "Enter" && !document.getElementById("send").disabled) {
      document.getElementById("send").click();
    }
  });

  document.getElementById("group-audio-call").addEventListener("click", function () { startGroupCall("audio"); });
  document.getElementById("group-video-call").addEventListener("click", function () { startGroupCall("video"); });
  document.getElementById("audio-call").addEventListener("click", function () { startCall("audio"); });
  document.getElementById("video-call").addEventListener("click", function () { startCall("video"); });

  function isValidLocation(body) {
    return Boolean(body) &&
      typeof body.lat === "number" && isFinite(body.lat) &&
      body.lat >= -90 && body.lat <= 90 &&
      typeof body.lng === "number" && isFinite(body.lng) &&
      body.lng >= -180 && body.lng <= 180;
  }

  // Send current location: only on this tap, one time, never live
  // tracking. Encrypted like text when the contact key is known.
  document.getElementById("send-location").addEventListener("click", function () {
    var contact = normalize(document.getElementById("contact").value);
    if (!validateUsername(contact).ok) {
      setStatus("call-status", "Enter a valid contact username first.");
      return;
    }
    if (!navigator.geolocation) {
      setStatus("call-status", "Location is not available on this phone.");
      return;
    }
    setStatus("call-status", "Getting your current location…");
    navigator.geolocation.getCurrentPosition(function (position) {
      var place = {
        lat: position.coords.latitude,
        lng: position.coords.longitude,
        accuracy: position.coords.accuracy,
        at: Date.now(),
      };
      if (!isValidLocation(place)) {
        setStatus("call-status", "Location was not valid. Nothing was sent.");
        return;
      }
      if (!connected()) {
        saveMessage({ to: contact, kind: "location", lat: place.lat,
          lng: place.lng, delivered: false });
        setStatus("call-status",
          "Saved on this phone. Connect, then send your location again.");
        return;
      }
      lookupPublicKey(contact).then(function (publicKey) {
        if (!publicKey) return place;
        return encryptText(publicKey, JSON.stringify(place), contact);
      }).then(function (wireBody) {
        return sendEnvelope({ id: newId(), type: "location",
          from: myUsername(), to: contact, body: wireBody });
      }).then(function (result) {
        var delivered = Boolean(result.json.ok);
        saveMessage({ to: contact, kind: "location", lat: place.lat,
          lng: place.lng, delivered: delivered });
        setStatus("call-status", delivered
          ? "Current location sent to @" + contact + "."
          : "User unavailable");
      }).catch(function () {
        setStatus("call-status", "Location could not be sent. Nothing was stored.");
      });
    }, function (error) {
      setStatus("call-status", error && error.code === 1
        ? "Location permission is off. Allow it in your phone settings to send your location."
        : "Location is not available right now. Nothing was sent.");
    }, { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 });
  });

  // In-app modal: the browser confirm/alert box shows the website
  // link, so Simple 96 always asks in its own card instead.
  var modalResolve = null;
  var modalReturnFocus = null;
  function closeAppModal(answer) {
    var modal = document.getElementById("app-modal");
    if (modal) modal.hidden = true;
    var resolve = modalResolve;
    modalResolve = null;
    if (modalReturnFocus && modalReturnFocus.focus) modalReturnFocus.focus();
    modalReturnFocus = null;
    if (resolve) resolve(Boolean(answer));
  }
  function askInApp(message, confirmLabel) {
    var modal = document.getElementById("app-modal");
    if (!modal) return Promise.resolve(false);
    if (modalResolve) closeAppModal(false);
    document.getElementById("app-modal-message").textContent = message;
    document.getElementById("app-modal-confirm").textContent = confirmLabel || "Confirm";
    modalReturnFocus = document.activeElement;
    modal.hidden = false;
    document.getElementById("app-modal-cancel").focus();
    return new Promise(function (resolve) { modalResolve = resolve; });
  }
  document.getElementById("app-modal-cancel").addEventListener("click", function () {
    closeAppModal(false);
  });
  document.getElementById("app-modal-confirm").addEventListener("click", function () {
    closeAppModal(true);
  });
  document.getElementById("app-modal").addEventListener("click", function (event) {
    if (event.target === this) closeAppModal(false);
  });
  document.addEventListener("keydown", function (event) {
    var modal = document.getElementById("app-modal");
    if (event.key === "Escape" && modal && !modal.hidden) closeAppModal(false);
  });

  document.getElementById("block-contact").addEventListener("click", function () {
    var contact = normalize(document.getElementById("contact").value);
    if (!validateUsername(contact).ok) {
      setStatus("call-status", "Enter a valid contact username first.");
      return;
    }
    var blocked = !isBlocked(contact);
    var question = blocked
      ? "Block @" + contact + " on Simple 96?"
      : "Unblock @" + contact + " on Simple 96?";
    askInApp(question, blocked ? "Block" : "Unblock").then(function (yes) {
      if (!yes) return;
      setBlocked(contact, blocked);
      refreshPresence();
      postBlock(contact, blocked).then(function () {
        setStatus("call-status", blocked
          ? "@" + contact + " blocked on Simple 96."
          : "@" + contact + " unblocked on Simple 96.");
      }).catch(function () {
        setBlocked(contact, !blocked);
        refreshPresence();
        setStatus("call-status",
          "Could not save. Check your internet and try again.", "warning");
      });
    });
  });

  document.getElementById("send").addEventListener("click", function () {
    var contact = normalize(document.getElementById("contact").value);
    var body = document.getElementById("message").value.trim();
    if (!validateUsername(contact).ok) {
      setStatus("call-status", "Enter a valid contact username first.");
      return;
    }
    if (!body) { setStatus("call-status", "Write a text message first."); return; }
    document.getElementById("message").value = "";
    syncSendButton();
    if (!serverUrl || !socket || socket.readyState !== WebSocket.OPEN) {
      saveMessage({ to: contact, body: body, delivered: false });
      setStatus("call-status", "Saved on this phone. Connect to send it.");
      return;
    }
    lookupPublicKey(contact).then(function (publicKey) {
      if (!publicKey) return body;
      return encryptText(publicKey, body, contact);
    }).then(function (wireBody) {
      return sendEnvelope({ id: newId(), type: "text", from: myUsername(), to: contact, body: wireBody });
    })
      .then(function (result) {
        if (result.json.ok) {
          saveMessage({ to: contact, body: body, delivered: true });
          setStatus("call-status", "Delivered to @" + contact + ".");
        } else {
          saveMessage({ to: contact, body: body, delivered: false });
          setStatus("call-status", "User unavailable");
        }
      })
      .catch(function () {
        saveMessage({ to: contact, body: body, delivered: false });
        setStatus("call-status", "No connection. The message waits on this phone.");
      });
  });

  var foundUsername = "";
  function showFound(username, online) {
    foundUsername = username;
    setStatus("find-status", "@" + username + " is on Simple 96" +
      (online ? " and online now." : "."));
    document.getElementById("find-actions").hidden = false;
    document.getElementById("contact").value = username;
  }
  function showNotFound(text) {
    foundUsername = "";
    document.getElementById("find-actions").hidden = true;
    setStatus("find-status", text);
  }
  function findBase() {
    return (document.getElementById("server").value.trim() ||
      "https://simple-96-signaling.sultanramzanrana.workers.dev").replace(/\/+$/, "");
  }
  function searchByUsername(name) {
    if (!validateUsername(name).ok) {
      showNotFound("Enter a valid username, phone number or Gmail first.");
      return;
    }
    setStatus("find-status", "Looking for @" + name + "…");
    fetch(findBase() + "/lookup?username=" + encodeURIComponent(name))
      .then(function (response) { return response.json(); })
      .then(function (json) {
        if (json && json.ok) showFound(name, json.online);
        else showNotFound("@" + name + " is not on Simple 96 yet.");
      })
      .catch(function () {
        showNotFound("Could not check. Check your internet and try again.");
      });
  }
  function findByContact(kind, raw) {
    if (kind === "phone" && !isValidPhone(raw)) {
      showNotFound("Enter the saved number with country code, like +92 300 1234567.");
      return;
    }
    if (kind === "email" && !isValidEmail(raw)) {
      showNotFound("Enter a Gmail address, like friend@gmail.com.");
      return;
    }
    setStatus("find-status", "Checking…");
    // Only the scrambled code leaves this phone, never the number.
    discoverHash(kind, raw).then(function (hash) {
      return fetch(findBase() + "/discover", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind: kind, hash: hash }),
      }).then(function (response) { return response.json(); });
    }).then(function (json) {
      if (json && json.ok && json.username) showFound(json.username, json.online);
      else showNotFound("Not on Simple 96, or not sharing this contact.");
    }).catch(function () {
      showNotFound("Could not check. Check your internet and try again.");
    });
  }
  function runGlobalSearch() {
    var raw = document.getElementById("global-search").value.trim();
    if (!raw) return;
    showView("contacts");
    if (raw.indexOf("@") !== -1 && raw.indexOf(".") !== -1) findByContact("email", raw);
    else if (/^\+?[\d\s\-()]+$/.test(raw) && raw.replace(/\D/g, "").length >= 7) findByContact("phone", raw);
    else searchByUsername(normalize(raw.replace(/^@/, "")));
  }
  document.getElementById("global-search").addEventListener("keydown", function (event) {
    if (event.key === "Enter") runGlobalSearch();
  });
  document.getElementById("find-message").addEventListener("click", function () {
    if (!foundUsername) return;
    openChat(foundUsername);
    setStatus("call-status", "Write to @" + foundUsername + " below.");
  });
  document.getElementById("find-audio").addEventListener("click", function () {
    if (!foundUsername) return;
    openChat(foundUsername);
    startCall("audio");
  });
  document.getElementById("find-video").addEventListener("click", function () {
    if (!foundUsername) return;
    openChat(foundUsername);
    startCall("video");
  });
  // 96 layer is mandatory before profile save (Sultan
  // 2026-12-26): ignition must be "on", fail-closed, nothing
  // changes if 96 cannot confirm this phone.
  function require96() {
    return protect96().then(function (result) {
      if (!result || !result.ok || result.ignition !== "on") {
        throw Object.assign(new Error("96 could not confirm"),
          { name: "Require96Error" });
      }
      return result;
    });
  }
  // Sealed recovery parts (2-of-3): custodian part belongs to
  // the customer in his own Gmail Drive; distribution part is
  // sealed ready on this phone, sent: false, because the 96
  // Distribution share endpoint is not live yet. Never fake sent.
  function gfMul(a, b) {
    var result = 0;
    while (b) {
      if (b & 1) result ^= a;
      a = ((a << 1) ^ ((a & 0x80) ? 0x1b : 0)) & 0xff;
      b >>= 1;
    }
    return result;
  }
  function shamirSplit(secret) {
    var coeff = crypto.getRandomValues(new Uint8Array(secret.length));
    return [1, 2, 3].map(function (pos) {
      var share = new Uint8Array(secret.length + 1);
      share[0] = pos;
      for (var i = 0; i < secret.length; i++) {
        share[i + 1] = secret[i] ^ gfMul(coeff[i], pos);
      }
      return share;
    });
  }
  function sealShare(holder, share) {
    var saved = JSON.parse(localStorage.getItem(KEYPAIR_KEY) || "null");
    if (!saved || !saved.privateKey || !saved.privateKey.d) {
      return Promise.reject(new Error("phone protection unavailable"));
    }
    return crypto.subtle.importKey("raw",
      base64UrlToBytes(saved.privateKey.d), "HKDF", false,
      ["deriveKey"]).then(function (base) {
      return crypto.subtle.deriveKey(
        { name: "HKDF", hash: "SHA-256",
          salt: new TextEncoder().encode("simple96-share-seal"),
          info: new TextEncoder().encode(holder) },
        base, { name: "AES-GCM", length: 256 }, false, ["encrypt"]);
    }).then(function (key) {
      var iv = crypto.getRandomValues(new Uint8Array(12));
      return crypto.subtle.encrypt({ name: "AES-GCM", iv: iv }, key,
        share).then(function (cipher) {
        return { holder: holder, position: share[0],
          sealed: bytesToBase64Url(cipher),
          iv: bytesToBase64Url(iv), sent: false };
      });
    });
  }
  function uploadCustodianShare(sealed) {
    var token = "";
    try { token = sessionStorage.getItem("simple96_gmail_token") || ""; }
    catch (error) {}
    if (!token) return Promise.resolve(false);
    var body = JSON.stringify({ holder: "custodian",
      position: sealed.position, sealed: sealed.sealed, iv: sealed.iv });
    var listUrl = "https://www.googleapis.com/drive/v3/files" +
      "?spaces=appDataFolder&q=name%3D%27" +
      "simple96-custodian-share.json%27&fields=files(id)";
    return fetch(listUrl, { headers: { Authorization: "Bearer " + token } })
      .then(function (r) { return r.json(); })
      .then(function (data) {
        var existing = data && data.files && data.files[0];
        var boundary = "simple96custodian";
        var payload = "--" + boundary + "\r\nContent-Type: " +
          "application/json; charset=UTF-8\r\n\r\n" +
          JSON.stringify(existing ? {} :
            { name: "simple96-custodian-share.json",
              parents: ["appDataFolder"] }) +
          "\r\n--" + boundary + "\r\nContent-Type: " +
          "application/json\r\n\r\n" + body +
          "\r\n--" + boundary + "--";
        var url = existing
          ? "https://www.googleapis.com/upload/drive/v3/files/" +
            existing.id + "?uploadType=multipart"
          : "https://www.googleapis.com/upload/drive/v3/files" +
            "?uploadType=multipart";
        return fetch(url, { method: existing ? "PATCH" : "POST",
          headers: { Authorization: "Bearer " + token,
            "Content-Type": "multipart/related; boundary=" + boundary },
          body: payload });
      }).then(function (r) { return !!(r && r.ok); })
      .catch(function () { return false; });
  }
  // After a Gmail change: custodian sealed part goes to the new
  // Gmail Drive, distribution sealed part is updated ready on
  // this phone (sent: false, endpoint missing, honest).
  function updateSealedParts(username) {
    var record = null;
    try {
      record = JSON.parse(localStorage.getItem(SHARES_KEY) || "null");
    } catch (error) {}
    var ready = record && record.pending
      ? Promise.resolve(record)
      : (function () {
          var secret = crypto.getRandomValues(new Uint8Array(32));
          var shares = shamirSplit(secret);
          secret.fill(0);
          return Promise.all([
            sealShare("distribution", shares[1]),
            sealShare("custodian", shares[2]),
          ]).then(function (sealed) {
            return { username: username, threshold: 2, total: 3,
              device: { holder: "device", position: 1,
                share: bytesToBase64Url(shares[0]) },
              pending: sealed,
              createdAt: new Date().toISOString() };
          });
        })();
    return ready.then(function (rec) {
      rec.username = username;
      rec.distribution = { sent: false,
        blocker: "96 Distribution share endpoint not live yet",
        updatedAt: new Date().toISOString() };
      var custodian = rec.pending.filter(function (part) {
        return part.holder === "custodian";
      })[0];
      return uploadCustodianShare(custodian).then(function (inDrive) {
        custodian.inDrive = inDrive;
        custodian.sent = false;
        rec.status = inDrive
          ? "Sealed recovery part updated in your Gmail Drive."
          : "Sealed recovery part ready for your Gmail Drive.";
        try {
          localStorage.setItem(SHARES_KEY, JSON.stringify(rec));
        } catch (error) {}
        return rec.status;
      });
    }).catch(function () {
      return "Sealed recovery part ready for your Gmail Drive.";
    });
  }
  // Edit profile (Sultan 2026-12-26): name, username, phone and
  // Gmail can change; registered device stays read-only. Gmail
  // change needs Connect Gmail, save needs fingerprint, and the
  // change is written to the account database, not only here.
  var editConnectedGmail = "";
  function loadGoogleScript() {
    if (window.google && google.accounts) return Promise.resolve();
    return new Promise(function (resolve, reject) {
      var script = document.createElement("script");
      script.src = "https://accounts.google.com/gsi/client";
      script.async = true;
      script.onload = resolve;
      script.onerror = reject;
      document.head.appendChild(script);
    });
  }
  document.getElementById("edit-connect-gmail")
    .addEventListener("click", function () {
      // Change Gmail button is always visible in Profile (Sultan
      // 2026-12-27): enter edit mode first so Save (fingerprint +
      // 96) is ready after Connect Gmail.
      if (!document.getElementById("profile-edit").hidden) {
        document.getElementById("profile-edit").click();
      }
      setStatus("edit-username-status", "Opening Google…");
      loadGoogleScript().then(function () {
        var client = google.accounts.oauth2.initTokenClient({
          client_id:
            "382526795992-ddk7920ogs59lnk2anum26u3aljpqfso.apps.googleusercontent.com",
          scope: "email https://www.googleapis.com/auth/drive.appdata",
          callback: function (response) {
            if (!response || !response.access_token) {
              setStatus("edit-username-status",
                "Gmail was not connected. Try again.", "warning");
              return;
            }
            try {
              sessionStorage.setItem("simple96_gmail_token",
                response.access_token);
            } catch (error) {}
            fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
              headers: { Authorization: "Bearer " + response.access_token },
            }).then(function (r) { return r.json(); })
              .then(function (info) {
                var email = String(info && info.email || "").trim().toLowerCase();
                if (!email) throw new Error("no email");
                editConnectedGmail = email;
                document.getElementById("edit-gmail-name").textContent =
                  "✓ " + email;
                setStatus("edit-username-status", "Gmail connected.", "success");
              }).catch(function () {
                setStatus("edit-username-status",
                  "Gmail connected, but the address could not be read. Try again.",
                  "warning");
              });
          },
          error_callback: function () {
            setStatus("edit-username-status",
              "Gmail was not connected. Try again.", "warning");
          },
        });
        client.requestAccessToken();
      }).catch(function () {
        setStatus("edit-username-status",
          "Google could not load. Check internet.", "warning");
      });
    });
  document.getElementById("profile-edit")
    .addEventListener("click", function () {
      document.getElementById("edit-name").value = displayName();
      document.getElementById("edit-username").value = myUsername();
      var phone = "";
      try { phone = localStorage.getItem(PHONE_KEY) || ""; } catch (e) {}
      document.getElementById("edit-phone").value = phone;
      editConnectedGmail = "";
      document.getElementById("edit-gmail-name").textContent = "";
      ["edit-name", "edit-username", "edit-phone"].forEach(function (id) {
        document.getElementById(id).readOnly = false;
      });
      document.getElementById("profile-edit-actions").hidden = false;
      document.getElementById("profile-edit").hidden = true;
    });
  document.getElementById("profile-edit-cancel")
    .addEventListener("click", function () {
      ["edit-name", "edit-username", "edit-phone"].forEach(function (id) {
        document.getElementById(id).readOnly = true;
      });
      document.getElementById("profile-edit-actions").hidden = true;
      document.getElementById("profile-edit").hidden = false;
      setStatus("edit-username-status", "");
      paintProfile();
    });
  var editNameTimer = null;
  document.getElementById("edit-username")
    .addEventListener("input", function () {
      var wanted = normalize(this.value.replace(/^@/, ""));
      clearTimeout(editNameTimer);
      if (!wanted || wanted === myUsername()) {
        setStatus("edit-username-status", "");
        return;
      }
      if (!validateUsername(wanted).ok) {
        setStatus("edit-username-status",
          "Use 3 to 20 letters, numbers, dots or underscores.", "warning");
        return;
      }
      editNameTimer = setTimeout(function () {
        fetch(findBase() + "/lookup?username=" + encodeURIComponent(wanted))
          .then(function (r) { return r.json(); })
          .then(function (json) {
            if (normalize(document.getElementById("edit-username")
                .value.replace(/^@/, "")) !== wanted) return;
            if (json && json.ok) {
              setStatus("edit-username-status",
                "@" + wanted + " is already taken.", "warning");
            } else {
              setStatus("edit-username-status",
                "@" + wanted + " is available.", "success");
            }
          }).catch(function () {});
      }, 450);
    });
  document.getElementById("profile-save")
    .addEventListener("click", function () {
      var username = myUsername();
      var name = document.getElementById("edit-name").value.trim();
      var newUsername = normalize(document.getElementById("edit-username")
        .value.replace(/^@/, ""));
      var phone = document.getElementById("edit-phone").value.trim();
      if (!name) {
        setStatus("edit-username-status", "Name is required.", "warning");
        return;
      }
      if (!validateUsername(newUsername).ok) {
        setStatus("edit-username-status", "Username is not valid.", "warning");
        return;
      }
      if (phone && !isValidPhone(phone)) {
        setStatus("edit-username-status",
          "Enter your phone with country code, like +971 50 1234567.",
          "warning");
        return;
      }
      var savedPhone = "";
      var savedGmail = "";
      try {
        savedPhone = localStorage.getItem(PHONE_KEY) || "";
        savedGmail = localStorage.getItem(GMAIL_KEY) || "";
      } catch (error) {}
      var phoneChanged = phone && normalizePhone(phone) !==
        normalizePhone(savedPhone);
      var gmailChanged = editConnectedGmail &&
        editConnectedGmail !== savedGmail;
      if (!phone && !savedPhone) {
        setStatus("edit-username-status", "Phone number is required.", "warning");
        return;
      }
      if (!editConnectedGmail && !savedGmail) {
        setStatus("edit-username-status",
          "Connect Gmail first, then save.", "warning");
        return;
      }
      // Fingerprint confirms the change before anything is saved.
      setStatus("edit-username-status", "Confirm with fingerprint…");
      window.Simple96Fingerprint.ask().then(function () {
        setStatus("edit-username-status", "Confirming with 96…");
        return require96();
      }).then(function () {
        return Promise.all([
          phoneChanged ? discoverHash("phone", phone) : Promise.resolve(null),
          gmailChanged ? discoverHash("email", editConnectedGmail)
            : Promise.resolve(null),
        ]);
      }).then(function (hashes) {
        var payload = JSON.stringify(["simple96", "profile-update",
          username, newUsername, name, hashes[0], hashes[1]]);
        return signPayload(payload).then(function (signature) {
          serverUrl = findBase();
          return postJson("/profile/update", { username: username,
            newUsername: newUsername, name: name,
            phoneHash: hashes[0], emailHash: hashes[1],
            signature: signature });
        });
      }).then(function (result) {
        if (!result.json.ok) {
          setStatus("edit-username-status",
            result.json.reason || "Could not save. Try again.", "warning");
          return;
        }
        try {
          localStorage.setItem(NAME_KEY, result.json.username);
          localStorage.setItem(DISPLAY_KEY, result.json.name);
          if (phone) localStorage.setItem(PHONE_KEY, phone);
          if (editConnectedGmail) {
            localStorage.setItem(GMAIL_KEY, editConnectedGmail);
          }
        } catch (error) {}
        ["edit-name", "edit-username", "edit-phone"].forEach(function (id) {
          document.getElementById(id).readOnly = true;
        });
          document.getElementById("profile-edit-actions").hidden = true;
        document.getElementById("profile-edit").hidden = false;
        paintProfile();
        var done = function (extra) {
          setStatus("edit-username-status",
            "Profile saved." + (extra ? " " + extra : ""), "success");
        };
        // Every save replaces everywhere (Sultan 2026-12-27):
        // database above, Gmail custodian sealed part replaced
        // in Drive, Distribution sealed part updated ready.
        updateSealedParts(result.json.username).then(done);
        if (result.json.username !== username) {
          // Username changed in the database: reload so chats and
          // connection use the new username everywhere.
          setTimeout(function () {
            location.hash = "settings";
            location.reload();
          }, gmailChanged ? 3000 : 600);
        }
      }).catch(function (error) {
        setStatus("edit-username-status",
          error && error.name === "NotAllowedError"
            ? "Fingerprint cancelled. Nothing was changed."
            : error && error.name === "Require96Error"
              ? "96 could not confirm this phone. Nothing was changed."
              : "Could not save. Try again.", "warning");
      });
    });
  // Privacy: just ON/OFF, no message box (Sultan 2026-12-27);
  // phone/Gmail come from this phone, only scrambled codes leave.
  var privacyToggle = document.getElementById("privacy-toggle");
  try { privacyToggle.checked = localStorage.getItem("simple96_privacy_on") !== "0"; } catch (e) { privacyToggle.checked = true; }
  privacyToggle.addEventListener("change", function () {
    var on = privacyToggle.checked;
    var username = myUsername();
    function fail() { privacyToggle.checked = !on; }
    if (!validateUsername(username).ok) { fail(); return; }
    privacyToggle.disabled = true;
    var work;
    if (on) {
      var email = ""; var phone = "";
      try { email = localStorage.getItem(GMAIL_KEY) || ""; } catch (e) {}
      try { phone = localStorage.getItem(PHONE_KEY) || ""; } catch (e) {}
      if (!email && !phone) {
        privacyToggle.disabled = false;
        fail();
        return;
      }
      work = Promise.all([
        email ? discoverHash("email", email) : Promise.resolve(null),
        phone ? discoverHash("phone", phone) : Promise.resolve(null),
      ]).then(function (hashes) {
        var payload = JSON.stringify(["simple96", "discover-toggle", username,
          true, hashes[0], hashes[1]]);
        return signPayload(payload).then(function (signature) {
          serverUrl = findBase();
          return postJson("/discover/toggle", {
            username: username, enabled: true,
            emailHash: hashes[0], phoneHash: hashes[1], signature: signature,
          });
        });
      });
    } else {
      work = signPayload(JSON.stringify(["simple96", "discover-remove", username]))
        .then(function (signature) {
          serverUrl = findBase();
          return postJson("/discover/remove",
            { username: username, signature: signature });
        });
    }
    work.then(function (result) {
      if (!result.json.ok) throw new Error("refused");
      try { localStorage.setItem("simple96_privacy_on", on ? "1" : "0"); } catch (e) {}
    }).catch(function () {
      fail();
    }).then(function () { privacyToggle.disabled = false; });
  });

  // Notifications ON/OFF, same switch style as Privacy. Permission
  // is asked only when the person turns this switch on, never on
  // load. A push carries only type/from/callKind, never message or
  // location content; it just wakes this phone.
  var NOTIF_KEY = "simple96_notifications_on";
  var pushRefreshPromise = null;
  var pushRefreshDone = false;
  function pushSupported() {
    return "serviceWorker" in navigator && "PushManager" in window &&
      "Notification" in window;
  }
  function notificationsWanted() {
    try { return localStorage.getItem(NOTIF_KEY) !== "0"; }
    catch (error) { return true; }
  }
  function paintNotificationsToggle(message) {
    var toggle = document.getElementById("notifications-toggle");
    if (!toggle) return;
    var on = pushSupported() &&
      Notification.permission === "granted" && notificationsWanted();
    // While turning on, keep the switch as tapped; repainting it
    // off here made the button look broken on phones.
    if (!message) toggle.checked = on;
    var summary = document.getElementById("notifications-summary");
    if (!summary) return;
    if (message) summary.textContent = message;
    else if (!pushSupported()) summary.textContent = "Not supported in this browser";
    else if (Notification.permission === "denied") summary.textContent = "Blocked. Allow notifications in browser settings";
    else summary.textContent = on ? "On. Message and call alerts" : "Off. Tap to turn on";
  }
  function urlBase64ToUint8Array(value) {
    var text = String(value).replace(/-/g, "+").replace(/_/g, "/");
    var padded = text + "=".repeat((4 - (text.length % 4)) % 4);
    var binary = atob(padded);
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }
  // Canonical signed payload; must match pushPayload in the core.
  function pushPayload(action, username, subscription) {
    var endpoint = subscription && subscription.endpoint
      ? subscription.endpoint : null;
    var keys = subscription && subscription.keys ? subscription.keys : {};
    return JSON.stringify([
      "simple96",
      action === "unregister" ? "push-unregister" : "push-register",
      normalize(username),
      endpoint ? "web" : null,
      endpoint,
      endpoint && keys.p256dh ? keys.p256dh : null,
      endpoint && keys.auth ? keys.auth : null,
    ]);
  }
  function pushBase() {
    return (serverUrl || findBase()).replace(/\/+$/, "");
  }
  function postPush(path, payload) {
    return fetch(pushBase() + path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    }).then(function (response) {
      return response.json().then(function (json) {
        return { status: response.status, json: json };
      });
    });
  }
  function registerPushSubscription(subscription) {
    var username = myUsername();
    var json = subscription.toJSON ? subscription.toJSON() : subscription;
    return signPayload(pushPayload("register", username, json))
      .then(function (signature) {
        return postPush("/push/register", {
          username: username, subscription: json, signature: signature,
        });
      })
      .then(function (result) {
        if (!result.json || !result.json.ok) {
          throw new Error("notifications refused");
        }
        try { localStorage.setItem("simple96_push_registered_at", String(Date.now())); } catch (error) {}
        return subscription;
      });
  }
  function ensurePushSubscription(requestPermission) {
    var username = myUsername();
    if (!pushSupported() || !validateUsername(username).ok) {
      return Promise.reject(new Error("notifications unavailable"));
    }
    var permission = Notification.permission === "granted"
      ? Promise.resolve("granted")
      : requestPermission
        ? Notification.requestPermission()
        : Promise.resolve(Notification.permission);
    return permission.then(function (result) {
      if (result !== "granted") {
        throw new Error("notifications not allowed");
      }
      return fetch(pushBase() + "/push/config")
        .then(function (response) { return response.json(); });
    }).then(function (config) {
      if (!config || !config.webPush || !config.vapidPublicKey) {
        throw new Error("notifications unavailable");
      }
      var applicationServerKey = urlBase64ToUint8Array(config.vapidPublicKey);
      return navigator.serviceWorker.register("sw.js", {
        scope: "./", updateViaCache: "none",
      }).then(function (registration) {
        // Subscribe only once the worker is active; subscribing to a
        // still-installing worker can fail silently on some phones.
        if (registration.active) return registration;
        return Promise.race([
          navigator.serviceWorker.ready,
          new Promise(function (resolve) {
            setTimeout(function () { resolve(registration); }, 5000);
          }),
        ]);
      }).then(function (registration) {
        return registration.pushManager.getSubscription()
          .then(function (existing) {
            if (existing) {
              var current = existing.options &&
                existing.options.applicationServerKey
                ? new Uint8Array(existing.options.applicationServerKey)
                : null;
              var sameKey = current &&
                current.length === applicationServerKey.length &&
                current.every(function (byte, i) {
                  return byte === applicationServerKey[i];
                });
              if (sameKey) return existing;
              return existing.unsubscribe().then(function () { return null; });
            }
            return null;
          })
          .then(function (existing) {
            return existing || registration.pushManager.subscribe({
              userVisibleOnly: true,
              applicationServerKey: applicationServerKey,
            });
          });
      });
    }).then(registerPushSubscription)
      .then(function (subscription) {
        try { localStorage.setItem(NOTIF_KEY, "1"); } catch (error) {}
        paintNotificationsToggle();
        return subscription;
      });
  }
  // On load: if permission is already granted and the switch was
  // not turned off, refresh the subscription with the server.
  // No permission is ever requested here.
  function refreshPushSubscription() {
    paintNotificationsToggle();
    if (!pushSupported() || Notification.permission !== "granted" ||
        !notificationsWanted() ||
        !validateUsername(myUsername()).ok || pushRefreshDone) {
      return Promise.resolve(null);
    }
    if (pushRefreshPromise) {
      // A load-time refresh may race first registration; retry
      // once it settles (the connected handler calls this again).
      return pushRefreshPromise.then(function () {
        return refreshPushSubscription();
      });
    }
    try {
      var regAt = Number(localStorage.getItem("simple96_push_registered_at") || 0);
      if (Date.now() - regAt < 604800000) {
        pushRefreshDone = true; return Promise.resolve(null);
      }
    } catch (error) {}
    pushRefreshPromise = ensurePushSubscription(false)
      .then(function (subscription) {
        pushRefreshDone = true;
        return subscription;
      })
      .catch(function () { return null; })
      .then(function (subscription) {
        pushRefreshPromise = null;
        paintNotificationsToggle();
        return subscription;
      });
    return pushRefreshPromise;
  }
  function unregisterPushNotifications(unsubscribeBrowser) {
    try { localStorage.removeItem("simple96_push_registered_at"); } catch (error) {}
    var username = myUsername();
    if (!pushSupported() || !validateUsername(username).ok) {
      return Promise.resolve();
    }
    return navigator.serviceWorker.getRegistration("./")
      .then(function (registration) {
        if (!registration) return null;
        return registration.pushManager.getSubscription();
      })
      .then(function (subscription) {
        if (!subscription) return null;
        var json = subscription.toJSON ? subscription.toJSON() : subscription;
        return signPayload(pushPayload("unregister", username, json))
          .then(function (signature) {
            return postPush("/push/unregister", {
              username: username, subscription: json, signature: signature,
            });
          })
          .catch(function () {})
          .then(function () {
            if (unsubscribeBrowser) return subscription.unsubscribe();
            return null;
          });
      })
      .catch(function () {});
  }
  var privacyRow = document.querySelector(".privacy-row");
  if (privacyRow && privacyToggle) {
    privacyRow.addEventListener("click", function (event) {
      if (event.target.closest(".switch") || privacyToggle.disabled) return;
      privacyToggle.checked = !privacyToggle.checked;
      privacyToggle.dispatchEvent(new Event("change", { bubbles: true }));
    });
  }
  var notificationsToggle = document.getElementById("notifications-toggle");
  paintNotificationsToggle();
  notificationsToggle.addEventListener("change", function () {
    var on = notificationsToggle.checked;
    notificationsToggle.disabled = true;
    var work;
    var message = "";
    if (on) {
      paintNotificationsToggle("Turning on...");
      work = ensurePushSubscription(true).then(function () {
        pushRefreshDone = true;
      }).catch(function (error) {
        notificationsToggle.checked = false;
        // Never fail silently: say exactly why it stayed off.
        if (!pushSupported()) message = "Not supported in this browser";
        else if (Notification.permission === "denied") message = "Blocked. Allow notifications in browser settings";
        else if (error && /not allowed/.test(error.message || "")) message = "Not allowed. Tap again and allow notifications";
        else if (error && /refused/.test(error.message || "")) message = "Server refused notifications. Sign in again, then tap";
        else if (error && /unavailable/.test(error.message || "")) message = "Notifications unavailable. Sign in first";
        else message = "Could not turn on. Check connection and tap again";
      });
    } else {
      try { localStorage.setItem(NOTIF_KEY, "0"); } catch (error) {}
      pushRefreshDone = false;
      work = unregisterPushNotifications(true);
    }
    work.then(function () {
      notificationsToggle.disabled = false;
      paintNotificationsToggle(message);
    });
  });
  // Whole row is the button, not only the small switch.
  var notificationsRow = document.querySelector(".notifications-row");
  if (notificationsRow) {
    notificationsRow.addEventListener("click", function (event) {
      if (event.target.closest(".switch") || notificationsToggle.disabled) return;
      notificationsToggle.checked = !notificationsToggle.checked;
      notificationsToggle.dispatchEvent(new Event("change", { bubbles: true }));
    });
  }

  var contactParam = new URLSearchParams(location.search).get("contact");
  if (contactParam && validateUsername(contactParam).ok) {
    document.getElementById("contact").value = normalize(contactParam);
  }

  // App structure: Chats, Calls, Contacts, Settings views with a
  // bottom navigation bar. Chat and call history live only in this
  // device's storage; the server stores nothing.
  var CALLS_KEY = "simple96_calls";
  var UNREAD_KEY = "simple96_unread";
  var FAVORITES_KEY = "simple96_favorites";
  var chatFilter = "all";
  var CALL_FILTER_KEY = "simple96_call_filter";
  var CALL_FILTERS = ["all", "audio", "video", "group"];
  function validCallFilter(filter) {
    return CALL_FILTERS.indexOf(filter) !== -1 ? filter : "all";
  }
  function callFilterFromHash() {
    var match = String(location.hash || "")
      .match(/^#calls(?:[/-](all|audio|video|group))?$/);
    // Plain #calls carries no category: fall back to the saved one.
    return match && match[1] ? validCallFilter(match[1]) : null;
  }
  function restoreCallFilter() {
    var fromHash = callFilterFromHash();
    if (fromHash) return fromHash;
    try { return validCallFilter(localStorage.getItem(CALL_FILTER_KEY)); }
    catch (error) { return "all"; }
  }
  // Refresh keeps the exact Calls category (Sultan 2026-12-27):
  // hash #calls/audio wins, then the saved device choice.
  var callFilter = restoreCallFilter();
  var VIEW_KEY = "simple96_view";
  var NAV_STATE_KEY = "simple96_nav_state";
  var VIEWS = ["chats", "chat", "calls", "contacts", "settings", "info"];
  var INFO_PAGES = ["support", "privacy", "terms"];
  var currentView = "chats";
  var currentInfoPage = "support";
  function loadJson(key, fallback) {
    try { return JSON.parse(localStorage.getItem(key) || "null") || fallback; }
    catch (error) { return fallback; }
  }
  function normalizeCall(call) {
    call = call || {};
    var legacyKind = String(call.kind || "");
    var type = call.type === "video" || legacyKind.indexOf("video") !== -1
      ? "video" : "audio";
    var members = Array.isArray(call.members)
      ? call.members.map(normalize).filter(function (name) {
          return validateUsername(name).ok;
        })
      : [];
    return {
      id: String(call.id || ""),
      who: String(call.who || ""),
      type: type,
      kind: type,
      group: call.group === true || legacyKind.indexOf("group") !== -1,
      members: members,
      direction: ["incoming", "missed", "declined"].indexOf(call.direction) !== -1
        ? call.direction : "outgoing",
      at: Number(call.at) || Date.now(),
    };
  }
  function recordCall(who, kind, direction, group, members) {
    var calls = loadJson(CALLS_KEY, []);
    var entry = normalizeCall({
      id: newId(), who: who, type: kind, direction: direction,
      group: !!group, members: members || [], at: Date.now(),
    });
    calls.unshift(entry);
    try { localStorage.setItem(CALLS_KEY, JSON.stringify(calls.slice(0, 50))); }
    catch (error) {}
    renderCalls();
    return entry;
  }
  function updateCallDirection(id, direction) {
    if (!id) return;
    var calls = loadJson(CALLS_KEY, []).map(normalizeCall);
    var changed = false;
    calls.forEach(function (call) {
      if (call.id === id && call.direction !== direction) {
        call.direction = direction;
        changed = true;
      }
    });
    if (!changed) return;
    try { localStorage.setItem(CALLS_KEY, JSON.stringify(calls.slice(0, 50))); }
    catch (error) {}
    renderCalls();
  }
  function markIncomingAnswered(contact) {
    var waiting = pendingIncoming[contact];
    if (!waiting || waiting.answered) return;
    waiting.answered = true;
    clearTimeout(waiting.timer);
    delete pendingIncoming[contact];
    updateCallDirection(waiting.id, "incoming");
  }
  function callIcon(kind) {
    var svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", "22"); svg.setAttribute("height", "22");
    svg.setAttribute("fill", "none"); svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2"); svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round"); svg.setAttribute("aria-hidden", "true");
    var shapes = kind === "video"
      ? [["path", { d: "m22 8-6 4 6 4V8Z" }],
         ["rect", { x: "2", y: "6", width: "14", height: "12", rx: "2" }]]
      : [["path", { d: "M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z" }]];
    shapes.forEach(function (shape) {
      var el = document.createElementNS("http://www.w3.org/2000/svg", shape[0]);
      Object.keys(shape[1]).forEach(function (key) { el.setAttribute(key, shape[1][key]); });
      svg.appendChild(el);
    });
    return svg;
  }
  function callPerson(name, kind) {
    if (normalize(name) === myUsername()) {
      setStatus("calls-status", "That is your own username.", "warning");
      return;
    }
    document.getElementById("contact").value = name;
    openChat(name);
    startCall(kind);
  }
  function friendlyEmpty(title, line, actionLabel, action) {
    var box = document.createElement("div");
    box.className = "empty-friendly";
    var mark = document.createElement("span");
    mark.className = "empty-mark"; mark.textContent = "96";
    mark.setAttribute("aria-hidden", "true");
    var head = document.createElement("strong"); head.textContent = title;
    var text = document.createElement("span"); text.textContent = line;
    box.append(mark, head, text);
    if (actionLabel && action) {
      var button = document.createElement("button");
      button.type = "button"; button.className = "chat-empty-action";
      button.textContent = actionLabel;
      button.addEventListener("click", action);
      box.appendChild(button);
    }
    return box;
  }
  function renderCalls() {
    var sections = {
      audio: document.getElementById("audio-call-list"),
      video: document.getElementById("video-call-list"),
      group: document.getElementById("group-call-list"),
    };
    if (!sections.audio || !sections.video || !sections.group) return;
    var grouped = { audio: [], video: [], group: [] };
    loadJson(CALLS_KEY, []).map(normalizeCall)
      .sort(function (a, b) { return b.at - a.at; })
      .forEach(function (call) {
        // Own name stays visible: it is part of the platform
        // (Sultan 2026-12-27). Tapping it warns, never calls self.
        grouped[call.group ? "group" : call.type].push(call);
      });
    var totalCalls = grouped.audio.length + grouped.video.length + grouped.group.length;
    document.querySelectorAll("[data-call-section]").forEach(function (section) {
      var name = section.getAttribute("data-call-section");
      // All view: empty sections stay hidden (no big empty cards).
      // One small "No calls yet" shows only when history is fully empty.
      section.hidden = callFilter === "all"
        ? (totalCalls ? !grouped[name].length : name !== "audio")
        : callFilter !== name;
    });
    var emptyText = {
      audio: callFilter === "audio" ? "No calls yet"
        : totalCalls ? "No audio calls yet" : "No calls yet",
      video: callFilter === "video" ? "No calls yet" : "No video calls yet",
      group: "No group calls yet",
    };
    Object.keys(sections).forEach(function (sectionName) {
      var box = sections[sectionName];
      var calls = grouped[sectionName];
      box.replaceChildren();
      if (!calls.length) {
        var empty = document.createElement("p");
        empty.className = "call-history-empty";
        empty.textContent = emptyText[sectionName];
        box.appendChild(empty);
        return;
      }
      calls.forEach(function (call) {
        var row = document.createElement("div");
        row.className = "chat-row";
        row.setAttribute("role", "listitem");
        var avatar = document.createElement("div");
        avatar.className = "avatar";
        avatar.textContent = call.group ? "96" :
          String(call.who || "?").charAt(0);
        var main = document.createElement("div");
        main.className = "chat-row-main";
        var name = document.createElement("div");
        name.className = "chat-row-name";
        var people = call.members.slice();
        var recallPeople = people.filter(function (member) {
          return member !== myUsername();
        });
        name.textContent = call.group
          ? (people.length ? people.map(function (member) {
              return "@" + member;
            }).join(", ") : "@" + call.who)
          : "@" + call.who;
        var preview = document.createElement("div");
        preview.className = "chat-row-preview call-row-preview";
        var at = new Date(call.at);
        var today = new Date();
        var when = at.toDateString() === today.toDateString()
          ? at.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
          : at.toLocaleDateString([], { month: "short", day: "numeric" }) +
            " · " + at.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
        // History shows the audio/video sign, then direction and
        // the full time (never truncated, Sultan 2026-12-27).
        var typeIcon = document.createElement("span");
        typeIcon.className = "call-type-icon";
        typeIcon.setAttribute("aria-hidden", "true");
        typeIcon.appendChild(callIcon(call.type));
        var direction = call.direction === "incoming" ? "Incoming"
          : call.direction === "missed" ? "Missed"
          : call.direction === "declined" ? "Declined" : "Outgoing";
        if (call.direction === "missed") preview.classList.add("missed");
        preview.append(typeIcon, document.createTextNode(direction + " · " + when));
        preview.setAttribute("aria-label",
          direction + (call.group ? " group " : " ") + call.type + " call, " + when);
        main.append(name, preview);
        var actions = document.createElement("div");
        actions.className = "call-actions";
        (callFilter === "audio" ? ["audio"]
          : callFilter === "video" ? ["video"]
          : ["audio", "video"]).forEach(function (kind) {
          var button = document.createElement("button");
          button.type = "button";
          button.className = "icon-btn" + (kind === call.type ? " call-btn" : "");
          button.appendChild(callIcon(kind));
          button.setAttribute("aria-label",
            (call.group ? "Group " : "") + kind + " call " + name.textContent);
          button.addEventListener("click", function () {
            if (call.group) {
              var members = recallPeople.length >= 2 ? recallPeople :
                String(call.who).split(",").map(normalize).filter(function (member) {
                  return validateUsername(member).ok && member !== myUsername();
                });
              document.getElementById("group-members").value = members.join(", ");
              startGroupCall(kind);
            } else {
              callPerson(call.who, kind);
            }
          });
          actions.appendChild(button);
        });
        row.append(avatar, main, actions);
        box.appendChild(row);
      });
    });
  }
  function renderContacts() {
    var saved = "";
    try { saved = localStorage.getItem(NAME_KEY) || ""; } catch (error) {}
    paintProfile();
    var box = document.getElementById("contact-list");
    if (!box) return;
    var query = normalize(document.getElementById("global-search").value);
    var seen = {};
    loadMessages().forEach(function (item) {
      var who = item.incoming ? item.from : item.to;
      if (who) seen[who] = true;
    });
    loadJson(FAVORITES_KEY, []).forEach(function (name) { seen[name] = true; });
    var names = Object.keys(seen).sort().filter(function (name) {
      return !query || name.indexOf(query) !== -1;
    });
    box.replaceChildren();
    if (!names.length) {
      box.appendChild(query
        ? friendlyEmpty("No contacts match your search",
            "Try a username, phone number or Gmail above.")
        : friendlyEmpty("Add your first contact",
            "Search a username, phone number or Gmail above, then say hello.",
            "Invite to Simple 96", function () {
              document.getElementById("invite-share").click();
            }));
      return;
    }
    names.forEach(function (name) {
      var row = document.createElement("button");
      row.type = "button";
      row.className = "chat-row";
      row.setAttribute("role", "listitem");
      var avatar = document.createElement("span");
      avatar.className = "avatar";
      avatar.textContent = name.charAt(0).toUpperCase();
      var main = document.createElement("span");
      main.className = "chat-row-main";
      var title = document.createElement("span");
      title.className = "chat-row-name";
      title.textContent = "@" + name;
      var preview = document.createElement("span");
      preview.className = "chat-row-preview";
      preview.textContent = "Tap to message";
      main.append(title, preview);
      row.append(avatar, main);
      row.addEventListener("click", function () { openChat(name); });
      box.appendChild(row);
    });
  }
  function unreadCounts() { return loadJson(UNREAD_KEY, {}); }
  function setUnread(name, count) {
    var counts = unreadCounts();
    if (count > 0) counts[name] = count; else delete counts[name];
    try { localStorage.setItem(UNREAD_KEY, JSON.stringify(counts)); }
    catch (error) {}
    renderChatList();
  }
  function noteIncoming(name) {
    var open = normalize(document.getElementById("contact").value);
    if (currentView === "chat" && open === name) return;
    var counts = unreadCounts();
    setUnread(name, (counts[name] || 0) + 1);
  }
  function renderChatList() {
    var box = document.getElementById("chat-list");
    if (!box) return;
    var query = normalize(document.getElementById("global-search").value);
    var byContact = {};
    loadMessages().forEach(function (item) {
      var who = item.incoming ? item.from : item.to;
      if (!who) return;
      byContact[who] = item;
    });
    var names = Object.keys(byContact).sort(function (a, b) {
      return (byContact[b].at || 0) - (byContact[a].at || 0);
    }).filter(function (name) {
      var item = byContact[name];
      return !query || name.indexOf(query) !== -1 ||
        String(item.body || "").toLowerCase().indexOf(query) !== -1;
    });
    var counts = unreadCounts();
    var favorites = loadJson(FAVORITES_KEY, []);
    if (chatFilter === "unread") {
      names = names.filter(function (name) { return counts[name] > 0; });
    } else if (chatFilter === "favorites") {
      names = names.filter(function (name) {
        return favorites.indexOf(name) !== -1;
      });
    }
    var totalUnread = Object.values(counts).reduce(function (sum, n) {
      return sum + n;
    }, 0);
    var badge = document.getElementById("chats-badge");
    badge.hidden = totalUnread === 0;
    badge.textContent = String(totalUnread);
    var filterCount = document.getElementById("unread-filter-count");
    if (filterCount) {
      filterCount.hidden = totalUnread === 0;
      filterCount.textContent = String(totalUnread);
    }
    box.replaceChildren();
    if (!names.length) {
      if (query) {
        box.appendChild(friendlyEmpty("No chats match your search",
          "Try another name or word."));
      } else if (chatFilter === "unread") {
        box.appendChild(friendlyEmpty("All caught up",
          "No unread chats. Nice and quiet."));
      } else if (chatFilter === "favorites") {
        box.appendChild(friendlyEmpty("No favorites yet",
          "Tap the star on a chat to keep your closest people here."));
      } else {
        box.appendChild(friendlyEmpty("Your chats will live here",
          "Find a contact, then say hello. Messages stay on your phone.",
          "Find a contact", function () { showView("contacts"); }));
      }
      return;
    }
    names.forEach(function (name) {
      var item = byContact[name];
      var row = document.createElement("button");
      row.type = "button";
      row.className = "chat-row" + (counts[name] ? " unread" : "");
      row.setAttribute("role", "listitem");
      var avatar = document.createElement("div");
      avatar.className = "avatar";
      avatar.textContent = name.charAt(0).toUpperCase();
      var main = document.createElement("div");
      main.className = "chat-row-main";
      var title = document.createElement("div");
      title.className = "chat-row-name";
      title.textContent = "@" + name;
      var star = document.createElement("span");
      star.className = "favorite-star" +
        (favorites.indexOf(name) !== -1 ? " on" : "");
      star.textContent = favorites.indexOf(name) !== -1 ? "★" : "☆";
      star.setAttribute("role", "button");
      star.setAttribute("aria-label",
        (favorites.indexOf(name) !== -1 ? "Remove favorite " : "Favorite ") + name);
      star.addEventListener("click", function (event) {
        event.stopPropagation();
        var list = loadJson(FAVORITES_KEY, []);
        var at = list.indexOf(name);
        if (at === -1) list.push(name); else list.splice(at, 1);
        try { localStorage.setItem(FAVORITES_KEY, JSON.stringify(list)); }
        catch (error) {}
        renderChatList();
      });
      var preview = document.createElement("div");
      preview.className = "chat-row-preview";
      preview.textContent = item.kind === "location"
        ? "Current location"
        : (item.incoming ? "" : "You: ") + String(item.body || "");
      main.append(title, preview);
      var meta = document.createElement("div");
      meta.className = "chat-row-meta";
      meta.textContent = item.at ? new Date(item.at).toLocaleTimeString([],
        { hour: "numeric", minute: "2-digit" }) : "";
      if (counts[name]) {
        var count = document.createElement("span");
        count.className = "badge";
        count.textContent = String(counts[name]);
        meta.append(count);
      }
      row.append(avatar, main, star, meta);
      row.addEventListener("click", function () { openChat(name); });
      box.appendChild(row);
    });
  }
  function openChat(name) {
    document.getElementById("contact").value = name;
    updateChatHeader();
    setUnread(name, 0);
    showView("chat");
    document.getElementById("message").focus();
  }
  function updateChatHeader() {
    var name = normalize(document.getElementById("contact").value);
    document.getElementById("chat-title").textContent =
      name ? "@" + name : "Chat";
    document.getElementById("chat-avatar").textContent =
      name ? name.charAt(0) : "?";
    updateBlockButton();
    refreshPresence();
  }
  function validView(view) {
    return VIEWS.indexOf(view) !== -1 ? view : null;
  }
  function validInfoPage(page) {
    return INFO_PAGES.indexOf(page) !== -1 ? page : "support";
  }
  function savedNavState() {
    var state = {};
    try { state = JSON.parse(localStorage.getItem(NAV_STATE_KEY) || "{}") || {}; }
    catch (error) { state = {}; }
    if (!validView(state.view)) {
      try { state.view = localStorage.getItem(VIEW_KEY) || ""; }
      catch (error) { state.view = ""; }
    }
    return state;
  }
  function parseRoute(hash) {
    var parts = String(hash || "").replace(/^#/, "").split("/");
    var view = validView(parts[0]);
    if (!view) return null;
    return { view: view, detail: decodeURIComponent(parts[1] || "") };
  }
  function navState() {
    var contact = normalize(document.getElementById("contact").value);
    var saved = savedNavState();
    if (!validateUsername(contact).ok &&
        validateUsername(saved.contact || "").ok) {
      contact = normalize(saved.contact);
    }
    return {
      view: currentView,
      contact: validateUsername(contact).ok ? contact : "",
      infoPage: validInfoPage(currentInfoPage),
      callFilter: validCallFilter(callFilter),
      chatFilter: ["all", "unread", "favorites"].indexOf(chatFilter) !== -1
        ? chatFilter : "all",
    };
  }
  function routeForState(state) {
    if (state.view === "chat" && state.contact) {
      return "#chat/" + encodeURIComponent(state.contact);
    }
    if (state.view === "calls") return "#calls/" + state.callFilter;
    if (state.view === "info") return "#info/" + state.infoPage;
    return "#" + state.view;
  }
  function persistNavState() {
    var state = navState();
    try {
      localStorage.setItem(NAV_STATE_KEY, JSON.stringify(state));
      localStorage.setItem(VIEW_KEY, state.view);
      localStorage.setItem(CALL_FILTER_KEY, state.callFilter);
    } catch (error) {}
    document.documentElement.setAttribute("data-restore-view", state.view);
    return state;
  }
  function paintInfo(page) {
    currentInfoPage = validInfoPage(page);
    var titles = { support: "Support", privacy: "Privacy Policy",
      terms: "Terms & Conditions" };
    document.getElementById("info-title").textContent =
      titles[currentInfoPage];
    var source = document.getElementById("info-" + currentInfoPage);
    var body = document.getElementById("info-body");
    body.replaceChildren();
    if (source) {
      Array.prototype.forEach.call(source.childNodes, function (node) {
        body.appendChild(node.cloneNode(true));
      });
    }
  }
  function applyNavState(state) {
    if (!state) return null;
    var view = validView(state.view);
    if (!view) return null;
    callFilter = validCallFilter(state.callFilter || callFilter);
    if (["all", "unread", "favorites"].indexOf(state.chatFilter) !== -1) {
      chatFilter = state.chatFilter;
      document.querySelectorAll("[data-filter]").forEach(function (chip) {
        chip.setAttribute("aria-pressed",
          chip.getAttribute("data-filter") === chatFilter ? "true" : "false");
      });
    }
    var contact = normalize(state.contact || "");
    if (validateUsername(contact).ok) {
      document.getElementById("contact").value = contact;
    }
    if (view === "info") paintInfo(state.infoPage);
    return view;
  }
  function restoreState() {
    var saved = savedNavState();
    var state = {
      view: validView(saved.view) || "chats",
      contact: normalize(saved.contact || ""),
      infoPage: validInfoPage(saved.infoPage),
      callFilter: validCallFilter(saved.callFilter || callFilter),
      chatFilter: saved.chatFilter || "all",
    };
    var route = parseRoute(location.hash);
    if (route) {
      state.view = route.view;
      if (route.view === "chat" &&
          validateUsername(route.detail).ok) {
        state.contact = normalize(route.detail);
      }
      if (route.view === "calls" && route.detail) {
        state.callFilter = validCallFilter(route.detail);
      }
      if (route.view === "info" && route.detail) {
        state.infoPage = validInfoPage(route.detail);
      }
    }
    if (contactParam && validateUsername(contactParam).ok) {
      state.view = "chat";
      state.contact = normalize(contactParam);
    }
    // Exact restore: a saved conversation/info page never falls
    // back to Chats/Settings just because the hash was cleaned.
    if (state.view === "chat" &&
        !validateUsername(state.contact).ok) {
      var inputContact = normalize(document.getElementById("contact").value);
      if (validateUsername(inputContact).ok) state.contact = inputContact;
    }
    return state;
  }
  function showView(view, historyMode) {
    view = validView(view) || currentView || "chats";
    if (view === "chat") {
      var contact = normalize(document.getElementById("contact").value);
      var savedContact = normalize(savedNavState().contact || "");
      if (!validateUsername(contact).ok &&
          validateUsername(savedContact).ok) {
        document.getElementById("contact").value = savedContact;
      }
    }
    if (view === "info") paintInfo(currentInfoPage);
    var changed = view !== currentView;
    currentView = view;
    document.body.setAttribute("data-current-view", view);
    var fab = document.getElementById("new-chat-fab");
    if (fab) fab.hidden = view !== "chats";
    var callFab = document.getElementById("new-call-fab");
    if (callFab) callFab.hidden = view !== "calls";
    var dialerSheet = document.getElementById("dialer");
    if (dialerSheet) dialerSheet.hidden = true;
    var callOptions = document.getElementById("call-options");
    if (callOptions) callOptions.hidden = true;
    if (view === "settings" || view === "contacts") paintProfile();
    document.querySelectorAll(".view-section").forEach(function (section) {
      section.hidden = section.getAttribute("data-view") !== view;
    });
    document.querySelectorAll("[data-nav]").forEach(function (button) {
      if (button.getAttribute("data-nav") === view ||
          (view === "chat" && button.getAttribute("data-nav") === "chats") ||
          (view === "info" && button.getAttribute("data-nav") === "settings")) {
        button.setAttribute("aria-current", "page");
      } else {
        button.removeAttribute("aria-current");
      }
    });
    var state = persistNavState();
    // Back stays inside the app: each exact view/route is a
    // history entry, so refresh and back restore the same place.
    try {
      var url = location.pathname + location.search + routeForState(state);
      var historyState = { simple96View: view,
        simple96CallFilter: callFilter,
        simple96NavState: state };
      if (historyMode === "push" || (!historyMode && changed)) {
        history.pushState(historyState, "", url);
      } else if (historyMode !== "none") {
        historyState.simple96Root = historyMode === "root";
        history.replaceState(historyState, "", url);
      }
    } catch (error) {}
    try {
      if (view === "chats") renderChatList();
      if (view === "chat") { updateChatHeader(); renderMessages(); }
      if (view === "calls") { applyCallCategory(); renderCalls(); }
      if (view === "contacts") renderContacts();
    } catch (error) {}
    window.scrollTo({ top: 0, behavior: "auto" });
  }
  function restoreView() {
    var state = restoreState();
    applyNavState(state);
    return state.view;
  }
  // One delegated listener on the bar itself: a tap anywhere on a
  // bottom button (label or badge) switches and stays on that view.
  var bottomNav = document.querySelector(".bottom-nav");
  if (bottomNav) {
    bottomNav.addEventListener("click", function (event) {
      var button = event.target.closest("[data-nav]");
      if (!button) return;
      event.preventDefault();
      showView(button.getAttribute("data-nav"));
    });
  }
  // Floating button shrinks while scrolling, back when still/top.
  var fabShrinkTimer = null, fabTicking = false;
  window.addEventListener("scroll", function () {
    if (fabTicking) return; fabTicking = true;
    requestAnimationFrame(function () {
      fabTicking = false;
      var shrink = window.scrollY > 80;
      document.querySelectorAll(".fab").forEach(function (fab) {
        fab.classList.toggle("fab-shrink", shrink);
      });
      clearTimeout(fabShrinkTimer);
      fabShrinkTimer = setTimeout(function () {
        document.querySelectorAll(".fab").forEach(function (fab) {
          fab.classList.remove("fab-shrink");
        });
      }, 700);
    });
  }, { passive: true });
  window.addEventListener("popstate", function (event) {
    var state = event.state && event.state.simple96NavState;
    if (!state && event.state && event.state.simple96View) {
      state = savedNavState();
      state.view = event.state.simple96View;
      state.callFilter = event.state.simple96CallFilter || state.callFilter;
    }
    if (!state || !validView(state.view)) state = restoreState();
    var view = applyNavState(state) || restoreView();
    if (event.state && event.state.simple96Root) {
      try {
        history.pushState({ simple96View: view,
          simple96CallFilter: callFilter,
          simple96NavState: navState(),
          simple96Guard: true }, "", location.href);
      } catch (error) {}
    }
    showView(view, "none");
  });
  window.addEventListener("pagehide", function () {
    try { persistNavState(); } catch (error) {}
  });
  document.addEventListener("visibilitychange", function () {
    if (document.hidden) {
      try { persistNavState(); } catch (error) {}
    }
  });
  window.addEventListener("hashchange", function () {
    var route = parseRoute(location.hash);
    if (!route) return; // Cleaned/invalid hash: keep exact saved view.
    var state = restoreState();
    var view = applyNavState(state);
    if (view) showView(view, "none");
  });
  document.getElementById("global-search").addEventListener("input", function () { renderChatList(); renderContacts(); });
  document.querySelectorAll("[data-filter]").forEach(function (chip) {
    chip.addEventListener("click", function () {
      chatFilter = chip.getAttribute("data-filter");
      document.querySelectorAll("[data-filter]").forEach(function (other) {
        other.setAttribute("aria-pressed",
          other === chip ? "true" : "false");
      });
      persistNavState();
      renderChatList();
    });
  });
  // Category behavior (Sultan 2026-12-27): Audio shows only the
  // audio dialer/button/history, Video only video, Group only
  // group, All shows everything.
  function paintCallFilter() {
    document.querySelectorAll("[data-call-filter]").forEach(function (chip) {
      chip.setAttribute("aria-pressed",
        chip.getAttribute("data-call-filter") === callFilter
          ? "true" : "false");
    });
  }
  function persistCallFilter() {
    var state = persistNavState();
    if (currentView !== "calls") return;
    try {
      history.replaceState({ simple96View: "calls",
        simple96CallFilter: callFilter,
        simple96NavState: state }, "",
        location.pathname + location.search + "#calls/" + callFilter);
    } catch (error) {}
  }
  function applyCallCategory() {
    paintCallFilter();
    document.body.setAttribute("data-call-filter", callFilter);
    document.getElementById("dial-audio").textContent =
      callFilter === "audio" ? "Call" : "Audio call";
    document.getElementById("dial-video").textContent =
      callFilter === "video" ? "Call" : "Video call";
    var dialer = document.getElementById("dialer");
    if (!dialer) return;
    dialer.setAttribute("data-category", callFilter);
    var groupBox = dialer.querySelector(".group-call-box");
    if (groupBox) groupBox.open = callFilter === "group";
    if (!dialer.hidden) renderDialContacts();
  }
  document.querySelectorAll("[data-call-filter]").forEach(function (chip) {
    chip.addEventListener("click", function () {
      setCallCategory(chip.getAttribute("data-call-filter"));
    });
  });
  document.getElementById("contact").addEventListener("input", updateChatHeader);
  document.querySelectorAll("[data-info]").forEach(function (button) {
    button.addEventListener("click", function () {
      paintInfo(button.getAttribute("data-info"));
      showView("info");
    });
  });
  document.getElementById("info-back").addEventListener("click", function () {
    showView("settings", "replace");
  });
  document.getElementById("back-to-chats").addEventListener("click", function () {
    showView("chats", "replace");
  });

  document.getElementById("invite-share").addEventListener("click", function () {
    var username = myUsername();
    var link = location.origin + "/app.html" +
      (validateUsername(username).ok ? "?contact=" + encodeURIComponent(username) : "");
    if (navigator.share) {
      navigator.share({ title: "Simple 96", text: "Talk with me on Simple 96", url: link })
        .catch(function () {});
    } else if (navigator.clipboard) {
      navigator.clipboard.writeText(link).then(function () {
        setStatus("find-status", "Invite link copied. Send it to your friend.");
      }).catch(function () { setStatus("find-status", link); });
    } else {
      setStatus("find-status", link);
    }
  });
  // Header call sign connects to calls (Sultan 2026-12-26): tap
  // opens the Calls view, where favorites, group call and recent
  // calls start a call. It is a button, not decoration.
  document.getElementById("header-call").addEventListener("click", function () {
    showView("calls");
  });
  // Dialer on Calls (Sultan 2026-12-26): floating call button
  // opens the dialer; username or phone keypad entry resolves to
  // a contact, then the real audio/video call starts. Phone is
  // hashed on this phone, plain number never leaves it.
  function dialCall(kind) {
    var raw = document.getElementById("dial-input").value.trim();
    if (!raw) {
      setStatus("dial-status", "Enter a username or phone number first.", "warning");
      return;
    }
    function go(username) {
      if (normalize(username) === myUsername()) {
        setStatus("dial-status", "That is your own username.", "warning");
        return;
      }
      document.getElementById("dialer").hidden = true;
      openChat(username);
      startCall(kind);
    }
    if (/^\+?[\d\s\-()]+$/.test(raw) && raw.replace(/\D/g, "").length >= 7) {
      if (!isValidPhone(raw)) {
        setStatus("dial-status",
          "Enter the saved number with country code, like +971 50 1234567.", "warning");
        return;
      }
      setStatus("dial-status", "Checking…");
      discoverHash("phone", raw).then(function (hash) {
        return fetch(findBase() + "/discover", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ kind: "phone", hash: hash }),
        }).then(function (response) { return response.json(); });
      }).then(function (json) {
        if (json && json.ok && json.username) go(json.username);
        else setStatus("dial-status",
          "Not on Simple 96, or not sharing this number.", "warning");
      }).catch(function () {
        setStatus("dial-status", "Could not check. Try again.", "warning");
      });
      return;
    }
    var name = normalize(raw.replace(/^@/, ""));
    if (name === myUsername()) {
      setStatus("dial-status", "That is your own username.", "warning");
      return;
    }
    if (!validateUsername(name).ok) {
      setStatus("dial-status", "Enter a valid username or phone number.", "warning");
      return;
    }
    setStatus("dial-status", "Checking @" + name + "…");
    fetch(findBase() + "/lookup?username=" + encodeURIComponent(name))
      .then(function (response) { return response.json(); })
      .then(function (json) {
        if (json && json.ok) go(name);
        else setStatus("dial-status", "@" + name + " is not on Simple 96 yet.", "warning");
      })
      .catch(function () {
        setStatus("dial-status", "Could not check. Try again.", "warning");
      });
  }
  // Dialer opens with contacts together (Sultan 2026-12-26):
  // tap a contact to call, or enter username/number above.
  function renderDialContacts() {
    var box = document.getElementById("dial-contact-list");
    if (!box) return;
    var seen = {};
    loadMessages().forEach(function (item) {
      var who = item.incoming ? item.from : item.to;
      if (who) seen[who] = true;
    });
    loadJson(FAVORITES_KEY, []).forEach(function (name) { seen[name] = true; });
    loadJson(CALLS_KEY, []).forEach(function (call) {
      if (call.who && validateUsername(call.who).ok) seen[call.who] = true;
    });
    // Own name stays visible in contacts too (Sultan 2026-12-27).
    if (validateUsername(myUsername()).ok) seen[myUsername()] = true;
    var names = Object.keys(seen).sort();
    box.replaceChildren();
    if (!names.length) {
      var empty = document.createElement("p");
      empty.className = "muted chat-empty";
      empty.textContent = "No contacts yet.";
      box.appendChild(empty);
      return;
    }
    names.forEach(function (name) {
      var row = document.createElement("div");
      row.className = "chat-row";
      row.setAttribute("role", "listitem");
      var avatar = document.createElement("span");
      avatar.className = "avatar";
      avatar.textContent = name.charAt(0).toUpperCase();
      var main = document.createElement("button");
      main.type = "button";
      main.className = "chat-row-main dial-contact-main";
      var mainKind = callFilter === "video" ? "video" : "audio";
      main.setAttribute("aria-label",
        (mainKind === "video" ? "Video" : "Audio") + " call @" + name);
      var title = document.createElement("span");
      title.className = "chat-row-name";
      title.textContent = "@" + name;
      var preview = document.createElement("span");
      preview.className = "chat-row-preview";
      preview.textContent = name === myUsername() ? "You"
        : callFilter === "all"
          ? (mainKind === "video" ? "Video" : "Audio") : "";
      main.append(title, preview);
      main.addEventListener("click", function () {
        if (name === myUsername()) {
          setStatus("dial-status", "That is your own username.", "warning");
          return;
        }
        document.getElementById("dialer").hidden = true;
        openChat(name);
        startCall(mainKind);
      });
      var video = document.createElement("button");
      video.type = "button";
      video.className = "dial-video-btn";
      video.setAttribute("aria-label", "Video call @" + name);
      video.textContent = "Video";
      video.addEventListener("click", function () {
        if (name === myUsername()) {
          setStatus("dial-status", "That is your own username.", "warning");
          return;
        }
        document.getElementById("dialer").hidden = true;
        openChat(name);
        startCall("video");
      });
      if (callFilter === "all") row.append(avatar, main, video);
      else row.append(avatar, main);
      box.appendChild(row);
    });
  }
  function closeDialer() {
    document.getElementById("dialer").hidden = true;
    var options = document.getElementById("call-options");
    if (options) options.hidden = true;
    document.getElementById("new-call-fab")
      .setAttribute("aria-expanded", "false");
  }
  function openDialer() {
    var dialer = document.getElementById("dialer");
    dialer.hidden = false;
    applyCallCategory();
    renderDialContacts();
    // No autofocus: the keyboard must not cover the bottom dialer.
  }
  function setCallCategory(kind) {
    callFilter = validCallFilter(kind);
    persistCallFilter();
    applyCallCategory();
    renderCalls();
  }
  document.getElementById("new-call-fab").addEventListener("click", function () {
    var options = document.getElementById("call-options");
    var dialer = document.getElementById("dialer");
    if (callFilter === "all") {
      dialer.hidden = true;
      options.hidden = !options.hidden;
      this.setAttribute("aria-expanded", options.hidden ? "false" : "true");
      return;
    }
    options.hidden = true;
    if (dialer.hidden) openDialer(); else closeDialer();
  });
  document.querySelectorAll("[data-call-option]").forEach(function (button) {
    button.addEventListener("click", function () {
      document.getElementById("call-options").hidden = true;
      document.getElementById("new-call-fab")
        .setAttribute("aria-expanded", "false");
      setCallCategory(button.getAttribute("data-call-option"));
      openDialer();
    });
  });
  document.getElementById("dialer-close").addEventListener("click", closeDialer);
  document.getElementById("dialer").addEventListener("click", function (event) {
    if (event.target === this) closeDialer();
  });
  document.addEventListener("keydown", function (event) {
    if (event.key === "Escape") closeDialer();
  });
  document.querySelectorAll("[data-dial]").forEach(function (key) {
    key.addEventListener("click", function () {
      var input = document.getElementById("dial-input");
      input.value += key.getAttribute("data-dial");
    });
  });
  document.getElementById("dial-back").addEventListener("click", function () {
    var input = document.getElementById("dial-input");
    input.value = input.value.slice(0, -1);
  });
  document.getElementById("dial-audio").addEventListener("click", function () { dialCall("audio"); });
  document.getElementById("dial-video").addEventListener("click", function () { dialCall("video"); });
  document.getElementById("dial-input").addEventListener("keydown", function (event) {
    if (event.key === "Enter") dialCall("audio");
  });
  document.getElementById("new-chat-fab").addEventListener("click", function () {
    showView("contacts");
    document.getElementById("global-search").focus();
  });
  var searchInput = document.getElementById("global-search");
  var searchClear = document.getElementById("search-clear");
  searchInput.addEventListener("input", function () {
    searchClear.hidden = !searchInput.value;
  });
  searchClear.addEventListener("click", function () {
    searchInput.value = "";
    searchClear.hidden = true;
    renderChatList();
    searchInput.focus();
  });

  // Refresh stays signed in through the signed session token
  // the gate already verified; the app never reaffirms a
  // session by writing a flag, and never clears an explicit
  // sign out. A fresh token is minted only on the
  // server-confirmed live connection above.
  var savedName = localStorage.getItem(NAME_KEY);
  if (savedName) {
    document.getElementById("username").value = savedName;
    setStatus("name-status", "@" + savedName + "");
  }
  var savedServer = localStorage.getItem(SERVER_KEY) || "https://simple-96-signaling.sultanramzanrana.workers.dev";
  document.getElementById("server").value = savedServer;
  paintProfile();
  loadOwnName();
  // Refresh restores the exact view, conversation, info page and
  // category before first render; no Chats fallback.
  var restoredState = restoreState();
  try { applyNavState(restoredState); } catch (error) {}
  try { renderMessages(); } catch (error) {}
  try { updateChatHeader(); } catch (error) {}
  try { applyCallCategory(); } catch (error) {}
  showView(restoredState.view, "root");
  try {
    history.pushState({ simple96View: currentView,
      simple96CallFilter: callFilter,
      simple96NavState: navState(),
      simple96Guard: true }, "", location.href);
  } catch (error) {}
  // No background 96 check per load: login, signup and profile
  // save already run the mandatory 96 layer (request budget).
  // Notifications: refresh the wake-up subscription on load only
  // when permission is already granted; never ask here.
  refreshPushSubscription();
  if (savedName) document.getElementById("connect").click();
})();
