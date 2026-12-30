// Simple 96 dashboard. Everything here stays on this phone; the
// server is only asked about connection state and only receives
// signed refresh/remove requests. No message ever leaves the device
// from this page.
(function () {
  var NAME_KEY = "simple96_username";
  var SERVER_KEY = "simple96_server";
  var DEVICE_KEY = "simple96_device_id";
  var KEYPAIR_KEY = "simple96_device_keypair";
  var API96_KEY = "simple96_api96_device";
  var API96_BASE = "https://msr4096.com";
  var DEFAULT_SERVER = "https://simple-96-signaling.sultanramzanrana.workers.dev";

  function normalize(raw) { return String(raw || "").trim().toLowerCase(); }
  function myUsername() { return normalize(localStorage.getItem(NAME_KEY) || ""); }
  function serverUrl() {
    return (localStorage.getItem(SERVER_KEY) || DEFAULT_SERVER).replace(/\/+$/, "");
  }
  function setStatus(id, text, kind) {
    var el = document.getElementById(id);
    if (!el) return;
    el.textContent = text;
    el.classList.toggle("status-warning", kind === "warning");
    el.classList.toggle("status-success", kind === "success");
  }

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
    if (!saved || !saved.privateKey) return Promise.reject(new Error("protection unavailable"));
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
      setStatus("dash-username", "No username on this phone yet. Choose one on the home screen.");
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
    var savedId = null;
    try {
      var raw96 = localStorage.getItem(API96_KEY);
      var parsed96 = raw96 ? JSON.parse(raw96) : null;
      savedId = parsed96 && parsed96.id
        ? (parsed96.x === saved.publicKey.x ? parsed96.id : null) : raw96;
    } catch (error) {
      savedId = localStorage.getItem(API96_KEY);
    }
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
        public_key_jwk: {
          kty: "EC", crv: "P-256",
          x: saved.publicKey.x, y: saved.publicKey.y,
        },
      }).then(function (result) {
        if (!result || !result.ok || !result.device_id || !result.challenge) {
          throw new Error("register refused");
        }
        localStorage.setItem(API96_KEY, JSON.stringify({ id: result.device_id, x: saved.publicKey.x }));
        return { deviceId: result.device_id, challenge: result.challenge };
      });
    }).then(function (ready) {
      return signWithSavedKey("96-ignition|" + ready.deviceId +
        "|" + ready.challenge).then(function (signature) {
        return api96Post("/api96/ignition", {
          device_id: ready.deviceId, challenge: ready.challenge,
          signature: signature,
        });
      });
    }).then(function (result) {
      if (result && result.ok && result.ignition === "on") {
        setStatus("dash-protection", "Protected by 96");
      }
    }).catch(function () { /* fail-soft, no technical words */ });
  }


  // This phone must authenticate before it signs the candidate public key.
  document.getElementById("dash-transfer-approve").addEventListener("click",async function() {
    var button=this;
    document.getElementById("dash-transfer-code").value="";
    button.disabled=true;
    try {
      var request=window.Simple96Transfer.readRequest(document.getElementById("dash-transfer-request").value);
      var username=myUsername();
      if(request.username!==username || !savedKeypair())throw new Error("Request must belong to your signed-in account.");
      var payload=window.Simple96Transfer.payload("reclaim",username,localStorage.getItem(DEVICE_KEY)||"",request.deviceKeyId,request.publicKey);
      await window.Simple96Fingerprint.ask();
      var signature=await signWithSavedKey(payload);
      document.getElementById("dash-transfer-code").value=signature;
      setStatus("dash-transfer-status","Copy the approval code to your new phone. This phone will stop receiving messages after transfer.","success");
    } catch(error) {
      setStatus("dash-transfer-status","Request refused or fingerprint cancelled.","warning");
    } finally {button.disabled=false;}
  });

  // Refresh device key: the current key signs the new key in, then
  // this phone keeps only the new key.
  document.getElementById("dash-rotate").addEventListener("click", function () {
    var username = myUsername();
    if (!username || !savedKeypair()) {
      setStatus("dash-safety", "Choose and connect your username on the home screen first.");
      return;
    }
    setStatus("dash-safety", "Refreshing this phone's protection…");
    var newDeviceId = window.Simple96Transfer.newId();
    window.Simple96Fingerprint.ask().then(function() {return crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true,
      ["sign", "verify"]);})
      .then(function (pair) {
        return Promise.all([
          crypto.subtle.exportKey("jwk", pair.privateKey),
          crypto.subtle.exportKey("jwk", pair.publicKey),
        ]);
      })
      .then(function (jwks) {
        var payload = window.Simple96Transfer.payload("rotate",username,localStorage.getItem(DEVICE_KEY)||"",newDeviceId,jwks[1]);
        return Promise.all([signWithSavedKey(payload),crypto.subtle.importKey("jwk",jwks[0],{name:"ECDSA",namedCurve:"P-256"},false,["sign"]).then(function(key){return crypto.subtle.sign({name:"ECDSA",hash:"SHA-256"},key,new TextEncoder().encode(payload));}).then(bytesToBase64Url)]).then(function (signatures) {
          return postJson("/rotate", {
            username: username, deviceKeyId: newDeviceId,
            publicKey: jwks[1], signature: signatures[0], newDeviceSignature:signatures[1],
          }).then(function (result) {
            if (!result.json.ok) throw new Error("refused");
            localStorage.setItem(KEYPAIR_KEY,
              JSON.stringify({ privateKey: jwks[0], publicKey: jwks[1] }));
            localStorage.setItem(DEVICE_KEY, newDeviceId);
            localStorage.removeItem(API96_KEY);
            setStatus("dash-safety", "Phone protection refreshed. This phone is safe to keep using.");
            protect96();
          });
        });
      })
      .catch(function () {
        setStatus("dash-safety", "Could not refresh phone protection. Try again.");
      });
  });

  // Remove this phone: two taps, so it never happens by accident.
  var revokeArmed = false;
  document.getElementById("dash-revoke").addEventListener("click", function () {
    var username = myUsername();
    if (!username || !savedKeypair()) {
      setStatus("dash-safety", "Choose and connect your username on the home screen first.");
      return;
    }
    if (!revokeArmed) {
      revokeArmed = true;
      document.getElementById("dash-revoke").textContent = "Tap again to remove this phone";
      setStatus("dash-safety",
        "This releases @" + username + " permanently. Transfer first if you want to keep it.");
      return;
    }
    var deviceId = localStorage.getItem(DEVICE_KEY) || "";
    var payload = JSON.stringify(["simple96", "revoke", username, deviceId]);
    signWithSavedKey(payload).then(function (signature) {
      return postJson("/revoke", { username: username, signature: signature });
    }).then(function (result) {
      if (!result.json.ok) throw new Error("refused");
      revokeArmed = false;
      document.getElementById("dash-revoke").textContent = "Remove this phone";
      setStatus("dash-safety",
        "This phone is removed. @" + username + " is released.");
      refreshConnection();
    }).catch(function () {
      revokeArmed = false;
      document.getElementById("dash-revoke").textContent = "Remove this phone";
      setStatus("dash-safety", "Could not remove this phone. Check your connection and try again.");
    });
  });

  // Settings toggle: let friends find me by email or phone.
  // Only scrambled codes leave this phone; the state shown is the
  // state the server confirmed, never a guess.
  function normalizeEmail(raw) { return String(raw || "").trim().toLowerCase(); }
  function normalizePhone(raw) { return String(raw || "").replace(/[\s\-()]/g, ""); }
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
  function showDiscoverState(json) {
    var linked = [];
    if (json.hasEmail) linked.push("email");
    if (json.hasPhone) linked.push("phone");
    document.getElementById("dash-privacy-toggle").checked = Boolean(json.enabled);
    // Header call sign connects to calls (Sultan 2026-12-26).
  document.getElementById("header-call").addEventListener("click", function () {
    location.href = "app.html#calls";
  });
  document.getElementById("dash-privacy-toggle").disabled = false;
  }
  function refreshDiscoverState() {
    var username = myUsername();
    if (!username || !savedKeypair()) {
      return;
    }
    signWithSavedKey(JSON.stringify(["simple96", "discover-status", username]))
      .then(function (signature) {
        return postJson("/discover/status",
          { username: username, signature: signature });
      })
      .then(function (result) {
        if (!result.json.ok) throw new Error("refused");
        showDiscoverState(result.json);
      })
      .catch(function () {
      });
  }
  function setDiscover(enabled) {
    var username = myUsername();
    if (!username || !savedKeypair()) {
      document.getElementById("dash-privacy-toggle").checked = !enabled;
      return;
    }
    var email = ""; var phone = "";
    try { email = localStorage.getItem("simple96_connected_gmail") || ""; } catch (e) {}
    try { phone = localStorage.getItem("simple96_phone") || ""; } catch (e) {}
    if (enabled && email && !/^[^\s@]+@gmail\.com$/.test(normalizeEmail(email))) {
      document.getElementById("dash-privacy-toggle").checked = !enabled;
      return;
    }
    if (enabled && phone && !/^\+[1-9]\d{7,14}$/.test(normalizePhone(phone))) {
      document.getElementById("dash-privacy-toggle").checked = !enabled;
      return;
    }
    Promise.all([
      enabled && email ? discoverHash("email", email) : Promise.resolve(null),
      enabled && phone ? discoverHash("phone", phone) : Promise.resolve(null),
    ]).then(function (hashes) {
      var payload = JSON.stringify(["simple96", "discover-toggle", username,
        enabled, hashes[0], hashes[1]]);
      return signWithSavedKey(payload).then(function (signature) {
        return postJson("/discover/toggle", {
          username: username, enabled: enabled,
          emailHash: hashes[0], phoneHash: hashes[1], signature: signature,
        });
      });
    }).then(function (result) {
      if (!result.json.ok) throw new Error("refused");
      showDiscoverState(result.json);
    }).catch(function () {
      refreshDiscoverState();
    });
  }
  // Header call sign connects to calls (Sultan 2026-12-26).
  document.getElementById("header-call").addEventListener("click", function () {
    location.href = "app.html#calls";
  });
  document.getElementById("dash-privacy-toggle").addEventListener("change", function () {
    setDiscover(this.checked);
  });

  // Sign out asks fingerprint first (Sultan 2026-12-26). Cancel or
  // no fingerprint = stay signed in, clear red warning. Only a
  // confirmed fingerprint clears the session and goes home.
  document.getElementById("dash-sign-out")
    .addEventListener("click", function () {
      var button = document.getElementById("dash-sign-out");
      button.disabled = true;
      setStatus("dash-signout-status",
        "Confirm with your fingerprint to sign out…");
      window.Simple96Fingerprint.ask().then(function () {
        try { localStorage.removeItem("simple96_session"); }
        catch (error) {}
        try { localStorage.setItem("simple96_signed_out", "1"); }
        catch (error) {}
        try { localStorage.setItem("simple96_welcome_tab", "login"); }
        catch (error) {}
        location.replace("index.html#login");
      }).catch(function () {
        button.disabled = false;
        setStatus("dash-signout-status",
          "Fingerprint cancelled. You are still signed in.", "warning");
      });
    });

  refreshConnection();
  refreshDiscoverState();
  // No background 96 check per load (request budget).
})();
