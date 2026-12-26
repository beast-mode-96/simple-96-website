// Simple 96 gate: inside pages (app, dashboard) open only after
// log in / sign up on this browser. Runs in <head>, before the page
// body renders, so nothing inside is shown before the redirect.
// Refresh stays signed in: a saved account on this device restores
// the session unless the person explicitly signed out (Sultan
// 2026-12-26: refresh must not go back home).
(function () {
  "use strict";
  var username = "";
  var session = "";
  var signedOut = "";
  var hasDevice = false;
  try {
    username = localStorage.getItem("simple96_username") || "";
    session = localStorage.getItem("simple96_session") || "";
    signedOut = localStorage.getItem("simple96_signed_out") || "";
    hasDevice = !!localStorage.getItem("simple96_device_keypair");
  } catch (error) {}
  var validName = /^[a-z0-9_]{3,24}$/.test(
    String(username).trim().toLowerCase());
  var signedUp = validName && session === "1";
  if (!signedUp && validName && hasDevice && signedOut !== "1") {
    // Session flag lost (refresh / browser cleanup) but this device
    // never signed out: restore it instead of kicking home.
    try { localStorage.setItem("simple96_session", "1"); }
    catch (error) {}
    signedUp = true;
  }
  if (!signedUp) {
    var contact = new URLSearchParams(location.search).get("contact");
    location.replace("index.html" + (contact
      ? "?contact=" + encodeURIComponent(contact) : ""));
  }
})();
