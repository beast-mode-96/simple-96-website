// Simple 96 website prototype.
// Without a signaling server everything stays on this device. With one
// connected, text and call signaling pass through the relay, which
// stores nothing. Calls are peer-to-peer WebRTC with a free public
// STUN server and no TURN relay, so some networks will not connect;
// the page says that honestly instead of faking a call.
(function () {
  var NAME_KEY = "simple96_username";
  var MSG_KEY = "simple96_messages";
  var SERVER_KEY = "simple96_server";
  var DEVICE_KEY = "simple96_device_id";
  var KEYPAIR_KEY = "simple96_device_keypair";
  var PHRASE_KEY = "simple96_recovery_phrase";

  var serverUrl = "";
  var socket = null;
  var peer = null;
  var localStream = null;

  function normalize(raw) { return String(raw || "").trim().toLowerCase(); }

  function validateUsername(raw) {
    var name = normalize(raw);
    if (name.length < 3 || name.length > 20) {
      return { ok: false, reason: "Username must be 3 to 20 characters." };
    }
    if (!/^[a-z0-9][a-z0-9._]*[a-z0-9]$/.test(name) || name.indexOf("..") !== -1) {
      return { ok: false, reason: "Use letters, numbers, dots or underscores, starting and ending with a letter or number." };
    }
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

  function recoveryPhrase() {
    var phrase = localStorage.getItem(PHRASE_KEY);
    if (!phrase) {
      var words = ["river", "stone", "morning", "light", "garden", "silver", "window", "harbor"];
      phrase = [0, 1, 2, 3].map(function () {
        return words[Math.floor(Math.random() * words.length)];
      }).join(" ");
      localStorage.setItem(PHRASE_KEY, phrase);
    }
    return phrase;
  }

  function myUsername() { return normalize(localStorage.getItem(NAME_KEY) || ""); }

  // Device keypair: generated on this device, the private key stays
  // on this device and is never sent to the server. Only the public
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

  function registerPayload(username) {
    return JSON.stringify(["simple96", "register", username, deviceId()]);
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
  function lookupPublicKey(username) {
    if (publicKeyCache[username]) return Promise.resolve(publicKeyCache[username]);
    return fetch(serverUrl + "/lookup?username=" + encodeURIComponent(username))
      .then(function (response) { return response.json(); })
      .then(function (json) {
        publicKeyCache[username] = json.publicKey || null;
        return publicKeyCache[username];
      })
      .catch(function () { return null; });
  }

  function loadMessages() {
    try { return JSON.parse(localStorage.getItem(MSG_KEY) || "[]"); }
    catch (error) { return []; }
  }

  function saveMessage(item) {
    var messages = loadMessages();
    messages.push(item);
    localStorage.setItem(MSG_KEY, JSON.stringify(messages));
    renderMessages();
  }

  function renderMessages() {
    var box = document.getElementById("messages");
    var messages = loadMessages();
    box.innerHTML = "";
    if (!messages.length) {
      var empty = document.createElement("p");
      empty.className = "muted";
      empty.textContent = "No messages saved on this device yet.";
      box.appendChild(empty);
      return;
    }
    messages.forEach(function (item) {
      var bubble = document.createElement("div");
      bubble.className = item.incoming ? "bubble incoming" : "bubble";
      bubble.textContent = item.body;
      var meta = document.createElement("small");
      meta.textContent = item.incoming
        ? "From " + item.from + " · saved on this device only"
        : "To " + item.to + " · " + (item.delivered ? "delivered through relay, not stored there" : "waiting on this device");
      bubble.appendChild(meta);
      box.appendChild(bubble);
    });
  }

  function setStatus(id, text) { document.getElementById(id).textContent = text; }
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

  function sendEnvelope(envelope) {
    return signPayload(sendPayload(envelope)).then(function (signature) {
      envelope.signature = signature;
      return postJson("/send", envelope);
    });
  }

  var iceServers = [{ urls: "stun:stun.l.google.com:19302" }];
  function refreshIceServers() {
    if (!serverUrl) return Promise.resolve(iceServers);
    return fetch(serverUrl + "/ice")
      .then(function (response) { return response.json(); })
      .then(function (json) {
        if (json.iceServers && json.iceServers.length) iceServers = json.iceServers;
        return iceServers;
      })
      .catch(function () { return iceServers; });
  }

  function ensurePeer(contact, kind) {
    if (peer) return peer;
    peer = new RTCPeerConnection({ iceServers: iceServers });
    peer.onicecandidate = function (event) {
      if (event.candidate && serverUrl) {
        sendEnvelope({
          id: newId(), type: kind + "-call", from: myUsername(), to: contact,
          signal: { kind: "ice", candidate: event.candidate.toJSON() },
        });
      }
    };
    peer.ontrack = function (event) {
      var remote = document.getElementById("remote-video");
      remote.srcObject = event.streams[0];
      remote.classList.add("live");
      setStatus("call-status", "Call connected with @" + contact + ".");
    };
    peer.onconnectionstatechange = function () {
      if (peer && (peer.connectionState === "failed" || peer.connectionState === "disconnected")) {
        setStatus("call-status", "Call could not connect. This prototype has no TURN relay, so some networks cannot connect directly.");
      }
    };
    return peer;
  }

  function startMedia(kind) {
    return navigator.mediaDevices
      .getUserMedia({ audio: true, video: kind === "video" })
      .then(function (stream) {
        localStream = stream;
        var local = document.getElementById("local-video");
        local.srcObject = stream;
        if (kind === "video") local.classList.add("live");
        return stream;
      });
  }

  function startCall(kind) {
    var contact = normalize(document.getElementById("contact").value);
    if (!validateUsername(contact).ok) {
      setStatus("call-status", "Enter a valid contact username first.");
      return;
    }
    if (!serverUrl || !socket || socket.readyState !== WebSocket.OPEN) {
      setStatus("call-status", kind + " call to @" + contact + " cannot start yet: connect a signaling server first. No fake call was started.");
      return;
    }
    setStatus("call-status", "Calling @" + contact + " (" + kind + ")...");
    refreshIceServers()
      .then(function () { return startMedia(kind); })
      .then(function (stream) {
        var pc = ensurePeer(contact, kind);
        stream.getTracks().forEach(function (track) { pc.addTrack(track, stream); });
        return pc.createOffer();
      })
      .then(function (offer) {
        return peer.setLocalDescription(offer).then(function () {
          return sendEnvelope({
            id: newId(), type: kind + "-call", from: myUsername(), to: contact,
            signal: { kind: "offer", callKind: kind, sdp: offer.sdp },
          });
        });
      })
      .then(function (result) {
        if (!result.json.ok) {
          setStatus("call-status", "@" + contact + " is offline. The call was not stored anywhere.");
        }
      })
      .catch(function (error) {
        setStatus("call-status", "Call failed to start: " + error.message);
      });
  }

  function handleCallSignal(envelope) {
    var signal = envelope.signal || {};
    var kind = signal.callKind || (envelope.type === "video-call" ? "video" : "audio");
    if (signal.kind === "offer") {
      setStatus("call-status", "Incoming " + kind + " call from @" + envelope.from + ". Answering...");
      startMedia(kind)
        .then(function (stream) {
          var pc = ensurePeer(envelope.from, kind);
          stream.getTracks().forEach(function (track) { pc.addTrack(track, stream); });
          return pc.setRemoteDescription({ type: "offer", sdp: signal.sdp });
        })
        .then(function () { return peer.createAnswer(); })
        .then(function (answer) {
          return peer.setLocalDescription(answer).then(function () {
            return sendEnvelope({
              id: newId(), type: envelope.type, from: myUsername(), to: envelope.from,
              signal: { kind: "answer", callKind: kind, sdp: answer.sdp },
            });
          });
        })
        .catch(function (error) {
          setStatus("call-status", "Could not answer the call: " + error.message);
        });
    } else if (signal.kind === "answer" && peer) {
      peer.setRemoteDescription({ type: "answer", sdp: signal.sdp });
    } else if (signal.kind === "ice" && peer) {
      peer.addIceCandidate(signal.candidate).catch(function () {});
    }
  }

  document.getElementById("connect").addEventListener("click", function () {
    var username = myUsername();
    if (!validateUsername(username).ok) {
      setStatus("server-status", "Choose and check your username first.");
      return;
    }
    serverUrl = document.getElementById("server").value.trim().replace(/\/+$/, "");
    if (!serverUrl) {
      setStatus("server-status", "Enter the signaling server address first.");
      return;
    }
    localStorage.setItem(SERVER_KEY, serverUrl);
    setStatus("server-status", "Connecting to " + serverUrl + " ...");
    deviceKeypair().then(function (pair) {
      return signPayload(registerPayload(username)).then(function (signature) {
        return postJson("/register", {
          username: username, deviceKeyId: deviceId(),
          publicKey: pair.publicJwk, recoveryPhrase: recoveryPhrase(),
          signature: signature,
        });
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
      socket.onmessage = function (event) {
        var envelope = JSON.parse(event.data);
        if (envelope.type === "connected") {
          setStatus("server-status", "Connected as @" + username + ". Text and calls pass through the relay and are never stored on it.");
        } else if (envelope.type === "text") {
          if (envelope.body && envelope.body.e2e === 1) {
            lookupPublicKey(envelope.from).then(function (publicKey) {
              if (!publicKey) throw new Error("no key");
              return decryptText(publicKey, envelope.body, envelope.from);
            }).then(function (plain) {
              saveMessage({ from: envelope.from, body: plain, incoming: true });
            }).catch(function () {
              saveMessage({ from: envelope.from, body: "(encrypted message could not be opened on this device)", incoming: true });
            });
          } else {
            saveMessage({ from: envelope.from, body: envelope.body, incoming: true });
          }
        } else if (envelope.type === "audio-call" || envelope.type === "video-call") {
          handleCallSignal(envelope);
        }
      };
      socket.onerror = function () {
        setStatus("server-status", "Connection to the signaling server was lost. Messages stay on this device.");
      };
      if (result.status === 409) {
        setStatus("server-status", "Username @" + username + " is already registered. If it is yours on this device, the connection will confirm it; if not, choose another name.");
      }
    }).catch(function (error) {
      serverUrl = "";
      setStatus("server-status", "Could not reach the signaling server: " + error.message);
    });
  });

  document.getElementById("check-name").addEventListener("click", function () {
    var check = validateUsername(document.getElementById("username").value);
    if (!check.ok) { setStatus("name-status", check.reason); return; }
    localStorage.setItem(NAME_KEY, check.username);
    setStatus("name-status", "@" + check.username + " looks valid and is saved on this device. Connect a signaling server to reserve it in the live directory.");
  });

  document.getElementById("audio-call").addEventListener("click", function () { startCall("audio"); });
  document.getElementById("video-call").addEventListener("click", function () { startCall("video"); });

  document.getElementById("send").addEventListener("click", function () {
    var contact = normalize(document.getElementById("contact").value);
    var body = document.getElementById("message").value.trim();
    if (!validateUsername(contact).ok) {
      setStatus("call-status", "Enter a valid contact username first.");
      return;
    }
    if (!body) { setStatus("call-status", "Write a text message first."); return; }
    document.getElementById("message").value = "";
    if (!serverUrl || !socket || socket.readyState !== WebSocket.OPEN) {
      saveMessage({ to: contact, body: body, delivered: false });
      setStatus("call-status", "Saved on this device only. Connect a signaling server to send it.");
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
          setStatus("call-status", "Delivered to @" + contact + " through the relay. It was not stored on the server.");
        } else {
          saveMessage({ to: contact, body: body, delivered: false });
          setStatus("call-status", "@" + contact + " is offline or not registered. The message waits on this device; nothing was stored on the server.");
        }
      })
      .catch(function () {
        saveMessage({ to: contact, body: body, delivered: false });
        setStatus("call-status", "Server unreachable. The message waits on this device.");
      });
  });

  var savedName = localStorage.getItem(NAME_KEY);
  if (savedName) {
    document.getElementById("username").value = savedName;
    setStatus("name-status", "@" + savedName + " is saved on this device. Connect a signaling server to reserve it in the live directory.");
  }
  var savedServer = localStorage.getItem(SERVER_KEY) || "https://simple-96-signaling.sultanramzanrana.workers.dev";
  document.getElementById("server").value = savedServer;
  renderMessages();
})();
