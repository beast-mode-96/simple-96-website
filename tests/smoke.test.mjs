import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const app = readFileSync(new URL("../app.js", import.meta.url), "utf8");
const theme = readFileSync(new URL("../theme.css", import.meta.url), "utf8");

test("only text, audio call and video call are offered", () => {
  assert.match(html, /Text message/);
  assert.match(html, /Audio call/);
  assert.match(html, /Video call/);
  assert.match(html, /No status, no story, no channel/);
});

test("honest prototype status, no fake call", () => {
  assert.match(html, /Early version/);
  assert.match(app, /Tap Connect first, then call/);
});

test("messages stay on this device; relay stores nothing", () => {
  assert.match(app, /localStorage/);
  assert.match(app, /Messages stay on your device/);
  assert.match(app, /waiting on this device/);
});

test("signaling connect and WebRTC call wiring exist", () => {
  assert.match(app, /new WebSocket/);
  assert.match(app, /RTCPeerConnection/);
  assert.match(app, /stun:stun\.l\.google\.com/);
});

test("one theme with a phone layout", () => {
  assert.match(html, /href="theme\.css"/);
  assert.doesNotMatch(html, /<style[\s>]|\sstyle\s*=/i);
  assert.match(theme, /@media \(max-width:480px\)/);
});

test("every button is wired in app.js", () => {
  for (const id of ["check-name", "connect", "audio-call", "video-call", "send", "share-name", "show-phrase", "end-call", "group-audio-call", "group-video-call"]) {
    assert.match(html, new RegExp(`id="${id}"`));
    assert.match(app, new RegExp(`getElementById\\("${id}"\\)`));
  }
});

test("device signature: keypair on device, register/send/events signed", () => {
  assert.match(app, /generateKey/);
  assert.match(app, /"ECDSA"/);
  assert.match(app, /publicKey: pair\.publicJwk/);
  assert.match(app, /envelope\.signature = signature/);
  assert.match(app, /eventsPayload\(username, timestamp\)/);
  // The private key is never put in a server payload.
  assert.doesNotMatch(app, /postJson\([^)]*privateKey/);
});

test("end-to-end text encryption and ICE servers from the relay", () => {
  assert.match(app, /AES-GCM/);
  assert.match(app, /encryptText\(publicKey, body, contact\)/);
  assert.match(app, /decryptText\(publicKey, envelope\.body, envelope\.from\)/);
  assert.match(app, /\/ice/);
  assert.match(app, /iceServers: iceServers/);
});

test("HKDF context-bound text key", () => {
  assert.match(app, /"HKDF"/);
  assert.match(app, /simple96-text:/);
});

test("end-level customer surface: no technical words, phrase and share", () => {
  assert.doesNotMatch(html, /signaling server/i);
  assert.match(html, /Copy my username link/);
  assert.match(html, /Show recovery phrase/);
  assert.match(html, /aria-live="polite"/);
  assert.match(app, /contactParam/);
  assert.match(app, /Call ended/);
});

test("DeepSeek code-check fixes: ICE buffer, media errors, dedupe", () => {
  assert.match(app, /pendingIce/);
  assert.match(app, /NotAllowedError/);
  assert.match(app, /seenEnvelopeIds/);
  assert.match(html, /role="log"/);
});

test("group audio/video call: mesh peers, member list, video grid", () => {
  assert.match(html, /id="group-members"/);
  assert.match(html, /Group audio call/);
  assert.match(html, /Group video call/);
  assert.match(html, /id="call-grid"/);
  assert.doesNotMatch(html, /remote-video/);
  assert.match(app, /var peers = \{\}/);
  assert.match(app, /startGroupCall\("audio"\)/);
  assert.match(app, /startGroupCall\("video"\)/);
  assert.match(app, /signal\.members = group/);
  assert.match(app, /member > myUsername\(\)/);
  assert.match(app, /slice\(0, 7\)/);
  assert.match(app, /call-tile/);
  assert.match(theme, /\.call-grid/);
});

test("sign out: visible control ends the live session, idempotent", () => {
  assert.match(html, /id="sign-out"[^>]*>Sign out</);
  assert.match(app, /getElementById\("sign-out"\)\.addEventListener\("click", signOut\)/);
  const body = app.slice(app.indexOf("function signOut()"),
    app.indexOf('getElementById("sign-out")'));
  // Live session torn down: relay socket, call peers, media stream.
  assert.match(body, /socket\.close\(\)/);
  assert.match(body, /socket = null/);
  assert.match(body, /peers\[name\]\.close\(\)/);
  assert.match(body, /peers = \{\}/);
  assert.match(body, /track\.stop\(\)/);
  assert.match(body, /localStream = null/);
  // In-memory caches/keys and stored connection address cleared.
  assert.match(body, /publicKeyCache = \{\}/);
  assert.match(body, /keypairPromise = null/);
  assert.match(body, /localStorage\.removeItem\(SERVER_KEY\)/);
  assert.match(body, /serverUrl = ""/);
  // Recovery phrase hidden again, audit entry recorded, guest status.
  assert.match(body, /phraseShown = false/);
  assert.match(body, /recordAudit\("signout", username\)/);
  assert.match(body, /Signed out\. Your username and messages stay on this device/);
  // Identity and customer data are NOT deleted by sign out.
  assert.doesNotMatch(body, /removeItem\((NAME_KEY|DEVICE_KEY|KEYPAIR_KEY|PHRASE_KEY|MSG_KEY)\)/);
  // Idempotent: every teardown step is guarded or a plain reset, so a
  // second sign-out while signed out cannot throw on a live handle.
  assert.match(body, /if \(socket\) \{/);
  assert.match(body, /if \(localStream\) \{/);
  assert.match(body, /catch \(error\) \{\}/);
  assert.doesNotMatch(app, /\.innerHTML|insertAdjacentHTML|\.outerHTML|document\.write/);
});

test("96 API background protection, fail-soft", () => {
  assert.match(html, /Protected by 96/);
  assert.match(app, /api96\/device\/register/);
  assert.match(app, /api96\/ignition/);
  assert.match(app, /protect96\(\);/);
  assert.match(app, /Fail-soft/);
});
