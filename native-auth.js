(function () {
  "use strict";
  var CLIENT_ID = "382526795992-ddk7920ogs59lnk2anum26u3aljpqfso.apps.googleusercontent.com";
  var params = new URLSearchParams(location.search);
  var nonce = params.get("nonce") || "";
  var btn = document.getElementById("connect");
  var status = document.getElementById("status");
  var ret = document.getElementById("return");
  var started = false, returnUrl = "";
  function fail(msg) { status.textContent = msg; btn.disabled = false; started = false; }
  function start() {
    if (started) return;
    if (!window.google || !google.accounts || !google.accounts.oauth2) {
      status.textContent = "Google is loading…"; return;
    }
    started = true; btn.disabled = true; status.textContent = "Opening Google…";
    var client = google.accounts.oauth2.initTokenClient({
      client_id: CLIENT_ID,
      scope: "email https://www.googleapis.com/auth/drive.appdata",
      callback: function (response) {
        if (!response || !response.access_token) return fail("Gmail was not connected. Tap Connect Gmail to try again.");
        status.textContent = "Gmail connected. Returning to Simple 96…";
        fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
          headers: { Authorization: "Bearer " + response.access_token }
        }).then(function (r) { if (!r.ok) throw new Error("userinfo"); return r.json(); })
        .then(function (info) {
          if (!info || !info.email) throw new Error("no email");
          returnUrl = "simple96://auth#email=" + encodeURIComponent(info.email) +
            "&token=" + encodeURIComponent(response.access_token) +
            "&nonce=" + encodeURIComponent(nonce);
          ret.hidden = false;
          location.replace(returnUrl);
        }).catch(function () { fail("Gmail connected, but the address could not be read. Tap Connect Gmail to try again."); });
      },
      error_callback: function () { fail("Gmail was not connected. Tap Connect Gmail to try again."); }
    });
    client.requestAccessToken();
  }
  btn.addEventListener("click", start);
  ret.addEventListener("click", function () { if (returnUrl) location.replace(returnUrl); });
  var tries = 0;
  var timer = setInterval(function () {
    tries++;
    if (window.google && google.accounts && google.accounts.oauth2) { clearInterval(timer); start(); }
    else if (tries > 40) { clearInterval(timer); fail("Google could not load. Check your connection, then tap Connect Gmail."); }
  }, 250);
})();
