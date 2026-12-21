# Simple 96 — website

Public website for Simple 96: text messages, audio calls and video
calls only. No status, no story, no channel, no extra buttons.

Messages stay on each user's own device; the server only connects the
two devices and keeps a small username directory.

This page is a prototype demo. Username checking and message saving
run on this device only, and calls honestly report that live
signaling is not connected yet. One saved theme (`theme.css`), one
navbar, one footer, phone layout included.

Checks: `node tools/check_theme.mjs` and `node --test "tests/*.test.mjs"`.
