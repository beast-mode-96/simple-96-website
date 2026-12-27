// Simple 96 service worker: push wake-ups only.
// The push payload carries only type/from/callKind, never message
// or location content, so every notification here is generic.
// A foreground app suppresses the notification; a tap opens the
// right conversation or the calls view.
"use strict";

self.addEventListener("install", function (event) {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", function (event) {
  event.waitUntil(self.clients.claim());
});

function pushData(event) {
  var data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (error) {
    data = {};
  }
  var from = String(data.from || "").trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9._]*[a-z0-9]$/.test(from)) from = "";
  var type = ["message", "call", "missed"].indexOf(data.type) !== -1
    ? data.type : "message";
  var callKind = data.callKind === "video" ? "video" : "audio";
  return { type: type, from: from, callKind: callKind };
}

function notificationFor(data) {
  var who = data.from ? "@" + data.from : "Someone";
  if (data.type === "call") {
    return {
      title: "Simple 96",
      body: "Incoming " + data.callKind + " call from " + who,
      tag: "simple96-call-" + data.from,
      requireInteraction: true,
      renotify: true,
    };
  }
  if (data.type === "missed") {
    return {
      title: "Simple 96",
      body: "Missed " + data.callKind + " call from " + who,
      tag: "simple96-missed-" + data.from,
      requireInteraction: false,
      renotify: true,
    };
  }
  return {
    title: "Simple 96",
    body: who + " sent you a message",
    tag: "simple96-message-" + data.from,
    requireInteraction: false,
    renotify: false,
  };
}

function targetUrl(data) {
  if (data.type === "message" && data.from) {
    return "app.html#chat/" + encodeURIComponent(data.from);
  }
  return "app.html#calls/all";
}

self.addEventListener("push", function (event) {
  var data = pushData(event);
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true })
      .then(function (clients) {
        var foreground = clients.some(function (client) {
          return client.focused || client.visibilityState === "visible";
        });
        if (foreground) return null;
        var note = notificationFor(data);
        return self.registration.showNotification(note.title, {
          body: note.body,
          tag: note.tag,
          renotify: note.renotify,
          requireInteraction: note.requireInteraction,
          // No icon: Chrome Android silently drops notifications
          // with an SVG icon; the default icon always shows.
          data: {
            type: data.type,
            from: data.from,
            callKind: data.callKind,
            url: targetUrl(data),
          },
        });
      })
      .catch(function () {})
  );
});

self.addEventListener("notificationclick", function (event) {
  event.notification.close();
  var data = event.notification.data || {};
  var url = typeof data.url === "string" && data.url.indexOf("app.html") === 0
    ? data.url : "app.html#chats";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true })
      .then(function (clients) {
        for (var i = 0; i < clients.length; i += 1) {
          var client = clients[i];
          if (new URL(client.url).origin === self.location.origin) {
            if (client.navigate) {
              return client.navigate(url).then(function (navigated) {
                return (navigated || client).focus();
              }).catch(function () { return client.focus(); });
            }
            return client.focus();
          }
        }
        return self.clients.openWindow(url);
      })
      .catch(function () {})
  );
});

// The browser may rotate the subscription; the app re-registers
// the fresh one on next load (permission already granted). Nothing
// is requested here and no content is involved.
self.addEventListener("pushsubscriptionchange", function (event) {
  event.waitUntil(Promise.resolve());
});
