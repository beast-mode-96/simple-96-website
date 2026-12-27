// Simple 96 gate: inside pages (app, dashboard) open only after
// log in / sign up on this browser. Runs in <head>, before the page
// body renders, so nothing inside is shown before the redirect.
// Refresh stays signed in: a saved account on this phone restores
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
    // Session flag lost (refresh / browser cleanup) but this phone
    // never signed out: restore it instead of kicking home.
    try { localStorage.setItem("simple96_session", "1"); }
    catch (error) {}
    signedUp = true;
  }
  // Pre-paint exact app view so refresh never flashes Chats.
  try {
    if (/\/app(?:\.html)?$/.test(location.pathname)) {
      var navState = {};
      try { navState = JSON.parse(localStorage.getItem("simple96_nav_state") || "{}") || {}; } catch (e) {}
      var routeView = String(location.hash || "").replace(/^#/, "").split("/")[0];
      var views = ["chats", "chat", "calls", "contacts", "settings", "info"];
      var restoreView = views.indexOf(routeView) !== -1 ? routeView
        : views.indexOf(navState.view) !== -1 ? navState.view
        : localStorage.getItem("simple96_view");
      if (views.indexOf(restoreView) !== -1) {
        document.documentElement.setAttribute("data-restore-view", restoreView);
      }
    }
  } catch (error) {}
  if (!signedUp) {
    var contact = new URLSearchParams(location.search).get("contact");
    location.replace("index.html" + (contact
      ? "?contact=" + encodeURIComponent(contact) : ""));
  }

  // Fresh-version check: a restored/back-forward or long-open page
  // reloads once when a newer build is live. Hash, login, view and
  // Calls category stay in place; the session guard stops loops.
  var currentVersion = "";
  try {
    currentVersion = new URL(document.currentScript.src)
      .searchParams.get("v") || "";
  } catch (error) {}
  var checkingVersion = false;
  var lastVersionCheck = Date.now(); // first paint: zero extra requests
  function checkForNewVersion() {
    if (!currentVersion || checkingVersion ||
        Date.now() - lastVersionCheck < 300000) return;
    checkingVersion = true;
    lastVersionCheck = Date.now();
    fetch(location.pathname, { cache: "no-store",
      credentials: "same-origin" })
      .then(function (response) { return response.text(); })
      .then(function (html) {
        var match = html.match(/gate\.js\?v=([A-Za-z0-9_-]+)/);
        if (!match || match[1] === currentVersion) return;
        var guard = "";
        try { guard = sessionStorage.getItem("simple96_reloaded_for") || ""; }
        catch (error) {}
        if (guard === match[1]) return;
        try { sessionStorage.setItem("simple96_reloaded_for", match[1]); }
        catch (error) {}
        location.reload();
      })
      .catch(function () {})
      .then(function () { checkingVersion = false; });
  }
  window.addEventListener("pageshow", checkForNewVersion);
  document.addEventListener("visibilitychange", function () {
    if (!document.hidden) checkForNewVersion();
  });
})();
