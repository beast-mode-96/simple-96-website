// Simple 96 home: log in or sign up only. Sign up reserves the
// username to this phone (same signed register the app uses),
// then opens app.html. No chat UI lives on the home screen.
(function () {
  var NAME_KEY = "simple96_username";
  var SERVER_KEY = "simple96_server";
  var DEVICE_KEY = "simple96_device_id";
  var KEYPAIR_KEY = "simple96_device_keypair";
  var SESSION_KEY = "simple96_session";
  var DISPLAY_KEY = "simple96_display_name";
  var TAB_KEY = "simple96_welcome_tab";
  var FAILS_KEY = "simple96_login_fails";
  var PASSKEY_KEY = "simple96_passkey_id";
  var GMAIL_KEY = "simple96_connected_gmail";
  var PHONE_KEY = "simple96_phone"; // device only, profile row
  var PENDING_KEY = "simple96_pending_try";
  var SHARES_KEY = "simple96_key_shares";
  var API96_KEY = "simple96_api96_device";
  var API96_BASE = "https://msr4096.com";
  // CONFIG PLACEHOLDER: paste the free Google OAuth Web client ID
  // here (public ID only, never a secret). Until then Connect
  // Gmail honestly says it is not switched on yet.
  var GOOGLE_CLIENT_ID = "382526795992-ddk7920ogs59lnk2anum26u3aljpqfso.apps.googleusercontent.com";
  var DEFAULT_SERVER =
    "https://simple-96-signaling.sultanramzanrana.workers.dev";

  window.addEventListener("beforeinstallprompt", function (e) { e.preventDefault(); });
  function normalize(raw) { return String(raw || "").trim().toLowerCase(); }
  function validateUsername(raw) {
    var name = normalize(raw);
    if (name.length < 3 || name.length > 20) {
      return { ok: false, reason: "Username must be 3 to 20 characters." };
    }
    if (!/^[a-z0-9][a-z0-9._]*[a-z0-9]$/.test(name) ||
        name.indexOf("..") !== -1) {
      return { ok: false, reason: "Use letters, numbers, dots or underscores, starting and ending with a letter or number." };
    }
    if (["admin","administrator","support","simple96","msr4096","system","root","help","official","security"].indexOf(name)!==-1) {
      return { ok: false, reason: "That username is reserved. Choose another." };
    }
    return { ok: true, username: name };
  }
  // Warning/error status is red, bold, high tone (Sultan
  // 2026-12-26); success stays green, progress stays normal.
  function setStatus(id, text, kind) {
    var el = document.getElementById(id);
    el.textContent = text;
    el.classList.toggle("status-warning", kind === "warning");
    el.classList.toggle("status-success", kind === "success");
  }
  function serverUrl() {
    return (localStorage.getItem(SERVER_KEY) || DEFAULT_SERVER)
      .replace(/\/+$/, "");
  }
  function deviceId() {
    var id = localStorage.getItem(DEVICE_KEY);
    if (!id) {
      id = "device-" + Math.random().toString(36).slice(2, 12);
      localStorage.setItem(DEVICE_KEY, id);
    }
    return id;
  }

  // Device keypair: private key stays on this phone, only the
  // public key is registered, and the register request is signed.
  var keypairPromise = null;
  function deviceKeypair() {
    if (!keypairPromise) {
      keypairPromise = (function () {
        var saved = null;
        try {
          saved = JSON.parse(localStorage.getItem(KEYPAIR_KEY) || "null");
        } catch (error) {}
        if (saved && saved.privateKey && saved.publicKey) {
          return crypto.subtle.importKey("jwk", saved.privateKey,
            { name: "ECDSA", namedCurve: "P-256" }, true, ["sign"])
            .then(function (privateKey) {
              return { privateKey: privateKey, publicJwk: saved.publicKey };
            });
        }
        return crypto.subtle.generateKey(
          { name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])
          .then(function (pair) {
            return Promise.all([
              crypto.subtle.exportKey("jwk", pair.privateKey),
              crypto.subtle.exportKey("jwk", pair.publicKey),
            ]).then(function (jwks) {
              localStorage.setItem(KEYPAIR_KEY, JSON.stringify(
                { privateKey: jwks[0], publicKey: jwks[1] }));
              return { privateKey: pair.privateKey, publicJwk: jwks[1] };
            });
          });
      })();
    }
    return keypairPromise;
  }
  function bytesToBase64Url(buffer) {
    var binary = "";
    new Uint8Array(buffer).forEach(function (byte) {
      binary += String.fromCharCode(byte);
    });
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_")
      .replace(/=+$/, "");
  }
  function signPayload(payload) {
    return deviceKeypair().then(function (pair) {
      return crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" },
        pair.privateKey, new TextEncoder().encode(payload));
    }).then(bytesToBase64Url);
  }

  // Signed session token (replaces the old boolean "1" flag,
  // which any storage edit could forge): minted ONLY after a
  // server-verified device proof (signed register proof +
  // mandatory 96 check, sign up register, or recover). The gate
  // re-verifies the device-key signature and the server-
  // registered public key, so editing storage alone cannot
  // open the app or dashboard as this username.
  function mintSession(username, sign) {
    var iat = Date.now();
    var payload = btoa(JSON.stringify({ u: username, iat: iat }))
      .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    var signer = sign || signPayload;
    return signer("simple96-session|" + username + "|" + iat)
      .then(function (signature) {
        localStorage.setItem(SESSION_KEY, payload + "." + signature);
      });
  }
  function hasSessionToken(username) {
    try {
      var parts = String(localStorage.getItem(SESSION_KEY) || "")
        .split(".");
      if (parts.length !== 2 || !parts[0] || !parts[1]) return false;
      var padded = parts[0].replace(/-/g, "+").replace(/_/g, "/");
      while (padded.length % 4) padded += "=";
      var payload = JSON.parse(atob(padded));
      return !!payload && payload.u === username &&
        typeof payload.iat === "number" && payload.iat > 0;
    } catch (error) { return false; }
  }

  // Phone/Gmail required: validated and hashed on this phone,
  // only the scrambled code is sent.
  function normalizeEmail(raw) {
    return String(raw || "").trim().toLowerCase();
  }
  function normalizePhone(raw) {
    return String(raw || "").replace(/[\s\-()]/g, "");
  }
  function discoverHash(kind, rawValue) {
    var value = kind === "email"
      ? normalizeEmail(rawValue) : normalizePhone(rawValue);
    return crypto.subtle.digest("SHA-256", new TextEncoder().encode(
      "simple96-discover:" + kind + ":" + value))
      .then(function (digest) {
        return "sha256:" + Array.from(new Uint8Array(digest))
          .map(function (byte) {
            return byte.toString(16).padStart(2, "0");
          }).join("");
      });
  }
  // 96 binding is mandatory (Sultan 2026-12-26): one device,
  // one 96 identity across every project. Sign up and log in
  // require 96 device register + challenge + ignition success.
  // Fail-closed: if 96 fails, nothing opens, red warning shown,
  // never a fake pass.
  function api96Post(path, body) {
    return fetch(API96_BASE + path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }).then(function (response) {
      return response.json().catch(function () { return {}; });
    });
  }
  function require96(pair) {
    var pairStep = pair ? Promise.resolve(pair) : deviceKeypair();
    return pairStep.then(function (ready) {
      var sign = function (text) {
        return crypto.subtle.sign(
          { name: "ECDSA", hash: "SHA-256" }, ready.privateKey,
          new TextEncoder().encode(text)).then(bytesToBase64Url);
      };
      // The saved 96 device id belongs to the key that registered
      // it. Recovery makes a NEW key, so the old id can never
      // ignite with it (live-checked: ignition 401). Only reuse
      // the saved id when it was stored for this exact key; a
      // legacy id with no key recorded gets one try, and any
      // ignition refusal self-heals by registering this key as a
      // fresh 96 device and igniting that. Still fail-closed:
      // no ignition "on", nothing opens.
      function saved96() {
        var raw = localStorage.getItem(API96_KEY);
        if (!raw) return null;
        try {
          var parsed = JSON.parse(raw);
          if (parsed && parsed.id) {
            return parsed.x === ready.publicJwk.x ? parsed.id : null;
          }
        } catch (error) {}
        return raw;
      }
      function register96() {
        return api96Post("/api96/device/register", {
          public_key_jwk: {
            kty: "EC", crv: "P-256",
            x: ready.publicJwk.x, y: ready.publicJwk.y,
          },
        }).then(function (result) {
          if (!result || !result.ok || !result.device_id ||
              !result.challenge) {
            throw new Error("96 phone register failed.");
          }
          localStorage.setItem(API96_KEY, JSON.stringify(
            { id: result.device_id, x: ready.publicJwk.x }));
          return { deviceId: result.device_id,
            challenge: result.challenge };
        });
      }
      function ignite(step) {
        return sign("96-ignition|" + step.deviceId + "|" +
          step.challenge).then(function (signature) {
          return api96Post("/api96/ignition", {
            device_id: step.deviceId, challenge: step.challenge,
            signature: signature,
          });
        }).then(function (result) {
          if (!result || !result.ok || result.ignition !== "on") {
            throw new Error("96 ignition failed.");
          }
          return result;
        });
      }
      var savedId = saved96();
      if (!savedId) return register96().then(ignite);
      return api96Post("/api96/device/challenge",
          { device_id: savedId })
        .then(function (result) {
          if (!result || !result.ok || !result.challenge) {
            throw new Error("96 challenge failed.");
          }
          return ignite({ deviceId: savedId,
            challenge: result.challenge });
        })
        .catch(function () { return register96().then(ignite); });
    }).catch(function () {
      throw new Error("96 could not confirm this phone. " +
        "Try again. If it keeps happening, use Recover account.");
    });
  }
  function signupDiscover() {
    var gmail = signupConnectedGmail;
    var phone = document.getElementById("signup-phone").value.trim();
    if (!/^[^\s@]+@gmail\.com$/i.test(gmail)) {
      return Promise.reject(new Error("Connect Gmail first."));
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
  function registerPayload(username, displayName) {
    // Phone/Gmail are not tied to your key: never in the signed
    // registration. They are a separate recovery entry only.
    var nameEl = document.getElementById("signup-name");
    return JSON.stringify(["simple96", "register", username, deviceId(),
      displayName != null ? displayName
        : (nameEl ? nameEl.value.trim() : "")]);
  }
  function saveDiscoverSeparate(username, discover) {
    if (!discover || (!discover.emailHash && !discover.phoneHash)) {
      return Promise.resolve();
    }
    var payload = JSON.stringify(["simple96", "discover-toggle", username,
      true, discover.emailHash, discover.phoneHash]);
    return signPayload(payload).then(function (signature) {
      var base = serverUrl();
      return fetch(base + "/discover/toggle", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username: username, enabled: true,
          emailHash: discover.emailHash, phoneHash: discover.phoneHash,
          signature: signature }),
      });
    }).catch(function () {});
  }

  // Username availability checks itself while typing (debounced);
  // no separate check button or status boxes on the welcome page.
  var checkTimer = null;
  var availabilityCache = {};
  function autoCheckUsername() {
    var check = validateUsername(
      document.getElementById("username").value);
    if (!check.ok) { setStatus("username-status", document.getElementById("username").value.trim() ? check.reason : "", "warning"); return; }
    var mine = normalize(localStorage.getItem(NAME_KEY)) ===
      check.username && hasSessionToken(check.username);
    if (check.username in availabilityCache) {
      var cachedTaken = availabilityCache[check.username] && !mine;
      setStatus("username-status", cachedTaken
        ? "@" + check.username + " is already taken."
        : "@" + check.username + " is available.",
        cachedTaken ? "warning" : "success");
      return;
    }
    fetch(serverUrl() + "/lookup?username=" +
        encodeURIComponent(check.username))
      .then(function (response) { return response.json(); })
      .then(function (json) {
        availabilityCache[check.username] = Boolean(json && json.ok);
        if (normalize(document.getElementById("username").value) !==
            check.username) return;
        var taken = json && json.ok && !mine;
        setStatus("username-status", taken
          ? "@" + check.username + " is already taken."
          : "@" + check.username + " is available.",
          taken ? "warning" : "success");
      })
      .catch(function () { setStatus("username-status", ""); });
  }
  document.getElementById("username")
    .addEventListener("input", function () {
      clearTimeout(checkTimer);
      var nowCheck = validateUsername(this.value);
      if (!nowCheck.ok) { autoCheckUsername(); return; }
      checkTimer = setTimeout(autoCheckUsername, 900); // request budget
    });

  // One card at a time: Log in by default, Sign up on tap.
  // The chosen tab is remembered, so a refresh on Sign up
  // stays on Sign up. #signup / #login in the address wins.
  function showCard(signup) {
    document.getElementById("login-card").hidden = signup;
    document.getElementById("signup-card").hidden = !signup;
    document.getElementById("show-login")
      .setAttribute("aria-selected", String(!signup));
    document.getElementById("show-signup")
      .setAttribute("aria-selected", String(signup));
    try {
      localStorage.setItem(TAB_KEY, signup ? "signup" : "login");
    } catch (error) {}
  }
  function restoreCard() {
    if (location.hash === "#signup") { showCard(true); return; }
    if (location.hash === "#login") { showCard(false); return; }
    var saved = null;
    try { saved = localStorage.getItem(TAB_KEY); } catch (error) {}
    showCard(saved === "signup");
  }
  document.getElementById("show-login")
    .addEventListener("click", function () { showCard(false); });
  document.getElementById("show-signup")
    .addEventListener("click", function () { showCard(true); });
  window.addEventListener("hashchange", restoreCard);
  restoreCard();

  // Recovery button is permanent under the login button: always
  // visible, its form opens on tap. After 3 failed tries on this
  // device the form also opens by itself and the plate highlights.
  // A cancelled/failed fingerprint try and a failed recover match
  // count; success resets to zero.
  function failCount() {
    return parseInt(localStorage.getItem(FAILS_KEY) || "0", 10) || 0;
  }
  function openRecover(focus) {
    var form = document.getElementById("recover-form");
    form.hidden = false;
    document.getElementById("recover-toggle")
      .setAttribute("aria-expanded", "true");
    if (focus) document.getElementById("recover-username").focus();
  }
  function showRecoverState() {
    var hot = failCount() >= 3;
    document.getElementById("recover-toggle").classList
      .toggle("recover-hot", hot);
    if (hot) openRecover(false);
  }
  function noteFail() {
    localStorage.setItem(FAILS_KEY, String(failCount() + 1));
    showRecoverState();
  }
  function resetFails() {
    localStorage.removeItem(FAILS_KEY);
  }
  // Phone / fingerprint: real WebAuthn platform prompt on this
  // phone (fingerprint / face / screen lock). First tap enrols a
  // passkey for this site; later taps verify with it. Honest
  // limit: the WebAuthn challenge is made on this phone and the
  // assertion is not sent to or verified by the server, so the
  // fingerprint alone is local user confirmation, never the
  // identity proof. Identity is proven to the server with this
  // phone's device key (signed register proof) plus the
  // mandatory 96 check, every log in, before any session token
  // is minted. Cancel or no fingerprint shows a clear message,
  // never silence.
  function isSignedIn() {
    var name = localStorage.getItem(NAME_KEY);
    return !!(name && validateUsername(name).ok &&
      hasSessionToken(normalize(name)));
  }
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
  function savedUsername() {
    var name = localStorage.getItem(NAME_KEY);
    return name && validateUsername(name).ok ? normalize(name) : "";
  }
  function openAppAfterLogin() {
    setStatus("login-status",
      "Fingerprint confirmed. Opening Simple 96…", "success");
    var pending = new URLSearchParams(location.search).get("contact");
    location.replace("app.html" + (pending &&
      validateUsername(pending).ok
      ? "?contact=" + encodeURIComponent(normalize(pending)) : ""));
  }
  // After sign out the session flag is gone, but the account and
  // device key stay on this phone. Fingerprint login restores the
  // session only when the saved username's server record carries
  // this phone's public key AND a signed register proof verifies
  // on the server, then the mandatory 96 check passes. Only a
  // phone with no saved account gets the sign up / recover line.
  function restoreSession(username) {
    var saved = null;
    try {
      saved = JSON.parse(localStorage.getItem(KEYPAIR_KEY) || "null");
    } catch (error) {}
    if (!saved || !saved.publicKey) {
      return Promise.reject(new Error(
        "Fingerprint confirmed. Sign up or recover your account first."));
    }
    return fetch(serverUrl() + "/lookup?username=" +
        encodeURIComponent(username))
      .then(function (response) { return response.json(); })
      .then(function (json) {
        if (!json || !json.ok || !json.publicKey ||
            json.publicKey.x !== saved.publicKey.x ||
            json.publicKey.y !== saved.publicKey.y) {
          throw new Error(
            "Fingerprint confirmed. Sign up or recover your account first.");
        }
        var displayName = json.name || "";
        if (displayName) { try { localStorage.setItem(DISPLAY_KEY, displayName); } catch (error) {} }
        return signPayload(registerPayload(username, displayName))
          .then(function (signature) {
            return fetch(serverUrl() + "/register", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ username: username,
                deviceKeyId: deviceId(), name: displayName,
                publicKey: saved.publicKey, signature: signature }),
            });
          }).then(function (response) { return response.json(); })
          .then(function (result) {
            if (!result || !result.ok) {
              throw new Error(
                "Fingerprint confirmed. Sign up or recover your account first.");
            }
          });
      });
  }
  function fingerprintDone() {
    resetFails();
    var username = savedUsername();
    if (!username) {
      setStatus("login-status",
        "Fingerprint confirmed. Sign up or recover your account first.",
        "warning");
      return;
    }
    setStatus("login-status",
      "Fingerprint confirmed. Confirming this phone in 96…",
      "success");
    // Always the server device proof + 96 check, even when a
    // token already exists: a forged or stale local session
    // must never skip the proof that mints the real token.
    restoreSession(username)
      .then(function () { return require96(); })
      .then(function () { return mintSession(username); })
      .then(function () {
        try { var rn = localStorage.getItem(NAME_KEY); if (rn) localStorage.setItem("simple96_registered", rn); } catch (error) {}
        try { localStorage.removeItem("simple96_signed_out"); } catch (error) {}
        openAppAfterLogin();
      }).catch(function (error) {
        setStatus("login-status", error.message, "warning");
      });
  }
  function fingerprintFailed(error) {
    noteFail();
    setStatus("login-status",
      error && error.name === "NotAllowedError"
        ? "Fingerprint was cancelled or timed out. Try again."
        : "Fingerprint did not work on this phone. " +
          "Use Recover account below.", "warning");
  }
  function verifyFingerprint(credentialId, done) {
    var options = {
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      rpId: location.hostname,
      userVerification: "required",
      timeout: 60000,
    };
    if (credentialId) {
      options.allowCredentials = [{
        type: "public-key",
        id: base64UrlToBytes(credentialId),
        transports: ["internal"],
      }];
    }
    return navigator.credentials.get({ publicKey: options })
      .then(function (credential) {
        if (!credential) throw new Error("no credential");
        localStorage.setItem(PASSKEY_KEY,
          bytesToBase64Url(credential.rawId));
        (done || fingerprintDone)();
      });
  }
  function enrolFingerprint(done, labelName) {
    var name = labelName || localStorage.getItem(NAME_KEY);
    var label = name && validateUsername(name).ok
      ? normalize(name) : "simple96-user";
    return navigator.credentials.create({
      publicKey: {
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        rp: { name: "Simple 96", id: location.hostname },
        user: {
          id: new TextEncoder().encode(deviceId()),
          name: label,
          displayName: label,
        },
        pubKeyCredParams: [
          { type: "public-key", alg: -7 },
          { type: "public-key", alg: -257 },
        ],
        authenticatorSelection: {
          authenticatorAttachment: "platform",
          residentKey: "preferred",
          requireResidentKey: false,
          userVerification: "required",
        },
        timeout: 60000,
        attestation: "none",
      },
    }).then(function (credential) {
      if (!credential) throw new Error("no credential");
      localStorage.setItem(PASSKEY_KEY,
        bytesToBase64Url(credential.rawId));
      (done || fingerprintDone)();
    }).catch(function (error) {
      // A passkey already exists on this phone: verify with it.
      if (error && error.name === "InvalidStateError") {
        return verifyFingerprint(null, done);
      }
      throw error;
    });
  }

  function askFingerprint(labelName) {
    return new Promise(function (resolve, reject) {
      if (!window.PublicKeyCredential || !navigator.credentials ||
          !navigator.credentials.create || !navigator.credentials.get) {
        reject(Object.assign(new Error("unavailable"),
          { name: "NotSupportedError" }));
        return;
      }
      var availability =
        PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable
          ? PublicKeyCredential
              .isUserVerifyingPlatformAuthenticatorAvailable()
          : Promise.resolve(true);
      availability.then(function (available) {
        if (!available) {
          throw Object.assign(new Error("unavailable"),
            { name: "NotSupportedError" });
        }
        var savedId = localStorage.getItem(PASSKEY_KEY);
        return savedId ? verifyFingerprint(savedId, resolve)
          : enrolFingerprint(resolve, labelName);
      }).catch(reject);
    });
  }
  document.getElementById("login-btn")
    .addEventListener("click", function () {
      var button = document.getElementById("login-btn");
      if (!window.PublicKeyCredential || !navigator.credentials ||
          !navigator.credentials.create ||
          !navigator.credentials.get) {
        noteFail();
        setStatus("login-status",
          "Fingerprint is not available on this phone. " +
          "Use Recover account below.", "warning");
        return;
      }
      button.disabled = true;
      setStatus("login-status", "Waiting for your fingerprint…");
      var availability =
        PublicKeyCredential
          .isUserVerifyingPlatformAuthenticatorAvailable
          ? PublicKeyCredential
              .isUserVerifyingPlatformAuthenticatorAvailable()
          : Promise.resolve(true);
      availability.then(function (available) {
        if (!available) {
          throw Object.assign(new Error("unavailable"),
            { name: "NotSupportedError" });
        }
        var savedId = localStorage.getItem(PASSKEY_KEY);
        return savedId ? verifyFingerprint(savedId)
          : enrolFingerprint();
      }).catch(function (error) {
        // Stale saved passkey (deleted on phone): enrol fresh.
        if (error && (error.name === "NotAllowedError") &&
            localStorage.getItem(PASSKEY_KEY) &&
            !savedUsername()) {
          // Cancel and stale look the same; do not loop prompts.
          // Clear the stale id so the next tap enrols again.
          localStorage.removeItem(PASSKEY_KEY);
        }
        fingerprintFailed(error);
      }).then(function () {
        button.disabled = false;
      });
    });
  document.getElementById("recover-toggle")
    .addEventListener("click", function () {
      var form = document.getElementById("recover-form");
      form.hidden = !form.hidden;
      this.setAttribute("aria-expanded", String(!form.hidden));
      if (!form.hidden) {
        document.getElementById("recover-username").focus();
      }
    });



  // Key shares (96 design, 2-of-3): device FIRST, distribution
  // SECOND, custodian THIRD — and the custodian is the
  // customer himself (Sultan 2026-12-26: make it easy). His
  // sealed custodian share is backed up to his own Gmail
  // Drive app folder; no separate custodian person. A random recovery secret is split
  // with Shamir over GF(256); any 2 shares can rebuild it, one
  // share alone reveals nothing. The full secret is never
  // stored or assembled after the split, and the device private
  // key is never sent anywhere. The distribution share is
  // sealed on this phone ready for 96 (no endpoint yet,
  // never claimed as sent). Exact blocker checked 2026-12-26:
  // 96 Distribution has no share endpoint yet (product status
  // planned in the 96 API catalog), so the sealed distribution
  // share stays ready on this phone, sent: false, until that
  // endpoint exists. The custodian share is sealed
  // and uploaded to the customer's own Drive app folder.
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

  // Custodian share -> customer's own Gmail Drive app folder
  // (sealed file only; we never hold it, never delete it).
  function uploadCustodianShare(sealed) {
    var token = sessionStorage.getItem("simple96_gmail_token");
    if (!token) return Promise.resolve(false);
    var body = JSON.stringify({ holder: "custodian",
      position: sealed.position, sealed: sealed.sealed,
      iv: sealed.iv });
    var listUrl = "https://www.googleapis.com/drive/v3/files" +
      "?spaces=appDataFolder&q=name%3D%27" +
      "simple96-custodian-share.json%27&fields=files(id)";
    return fetch(listUrl, { headers: { Authorization:
      "Bearer " + token } }).then(function (r) { return r.json(); })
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
          "Content-Type": "multipart/related; boundary=" +
            boundary }, body: payload });
    }).then(function (r) { return !!(r && r.ok); })
    .catch(function () { return false; });
  }
  function createKeyShares(username) {
    var existing = null;
    try {
      existing = JSON.parse(localStorage.getItem(SHARES_KEY) || "null");
    } catch (error) {}
    if (existing && existing.username === username) {
      return Promise.resolve(existing.status);
    }
    var secret = crypto.getRandomValues(new Uint8Array(32));
    var shares = shamirSplit(secret);
    secret.fill(0);
    return Promise.all([
      sealShare("distribution", shares[1]),
      sealShare("custodian", shares[2]),
    ]).then(function (sealed) {
      return uploadCustodianShare(sealed[1]).then(
        function (inDrive) { return { sealed: sealed,
          inDrive: inDrive }; });
    }).then(function (result) {
      var sealed = result.sealed;
      sealed[1].inDrive = result.inDrive;
      var record = {
        username: username, threshold: 2, total: 3,
        device: { holder: "device", position: 1,
          share: bytesToBase64Url(shares[0]) },
        pending: sealed,
        distribution: { sent: false,
          blocker: "96 Distribution share endpoint not live yet" },
        status: result.inDrive
          ? "You are your own custodian. Your sealed " +
            "recovery part is in your Gmail Drive."
          : "You are your own custodian. Your sealed " +
            "recovery part is ready for your Gmail Drive.",
        createdAt: new Date().toISOString(),
      };
      localStorage.setItem(SHARES_KEY, JSON.stringify(record));
      return record.status;
    });
  }

  // Connect Gmail: Google Identity Services, scope email +
  // drive.appdata (this app's own hidden Drive folder only).
  // The access token stays on this phone (session storage,
  // never sent to our server); chat backup/storage will be
  // encrypted files in the user's own Drive app folder.
  function gmailStatus(text, kind) { setStatus("gmail-status", text, kind); }
  function loadGoogleScript() {
    return new Promise(function (resolve, reject) {
      if (window.google && google.accounts && google.accounts.oauth2) {
        resolve(); return;
      }
      var script = document.createElement("script");
      script.src = "https://accounts.google.com/gsi/client";
      script.async = true;
      script.onload = resolve;
      script.onerror = reject;
      document.head.appendChild(script);
    });
  }
  // Shared Google sign-in: proves Gmail ownership. The
  // connected address comes from Google, never from typing.
  function connectGmail(status, done) {
      if (!GOOGLE_CLIENT_ID) {
        status("Connect Gmail is not switched on yet.", "warning");
        return;
      }
      status("Opening Google…");
      loadGoogleScript().then(function () {
        var client = google.accounts.oauth2.initTokenClient({
          client_id: GOOGLE_CLIENT_ID,
          scope: "email https://www.googleapis.com/auth/drive.appdata",
          callback: function (response) {
            if (!response || !response.access_token) {
              status("Gmail was not connected. Try again.", "warning");
              return;
            }
            sessionStorage.setItem("simple96_gmail_token",
              response.access_token);
            fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
              headers: { Authorization: "Bearer " +
                response.access_token },
            }).then(function (r) { return r.json(); })
              .then(function (info) {
                var email = normalizeEmail(info && info.email);
                if (!email) throw new Error("no email");
                done(email);
              }).catch(function () {
                status("Gmail connected, but the address " +
                  "could not be read. Try again.", "warning");
              });
          },
          error_callback: function () {
            status("Gmail was not connected. Try again.", "warning");
          },
        });
        client.requestAccessToken();
      }).catch(function () {
        status("Google could not load. Check internet.", "warning");
      });
  }
  // Sign up order (Sultan 2026-12-26): Gmail connected and
  // verified FIRST, only then the key is generated. Typing a
  // Gmail or a saved Gmail from before is not verification;
  // only Google sign-in in this session enables Connect.
  var signupConnectedGmail = "";
  function refreshSignupGate() {
    var verified = !!signupConnectedGmail;
    // Welcome to family needs BOTH: Gmail verified AND the
    // Privacy | Terms & Conditions checkbox ticked (Sultan 2026-12-26).
    var terms = document.getElementById("terms-tick");
    var termsTicked = !!(terms && terms.checked);
    // Stay tappable: a tap explains exactly what is missing
    // instead of a silent disabled button.
    var connectBtn = document.getElementById("connect");
    connectBtn.disabled = false;
    connectBtn.classList.toggle("gate-closed", !(verified && termsTicked));
    connectBtn.setAttribute("aria-disabled", String(!(verified && termsTicked)));
    var tick = document.getElementById("gmail-tick");
    if (tick) {
      // No cross before connect: tick appears only when Gmail
      // is connected and verified (Sultan 2026-12-26).
      tick.hidden = !verified;
      tick.textContent = "✓";
      tick.classList.toggle("verified", verified);
      tick.setAttribute("aria-label", "Gmail verified");
      tick.setAttribute("title", "Gmail verified");
    }
    var nameEl = document.getElementById("connected-gmail-name");
    if (nameEl) nameEl.textContent = verified ? signupConnectedGmail : "";
    return verified;
  }
  document.getElementById("connect-gmail")
    .addEventListener("click", function () {
      if (!GOOGLE_CLIENT_ID) {
        gmailStatus("Gmail connect is not switched on yet. " +
          "Connect Gmail first, then sign up.", "warning");
        refreshSignupGate();
        return;
      }
      connectGmail(gmailStatus, function (email) {
        signupConnectedGmail = email;
        localStorage.setItem(GMAIL_KEY, email);
        gmailStatus("");
        refreshSignupGate();
      });
    });
  document.getElementById("terms-tick")
    .addEventListener("change", refreshSignupGate);
  // Recovery Gmail ownership: only set by Google sign-in in
  // this session, never by typing or saved values.
  var recoverConnectedGmail = "";
  document.getElementById("recover-connect-gmail")
    .addEventListener("click", function () {
      connectGmail(function (text, kind) {
        setStatus("recover-status", text, kind);
      }, function (email) {
        recoverConnectedGmail = email;
        var tick = document.getElementById("recover-gmail-tick");
        if (tick) {
          tick.hidden = false;
          tick.textContent = "✓";
          tick.classList.add("verified");
          tick.setAttribute("aria-label", "Gmail verified");
          tick.setAttribute("title", "Gmail verified");
        }
        var nameEl = document.getElementById("recover-gmail-name");
        if (nameEl) nameEl.textContent = email;
        setStatus("recover-status", "");
      });
    });
  // A saved Gmail from before is never shown on the welcome page
  // and is not verification; signup status starts clean, above
  // all after logout (Sultan 2026-12-26).
  gmailStatus("");
  setStatus("signup-status", "");
  refreshSignupGate();

  document.getElementById("connect")
    .addEventListener("click", function () {
      var check = validateUsername(
        document.getElementById("username").value);
      if (!check.ok) { setStatus("signup-status", check.reason, "warning"); return; }
      var username = check.username;
      if (!document.getElementById("signup-name").value.trim()) {
        setStatus("signup-status", "Name is required.", "warning");
        return;
      }
      // Verified Gmail first: no key is generated before this.
      if (!refreshSignupGate()) {
        setStatus("signup-status",
          "Connect Gmail first. Your account protection is " +
          "made only after Gmail is verified.", "warning");
        return;
      }
      if (!document.getElementById("terms-tick").checked) {
        setStatus("signup-status",
          "Tick the Privacy | Terms & Conditions box first.", "warning");
        return;
      }
      var button = document.getElementById("connect");
      button.disabled = true;
      // Fingerprint enrol/confirm (Sultan 2026-12-26): after
      // Gmail verified + terms ticked, before the account is
      // created. Cancel = red warning, no account is made.
      setStatus("signup-status",
        "Confirm with your fingerprint to create your account…");
      var discoverToSave = null;
      askFingerprint(username).then(function () {
        localStorage.setItem(NAME_KEY, username);
        button.textContent = "Creating…";
        setStatus("signup-status", "Creating…");
        return Promise.all([deviceKeypair(), signupDiscover()]);
      })
        .then(function (ready) {
          return require96(ready[0]).then(function () { return ready; });
        })
        .then(function (ready) {
          var pair = ready[0];
          var discover = ready[1];
          discoverToSave = discover;
          return signPayload(registerPayload(username))
            .then(function (signature) {
              return fetch(serverUrl() + "/register", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({
                  username: username, deviceKeyId: deviceId(),
                  name: document.getElementById("signup-name").value.trim(),
                  publicKey: pair.publicJwk,
                                    signature: signature,
                }),
              });
            });
        })
        .then(function (response) {
          if (!response.ok) {
            return response.json().catch(function () { return {}; })
              .then(function (json) {
                throw new Error(json && json.reason
                  ? json.reason : "register failed");
              });
          }
        try { var rn = localStorage.getItem(NAME_KEY); if (rn) localStorage.setItem("simple96_registered", rn); } catch (error) {}
          try { localStorage.setItem(DISPLAY_KEY, document.getElementById("signup-name").value.trim()); } catch (error) {}
          try { localStorage.setItem(PHONE_KEY, document.getElementById("signup-phone").value.trim()); } catch (error) {}
        try { localStorage.removeItem("simple96_signed_out"); } catch (error) {}
          resetFails();
          saveDiscoverSeparate(username, discoverToSave);
          // Register proof just passed on the server: mint the
          // signed session token the gate will verify.
          return mintSession(username).then(function () {
            return createKeyShares(username); }).catch(function () {
            return "Recovery protection could not be made on this phone.";
          }).then(function (sharesStatus) {
            setStatus("signup-status",
              "Connected as @" + username + ". " + sharesStatus +
              " Opening Simple 96…", "success");
            var pending = new URLSearchParams(location.search)
              .get("contact");
            location.replace("app.html" + (pending &&
              validateUsername(pending).ok
              ? "?contact=" + encodeURIComponent(normalize(pending))
              : ""));
          });
        })
        .catch(function (error) {
          button.textContent = "Welcome to family";
          refreshSignupGate();
          var fingerprintStopped = error &&
            (error.name === "NotAllowedError" ||
             error.name === "NotSupportedError" ||
             error.message === "unavailable" ||
             error.message === "no credential");
          setStatus("signup-status",
            fingerprintStopped
              ? "Fingerprint cancelled. Account not created. " +
                "Tap Welcome to family and confirm your fingerprint."
              : error && error.message &&
                error.message !== "register failed"
                ? error.message
                : "Could not connect. Check your internet and try again.",
            "warning");
        });
    });

  // Recover account: username + phone match + Connect Gmail
  // (Google sign-in proves ownership, connected Gmail hash
  // must match account) + fingerprint. No phrase. Typed
  // Gmail alone never completes recovery.
  document.getElementById("recover-account")
    .addEventListener("click", function () {
      var check = validateUsername(
        document.getElementById("recover-username").value);
      var phone = document.getElementById("recover-phone")
        .value.trim();
      var gmail = recoverConnectedGmail;
      if (!check.ok || !phone) {
        setStatus("recover-status",
          "Enter username and phone number.", "warning");
        return;
      }
      if (!/^\+?[1-9][\d\s\-()]{7,17}$/.test(phone)) {
        setStatus("recover-status",
          "Enter your phone with country code.", "warning");
        return;
      }
      // Typed Gmail is not proof: Connect Gmail is required.
      // Until the Google Client ID is configured, recovery
      // honestly does not complete.
      if (!GOOGLE_CLIENT_ID) {
        setStatus("recover-status",
          "Connect Gmail is not switched on yet. " +
          "Recovery needs Google sign-in.", "warning");
        return;
      }
      if (!recoverConnectedGmail) {
        setStatus("recover-status",
          "Connect your Gmail first.", "warning");
        return;
      }
      // Connected Gmail must be exactly the signup Gmail:
      // its hash is checked server-side, any other Gmail
      // gets the same generic refusal.
      gmail = recoverConnectedGmail;
      setStatus("recover-status", "Checking…");
      // Both match first, then fingerprint, then account moves.
      // Cancel fingerprint = recovery not completed.
      Promise.all([discoverHash("phone", phone),
        discoverHash("email", gmail)]).then(function (hashes) {
        return fetch(serverUrl() + "/reclaim/check", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ username: check.username,
            phoneHash: hashes[0], emailHash: hashes[1] }),
        }).then(function (response) {
          if (!response.ok) throw new Error("no match");
          setStatus("recover-status",
            "Matched. Confirm with your fingerprint…");
          return askFingerprint();
        }).catch(function (error) {
          if (error && (error.name === "NotAllowedError" ||
              error.name === "NotSupportedError")) {
            throw new Error("fingerprint-cancelled");
          }
          throw error;
        });
      }).then(function () {
      return Promise.all([discoverHash("phone", phone),
        discoverHash("email", gmail),
        crypto.subtle.generateKey(
          { name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]),
      ]).then(function (ready) {
        var phoneHash = ready[0];
        var emailHash = ready[1];
        var pair = ready[2];
        return Promise.all([
          crypto.subtle.exportKey("jwk", pair.privateKey),
          crypto.subtle.exportKey("jwk", pair.publicKey),
        ]).then(function (jwks) {
          var payload = JSON.stringify(
            ["simple96", "reclaim", check.username, deviceId()]);
          return require96({
            privateKey: pair.privateKey, publicJwk: jwks[1],
          }).then(function () {
            return crypto.subtle.sign(
              { name: "ECDSA", hash: "SHA-256" }, pair.privateKey,
              new TextEncoder().encode(payload));
          })
            .then(bytesToBase64Url)
            .then(function (signature) {
              return fetch(serverUrl() + "/reclaim", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({
                  username: check.username, deviceKeyId: deviceId(),
                  publicKey: jwks[1],
                  phoneHash: phoneHash, emailHash: emailHash,
                  signature: signature,
                }),
              });
            }).then(function (response) {
              if (!response.ok) throw new Error("no match");
              localStorage.setItem(KEYPAIR_KEY, JSON.stringify(
                { privateKey: jwks[0], publicKey: jwks[1] }));
              localStorage.setItem(NAME_KEY, check.username);
              try { localStorage.setItem(PHONE_KEY, phone); } catch (e) {}
        try { var rn = localStorage.getItem(NAME_KEY); if (rn) localStorage.setItem("simple96_registered", rn); } catch (error) {}
        try { localStorage.removeItem("simple96_signed_out"); } catch (error) {}
              resetFails();
              // Sign the session token with the NEW device key
              // the server just accepted in the reclaim.
              return mintSession(check.username, function (text) {
                return crypto.subtle.sign(
                  { name: "ECDSA", hash: "SHA-256" }, pair.privateKey,
                  new TextEncoder().encode(text))
                  .then(bytesToBase64Url);
              }).then(function () {
                setStatus("recover-status",
                  "Recovered @" + check.username +
                  ". Opening Simple 96…", "success");
                location.replace("app.html");
              });
            });
        });
      });
      }).catch(function (error) {
        noteFail();
        setStatus("recover-status",
          error && error.message === "fingerprint-cancelled"
            ? "Fingerprint cancelled. Recovery not completed."
            : error && /^96 /.test(error.message)
              ? error.message
              : "Recovery did not match. Check and try again.",
          "warning");
      });
    });

  // Already signed up on this phone: offer to continue straight
  // into the app. A shared contact link also goes to the app.
  var contactParam = new URLSearchParams(location.search).get("contact");
  // Legacy / lost-token migration: a saved account that never
  // signed out but has no signed session token (old boolean
  // flag, browser cleanup) re-proves this phone to the server
  // (signed register proof + mandatory 96 check) and mints the
  // token. Storage alone never restores a session. When the
  // gate sent the person here with ?return=, a passed proof
  // goes straight back inside; a failed proof stays on welcome
  // for the one-button fingerprint log in.
  var returnTo = new URLSearchParams(location.search).get("return");
  var migrationName = savedUsername();
  if (migrationName && localStorage.getItem(KEYPAIR_KEY) &&
      localStorage.getItem("simple96_signed_out") !== "1" &&
      !hasSessionToken(migrationName)) {
    restoreSession(migrationName)
      .then(function () { return require96(); })
      .then(function () { return mintSession(migrationName); })
      .then(function () {
        try { localStorage.setItem("simple96_registered", migrationName); } catch (error) {}
        if (returnTo === "app" || returnTo === "dashboard") {
          location.replace(returnTo + ".html" + (contactParam &&
            validateUsername(contactParam).ok
            ? "?contact=" + encodeURIComponent(normalize(contactParam))
            : ""));
        }
      })
      .catch(function () { /* stay on welcome, fingerprint log in */ });
  }
  var savedName = localStorage.getItem(NAME_KEY);
  var signedIn = savedName && validateUsername(savedName).ok &&
    hasSessionToken(normalize(savedName));
  if (contactParam && validateUsername(contactParam).ok && signedIn) {
    location.replace("app.html?contact=" +
      encodeURIComponent(normalize(contactParam)));
    return;
  }
  if (signedIn) {
    document.getElementById("username").value = savedName;
  }
  setStatus("signup-status", "");
  setStatus("username-status", "");
  // Back from 96 sign-in with no session: one failed try.
  if (signedIn) {
    resetFails();
  } else if (localStorage.getItem(PENDING_KEY) === "1") {
    noteFail();
  } else {
    showRecoverState();
  }
  // "Open Simple 96" is for a returning signed-up session only.
  // Everyone else sees only the Phone / fingerprint button.
  document.getElementById("open-app")
    .addEventListener("click", function (event) {
      event.preventDefault();
      location.replace("app.html");
    });
  // Back button must never look like logout: an old welcome entry
  // behind the app bounces straight back in while signed in.
  // Only explicit sign out (session cleared) stays on welcome.
  var navEntry = performance.getEntriesByType &&
    performance.getEntriesByType("navigation")[0];
  if (signedIn && navEntry && navEntry.type === "back_forward") {
    location.replace("app.html");
    return;
  }
  if (signedIn) {
    document.getElementById("open-app").hidden = false;
    setStatus("welcome-back",
      "Welcome back, @" + savedName + ". Continue in Simple 96.",
      "success");
  }
})();
