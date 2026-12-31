// Simple 96 fingerprint confirm (Sultan 2026-12-26): real WebAuthn
// platform prompt on this phone (fingerprint / face / screen lock).
// Shared by the app and dashboard sign-out gates. First use enrols
// a passkey for this site; later uses verify with it. The promise
// resolves only on a confirmed fingerprint; cancel or no
// fingerprint rejects, so the caller stays exactly as it was.
// Honest limit: the challenge is generated on this phone and the
// assertion is never sent to or verified by the server (no server
// WebAuthn verification exists), so this is local user
// confirmation only. Server identity proof is the device-key
// signed register proof plus the mandatory 96 check in home.js.
(function () {
  var PASSKEY_KEY = "simple96_passkey_id";
  var DEVICE_KEY = "simple96_device_id";
  var NAME_KEY = "simple96_username";

  function bytesToBase64Url(buffer) {
    var bytes = new Uint8Array(buffer);
    var binary = "";
    bytes.forEach(function (byte) { binary += String.fromCharCode(byte); });
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_")
      .replace(/=+$/, "");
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
  function deviceId() {
    var id = null;
    try { id = localStorage.getItem(DEVICE_KEY); } catch (error) {}
    if (!id) {
      const randomBytes = crypto.getRandomValues(new Uint8Array(16));
id = "device-" + Array.from(randomBytes).map(b => b.toString(16).padStart(2, '0')).join('');
      try { localStorage.setItem(DEVICE_KEY, id); } catch (error) {}
    }
    return id;
  }
  function verify(credentialId) {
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
        try {
          localStorage.setItem(PASSKEY_KEY,
            bytesToBase64Url(credential.rawId));
        } catch (error) {}
      });
  }
  function enrol() {
    var name = "";
    try { name = localStorage.getItem(NAME_KEY) || ""; } catch (error) {}
    var label = /^[a-z0-9][a-z0-9._]*[a-z0-9]$/.test(name)
      ? name : "simple96-user";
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
      try {
        localStorage.setItem(PASSKEY_KEY,
          bytesToBase64Url(credential.rawId));
      } catch (error) {}
    }).catch(function (error) {
      // A passkey already exists on this phone: verify with it.
      if (error && error.name === "InvalidStateError") {
        return verify(null);
      }
      throw error;
    });
  }
  function ask() {
    if (!window.PublicKeyCredential || !navigator.credentials ||
        !navigator.credentials.create || !navigator.credentials.get) {
      return Promise.reject(Object.assign(new Error("unavailable"),
        { name: "NotSupportedError" }));
    }
    var availability =
      PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable
        ? PublicKeyCredential
            .isUserVerifyingPlatformAuthenticatorAvailable()
        : Promise.resolve(true);
    return availability.then(function (available) {
      if (!available) {
        throw Object.assign(new Error("unavailable"),
          { name: "NotSupportedError" });
      }
      var savedId = null;
      try { savedId = localStorage.getItem(PASSKEY_KEY); }
      catch (error) {}
      return savedId ? verify(savedId) : enrol();
    }).catch(function (error) {
      // Stale saved passkey (deleted on phone): enrol fresh once.
      var savedId = null;
      try { savedId = localStorage.getItem(PASSKEY_KEY); }
      catch (ignored) {}
      if (savedId && error && error.name !== "NotAllowedError" &&
          error.name !== "NotSupportedError") {
        try { localStorage.removeItem(PASSKEY_KEY); } catch (ignored) {}
        return enrol();
      }
      throw error;
    });
  }

  window.Simple96Fingerprint = { ask: ask };
})();
