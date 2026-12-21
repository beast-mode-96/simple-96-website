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
  assert.match(html, /not connected yet/);
  assert.match(app, /No fake call was started/);
});

test("messages stay on this device", () => {
  assert.match(app, /localStorage/);
  assert.doesNotMatch(app, /fetch\(|XMLHttpRequest|WebSocket/);
});

test("one theme with a phone layout", () => {
  assert.match(html, /href="theme\.css"/);
  assert.doesNotMatch(html, /<style[\s>]|\sstyle\s*=/i);
  assert.match(theme, /@media \(max-width:480px\)/);
});

test("every button is wired in app.js", () => {
  for (const id of ["check-name", "audio-call", "video-call", "send"]) {
    assert.match(html, new RegExp(`id="${id}"`));
    assert.match(app, new RegExp(`getElementById\\("${id}"\\)`));
  }
});
