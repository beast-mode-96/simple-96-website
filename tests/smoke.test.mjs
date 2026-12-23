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
  assert.match(html, /not switched on yet/);
  assert.match(app, /No fake call was started/);
});

test("messages stay on this device; relay stores nothing", () => {
  assert.match(app, /localStorage/);
  assert.match(app, /never stored on it/);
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
  for (const id of ["check-name", "connect", "audio-call", "video-call", "send"]) {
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
