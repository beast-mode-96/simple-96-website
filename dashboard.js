// Simple 96 dashboard. Everything here stays on this device; the
// server is only asked about connection state and only receives
// signed refresh/remove requests. No message ever leaves the device
// from this page.
(function () {
  var NAME_KEY = "simple96_username";
  var SERVER_KEY = "simple96_server";
  var DEVICE_KEY = "simple96_device_id";
  var KEYPAIR_KEY = "simple96_device_keypair";
  var PHRASE_KEY = "simple96_recovery_phrase";
  var API96_KEY = "simple96_api96_device";
  var API96_BASE = "https://msr-4096.sultanramzanrana.workers.dev";
  var DEFAULT_SERVER = "https://simple-96-signaling.sultanramzanrana.workers.dev";

  function normalize(raw) { return String(raw || "").trim().toLowerCase(); }
  function myUsername() { return normalize(localStorage.getItem(NAME_KEY) || ""); }
  function serverUrl() {
    return (localStorage.getItem(SERVER_KEY) || DEFAULT_SERVER).replace(/\/+$/, "");
  }
  function setStatus(id, text) { document.getElementById(id).textContent = text; }

  function bytesToBase64Url(buffer) {
    var bytes = new Uint8Array(buffer);
    var binary = "";
    bytes.forEach(function (byte) { binary += String.fromCharCode(byte); });
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function savedKeypair() {
    try { return JSON.parse(localStorage.getItem(KEYPAIR_KEY) || "null"); }
    catch (error) { return null; }
  }

  function signWithSavedKey(payload) {
    var saved = savedKeypair();
    if (!saved || !saved.privateKey) return Promise.reject(new Error("no key"));
    return crypto.subtle.importKey("jwk", saved.privateKey,
      { name: "ECDSA", namedCurve: "P-256" }, true, ["sign"])
      .then(function (key) {
        return crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key,
          new TextEncoder().encode(payload));
      }).then(bytesToBase64Url);
  }

  function postJson(path, payload) {
    return fetch(serverUrl() + path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    }).then(function (response) {
      return response.json().then(function (json) {
        return { status: response.status, json: json };
      });
    });
  }

  // Connection state: ask the directory whether this username is
  // reachable right now. Nothing about messages is sent or stored.
  function refreshConnection() {
    var username = myUsername();
    var box = document.getElementById("dash-connection");
    if (!username) {
      setStatus("dash-username", "No username on this device yet. Choose one on the home page.");
      box.replaceChildren(document.createTextNode("Not connected yet."));
      return;
    }
    setStatus("dash-username", "Your username is @" + username + ".");
    fetch(serverUrl() + "/lookup?username=" + encodeURIComponent(username))
      .then(function (response) { return response.json(); })
      .then(function (json) {
        var dot = document.createElement("span");
        dot.className = json && json.online ? "dot on" : "dot";
        box.replaceChildren(dot, document.createTextNode(
          json && json.online
            ? "Connected as @" + username + "."
            : "Not connected right now. Open chat and tap Connect."));
      })
      .catch(function () {
        box.replaceChildren(document.createTextNode(
          "Could not check the connection. Check your internet and reopen this page."));
      });
  }

  // 96 background protection through the 96 API, fail-soft: if it is
  // unreachable the dashboard keeps working and shows no error words.
  function api96Post(path, body) {
    return fetch(API96_BASE + path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }).then(function (response) { return response.json(); });
  }

  function protect96() {
    var saved = savedKeypair();
    if (!saved || !saved.publicKey) return;
    var savedId = localStorage.getItem(API96_KEY);
    var step = savedId
      ? api96Post("/api96/device/challenge", { device_id: savedId })
          .then(function (result) {
            if (result && result.ok && result.challenge) {
              return { deviceId: savedId, challenge: result.challenge };
            }
            throw new Error("challenge refused");
          }).catch(function () { return null; })
      : Promise.resolve(null);
    step.then(function (existing) {
      if (existing) return existing;
      return api96Post("/api96/device/register", {
        public_key_jwk: { x: saved.publicKey.x, y: saved.publicKey.y },
        label: "simple-96",
      }).then(function (result) {
        if (!result || !result.ok || !result.device_id || !result.challenge) {
          throw new Error("register refused");
        }
        localStorage.setItem(API96_KEY, result.device_id);
        return { deviceId: result.device_id, challenge: result.challenge };
      });
    }).then(function (ready) {
      return signWithSavedKey(String(ready.challenge)).then(function (signature) {
        return api96Post("/api96/ignition", {
          device_id: ready.deviceId, signature: signature,
        });
      });
    }).then(function (result) {
      if (result && result.ok && result.ignition === "on") {
        setStatus("dash-protection", "Protected by 96");
      }
    }).catch(function () { /* fail-soft, no technical words */ });
  }

  var phraseShown = false;
  document.getElementById("dash-show-phrase").addEventListener("click", function () {
    var phrase = localStorage.getItem(PHRASE_KEY);
    if (!phrase) {
      setStatus("dash-phrase", "No recovery phrase on this device yet. Connect once on the home page first.");
      return;
    }
    phraseShown = !phraseShown;
    document.getElementById("dash-show-phrase").textContent =
      phraseShown ? "Hide recovery phrase" : "Show recovery phrase";
    setStatus("dash-phrase", phraseShown
      ? "Write these words down and keep them safe: " + phrase
      : "Your recovery phrase is hidden.");
  });

  // Refresh device key: the current key signs the new key in, then
  // this device keeps only the new key.
  document.getElementById("dash-rotate").addEventListener("click", function () {
    var username = myUsername();
    if (!username || !savedKeypair()) {
      setStatus("dash-safety", "Choose and connect your username on the home page first.");
      return;
    }
    setStatus("dash-safety", "Refreshing this device's key…");
    var newDeviceId = "device-" + Math.random().toString(36).slice(2, 12);
    crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true,
      ["sign", "verify"])
      .then(function (pair) {
        return Promise.all([
          crypto.subtle.exportKey("jwk", pair.privateKey),
          crypto.subtle.exportKey("jwk", pair.publicKey),
        ]);
      })
      .then(function (jwks) {
        var payload = JSON.stringify(
          ["simple96", "rotate", username, newDeviceId, jwks[1].x]);
        return signWithSavedKey(payload).then(function (signature) {
          return postJson("/rotate", {
            username: username, deviceKeyId: newDeviceId,
            publicKey: jwks[1], signature: signature,
          }).then(function (result) {
            if (!result.json.ok) throw new Error("refused");
            localStorage.setItem(KEYPAIR_KEY,
              JSON.stringify({ privateKey: jwks[0], publicKey: jwks[1] }));
            localStorage.setItem(DEVICE_KEY, newDeviceId);
            localStorage.removeItem(API96_KEY);
            setStatus("dash-safety", "Device key refreshed. This device is safe to keep using.");
            protect96();
          });
        });
      })
      .catch(function () {
        setStatus("dash-safety", "Could not refresh the key. Check your connection and try again.");
      });
  });

  // Remove this device: two taps, so it never happens by accident.
  var revokeArmed = false;
  document.getElementById("dash-revoke").addEventListener("click", function () {
    var username = myUsername();
    if (!username || !savedKeypair()) {
      setStatus("dash-safety", "Choose and connect your username on the home page first.");
      return;
    }
    if (!revokeArmed) {
      revokeArmed = true;
      document.getElementById("dash-revoke").textContent = "Tap again to remove this device";
      setStatus("dash-safety",
        "This releases @" + username + " from this device. Your recovery phrase can bring it back on a new phone.");
      return;
    }
    var deviceId = localStorage.getItem(DEVICE_KEY) || "";
    var payload = JSON.stringify(["simple96", "revoke", username, deviceId]);
    signWithSavedKey(payload).then(function (signature) {
      return postJson("/revoke", { username: username, signature: signature });
    }).then(function (result) {
      if (!result.json.ok) throw new Error("refused");
      revokeArmed = false;
      document.getElementById("dash-revoke").textContent = "Remove this device";
      setStatus("dash-safety",
        "This device is removed. @" + username + " is released; use your recovery phrase on a new phone to bring it back.");
      refreshConnection();
    }).catch(function () {
      revokeArmed = false;
      document.getElementById("dash-revoke").textContent = "Remove this device";
      setStatus("dash-safety", "Could not remove this device. Check your connection and try again.");
    });
  });

  refreshConnection();
  protect96();
})();
