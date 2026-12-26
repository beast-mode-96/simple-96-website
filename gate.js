// Simple 96 gate: inside pages (app, dashboard) open only after
// log in / sign up on this browser. Runs in <head>, before the page
// body renders, so nothing inside is shown before the redirect.
(function () {
  "use strict";
  var username = "";
  var session = "";
  try {
    username = localStorage.getItem("simple96_username") || "";
    session = localStorage.getItem("simple96_session") || "";
  } catch (error) {}
  var signedUp = /^[a-z0-9_]{3,24}$/.test(
    String(username).trim().toLowerCase()) && session === "1";
  if (!signedUp) {
    var contact = new URLSearchParams(location.search).get("contact");
    location.replace("index.html" + (contact
      ? "?contact=" + encodeURIComponent(contact) : ""));
  }
})();
