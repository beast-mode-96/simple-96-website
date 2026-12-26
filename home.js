// Simple 96 home: log in or sign up only. Sign up reserves the
// username to this device (same signed register the app uses),
// then opens app.html. No chat UI lives on the home page.
(function () {
  var NAME_KEY = "simple96_username";
  var SERVER_KEY = "simple96_server";
  var DEVICE_KEY = "simple96_device_id";
  var KEYPAIR_KEY = "simple96_device_keypair";
  var PHRASE_KEY = "simple96_recovery_phrase";
  var SESSION_KEY = "simple96_session";
  var DEFAULT_SERVER =
    "https://simple-96-signaling.sultanramzanrana.workers.dev";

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
    return { ok: true, username: name };
  }
  function setStatus(id, text) {
    document.getElementById(id).textContent = text;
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
  function recoveryPhrase() {
    var phrase = localStorage.getItem(PHRASE_KEY);
    if (!phrase) {
      var words = ["river", "stone", "morning", "light",
        "garden", "silver", "window", "harbor"];
      phrase = [0, 1, 2, 3].map(function () {
        return words[Math.floor(Math.random() * words.length)];
      }).join(" ");
      localStorage.setItem(PHRASE_KEY, phrase);
    }
    return phrase;
  }

  // Device keypair: private key stays on this device, only the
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

  // Optional email/phone: validated and hashed on this device,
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
  function signupDiscover() {
    var email = document.getElementById("signup-email").value.trim();
    var phone = document.getElementById("signup-phone").value.trim();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/
        .test(normalizeEmail(email))) {
      return Promise.reject(new Error(
        "That email does not look right. Fix it or leave it empty."));
    }
    if (phone && !/^\+[1-9]\d{7,14}$/.test(normalizePhone(phone))) {
      return Promise.reject(new Error(
        "Phone needs a country code, like +92 300 1234567. Fix it or leave it empty."));
    }
    return Promise.all([
      email ? discoverHash("email", email) : Promise.resolve(null),
      phone ? discoverHash("phone", phone) : Promise.resolve(null),
    ]).then(function (hashes) {
      return { emailHash: hashes[0], phoneHash: hashes[1] };
    });
  }
  function registerPayload(username) {
    // Email/phone are optional and not tied to your key: never in
    // the signed registration. They are a separate entry only.
    return JSON.stringify(["simple96", "register", username, deviceId()]);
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

  document.getElementById("check-name")
    .addEventListener("click", function () {
      var check = validateUsername(
        document.getElementById("username").value);
      if (!check.ok) { setStatus("name-status", check.reason); return; }
      var mine = normalize(localStorage.getItem(NAME_KEY)) ===
        check.username;
      setStatus("name-status", "Checking @" + check.username + "…");
      fetch(serverUrl() + "/lookup?username=" +
          encodeURIComponent(check.username))
        .then(function (response) { return response.json(); })
        .then(function (json) {
          if (json && json.ok && !mine) {
            setStatus("name-status", "@" + check.username +
              " is already taken. Try another username.");
            return;
          }
          localStorage.setItem(NAME_KEY, check.username);
          setStatus("name-status", "@" + check.username +
            " is saved on this device. Tap Connect to reserve it.");
        })
        .catch(function () {
          localStorage.setItem(NAME_KEY, check.username);
          setStatus("name-status", "@" + check.username +
            " is saved on this device. Tap Connect to reserve it.");
        });
    });

  document.getElementById("connect")
    .addEventListener("click", function () {
      var check = validateUsername(
        document.getElementById("username").value);
      if (!check.ok) { setStatus("name-status", check.reason); return; }
      var username = check.username;
      localStorage.setItem(NAME_KEY, username);
      var button = document.getElementById("connect");
      button.disabled = true;
      button.textContent = "Connecting…";
      setStatus("server-status", "Connecting…");
      var discoverToSave = null;
      Promise.all([deviceKeypair(), signupDiscover()])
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
                  publicKey: pair.publicJwk,
                  recoveryPhrase: recoveryPhrase(),
                  signature: signature,
                }),
              });
            });
        })
        .then(function (response) {
          if (response.status === 409) {
            throw new Error("taken");
          }
          if (!response.ok) throw new Error("register failed");
          localStorage.setItem(SESSION_KEY, "1");
          saveDiscoverSeparate(username, discoverToSave);
          setStatus("server-status",
            "Connected as @" + username + ". Opening Simple 96…");
          var pending = new URLSearchParams(location.search)
            .get("contact");
          location.href = "app.html" + (pending &&
            validateUsername(pending).ok
            ? "?contact=" + encodeURIComponent(normalize(pending))
            : "");
        })
        .catch(function (error) {
          button.disabled = false;
          button.textContent = "Connect";
          setStatus("server-status",
            error && error.message === "taken"
              ? "Username @" + username + " is already registered. If it is yours on this device, open Simple 96; if not, choose another name."
              : error && /email|Phone/.test(error.message)
                ? error.message
                : "Could not connect. Check your internet and try again.");
        });
    });

  // Already signed up on this device: offer to continue straight
  // into the app. A shared contact link also goes to the app.
  var contactParam = new URLSearchParams(location.search).get("contact");
  var savedName = localStorage.getItem(NAME_KEY);
  var signedIn = savedName && validateUsername(savedName).ok &&
    localStorage.getItem(SESSION_KEY) === "1";
  if (contactParam && validateUsername(contactParam).ok && signedIn) {
    location.replace("app.html?contact=" +
      encodeURIComponent(normalize(contactParam)));
    return;
  }
  document.getElementById("open-app")
    .addEventListener("click", function () {
      localStorage.setItem(SESSION_KEY, "1");
    });
  if (savedName && validateUsername(savedName).ok) {
    document.getElementById("username").value = savedName;
    document.getElementById("open-app").hidden = false;
    setStatus("welcome-back",
      "Welcome back, @" + savedName + ". Continue in Simple 96.");
    setStatus("name-status", "@" + savedName +
      " is saved on this device. Tap Connect to reserve it.");
  }
})();
