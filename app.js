// Simple 96 website prototype. Everything here stays on this device:
// no message is sent to or stored on any server.
(function () {
  var NAME_KEY = "simple96_username";
  var MSG_KEY = "simple96_messages";

  function normalize(raw) {
    return String(raw || "").trim().toLowerCase();
  }

  function validateUsername(raw) {
    var name = normalize(raw);
    if (name.length < 3 || name.length > 20) {
      return { ok: false, reason: "Username must be 3 to 20 characters." };
    }
    if (!/^[a-z0-9][a-z0-9._]*[a-z0-9]$/.test(name) || name.indexOf("..") !== -1) {
      return {
        ok: false,
        reason: "Use letters, numbers, dots or underscores, starting and ending with a letter or number.",
      };
    }
    return { ok: true, username: name };
  }

  function loadMessages() {
    try {
      return JSON.parse(localStorage.getItem(MSG_KEY) || "[]");
    } catch (error) {
      return [];
    }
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
      bubble.className = "bubble";
      bubble.textContent = item.body;
      var meta = document.createElement("small");
      meta.textContent = "To " + item.to + " · saved on this device only";
      bubble.appendChild(meta);
      box.appendChild(bubble);
    });
  }

  document.getElementById("check-name").addEventListener("click", function () {
    var status = document.getElementById("name-status");
    var check = validateUsername(document.getElementById("username").value);
    if (!check.ok) {
      status.textContent = check.reason;
      return;
    }
    localStorage.setItem(NAME_KEY, check.username);
    status.textContent =
      "@" + check.username + " looks valid and is saved on this device. " +
      "Live availability is not checked yet, because the username directory is not connected in this prototype.";
  });

  function callNotConnected(kind) {
    var contact = normalize(document.getElementById("contact").value);
    var status = document.getElementById("call-status");
    if (!validateUsername(contact).ok) {
      status.textContent = "Enter a valid contact username first.";
      return;
    }
    status.textContent =
      kind + " call to @" + contact + " cannot start yet: live signaling is not connected " +
      "in this prototype. No fake call was started.";
  }

  document.getElementById("audio-call").addEventListener("click", function () {
    callNotConnected("Audio");
  });
  document.getElementById("video-call").addEventListener("click", function () {
    callNotConnected("Video");
  });

  document.getElementById("send").addEventListener("click", function () {
    var contact = normalize(document.getElementById("contact").value);
    var body = document.getElementById("message").value.trim();
    var status = document.getElementById("call-status");
    if (!validateUsername(contact).ok) {
      status.textContent = "Enter a valid contact username first.";
      return;
    }
    if (!body) {
      status.textContent = "Write a text message first.";
      return;
    }
    var messages = loadMessages();
    messages.push({ to: contact, body: body, at: new Date().toISOString() });
    localStorage.setItem(MSG_KEY, JSON.stringify(messages));
    document.getElementById("message").value = "";
    status.textContent = "Saved on this device only. It will send when live signaling is connected.";
    renderMessages();
  });

  var savedName = localStorage.getItem(NAME_KEY);
  if (savedName) {
    document.getElementById("username").value = savedName;
    document.getElementById("name-status").textContent =
      "@" + savedName + " is saved on this device. Live availability is not checked in this prototype.";
  }
  renderMessages();
})();
