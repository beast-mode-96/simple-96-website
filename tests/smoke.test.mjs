import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const appHtml = readFileSync(new URL("../app.html", import.meta.url), "utf8");
const homeJs = readFileSync(new URL("../home.js", import.meta.url), "utf8");
const app = readFileSync(new URL("../app.js", import.meta.url), "utf8");
const theme = readFileSync(new URL("../theme.css", import.meta.url), "utf8");

test("only text, audio call and video call are offered", () => {
  assert.doesNotMatch(appHtml, /Text\. Audio call\. Video call\./);
  assert.match(appHtml, /Audio call/);
  assert.match(appHtml, /Video call/);
  assert.match(html, /No status, no story, no channel/);
});

test("honest prototype status, no fake call", () => {
  assert.doesNotMatch(appHtml, /Early version|Advanced|Protected by|Good to know|Dashboard/);
  assert.match(app, /One moment, connecting/);
});

test("messages stay on this phone; relay stores nothing", () => {
  assert.match(app, /localStorage/);
  assert.match(app, /Messages stay on your phone/);
  assert.match(app, /waiting on this phone/);
});

test("signaling connect and WebRTC call wiring exist", () => {
  assert.match(app, /new WebSocket/);
  assert.match(app, /RTCPeerConnection/);
  assert.match(app, /stun:stun\.l\.google\.com/);
});

test("one theme with a phone layout", () => {
  assert.match(html, /href="theme\.css\?v=20261230transfer"/);
  assert.doesNotMatch(html, /<style[\s>]|\sstyle\s*=/i);
  assert.match(theme, /@media \(max-width:480px\)/);
});

test("every button is wired in app.js", () => {
  for (const id of ["check-name", "connect", "audio-call", "video-call", "send", "share-name", "end-call", "group-audio-call", "group-video-call", "send-location"]) {
    assert.match(appHtml, new RegExp(`id="${id}"`));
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
  assert.match(app, /initialBitrates\(navigator\.connection\)/);
  assert.match(app, /width: \{ ideal: 640, max: 854 \}/);
});

test("HKDF context-bound text key", () => {
  assert.match(app, /"HKDF"/);
  assert.match(app, /simple96-text:/);
});

test("end-level customer surface: no technical words, share", () => {
  assert.doesNotMatch(appHtml, /signaling server/i);
  assert.doesNotMatch(appHtml, /Copy my username link/);
  assert.doesNotMatch(appHtml, /recovery phrase/i);
  assert.match(html, /aria-live="polite"/);
  assert.match(app, /contactParam/);
  assert.match(app, /Call ended/);
});

test("DeepSeek code-check fixes: ICE buffer, media errors, dedupe", () => {
  assert.match(app, /pendingIce/);
  assert.match(app, /NotAllowedError/);
  assert.match(app, /seenEnvelopeIds/);
  assert.match(appHtml, /role="log"/);
});

test("group call stays; no group chat, status, story or channel", () => {
  assert.match(appHtml, /id="group-members"/);
  assert.match(appHtml, /Group audio call/);
  assert.match(appHtml, /Group video call/);
  assert.match(app, /function startGroupCall/);
  assert.match(app, /signal\.members = group/);
  assert.match(app, /slice\(0, 7\)/);
  assert.doesNotMatch(read("dashboard.html"), /Start a group call|Protected by|custodian/);
  assert.match(read("support.html"), /no group chat/i);
  assert.match(html, /No status, no story, no channel/);
  assert.doesNotMatch(appHtml, /id="(status|story|channel)"/i);
});

test("app structure: chats, calls, contacts, settings, bottom nav", () => {
  assert.match(appHtml, /class="bottom-nav"/);
  for (const view of ["chats", "calls", "contacts", "settings"]) {
    assert.match(appHtml, new RegExp(`data-nav="${view}"`));
    assert.match(appHtml, new RegExp(`data-view="${view}"`));
  }
  assert.match(appHtml, /id="chat-list"/);
  assert.match(appHtml, /id="global-search"/);
  assert.doesNotMatch(appHtml, /global-search-btn/);
  assert.match(theme, /\.header-search input\{width:100%/);
  assert.doesNotMatch(appHtml, /id="chat-search"|id="find-username"|id="find-phone"|id="find-gmail"/);
  assert.match(appHtml, /id="audio-call-list"/);
  assert.doesNotMatch(appHtml, /id="new-call"/);
  assert.match(appHtml, /id="chats-badge"/);
  assert.match(app, /function showView/);
  assert.match(app, /function renderChatList/);
  assert.match(app, /function renderCalls/);
  assert.match(app, /date-divider/);
  assert.match(theme, /\.bottom-nav/);
  assert.match(theme, /\.chat-row/);
});

test("sign out: visible control ends the live session, idempotent", () => {
  assert.match(appHtml, /id="sign-out"[^>]*>Sign out</);
  assert.match(app, /addEventListener\("click", signOutWithFingerprint\)/);
  const body = app.slice(app.indexOf("function signOut()"),
    app.indexOf("function signOutWithFingerprint()"));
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
  // Audit entry recorded, guest status.
  assert.match(body, /recordAudit\("signout", username\)/);
  assert.match(body, /recordAudit\("signout", username\)/);
  assert.match(body, /"Signed out\."/);
  // Identity and customer data are NOT deleted by sign out.
  assert.doesNotMatch(body, /removeItem\((NAME_KEY|DEVICE_KEY|KEYPAIR_KEY|MSG_KEY)\)/);
  // Idempotent: every teardown step is guarded or a plain reset, so a
  // second sign-out while signed out cannot throw on a live handle.
  assert.match(body, /if \(socket\) \{/);
  assert.match(body, /if \(localStream\) \{/);
  assert.match(body, /catch \(error\) \{\}/);
  assert.doesNotMatch(app, /\.innerHTML|insertAdjacentHTML|\.outerHTML|document\.write/);
});

test("96 binding mandatory on sign up and log in, fail-closed", () => {
  assert.match(homeJs, /function require96/);
  assert.match(homeJs, /api96\/device\/register/);
  assert.match(homeJs, /api96\/device\/challenge/);
  assert.match(homeJs, /api96\/ignition/);
  assert.match(homeJs, /result\.ignition !== "on"/);
  assert.match(homeJs, /96 could not confirm this phone/);
  // Recovery rekeys: saved 96 id belongs to the old key, so it is
  // only reused for the exact key it was stored with, and an
  // ignition refusal self-heals by registering the new key.
  assert.match(homeJs, /parsed\.x === ready\.publicJwk\.x/);
  assert.match(homeJs,
    /\.catch\(function \(\) \{ return register96\(\)\.then\(ignite\); \}\);/);
  // Sign up: 96 gate runs before the register request.
  assert.ok(homeJs.indexOf("require96(ready[0])") <
    homeJs.lastIndexOf('serverUrl() + "/register"'));
  // Log in: fingerprint success still needs 96 before opening.
  assert.match(homeJs, /Confirming this phone in 96/);
  assert.match(homeJs, /96-ignition\|/);
  assert.match(homeJs, /kty: "EC", crv: "P-256"/);
  // Distribution share: sealed ready, exact blocker, never fake sent.
  assert.match(homeJs, /distribution: \{ sent: false/);
  assert.match(homeJs,
    /96 Distribution share endpoint not live yet/);
});

test("96 API background protection, fail-soft", () => {
  assert.doesNotMatch(appHtml, /Protected by 96/);
  assert.match(app, /api96\/device\/register/);
  assert.match(app, /api96\/ignition/);
  // Request budget: no background 96 check on every app load;
  // mandatory 96 runs at login/signup/profile save instead.
  assert.doesNotMatch(app, /^  protect96\(\);$/m);
  assert.match(app, /Fail-soft/);
});

const read = (name) => readFileSync(new URL("../" + name, import.meta.url), "utf8");

test("dashboard: username, connection, protection, recovery, rotate, revoke", () => {
  const dash = read("dashboard.html");
  const dashJs = read("dashboard.js");
  for (const id of ["dash-username", "dash-connection", "dash-protection",
    "dash-rotate", "dash-revoke"]) {
    assert.match(dash, new RegExp(`id="${id}"`));
    assert.match(dashJs, new RegExp(`"${id}"`));
  }
  assert.doesNotMatch(dash, /Protected by 96/);
  assert.match(dashJs, /Simple96Transfer\.payload\("rotate"/);
  assert.match(dashJs, /"simple96", "revoke"/);
  assert.match(dashJs, /postJson\("\/rotate"/);
  assert.match(dashJs, /postJson\("\/revoke"/);
  assert.match(dashJs, /api96\/ignition/);
  assert.doesNotMatch(dash, /signaling server/i);
  assert.doesNotMatch(dashJs, /\.innerHTML|insertAdjacentHTML|document\.write/);
});

test("terms, support, robots and sitemap cover public pages only", () => {
  assert.match(read("terms.html"), /<h1>Terms &amp; Conditions<\/h1>/);
  assert.match(read("terms.html"), /<h2 id="terms">Terms<\/h2>/);
  assert.match(read("terms.html"), /<h2 id="conditions">Conditions<\/h2>/);
  assert.doesNotMatch(read("terms.html"), /app\.html|dashboard\.html|bottom-nav|chat/i);
  assert.match(read("terms.html"), /<a class="btn-link" href="index\.html">Back<\/a>/);
  assert.doesNotMatch(read("privacy.html"), /app\.html|dashboard\.html|bottom-nav|chat/i);
  assert.doesNotMatch(read("privacy.html"), /<nav/);
  assert.match(read("privacy.html"), /<a class="btn-link" href="index\.html">Back<\/a>/);
  assert.doesNotMatch(read("privacy.html"), /Protected by/);
  assert.match(read("privacy.html"), /class="stamp-96" role="img" aria-label="MSR 4096 96 stamp"/);
  assert.match(read("privacy.html"), /stamp-num">96</);
  assert.match(read("privacy.html"), /stamp-bottom">4096</);
  assert.match(read("theme.css"), /\.stamp-96\{[^}]*Georgia/);
  assert.match(read("theme.css"), /\.privacy-card p\{text-align:justify\}/);
  assert.ok(read("privacy.html").indexOf("stamp-96") < read("privacy.html").indexOf(">Back<"), "stamp not below Back");
  // Responsive right corner (Sultan 2026-12-26): float right, size
  // follows page width, wording wraps around the circle.
  assert.match(read("theme.css"), /\.stamp-96\{[^}]*float:right/);
  assert.match(read("theme.css"), /\.stamp-96\{[^}]*width:clamp\(92px,28vw,180px\)/);
  assert.match(read("theme.css"), /\.stamp-96\{[^}]*shape-outside:circle\(50%\)/);
  assert.ok(read("privacy.html").indexOf("stamp-96") < read("privacy.html").indexOf("Your messages stay"),
    "stamp at top right corner, wording wraps around it");
  assert.match(read("theme.css"), /\.stamp-96::after\{[^}]*dashed/);
  assert.match(read("theme.css"), /\.stamp-96\{/);
  assert.match(read("support.html"), /<h1>Support<\/h1>/);
  assert.match(read("robots.txt"),
    /Sitemap: https:\/\/simple\.msr4096\.com\/sitemap\.xml/);
  const sitemap = read("sitemap.xml");
  for (const page of ["", "privacy.html", "terms.html", "support.html"]) {
    assert.ok(sitemap.includes(
      `<loc>https://simple.msr4096.com/${page}</loc>`), page || "home");
  }
  // How it works page removed (Sultan 2026-12-26).
  assert.doesNotMatch(sitemap, /how-it-works/);
  for (const page of ["index.html", "app.html", "dashboard.html",
    "privacy.html", "terms.html", "support.html"]) {
    assert.doesNotMatch(read(page), /how-it-works|How it works/, page);
  }
});

test("every page: one navbar, app/dashboard header name + call sign only, no footer", () => {
  for (const page of ["index.html", "app.html", "dashboard.html", "privacy.html", "terms.html", "support.html"]) {
    const pageHtml = read(page).replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, "");
    // Welcome home is a premium onboarding screen: logo in hero, no navbar.
    assert.equal((pageHtml.match(/class="navbar"/g) || []).length,
      page === "index.html" ? 0 : 1, page);
    assert.doesNotMatch(pageHtml, /<footer[\s>]/i, page + " footer cleared");
    if (page === "app.html") assert.doesNotMatch(pageHtml, /href="dashboard\.html"/, page);
    if (page === "app.html" || page === "dashboard.html") {
      if (page === "app.html") assert.match(pageHtml, /data-info="support"/, page);
      assert.match(pageHtml, /class="navbar"[\s\S]*Simple <span>96<\/span>[\s\S]*class="call-sign"[^>]*aria-label="Calls"/, page);
      assert.doesNotMatch(pageHtml.match(/<header[\s\S]*?<\/header>/)[0], /<a[\s>]|Home|Dashboard|Privacy/, page);
    }
    if (["privacy.html", "terms.html",
      "support.html"].includes(page)) {
      assert.doesNotMatch(pageHtml, /href="(app|dashboard)\.html"/, page);
    }
    if (!["terms.html","privacy.html","dashboard.html","app.html"].includes(page)) assert.match(pageHtml, /href="terms\.html[#"]/, page);
    assert.match(pageHtml,
      /rel="canonical" href="https:\/\/simple\.msr4096\.com\//, page);
    assert.match(pageHtml, /property="og:title"/, page);
    assert.doesNotMatch(pageHtml, /<style[\s>]|\sstyle\s*=/i, page);
  }
});

test("mandatory 96 signup and login flow", () => {
  const dashboard = readFileSync(new URL("../dashboard.html", import.meta.url), "utf8");
  assert.match(appHtml, /<h2>Settings<\/h2>/);
  assert.ok((appHtml.match(/settings-box/g) || []).length >= 2, "box settings groups");
  for (const label of ["Profile", "Privacy", "Support"]) assert.match(appHtml, new RegExp(`<strong>${label}</strong>`));
  assert.match(html, /id="login-btn" type="button">Phone \/ fingerprint<\/button>/);
  assert.doesNotMatch(html, /Sign in with 96|id="login-96"/);
  assert.match(html, />Username<\/label>/);
  assert.match(homeJs, /autoCheckUsername/);
  assert.doesNotMatch(dashboard, /security\.msr4096\.com/);
});

test("Google Search Console verification tag present", () => {
  assert.match(html, /<meta name="google-site-verification" content="gDcMhNYII-2VM0sMvbIxBpyPU9nl6mdknFUQMJzDMRg">/);
});

test("professional pass: wording, composer, button states, no tech words", () => {
  assert.doesNotMatch(appHtml, /<h1>Text\. Audio call\. Video call\.<\/h1>/);
  assert.match(appHtml, /class="composer"/);
  assert.match(appHtml, /placeholder="Message"/);
  assert.match(appHtml, /id="end-call"[^>]*disabled hidden>End call/);
  assert.doesNotMatch(appHtml, /Good to know/);
  assert.match(app, /setCallActive\(true\)/);
  assert.match(app, /setCallActive\(false\)/);
  assert.match(app, /toLocaleTimeString/);
  assert.match(app, /is already taken\. Try another username/);
  assert.match(theme, /\.composer/);
  assert.match(theme, /button:disabled/);
  assert.match(theme, /aria-current="page"/);
  assert.match(theme, /min-height:48px/);
  // Customer-clean: no technical words on any public page.
  for (const page of ["index.html", "app.html", "dashboard.html", "privacy.html", "terms.html", "support.html"]) {
    const pageHtml = read(page).replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, "");
    assert.doesNotMatch(pageHtml,
      /signaling|websocket|webrtc|durable object|end to end|encrypted/i, page);
    if (page === "app.html" || page === "support.html") assert.match(pageHtml, /aria-current="page"/, page);
  }
  // Only text/audio/video/location: no status/story/channel/media controls.
  assert.doesNotMatch(appHtml, /id="(status|story|channel|attach|photo|file)"/i);
});

test("contacts: phone/Gmail signup, find contacts, hash only", () => {
  assert.doesNotMatch(html, /id="signup-gmail"/);
  assert.match(html, /id="connect-gmail"[^>]*>Connect Gmail</);
  assert.match(html, /id="signup-phone"/);
  assert.doesNotMatch(html, />Gmail<\/label>/);
  assert.match(html, />Phone number<\/label>/);
  assert.doesNotMatch(html, /optional/i);
  assert.doesNotMatch(appHtml, /Find contacts/);
  assert.match(appHtml, /id="global-search"[^>]*placeholder="Search..."/);
  assert.match(app, /function runGlobalSearch/);
  assert.doesNotMatch(appHtml, /address book/);
  assert.doesNotMatch(appHtml, />Friends can find me by phone or Gmail</);
  assert.match(app, /simple96-discover:/);
  assert.match(app, /emailHash: discover\.emailHash/);
  assert.match(app, /\/discover\/remove/);
  // Plain email/phone values are never put in a server payload.
  assert.doesNotMatch(app, /postJson\([^)]*(signup-gmail|signup-phone)/);
});

test("send current location: one tap, one time, maps card", () => {
  assert.match(appHtml, /id="send-location"[^>]*aria-label="Send location"/);
  assert.doesNotMatch(appHtml, /One time only/);
  assert.doesNotMatch(appHtml, /Never live tracking/);
  assert.match(app, /navigator\.geolocation\.getCurrentPosition/);
  assert.match(app, /type: "location"/);
  assert.match(app, /Current location/);
  assert.match(app, /google\.com\/maps\?q=/);
  assert.match(app, /Location permission is off/);
  assert.match(read("privacy.html"), /only when you tap Send location/);
});

test("signup message and settings toggle for being found", () => {
  assert.doesNotMatch(html, /Your Gmail is your backup and chat storage\./);
  assert.ok(html.indexOf('id="signup-phone"') <
    html.indexOf('id="connect-gmail"'));
  const dash = read("dashboard.html");
  const dashJs = read("dashboard.js");
  assert.match(dash, /<strong>Privacy<\/strong><span>Friends can find you/); assert.doesNotMatch(dash, />Friends can find me/);
  assert.match(dash, /id="dash-privacy-toggle" type="checkbox" role="switch"/);
  assert.doesNotMatch(dash, /dash-discover-on|dash-discover-off|dash-gmail|dash-phone/);
  assert.doesNotMatch(dash, /Turning off works/);
  assert.match(dashJs, /\/discover\/toggle/);
  assert.match(dashJs, /\/discover\/status/);
  assert.match(dashJs, /showDiscoverState\(result\.json\)/);
});

test("user-friendly colours: soft light palette, navy text, warm gold", () => {
  assert.match(theme, /--bg:#f7f3ea/);
  assert.match(theme, /--text:#16233f/);
  assert.match(theme, /--gold:#f2b544/);
  assert.match(theme, /--bubble-out:#fde9bd/);
  assert.doesNotMatch(theme, /#0b1220|#141f36/);
});

test("live visual fixes: fixed bottom nav, header, composer, sign-in", () => {
  // Bottom nav fixed at bottom, equal widths, active state.
  assert.match(theme, /\.bottom-nav\{position:fixed;left:0;right:0;bottom:0/);
  assert.match(appHtml, /class="call-sign"/);
  assert.match(appHtml, /class="bottom-nav"[\s\S]*>Chats<\/span>[\s\S]*>Calls<\/span>[\s\S]*>Contacts<\/span>[\s\S]*>Settings<\/span>/);
  assert.match(theme, /grid-template-columns:repeat\(4,1fr\)/);
  assert.match(theme, /\.bottom-nav button\[aria-current="page"\]/);
  assert.match(theme, /body:has\(\.bottom-nav\)\{padding-bottom:/);
  // Tapping switches views visibly and scrolls to top.
  assert.match(app, /section\.hidden = section\.getAttribute\("data-view"\) !== view/);
  assert.match(app, /window\.scrollTo\(\{ top: 0/);
  assert.match(appHtml, /data-view="contacts" hidden/);
  assert.match(appHtml, /data-view="settings" hidden/);
  // Privacy: just ON/OFF toggle with permission message.
  assert.match(appHtml, /<strong>Privacy<\/strong><span>Friends can find you/);
  assert.match(appHtml, /id="privacy-toggle" type="checkbox" role="switch"/);
  assert.doesNotMatch(appHtml, /discover-on|stop-discover|signup-gmail|Let friends find you, or not/);
  assert.match(app, /getElementById\("privacy-toggle"\)/);
  assert.match(app, /privacyToggle\.addEventListener\("change"/);
  // Privacy is ON/OFF only: no message box anywhere (Sultan 2026-12-27).
  assert.doesNotMatch(appHtml, /privacy-status|Friends can find me/);
  assert.doesNotMatch(read("dashboard.html"), /dash-discover-state|Friends can find me/);
  assert.doesNotMatch(app, /privacy-status/);
  assert.doesNotMatch(read("dashboard.js"), /dash-discover-state/);
  assert.match(appHtml, /id="edit-connect-gmail"[^>]*>Change Gmail<\/button>/);
  assert.doesNotMatch(appHtml, /id="edit-connect-gmail"[^>]*hidden/);
  assert.match(app, /Every save replaces everywhere/);
  assert.match(app, /updateSealedParts\(result\.json\.username\)\.then\(done\)/);
  assert.match(app, /"discover-toggle", username,\s*\n?\s*true/);
  // Header logo one line, compact nav, no purple visited links.
  assert.match(theme, /\.brand\{[^}]*white-space:nowrap/);
  assert.match(theme, /a:visited\{color:var\(--navy\)\}/);
  assert.doesNotMatch(theme, /purple|#551a8b/i);
  assert.match(theme, /scroll-padding-top:/);
  // Composer spacing, no overlap.
  assert.match(theme, /\.composer\{display:flex;gap:12px/);
  assert.match(theme, /\.composer input\{flex:1 1 auto;min-width:0/);
  // Sign in clearly visible in friendly palette, home + dashboard.
  assert.match(html, /class="btn-link signin-btn"[^>]*>Phone \/ fingerprint</);
  assert.doesNotMatch(read("dashboard.html"), /Phone \/ fingerprint/);
  assert.match(theme, /\.btn-link\.signin-btn\{background:var\(--navy\);color:#ffffff/);
  // Friendly cream palette present.
  assert.match(theme, /--bg:#f7f3ea/);
});

test("cache-busting: versioned assets, no-cache headers", () => {
  for (const page of ["index.html", "app.html", "dashboard.html", "privacy.html", "terms.html", "support.html"]) {
    assert.match(read(page), /href="theme\.css\?v=20261230transfer"/, page);
    assert.doesNotMatch(read(page), /href="theme\.css"/, page);
  }
  assert.match(html, /src="home\.js\?v=20261230transfer"/);
  assert.match(appHtml, /src="app\.js\?v=20261229gatefix"/);
  assert.match(read("dashboard.html"), /src="dashboard\.js\?v=20261230transfer"/);
  assert.match(read("_headers"), /Cache-Control: no-store, must-revalidate/);
});

test("home is only log in and sign up; app lives on app.html", () => {
  assert.match(html, /<h1 id="welcome-title">Welcome to Simple <span>96<\/span><\/h1>/);
  assert.match(html, /<h2>Log in<\/h2>/);
  assert.match(html, /<h2>Sign up<\/h2>/);
  assert.match(html, /id="open-app" href="app\.html" hidden>Open Simple 96</);
  assert.match(html, /src="home\.js\?v=20261230transfer"/);
  // No app UI on home.
  assert.doesNotMatch(html, /bottom-nav|data-nav=|data-view=/);
  assert.doesNotMatch(html,
    /id="(chat-list|global-search|call-list|contact|message|send|audio-call|video-call|group-members|group-audio-call|group-video-call|send-location|global-search)"/);
  assert.doesNotMatch(html, /src="app\.js/);
  // Full app structure on app.html, same wiring.
  assert.match(appHtml, /class="bottom-nav"/);
  assert.match(appHtml, /rel="canonical" href="https:\/\/simple\.msr4096\.com\/app\.html"/);
  assert.match(appHtml, /src="app\.js\?v=20261229gatefix"/);
  assert.doesNotMatch(appHtml, /google-site-verification/);
  // Signup success goes to the app; existing username can continue.
  assert.match(homeJs, /location\.replace\("app\.html"/);
  assert.match(homeJs, /getElementById\("open-app"\)\.hidden = false/);
  assert.match(homeJs, /Welcome back/);
  assert.match(homeJs, /simple96-discover:/);
  assert.doesNotMatch(homeJs, /\.innerHTML|insertAdjacentHTML|document\.write/);
  // Inside links only on inside pages (+ hidden returning-user button).
  assert.doesNotMatch(read("app.html"), /href="dashboard\.html"/);
  assert.match(read("dashboard.html"), /href="app\.html"/);
  for (const page of ["privacy.html", "terms.html",
    "support.html"]) {
    assert.doesNotMatch(read(page), /href="(app|dashboard)\.html"/, page);
  }
  assert.match(read("dashboard.html"), /href="app\.html">Open chat</);
  assert.doesNotMatch(read("sitemap.xml"), /(app|dashboard)\.html/);
});

test("short wording only: no long explanatory paragraphs", () => {
  for (const page of ["index.html", "app.html", "dashboard.html",
    "privacy.html", "terms.html", "support.html"]) {
    const paras = read(page).match(/<p[^>]*>[^<]*<\/p>/g) || [];
    for (const para of paras) {
      const text = para.replace(/<[^>]*>/g, "");
      assert.ok(text.length <= 160, page + ": " + text);
    }
  }
});

test("96 Live Chat phase: User unavailable, presence, Simple 96 block", () => {
  // Offline wording exactly "User unavailable", no offline queue wording.
  assert.match(app, /setStatus\("call-status", "User unavailable"\)/);
  assert.doesNotMatch(app, /is offline/);
  // Presence in chat header from lookup online state.
  assert.match(app, /function refreshPresence\(\)/);
  assert.match(app, /presenceCache\[contact\]\.online/);
  assert.match(appHtml, /id="chat-subtitle"/);
  // Block/unblock on Simple 96; blocked sender is refused.
  assert.match(appHtml, /id="video-call"[\s\S]*id="block-contact" class="icon-btn block-btn"[^>]*aria-label="Block contact" aria-pressed="false"/);
  assert.match(app, /classList\.toggle\("is-blocked", blocked\)/);
  assert.match(app, /askInApp\(question, blocked \? "Block" : "Unblock"\)/);
  assert.match(appHtml, /id="app-modal" class="app-modal" hidden/);
  assert.match(appHtml, /role="alertdialog" aria-modal="true"/);
  assert.match(app, /function askInApp\(message, confirmLabel\)/);
  assert.doesNotMatch(app + homeJs, /window\.(confirm|alert|prompt)\s*\(/);
  assert.doesNotMatch(app + homeJs, /(^|[;{=]\s*|return\s+)(confirm|alert|prompt)\s*\(/m);
  assert.match(appHtml, /block-icon-tick/);
  assert.match(appHtml, /block-icon-cross[^>]*hidden/);
  assert.match(app, /tick\.hidden = blocked/);
  assert.match(app, /cross\.hidden = !blocked/);
  assert.match(theme, /\.chat-header \.block-btn\{[^}]*border-radius:50%;background:#1e9e57/);
  assert.match(theme, /\.chat-header \.block-btn\.is-blocked\{background:#d92d20/);
  assert.match(app, /var BLOCKED_KEY = "simple96_blocked"/);
  assert.match(app, /localStorage\.setItem\(BLOCKED_KEY/);
  assert.match(app, /if \(envelope\.from && isBlocked\(envelope\.from\)\) return;/);
  assert.match(app, /"Block @" \+ contact \+ " on Simple 96\?"/);
  assert.match(app, /"Unblock @" \+ contact \+ " on Simple 96\?"/);
  assert.match(app, /" blocked on Simple 96\."/);
  assert.match(app, /" unblocked on Simple 96\."/);
  assert.doesNotMatch(app, /[Bb]lock[^\n]*\bdevice\b/);
  // Platform block: signed server record + sync on login.
  assert.match(app, /"simple96", "block", username/);
  assert.match(app, /base \+ "\/block"/);
  assert.match(app, /base \+ "\/block\/sync"/);
  assert.match(app, /syncBlocks\(\);/);
  assert.doesNotMatch(app, /on this device\?/);
});

test("home literally only log in and sign up; Settings heading", () => {
  assert.doesNotMatch(html, /<nav|aria-label="Pages"/);
  assert.doesNotMatch(html, /href="(dashboard|support)\.html"/);
  assert.doesNotMatch(html, /<footer[\s>]/i);
  // Log in = Phone / fingerprint button only.
  assert.equal((html.match(/id="username"/g) || []).length, 1);
  assert.equal((html.match(/id="signup-gmail"/g) || []).length, 0);
  assert.equal((html.match(/id="connect"/g) || []).length, 1);
  assert.ok(html.indexOf("Phone / fingerprint") < html.indexOf("<h2>Sign up</h2>"));
  assert.ok(html.indexOf('id="username"') > html.indexOf("<h2>Sign up</h2>"));
  assert.match(appHtml, /data-view="settings" hidden>\s*<h2>Settings<\/h2>/);
  assert.doesNotMatch(appHtml, /<h2>Get started<\/h2>/);
});

test("professional premium welcome home: login and signup only", () => {
  assert.match(html, /class="welcome-hero"/);
  assert.match(html, /Talk like royal family/);
  assert.doesNotMatch(html, /crown-nine|welcome-art|welcome-bubble|welcome-people/);
  assert.match(html, /welcome-community[\s\S]*Hello![\s\S]*Assalam-o-Alaikum[\s\S]*Call me/);
  assert.match(html, /rel="icon" type="image\/svg\+xml" href="logo\.svg\?v=20261229gatefix"/);
  assert.match(html, /class="welcome-logo brand-logo" src="logo\.svg\?v=20261229gatefix"/);
  assert.match(read("logo.svg"), /crowned nine speech bubble logo[\s\S]*data:image\/webp;base64,/);
  for (const page of ["index.html","app.html","dashboard.html","privacy.html","terms.html","support.html"]) {
    assert.match(read(page), /brand-logo" src="logo\.svg\?v=20261229gatefix"/, page);
    assert.match(read(page), /rel="manifest" href="manifest\.webmanifest/, page);
    assert.match(read(page), /name="theme-color" content="#0a1a3c"/, page);
  }
  const manifest = JSON.parse(read("manifest.webmanifest"));
  assert.equal(manifest.name, "Simple 96");
  assert.deepEqual(manifest.icons.map((i) => i.sizes), ["192x192", "512x512", "512x512"]);
  for (const icon of ["logo.svg", "icon-192.svg", "icon-512.svg"]) assert.match(read(icon), /data:image\/webp;base64,/);
  assert.match(theme, /\.welcome-logo\{width:76px;height:76px;aspect-ratio:1;object-fit:contain;opacity:1/);
  assert.ok(read("logo.svg").length > 30000, "welcome logo must be high-resolution, not faded");
  assert.match(theme, /body\.welcome-page\{background:linear-gradient\(180deg,#fdf8ee[^}]*min-height:100dvh\}/);
  assert.match(theme, /html:has\(body\.welcome-page\)\{background:#f7f3ea\}/);
  assert.match(theme, /\.welcome-hero h1\{margin:14px 0 8px/);
  assert.match(theme, /\.welcome-card\{background:#ffffff;border:1px solid #e6dcc6;border-radius:24px/);
  assert.match(theme, /\.welcome-line\{[^}]*font-family:Georgia[^}]*font-style:italic[^}]*font-weight:800[^}]*letter-spacing:\.06em[^}]*color:var\(--gold-dark\)/);
  assert.match(html, /class="welcome-logo brand-logo"/);
  assert.match(html, /<li>Text<\/li>/);
  assert.match(html, /<li>Audio<\/li>/);
  assert.match(html, /<li>Video<\/li>/);
  assert.doesNotMatch(html, /<li>(Audio|Video) call<\/li>/);
  // No nav links, bottom nav or chat UI on the welcome home.
  assert.doesNotMatch(html, /<nav[\s>]/);
  assert.doesNotMatch(html, /bottom-nav|data-nav=|data-view=/);
  assert.doesNotMatch(html, /href="(dashboard|support)\.html"/);
  assert.doesNotMatch(html, /<footer[\s>]/i);
  // Original CSS shapes only: no external images, no emoji icons.
  assert.doesNotMatch(html, /<img(?![^>]*class="welcome-logo brand-logo" src="logo\.svg\?v=20261229gatefix")[\s>]/);
  assert.doesNotMatch(html, /https?:\/\/[^"']+\.(png|jpg|jpeg|gif|svg|webp)/i);
  assert.doesNotMatch(theme, /--welcome-bg|#e3eefb/);
  assert.match(theme, /--bg:#f7f3ea/);
  assert.match(theme, /.welcome-page\{background:var\(--bg\);overflow-x:clip\}/);
  assert.match(theme, /html,body\{max-width:100vw;overflow-x:hidden\}/);
  assert.match(theme, /\*,\*::before,\*::after\{box-sizing:border-box\}/);
  assert.match(theme, /\.welcome-hero h1 span\{color:#d4af37\}/);
  assert.match(theme, /\.welcome-cards\{display:grid;grid-template-columns:1fr;/);
  assert.doesNotMatch(theme, /\.welcome-cards\{[^}]*1fr 1fr/);
  assert.match(theme, /\.welcome-wrap\{width:min\(520px,calc\(100vw - 32px\)\)/);
  // Outer responsive box around the whole welcome / log in / sign up area.
  assert.match(theme, /\.welcome-toggle button\[aria-selected="true"\]\{background:linear-gradient\(180deg,#f2d675,#d4af37\)/);
  assert.doesNotMatch(html, /class="navbar"/);
  // Wiring kept: verification tag, home.js, contact forward, returning user.
  assert.match(html, /google-site-verification/);
  assert.match(html, /src="home\.js\?v=20261230transfer"/);
  assert.match(homeJs, /contactParam/);
  assert.match(homeJs, /app\.html\?contact=/);
  assert.match(html, /id="open-app" href="app\.html" hidden>Open Simple 96</);
});

test("login items inside login, signup items inside signup", () => {
  const loginCard = html.slice(html.indexOf("<h2>Log in</h2>"),
    html.indexOf("<h2>Sign up</h2>"));
  const signupCard = html.slice(html.indexOf("<h2>Sign up</h2>"),
    html.indexOf("</main>"));
  // Log in card: only login items.
  assert.match(loginCard, /Phone \/ fingerprint/);
  assert.match(loginCard, /id="open-app"[^>]*>Open Simple 96</);
  assert.match(loginCard, /id="welcome-back"/);
  assert.doesNotMatch(loginCard,
    /id="(username|signup-phone|connect)"/);
  // Recovery button is permanent under the login button.
  assert.match(loginCard, /id="recover-toggle" class="recover-plate"/);
  assert.ok(loginCard.indexOf('id="login-btn"') <
    loginCard.indexOf('id="recover-toggle"'));
  assert.doesNotMatch(loginCard, /Choose a username|Recovery phrase/);
  // Sign up card: only signup items.
  for (const id of ["username", "signup-name",
    "username-status", "connect-gmail", "connected-gmail-name", "signup-phone", "connect", "signup-status"]) {
    assert.match(signupCard, new RegExp(`id="${id}"`), id);
  }
  // Username availability sits right under the username field.
  assert.ok(signupCard.indexOf('id="username"') <
    signupCard.indexOf('id="username-status"'));
  assert.ok(signupCard.indexOf('id="username-status"') <
    signupCard.indexOf('id="signup-phone"'));
  assert.match(homeJs, /setStatus\("username-status", taken/);
  // Register refusal shows the server's exact reason, never a
  // generic "already registered" for an available username.
  assert.match(homeJs, /json && json\.reason/);
  assert.doesNotMatch(homeJs, /is already registered/);
  assert.doesNotMatch(signupCard, /backup and chat storage/);
  assert.doesNotMatch(signupCard, /Phone \/ fingerprint|Open Simple 96|welcome-back/);
});

test("gate: app and dashboard closed until log in / sign up", () => {
  const gate = read("gate.js");
  // Gate runs in <head> on both inside pages, before body renders.
  for (const page of ["app.html", "dashboard.html"]) {
    const pageHtml = read(page);
    assert.match(pageHtml, /<script src="gate\.js\?v=20261229gatefix"><\/script>/, page);
    assert.ok(pageHtml.indexOf("gate.js") < pageHtml.indexOf("</head>"), page);
    assert.ok(pageHtml.indexOf("gate.js") < pageHtml.indexOf("<body"), page);
    assert.match(pageHtml, /name="robots" content="noindex, nofollow"/, page);
  }
  // No saved username/session on this browser: straight home.
  assert.match(gate, /simple96_username/);
  assert.match(gate, /simple96_session/);
  // Refresh stays signed in through a signed session token,
  // never a boolean flag: storage alone cannot restore or forge
  // a session. The gate verifies the device-key signature and
  // the server-registered public key for the username.
  assert.match(gate, /simple96_signed_out/);
  assert.match(gate, /simple96_device_keypair/);
  assert.doesNotMatch(gate, /setItem\("simple96_session"/);
  assert.match(gate, /simple96-session\|/);
  assert.match(gate, /crypto\.subtle\.verify/);
  assert.match(gate, /\/lookup\?username=/);
  assert.match(app, /setItem\("simple96_signed_out", "1"\)/);
  assert.match(homeJs, /removeItem\("simple96_signed_out"\)/);
  assert.match(gate, /location\.replace\("index\.html"/);
  // Token minted only after server proof (home) or the
  // server-confirmed live connection (app); ends at sign out.
  assert.match(homeJs, /function mintSession\(username, sign\)/);
  assert.match(app, /function mintSession\(username\)/);
  assert.doesNotMatch(homeJs, /setItem\(SESSION_KEY, "1"\)/);
  assert.doesNotMatch(app, /setItem\(SESSION_KEY, "1"\)/);
  assert.match(app, /localStorage\.removeItem\(SESSION_KEY\)/);
  assert.match(app, /location\.replace\("index\.html#login"\)/);
  // Home exposes no inside links except the hidden returning-user
  // button inside the Log in card; sitemap/robots keep inside out.
  assert.doesNotMatch(html, /href="dashboard\.html"/);
  assert.match(html, /id="open-app" href="app\.html" hidden/);
  assert.doesNotMatch(read("sitemap.xml"), /(app|dashboard)\.html/);
  assert.match(read("robots.txt"), /Disallow: \/app\.html/);
  assert.match(read("robots.txt"), /Disallow: \/dashboard\.html/);
});

test("phone/Gmail required, separate entry, Gmail backup wording", () => {
  // No Gmail text box: Connect Gmail button only, connected
  // Gmail auto-fills internally (Sultan 2026-12-26).
  assert.doesNotMatch(html, /id="signup-gmail"|id="recover-gmail"/);
  assert.match(html, /id="connect-gmail"/);
  assert.match(html, /id="signup-phone"/);
  assert.doesNotMatch(html, /Your Gmail is your backup and chat storage\./);
  assert.doesNotMatch(appHtml, /Your Gmail is your backup and chat storage\./);
  assert.doesNotMatch(read("dashboard.html"), /Your Gmail is your backup/);
  assert.match(read("privacy.html"), /Gmail backup connects after sign up/);
  // Signed registration never carries hashes; separate save only.
  assert.doesNotMatch(homeJs, /recoveryPhrase/);
  assert.match(homeJs, /function registerPayload\(username, displayName\)/);
  assert.match(homeJs, /saveDiscoverSeparate\(username, discoverToSave\)/);
  assert.match(app, /function registerPayload\(username\)/);
  assert.match(app, /saveDiscoverSeparate\(username, discover\)/);
  // Find by email/phone and toggle stay working.
  assert.match(app, /findByContact\("phone", raw\)/);
  assert.match(app, /findByContact\("email", raw\)/);
  assert.match(app, /searchByUsername/);
  assert.match(appHtml, /id="privacy-toggle"/);
  assert.match(read("dashboard.html"), /id="dash-privacy-toggle"/);
});

test("recover account: username + phone AND Gmail, no phrase, customer is custodian", () => {
  const loginCard = html.slice(html.indexOf("<h2>Log in</h2>"),
    html.indexOf("<h2>Sign up</h2>"));
  assert.match(loginCard, /id="recover-toggle" class="recover-plate"[^>]*>Recover account<\/button>/);
  // Button always visible; form opens on tap and by itself
  // after 3 failed tries; success resets.
  assert.match(homeJs, /simple96_login_fails/);
  assert.doesNotMatch(homeJs, /simple96_login_pending|login-96|Sign in with 96/);
  assert.doesNotMatch(loginCard, /id="recover-toggle"[^>]*hidden/);
  assert.match(homeJs, /failCount\(\) >= 3/);
  assert.match(homeJs, /recover-hot/);
  assert.match(homeJs, /function noteFail\(\)/);
  assert.match(homeJs, /function resetFails\(\)/);
  assert.match(theme, /\.recover-plate\.recover-hot\{/);
  assert.doesNotMatch(html, /welcome-blob|welcome-person/);
  assert.match(theme, /\.welcome-community\{position:relative;height:84px/);
  assert.match(html, /id="recover-form" hidden>/);
  assert.match(homeJs, /recover-toggle/);
  assert.doesNotMatch(html, /Check username|No username checked yet|Not connected yet/);
  assert.match(homeJs, /autoCheckUsername/);
  for (const id of ["recover-username", "recover-phone",
    "recover-connect-gmail", "recover-gmail-name",
    "recover-account", "recover-status"]) {
    assert.match(html, new RegExp(`id="${id}"`), id);
  }
  assert.doesNotMatch(html, /You are your own custodian\./);
  assert.doesNotMatch(html, /Custodian approval/);
  assert.doesNotMatch(html, /Your Gmail is your backup and chat storage\./);
  assert.match(homeJs, /phoneHash:\s*hashes\[0\],\s*emailHash:\s*hashes\[1\]/);
  assert.match(homeJs, /phoneHash:\s*hashes\[0\],\s*emailHash:\s*hashes\[1\],signature:signature,currentDeviceSignature:oldSignature/);
  assert.doesNotMatch(homeJs, /recoveryKind|recover-contact/);
  assert.doesNotMatch(html, /Phone or Gmail/);
  // Connect Gmail required: typed Gmail alone never recovers.
  assert.match(html, /id="recover-connect-gmail"[^>]*>Connect registered Gmail</);
  assert.doesNotMatch(homeJs, /Gmail connected and verified:|"Gmail connected: "/);
  assert.match(homeJs, /recoverConnectedGmail/);
  assert.match(homeJs, /Connect Gmail is not switched on yet/);
  assert.match(homeJs, /then connect Gmail\./);
  assert.match(homeJs, /function connectGmail\(status, done\)/);
  assert.match(homeJs, /gmail = recoverConnectedGmail/);
  assert.doesNotMatch(homeJs, /getElementById\("recover-gmail"\)/);
  assert.match(homeJs, /"\/reclaim"/);
  assert.match(homeJs, /Recovery did not match\. Check and try again\./);
});

test("no recovery phrase anywhere in the product", () => {
  for (const page of ["index.html", "app.html", "dashboard.html",
    "privacy.html", "terms.html", "support.html"]) {
    assert.doesNotMatch(read(page), /recovery phrase/i, page);
  }
  for (const js of [html, appHtml, homeJs, app, read("dashboard.js")]) {
    assert.doesNotMatch(js, /recoveryPhrase|PHRASE_KEY|show-phrase/);
  }
});

test("sign up only: Name, Username, Phone, Connect Gmail, Welcome to family", () => {
  const signupCard = html.slice(html.indexOf("<h2>Sign up</h2>"),
    html.indexOf("</main>"));
  for (const label of ["Name", "Username", "Phone number"]) {
    assert.match(signupCard, new RegExp(`>${label}</label>`), label);
  }
  assert.doesNotMatch(signupCard, /optional/i);
  assert.doesNotMatch(signupCard, /id="signup-gmail"|>Gmail<\/label>/);
  assert.match(signupCard, /id="connect-gmail"[^>]*>Connect Gmail</);
  // Terms checkbox under Connect Gmail, Welcome button below it.
  assert.match(signupCard,
    /<input id="terms-tick" type="checkbox">/);
  assert.match(signupCard,
    /<label for="terms-tick">I agree to the <a href="privacy\.html"[^>]*>Privacy<\/a> \| <a href="terms\.html"[^>]*>Terms &amp; Conditions<\/a><\/label>/);
  assert.ok(signupCard.indexOf('id="connect-gmail"') <
    signupCard.indexOf('id="terms-tick"'));
  assert.ok(signupCard.indexOf('id="terms-tick"') <
    signupCard.indexOf('id="connect"'));
  assert.match(signupCard, /id="connect" type="button" class="gate-closed" aria-disabled="true">Welcome to family</);
  assert.match(homeJs, /Connect Gmail first\./);
  assert.match(homeJs, /@gmail\\\.com/);
  assert.match(homeJs, /Phone number is required/);
  assert.match(homeJs, /Name is required/);
  assert.doesNotMatch(signupCard,
    /Your Gmail is your backup and chat storage\./);
});

test("log in card only Phone / fingerprint button", () => {
  const loginCard = html.slice(html.indexOf("<h2>Log in</h2>"),
    html.indexOf("<h2>Sign up</h2>"));
  // Main button is a real button (WebAuthn prompt), not a link.
  // No "Sign in with 96" link under it (Sultan 2026-12-26).
  assert.match(loginCard,
    /<button class="btn-link signin-btn" id="login-btn" type="button">Phone \/ fingerprint<\/button>/);
  assert.doesNotMatch(loginCard, /Sign in with 96|id="login-96"/);
  assert.match(loginCard, /id="recover-toggle" class="recover-plate"[^>]*>Recover account<\/button>/);
  assert.doesNotMatch(loginCard, /id="recover-toggle"[^>]*hidden/);
  assert.match(loginCard, /id="login-status" role="status"/);
  assert.match(loginCard, /id="open-app" href="app\.html" hidden>Open Simple 96</);
  assert.doesNotMatch(loginCard, /password/i);
  assert.match(loginCard, /id="recover-form" hidden>/);
  // Toggle: one card at a time, Log in default, Sign up on tap.
  assert.match(html, /id="show-login"[^>]*aria-selected="true">Log in</);
  assert.match(html, /id="show-signup"[^>]*aria-selected="false">Sign up</);
  assert.match(html, /id="login-card">/);
  assert.match(html, /id="signup-card" hidden>/);
  assert.match(homeJs, /function showCard\(signup\)/);
  // Refresh keeps the chosen tab; #signup / #login wins.
  assert.match(homeJs, /var TAB_KEY = "simple96_welcome_tab"/);
  assert.match(homeJs, /localStorage\.setItem\(TAB_KEY, signup \? "signup" : "login"\)/);
  assert.match(homeJs, /function restoreCard\(\)/);
  assert.match(homeJs, /location\.hash === "#signup"/);
  assert.match(homeJs, /location\.hash === "#login"/);
  assert.match(homeJs, /localStorage\.getItem\(TAB_KEY\)/);
  assert.match(homeJs, /addEventListener\("hashchange", restoreCard\)/);
  assert.match(homeJs, /restoreCard\(\);/);
  assert.match(theme, /\.welcome-toggle\{display:grid;grid-template-columns:1fr 1fr/);
  // Hidden really hides (.btn-link display must not override it),
  // and JS reveals it only for a returning signed-up session.
  assert.match(theme, /\[hidden\]\{display:none!important\}/);
  assert.match(homeJs, /if \(signedIn\) \{\s*document\.getElementById\("open-app"\)\.hidden = false;/);
  assert.doesNotMatch(homeJs,
    /if \(savedName[^)]*\) \{[^}]*open-app[^}]*hidden = false/);
});

test("fingerprint button asks the phone (WebAuthn platform)", () => {
  // Real platform prompt: enrol first tap, verify later taps.
  assert.match(homeJs, /navigator\.credentials\.create\(/);
  assert.match(homeJs, /navigator\.credentials\.get\(/);
  assert.match(homeJs, /authenticatorAttachment: "platform"/);
  assert.match(homeJs, /residentKey: "preferred"/);
  assert.match(homeJs, /userVerification: "required"/);
  assert.match(homeJs,
    /isUserVerifyingPlatformAuthenticatorAvailable/);
  assert.match(homeJs, /var PASSKEY_KEY = "simple96_passkey_id"/);
  // Success restores the saved account's session after logout:
  // server lookup key match + signed register proof + mandatory
  // 96, only then the session flag is set and the app opens.
  // Sign up / recover line only when no saved account exists,
  // and the confirmed progress message is success (never red).
  assert.match(homeJs, /function isSignedIn\(\)/);
  assert.match(homeJs, /function savedUsername\(\)/);
  assert.match(homeJs, /function restoreSession\(username\)/);
  assert.match(homeJs, /json\.publicKey\.x !== saved\.publicKey\.x/);
  assert.match(homeJs,
    /signPayload\(registerPayload\(username, displayName\)\)/);
  // Fingerprint log in ALWAYS runs the server device proof +
  // 96 check before minting the token; an existing (possibly
  // forged) local session never skips the proof.
  assert.match(homeJs,
    /restoreSession\(username\)\s*\.then\(function \(\) \{ return require96\(\); \}\)\s*\.then\(function \(\) \{ return mintSession\(username\); \}\)/);
  assert.doesNotMatch(homeJs,
    /isSignedIn\(\) \? Promise\.resolve\(\)/);
  assert.match(homeJs,
    /"Fingerprint confirmed\. Confirming this phone in 96…",\s*"success"\)/);
  assert.match(homeJs,
    /if \(!username\) \{[\s\S]{0,200}Sign up or recover your account first\./);
  // Cancel / unavailable: clear short message, counted as a fail
  // so recovery opens after 3 tries. Never silent.
  assert.match(homeJs,
    /Fingerprint was cancelled or timed out\. Try again\./);
  assert.match(homeJs, /Fingerprint is not available on this phone\./);
  assert.match(homeJs, /Waiting for your fingerprint…/);
  // No 96 sign-in link or handler remains on the login page.
  assert.doesNotMatch(homeJs, /login-96|Sign in with 96/);
});

test("connect Gmail ready, honest until Google client is added", () => {
  assert.match(html, /id="connect-gmail"/);
  assert.match(html, /Connect Gmail/);
  assert.match(homeJs, /GOOGLE_CLIENT_ID = "382526795992-[^"]+\.apps\.googleusercontent\.com"/);
  assert.match(homeJs, /drive\.appdata/);
  assert.match(homeJs, /accounts\.google\.com\/gsi\/client/);
  assert.match(homeJs, /not switched on yet/);
  assert.match(homeJs, /sessionStorage\.setItem\("simple96_gmail_token"/);
  assert.doesNotMatch(homeJs, /client_secret/i);
});

test("backup in user Drive, server copy deleted, never deleted by us", () => {
  assert.match(app, /scheduleDriveBackup/);
  assert.match(app, /appDataFolder/);
  assert.match(app, /simple96-backup\.json/);
  assert.doesNotMatch(app, /method: "DELETE"[\s\S]{0,200}drive/i);
  const privacy = readFileSync(new URL("../privacy.html", import.meta.url), "utf8");
  assert.match(privacy, /Our copy is deleted/);
  assert.match(privacy, /We never delete it\. Only you can\./);
});

test("recovery asks fingerprint after match, cancel stops it", () => {
  assert.match(homeJs, /\/reclaim\/check/);
  assert.match(homeJs, /askFingerprint/);
  assert.match(homeJs, /Matched\. Confirm with your fingerprint/);
  assert.match(homeJs, /Fingerprint cancelled\. Recovery not completed\./);
});

test("signup: Gmail verified first, then key, then shares", () => {
  // Connect starts disabled; only Google sign-in in this
  // session (signupConnectedGmail) enables it, typed/saved
  // Gmail never does.
  assert.match(html, /id="connect" type="button" class="gate-closed"/);
  assert.match(homeJs, /var signupConnectedGmail = ""/);
  assert.match(homeJs, /function refreshSignupGate\(\)/);
  assert.match(homeJs, /var verified = !!signupConnectedGmail;/);
  // Welcome needs Gmail verified AND Terms checkbox ticked.
  assert.match(homeJs, /var termsTicked = !!\(terms && terms\.checked\);/);
  assert.match(homeJs, /!\(verified && termsTicked\)/);
  assert.match(homeJs,
    /getElementById\("terms-tick"\)\s*\.addEventListener\("change", refreshSignupGate\)/);
  assert.match(homeJs, /Tick the Privacy \| Terms & Conditions box first\./);
  assert.match(homeJs, /connected-gmail-name/);
  assert.doesNotMatch(homeJs, /getElementById\("signup-gmail"\)/);
  assert.doesNotMatch(homeJs, /Connect Gmail to verify/);
  // Gate check runs before any key generation in signup.
  const gateAt = homeJs.indexOf("Verified Gmail first");
  const keyAt = homeJs.indexOf("Promise.all([deviceKeypair()");
  assert.ok(gateAt > -1 && keyAt > gateAt);
  // 2-of-3 shares: device, distribution, custodian; sealed,
  // pending, never claimed sent, private key never sent.
  assert.match(homeJs, /threshold: 2, total: 3/);
  assert.match(homeJs, /sealShare\("distribution"/);
  assert.match(homeJs, /sealShare\("custodian"/);
  assert.match(homeJs, /simple96-custodian-share\.json/);
  assert.match(homeJs, /You are your own custodian/);
  assert.doesNotMatch(homeJs, /Custodian and distribution/);
  assert.match(homeJs, /sent: false/);
  assert.match(homeJs, /uploadCustodianShare\(sealed\[1\]\)/);
  assert.match(homeJs, /sealed " \+\s*"recovery part is in your Gmail Drive/);
  assert.doesNotMatch(homeJs, /shares (sent|delivered)/i);
});

test("signup asks fingerprint before account creation", () => {
  assert.match(homeJs, /Confirm with your fingerprint to create your account/);
  assert.match(homeJs, /askFingerprint\(username\)/);
  assert.match(homeJs, /Fingerprint cancelled\. Account not created\./);
  const fpAt = homeJs.indexOf("askFingerprint(username)");
  const keyAt = homeJs.indexOf("Promise.all([deviceKeypair()");
  const termsAt = homeJs.indexOf("Tick the Privacy | Terms & Conditions box first.");
  assert.ok(termsAt > -1 && fpAt > termsAt && keyAt > fpAt);
});

test("green tick shows only when Gmail verified, no cross", () => {
  assert.match(html, /id="gmail-tick" class="gmail-tick verified"[^>]*hidden>✓/);
  assert.match(html, /id="recover-gmail-tick" class="gmail-tick verified"[^>]*hidden>✓/);
  assert.doesNotMatch(html, /✗/);
  assert.doesNotMatch(homeJs, /✗/);
  assert.match(homeJs, /tick\.hidden = !verified/);
  assert.match(homeJs, /tick\.hidden = false/);
  assert.match(homeJs, /classList\.toggle\("verified", verified\)/);
  const css = readFileSync(new URL("../theme.css", import.meta.url), "utf8");
  assert.match(css, /\.gmail-tick\.verified\{background:#137333/);
  assert.doesNotMatch(css, /\.gmail-tick\{[^}]*#b3261e/);
});


test("warning status red bold high tone, success green", () => {
  const css = read("theme.css");
  assert.match(css, /\.status-warning\{color:var\(--danger\);font-weight:800;font-size:15px\}/);
  assert.match(css, /\.status-success\{color:var\(--ok\);font-weight:700\}/);
  assert.match(homeJs, /classList\.toggle\("status-warning", kind === "warning"\)/);
  assert.match(homeJs, /"Recovery did not match\. Check and try again\."/);
  assert.match(homeJs, /taken \? "warning" : "success"/);
});

test("sign out asks fingerprint first, cancel stays signed in", () => {
  const fp = read("fingerprint.js");
  assert.match(fp, /navigator\.credentials\.get/);
  assert.match(fp, /navigator\.credentials\.create/);
  assert.match(fp, /userVerification: "required"/);
  assert.match(fp, /window\.Simple96Fingerprint = \{ ask: ask \}/);
  // App: fingerprint gate before signOut(), cancel keeps session.
  assert.match(appHtml, /fingerprint\.js\?v=/);
  assert.ok(appHtml.indexOf("fingerprint.js") < appHtml.indexOf("app.js"));
  const gate = app.slice(app.indexOf("function signOutWithFingerprint()"));
  assert.match(gate, /Confirm with your fingerprint to sign out/);
  assert.ok(gate.indexOf("Simple96Fingerprint.ask()") <
    gate.indexOf("signOut();"));
  assert.match(gate,
    /Fingerprint cancelled\. You are still signed in\.", "warning"/);
  assert.doesNotMatch(gate.slice(gate.indexOf(".catch")),
    /removeItem\(SESSION_KEY\)|location\.replace/);
  // Dashboard: own Sign out button, same fingerprint gate.
  const dash = read("dashboard.html");
  const dashJs = read("dashboard.js");
  assert.match(dash, /id="dash-sign-out"[^>]*>Sign out</);
  assert.match(dash, /id="dash-signout-status"/);
  assert.ok(dash.indexOf("fingerprint.js") < dash.indexOf("dashboard.js"));
  assert.match(dashJs, /Confirm with your fingerprint to sign out/);
  assert.ok(dashJs.indexOf("Simple96Fingerprint.ask()") <
    dashJs.indexOf('removeItem("simple96_session")'));
  assert.match(dashJs,
    /Fingerprint cancelled\. You are still signed in\.", "warning"/);
});

test("after logout welcome opens Log in clean, no saved Gmail shown", () => {
  // App + dashboard sign out land on the Log in tab.
  assert.match(app, /setItem\("simple96_welcome_tab", "login"\)/);
  assert.match(app, /location\.replace\("index\.html#login"\)/);
  const dashJs = read("dashboard.js");
  assert.match(dashJs, /setItem\("simple96_welcome_tab", "login"\)/);
  assert.match(dashJs, /location\.replace\("index\.html#login"\)/);
  // No saved-Gmail warning/address on welcome load.
  assert.doesNotMatch(homeJs, /Connect Gmail to verify " \+/);
  assert.doesNotMatch(homeJs, /var connectedGmail = localStorage/);
  assert.match(homeJs, /gmailStatus\(""\);\s*setStatus\("signup-status", ""\)/);
  // Username prefilled only for a signed-in session, never after logout.
  assert.match(homeJs, /if \(signedIn\) \{\s*document\.getElementById\("username"\)\.value = savedName;/);
  assert.match(homeJs, /check\.reason/); assert.match(homeJs, /reserved/); assert.match(homeJs, /beforeinstallprompt/); assert.match(read("_redirects"), /\/search \/ 302/);
});


test("customer wording never mentions key, 96 error honest", () => {
  // Sultan 2026-12-26: never mention "key" to the customer.
  for (const page of ["index.html", "app.html", "dashboard.html",
    "privacy.html", "terms.html", "support.html"]) {
    assert.doesNotMatch(read(page), /\bkey\b/i, page);
  }
  for (const js of [homeJs, app, read("dashboard.js")]) {
    const strings = js.match(/"[^"\n]*"/g) || [];
    for (const str of strings) {
      if (str.includes("public-key")) continue; // WebAuthn internal
      assert.doesNotMatch(str, /\bkeys?\b/i, str);
    }
  }
  assert.doesNotMatch(read("dashboard.html"), />Refresh phone protection</);
  assert.match(homeJs, /Your account protection is/);
  assert.match(homeJs, /Recovery protection could not be made/);
  // 96 binding failure must not blame the internet.
  assert.match(homeJs, /96 could not confirm this phone\. " \+\s*"Try again\. If it keeps happening, use Recover account\."/);
  assert.doesNotMatch(homeJs, /96 could not confirm this phone[^;]*internet/);
});

test("bottom nav stays on chosen view and refresh keeps it", () => {
  // Sultan 2026-12-26: Calls/Contacts/Settings went back to Chats.
  assert.match(app, /var VIEW_KEY = "simple96_view"/);
  assert.match(app, /var VIEWS = \["chats", "chat", "calls", "contacts", "settings", "info"\]/);
  assert.match(app, /function validView\(view\)/);
  assert.match(app, /localStorage\.setItem\(VIEW_KEY, state\.view\)/);
  assert.match(app, /simple96NavState: state/);
  // Delegated tap handling on the bar, badge/label taps included.
  assert.match(app, /bottomNav\.addEventListener\("click"/);
  assert.match(app, /event\.target\.closest\("\[data-nav\]"\)/);
  assert.match(app, /event\.preventDefault\(\);\s*showView\(button\.getAttribute\("data-nav"\)\)/);
  assert.match(app, /addEventListener\("hashchange"/);
  // Refresh restores hash/saved view; load never forces Chats.
  assert.match(app, /var restoredState = restoreState\(\);[\s\S]*showView\(restoredState\.view, "root"\)/);
  assert.doesNotMatch(app, /updateChatHeader\(\);\s*showView\("chats"\)/);
  // Active state follows the chosen view only.
  assert.match(app, /button\.setAttribute\("aria-current", "page"\)/);
  assert.match(app, /button\.removeAttribute\("aria-current"\)/);
});

test("chats view shows only the chat list", () => {
  // Sultan 2026-12-26: in Chats only show chats.
  const chats = appHtml.match(/data-view="chats">[\s\S]*?<\/section>/)[0];
  assert.match(chats, /<h2 class="visually-hidden">Chats<\/h2>/);
  assert.match(chats, /id="chat-list"/);
  for (const gone of ["connect", "sign-out", "contact", "message",
      "chat-title", "server", "group-members"]) {
    assert.doesNotMatch(chats, new RegExp('id="' + gone + '"'), gone);
  }
  assert.doesNotMatch(chats, /Advanced|Sign out|Contact username/);
  // Moved controls live in Contacts / Calls / Settings.
  const contacts = appHtml.match(/data-view="contacts"[\s\S]*?<\/section>/)[0];
  assert.doesNotMatch(contacts, /id="contact"|open-contact-chat|find-box/);
  const calls = appHtml.match(/data-view="calls"[\s\S]*?<\/section>/)[0];
  assert.match(appHtml, /id="group-members"/);
  const settings = appHtml.slice(appHtml.lastIndexOf('data-view="settings"'));
  assert.match(settings, /id="connect"[^>]*>Connect</);
  assert.match(settings, /id="sign-out"[^>]*>Sign out</);
  assert.doesNotMatch(settings, /Advanced|Connection|Protected by/);
  // Conversation is its own view, opened from the list, back to Chats.
  assert.match(appHtml, /data-view="chat" hidden/);
  assert.match(appHtml, /id="back-to-chats"/);
  assert.match(app, /showView\("chat"\);/);
  assert.match(app, /getElementById\("back-to-chats"\)/);
});

test("app layout: header, search, filter chips, full-width rows, nav icons", () => {
  // Sultan 2026-12-26: set the layout like the structure he showed,
  // original navy/gold/cream, no copy, no Groups/status chips.
  assert.match(appHtml, /<body class="app-page">/);
  assert.match(appHtml, /class="brand"[\s\S]*Simple <span>96<\/span>[\s\S]*class="call-sign"[\s\S]*class="header-search"[\s\S]*id="global-search"/);
  assert.match(theme, /\.header-search\{display:block;flex:1 1 100%;width:100%\}/);
  const chats = appHtml.match(/data-view="chats">[\s\S]*?<\/section>/)[0];
  assert.doesNotMatch(appHtml, /class="card view-section" data-view="chats"/);
  assert.match(chats, /class="filter-chips"/);
  for (const f of ["all", "unread", "favorites"]) {
    assert.match(chats, new RegExp('data-filter="' + f + '"'), f);
  }
  assert.doesNotMatch(chats, /Groups|Status|Story|Channel/);
  assert.match(theme, /\.chats-view \.chat-row\{[^}]*padding:12px 16px/);
  assert.match(theme, /\.chats-view \.avatar\{width:54px;height:54px/);
  assert.match(app, /chatFilter === "unread"/);
  assert.match(app, /chatFilter === "favorites"/);
  assert.match(app, /simple96_favorites/);
  const nav = appHtml.match(/class="bottom-nav"[\s\S]*?<\/nav>/)[0];
  assert.equal((nav.match(/class="nav-icon"/g) || []).length, 4);
  assert.equal((nav.match(/class="nav-label"/g) || []).length, 4);
  assert.match(theme, /\.bottom-nav button\{display:flex;flex-direction:column/);
});

test("interface research layout: search clear, compose fab, unread rows, conversation header, pinned composer, profile box", () => {
  assert.match(appHtml, /class="search-sign"/);
  assert.match(appHtml, /id="search-clear"[^>]*aria-label="Clear search"/);
  assert.match(appHtml, /id="new-chat-fab" class="fab"[^>]*aria-label="New chat"/);
  assert.match(app, /getElementById\("new-chat-fab"\)/);
  assert.match(app, /chat-row" \+ \(counts\[name\] \? " unread"/);
  assert.match(theme, /\.chat-row\.unread \.chat-row-meta\{color:var\(--ok\)/);
  assert.match(appHtml, /class="chat-header"[\s\S]*id="back-to-chats"[\s\S]*id="chat-avatar"[\s\S]*id="audio-call"[\s\S]*id="video-call"/);
  assert.match(theme, /\.composer\{position:sticky;bottom:/);
  assert.doesNotMatch(appHtml, /settings-avatar|settings-profile-name|settings-profile-username/);
  // Profile rows: Name, Username, Phone, Gmail, Registered phone.
  for (const id of ["edit-name", "edit-username",
    "edit-phone", "profile-gmail-row", "profile-device-row"]) {
    assert.match(appHtml, new RegExp(`id="${id}"`), id);
  }
  assert.match(appHtml, /Registered phone/);
  assert.match(app, /simple96_phone/);
  // Support/Privacy/Terms open inside app, back to Settings.
  for (const page of ["support", "privacy", "terms"]) {
    assert.match(appHtml, new RegExp(`data-info="${page}"`), page);
    assert.doesNotMatch(appHtml, new RegExp(`href="${page}\\.html"`), page);
  }
  assert.match(appHtml, /id="info-back"[^>]*>‹ Settings</);
  assert.doesNotMatch(appHtml, /Back to home|Log in or sign up/);
  assert.match(app, /•••/);
  assert.match(app, /Find a contact/);
  assert.doesNotMatch(appHtml, /WhatsApp|Telegram/);
});

test("settings research layout: profile top, grouped boxes, sign out bottom", () => {
  const settings = appHtml.match(/data-view="settings"[\s\S]*?<\/section>/)[0];
  assert.equal((appHtml.match(/data-view="settings"/g) || []).length, 1);
  assert.ok(settings.indexOf("<strong>Profile</strong>") > settings.indexOf("settings-group-label"));
  for (const label of ["Account", "Help"]) assert.match(settings, new RegExp(`settings-group-label">${label}<`));
  assert.ok(settings.indexOf('id="sign-out"') > settings.indexOf("Terms"), "sign out at bottom");
  assert.match(settings, /id="sign-out" class="signout-btn"/);
  assert.match(theme, /\.settings-group-label\{/);
  assert.match(theme, /\.signout-btn\{[^}]*color:var\(--danger\)/);
});

test("coder-community patterns: ticks, grouped bubbles, sticky date", () => {
  assert.match(app, /✓✓ delivered/);
  assert.match(app, /grouped/);
  assert.match(theme, /\.date-divider\{position:sticky/);
  assert.match(theme, /@media \(min-width:900px\)/);
});

test("mobile app shell: calls, contacts, settings are app views", () => {
  const calls = appHtml.match(/data-view="calls"[\s\S]*?<\/section>/)[0];
  assert.doesNotMatch(calls, /id="call-favorites"/);
  assert.match(calls, /Call history[\s\S]*id="audio-call-list"/);
  assert.match(calls, /call-filter-chips[\s\S]*Call history/);
  assert.doesNotMatch(calls, /class="card/);
  const contacts = appHtml.match(/data-view="contacts"[\s\S]*?<\/section>/)[0];
  assert.match(contacts, /id="contact-list"[\s\S]*id="invite-share"/);
  assert.doesNotMatch(contacts, /class="card/);
  const settings = appHtml.match(/data-view="settings"[\s\S]*?<\/section>/)[0];
  assert.doesNotMatch(settings, /backup and chat storage|class="card/);
  assert.match(app, /function renderContacts/);
  assert.match(app, /call-actions/);
  assert.match(theme, /\.app-page\{min-height:100dvh/);
  assert.match(theme, /\.bottom-nav\{position:fixed/);
  assert.match(theme, /\.person-row/);
});

test("space saver: customer sees only essential rows, backend hidden", () => {
  assert.doesNotMatch(appHtml, /Advanced|Protected by|Good to know|Dashboard|Connection address|Early version/);
  assert.match(appHtml, /<div hidden><button id="connect"/);
  assert.match(app, /if \(savedName\) document\.getElementById\("connect"\)\.click\(\);/);
  assert.doesNotMatch(read("dashboard.html"), /Protected by|custodian|Refresh phone/);
  assert.match(theme, /Space saver, easy app/);
});

test("back button stays in app, only sign out leaves", () => {
  // Sultan 2026-12-26: back after login went to welcome/logout.
  // Login/signup/recovery replace welcome in history.
  assert.doesNotMatch(homeJs, /location\.href = "app\.html"/);
  assert.match(homeJs, /location\.replace\("app\.html"/);
  assert.match(homeJs, /navEntry\.type === "back_forward"/);
  // Views are history entries; back walks views, root stays.
  assert.match(app, /simple96NavState: state/);
  assert.match(app, /addEventListener\("popstate"/);
  assert.match(app, /simple96Root/);
  assert.match(app, /simple96Guard/);
  assert.match(app, /showView\("chats", "replace"\)/);
  // Only sign out clears the session and leaves.
  assert.match(app, /setItem\("simple96_signed_out", "1"\)[\s\S]*location\.replace\("index\.html#login"\)/);
});

test("profile shows real account name, never app name", () => {
  assert.match(app, /var DISPLAY_KEY = "simple96_display_name"/);
  assert.match(app, /function paintProfile\(\)/);
  assert.match(app, /function loadOwnName\(\)/);
  assert.match(app, /\/lookup\?username=/);
  assert.doesNotMatch(app, /display \|\| "Simple 96"/);
  assert.doesNotMatch(appHtml, /settings-profile-name">Simple 96</);
  assert.match(homeJs, /localStorage\.setItem\(DISPLAY_KEY/);
});

test("profile: no status box, edit inside same profile box", () => {
  assert.doesNotMatch(appHtml, /profile-status|profile-edit-form|profile-phone-add|profile-gmail-add/);
  assert.match(appHtml, /id="profile-box"[\s\S]*id="edit-name"[^>]*readonly[\s\S]*id="profile-save"/);
  assert.match(app, /readOnly = false/);
});

test("edit profile: name, username, phone, Gmail with verification", () => {
  for (const id of ["profile-edit", "profile-box", "edit-name",
    "edit-username", "edit-username-status", "edit-phone",
    "edit-connect-gmail", "edit-gmail-name", "profile-save",
    "profile-edit-cancel"]) {
    assert.match(appHtml, new RegExp(`id="${id}"`), id);
  }
  assert.match(appHtml, />Edit profile</);
  assert.match(appHtml, />Save changes</);
  assert.match(appHtml, /accounts\.google\.com/);
  assert.match(app, /"\/profile\/update"/);
  assert.match(app, /profile-update/);
  assert.match(app, /Simple96Fingerprint\.ask\(\)/);
  assert.match(app, /is available\./);
  assert.match(app, /is already taken\./);
  assert.match(app, /Fingerprint cancelled\. Nothing was changed\./);
  // Registered phone stays read-only: no edit field for it.
  assert.doesNotMatch(appHtml, /id="edit-device"/);
});

test("profile save: 96 layer mandatory, custodian Drive, distribution honest", () => {
  assert.match(app, /function require96\(\)/);
  assert.match(app, /ignition !== "on"/);
  assert.match(app, /96 could not confirm this phone\. Nothing was changed\./);
  assert.match(app, /Confirming with 96/);
  assert.match(app, /function updateSealedParts\(username\)/);
  assert.match(app, /simple96-custodian-share\.json/);
  assert.match(app, /Sealed recovery part updated in your Gmail Drive\./);
  assert.match(app, /distribution = \{ sent: false/);
  assert.match(app, /96 Distribution share endpoint not live yet/);
  assert.doesNotMatch(app, /distribution = \{ sent: true/);
});

test("header call sign connects to calls, not decoration", () => {
  for (const page of ["app.html", "dashboard.html"]) {
    assert.match(read(page),
      /<button id="header-call" class="call-sign" type="button" aria-label="Calls">/, page);
    assert.doesNotMatch(read(page), /<span class="call-sign"/, page);
  }
  assert.match(app, /getElementById\("header-call"\)\.addEventListener\("click"[\s\S]*?showView\("calls"\)/);
  assert.match(read("dashboard.js"),
    /getElementById\("header-call"\)[\s\S]*?app\.html#calls/);
});

test("calls dialer: floating call button, keypad, username/phone call", () => {
  assert.match(appHtml, /id="new-call-fab" class="fab"[^>]*aria-label="New call"/);
  assert.match(appHtml, /id="dialer" hidden/);
  assert.match(appHtml, /id="dial-input"/);
  assert.equal((appHtml.match(/data-dial=/g) || []).length, 11);
  assert.match(appHtml, /id="dial-audio"[^>]*>Audio call</);
  assert.match(appHtml, /id="dial-video"[^>]*>Video call</);
  assert.match(app, /callFab\.hidden = view !== "calls"/);
  assert.match(app, /function dialCall\(kind\)/);
  assert.match(app, /discoverHash\("phone", raw\)/);
  assert.match(app, /startCall\(kind\)/);
});

test("dialer opens with contacts together, tap contact to call", () => {
  assert.match(appHtml, /id="dial-contact-list"/);
  assert.match(app, /function renderDialContacts\(\)/);
  assert.match(app, /renderDialContacts\(\);[\s\S]*?dial-input/);
  assert.doesNotMatch(app, /Tap to audio call/);
  assert.match(app, /"Video call @" \+ name/);
});

test("contacts: only header search, no duplicate search bar", () => {
  const contacts = appHtml.match(/data-view="contacts"[\s\S]*?<\/section>/)[0];
  assert.doesNotMatch(contacts, /<input|find-box|Open chat/);
  assert.equal((appHtml.match(/type="search"/g) || []).length, 1);
  assert.match(appHtml, /id="global-search" type="search"/);
  assert.match(app, /getElementById\("global-search"\)\.focus\(\)/);
});

test("request budget: one connection, no polling, minimal requests", () => {
  const allJs = [app, homeJs, read("dashboard.js")].join("\n");
  // No network polling interval. The one interval in app.js is the
  // local call-stats reader (getStats, no requests leave device).
  assert.doesNotMatch(allJs, /setInterval\(function \(\) \{[^}]*fetch/);
  assert.equal((app.match(/setInterval/g) || []).length, 1);
  assert.match(app, /getStats\(\)/);
  // Messages/call signals ride the existing live connection.
  assert.match(app, /type: "send", envelope: envelope/);
  assert.match(app, /send-result/);
  // Already registered: connect only, no register/discover repeat.
  assert.match(app, /simple96_registered/);
  assert.match(homeJs, /simple96_registered/);
  // Caches stop repeat checking requests.
  assert.match(app, /presenceCache/);
  assert.match(app, /simple96_ice/);
  assert.match(app, /simple96_public_keys/);
  assert.match(homeJs, /availabilityCache/);
});

test("in-app relay helper: direct first, TURN fallback, honest limit", async () => {
  const { createRequire } = await import("node:module");
  const Relay = createRequire(import.meta.url)("../relay.js");
  const servers = [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: ["turn:turn.example.com:3478", "turns:turn.example.com:5349"],
      username: "u", credential: "c" },
  ];
  assert.equal(Relay.hasTurn(servers), true);
  const direct = Relay.directServers(servers);
  assert.equal(Relay.hasTurn(direct), false);
  assert.equal(direct.length, 1);
  // No TURN configured: direct list is still usable.
  assert.equal(Relay.directServers([servers[0]]).length, 1);
  // Wiring in app.js: direct start, restart with full list.
  assert.match(app, /Relay\.directServers\(iceServers\)/);
  assert.match(app, /iceRestart: true/);
  assert.match(app, /restart-request/);
  assert.match(app, /setConfiguration\(\{ iceServers: iceServers \}\)/);
  assert.match(appHtml, /src="relay\.js\?v=20261229gatefix"/);
  // Honest limit is written in the helper, never faked.
  assert.match(read("relay.js"), /cannot be a TURN server/);
});

test("relay helper: adaptive bitrate and usage cap warning", async () => {
  const { createRequire } = await import("node:module");
  const Relay = createRequire(import.meta.url)("../relay.js");
  assert.deepEqual(Relay.initialBitrates(null), { video: 600000, audio: 32000 });
  assert.equal(Relay.initialBitrates({ effectiveType: "2g" }).video, 250000);
  assert.equal(Relay.initialBitrates({ saveData: true }).audio, 24000);
  // Loss steps down, clean path steps up, cap never exceeded.
  assert.equal(Relay.adaptBitrate("video", 600000,
    { packetLossRatio: 0.2, rttSeconds: 0.1 }), 400000);
  assert.equal(Relay.adaptBitrate("video", 250000,
    { packetLossRatio: 0, rttSeconds: 0.1,
      availableOutgoingBitrate: 2000000 }), 400000);
  assert.equal(Relay.adaptBitrate("video", 600000,
    { packetLossRatio: 0, rttSeconds: 0.1,
      availableOutgoingBitrate: 5000000 }), 600000);
  // Usage accumulates in-month, resets next month, warns at 80%.
  const jan = new Date("2026-01-15T00:00:00Z");
  let record = Relay.addUsage(null, 800 * 1000 * 1000, jan);
  record = Relay.addUsage(record, 1000, jan);
  assert.equal(Relay.usageLevel(record).warn, true);
  assert.equal(Relay.usageLevel(record).over, false);
  const feb = Relay.addUsage(record, 5, new Date("2026-02-01T00:00:00Z"));
  assert.equal(feb.bytes, 5);
  assert.match(app, /noteIncoming\(item\.from\)/); assert.match(app, /scheduleDriveBackup\(\);/);
  assert.equal(Relay.shouldRestart(3, "failed"), false);
  assert.equal(Relay.shouldRestart(0, "failed"), true);
  assert.match(app, /simple96_relay_usage/);
  assert.match(app, /Internal counter only/);
  assert.doesNotMatch(appHtml, /id="relay-usage"|id="settings-relay-usage"/);
  assert.doesNotMatch(app, /showRelayUsage|fair share/);
});

test("relay recovery: state-driven ICE, glare guard, adaptation hold", async () => {
  const { createRequire } = await import("node:module");
  const Relay = createRequire(import.meta.url)("../relay.js");
  // Disconnected waits the 3-5s grace, then TURN restart.
  assert.equal(Relay.DISCONNECTED_GRACE_MS >= 3000, true);
  assert.equal(Relay.DISCONNECTED_GRACE_MS <= 5000, true);
  assert.equal(Relay.recoveryAction("disconnected", 1000, 0), "wait");
  assert.equal(Relay.recoveryAction("disconnected", 4000, 0), "restart-turn");
  // Failed restarts immediately, no backoff.
  assert.equal(Relay.recoveryAction("failed", 0, 0), "restart-turn");
  assert.equal(Relay.restartDelayMs(0, "failed"), 0);
  // 10s backstop only, rebuild after 15s unhealthy.
  assert.equal(Relay.recoveryAction("checking", 9000, 0), "wait");
  assert.equal(Relay.recoveryAction("checking", 10000, 0), "restart-turn");
  assert.equal(Relay.recoveryAction("disconnected", 15000, 0), "rebuild");
  assert.equal(Relay.recoveryAction("connected", 99999, 0), "none");
  // Polite/impolite glare: same roles both sides, stable only.
  assert.equal(Relay.isPolite("ali", "sultan"), true);
  assert.equal(Relay.isPolite("sultan", "ali"), false);
  assert.equal(Relay.shouldAcceptOffer(true, "have-local-offer", true), true);
  assert.equal(Relay.shouldAcceptOffer(false, "have-local-offer", true), false);
  assert.equal(Relay.shouldAcceptOffer(false, "stable", false), true);
  assert.equal(Relay.canOffer("stable", false), true);
  assert.equal(Relay.canOffer("have-local-offer", false), false);
  // Video floor 200-300 kbps, then audio-only (0), then back.
  assert.equal(Relay.VIDEO_FLOOR_BITRATE >= 200000, true);
  assert.equal(Relay.VIDEO_FLOOR_BITRATE <= 300000, true);
  assert.equal(Relay.adaptBitrate("video", 250000,
    { packetLossRatio: 0.2, rttSeconds: 0.1 }), 0);
  assert.equal(Relay.adaptBitrate("video", 0,
    { packetLossRatio: 0, rttSeconds: 0.1,
      availableOutgoingBitrate: 2000000 }), 250000);
  // Adaptation hold 5-10s.
  assert.equal(Relay.ADAPT_HOLD_MS >= 5000, true);
  assert.equal(Relay.ADAPT_HOLD_MS <= 10000, true);
  assert.equal(Relay.adaptDue(1000, 3000), false);
  assert.equal(Relay.adaptDue(1000, 9000), true);
  // Wiring: one recovery controller, rebuild, rollback, hold.
  assert.match(app, /function scheduleRecovery/);
  assert.match(app, /function armRecovery/);
  assert.match(app, /function rebuildPeer/);
  assert.match(app, /rebuild-request/);
  assert.match(app, /type: "rollback"/);
  assert.match(app, /Relay\.adaptDue/);
  assert.match(app, /encodings\[0\]\.active = next > 0/);
  assert.doesNotMatch(app, /directTimer|graceTimer|restartTimer/);
});

test("comparison pass: nav feedback, friendly empty, 150ms, fab shrink, counter hidden", () => {
  assert.match(theme, /\.bottom-nav button\[aria-current="page"\] \.nav-icon\{[^}]*background:var\(--gold\)/);
  assert.match(theme, /\.bottom-nav button:active\{transform:scale\(\.92\)\}/);
  assert.match(theme, /transition:[^}]*150ms/);
  assert.match(theme, /\.fab\.fab-shrink\{transform:scale\(\.72\)/);
  assert.match(theme, /\.empty-friendly/);
  assert.match(app, /function friendlyEmpty/);
  assert.match(app, /Your chats will live here/);
  assert.match(app, /No audio calls yet/);
  assert.match(app, /Add your first contact/);
  assert.match(app, /fab-shrink/);
  assert.doesNotMatch(appHtml, /Relay data|Call help data|settings-relay-usage/);
  assert.doesNotMatch(app, /"Relay data|"Call help data|showRelayUsage/);
  assert.doesNotMatch(appHtml, /data-nav="status"|cloud sync/i);
});

test("A to Z pass: short wording, fast cache, no dead refs", () => {
  const app = read("app.html"), support = read("support.html");
  assert.doesNotMatch(app + support, /Quick answers|email or phone on the home page/);
  assert.doesNotMatch(read("app.js"), /settings-profile-name|contacts-profile-name/);
  assert.match(read("_headers"), /immutable/);
  assert.match(app, /rel="preconnect"/);
  assert.match(read("index.html"), /rel="preconnect"/);
});

test("no extra empty boxes",()=>{assert.match(read("theme.css"),/\.status:empty\{display:none/);assert.doesNotMatch(read("app.html"),/signout-box/);assert.equal((read("dashboard.html").match(/class="card"/g)||[]).length,1);assert.doesNotMatch(read("support.html"),/Log in or sign up/);});

test("security headers: CSP header, HSTS, tight connect-src", () => {
  const headers = read("_headers");
  assert.match(headers, /Content-Security-Policy:/);
  assert.match(headers, /Strict-Transport-Security:/);
  assert.match(headers, /frame-ancestors 'none'/);
  for (const page of ["index.html", "app.html", "dashboard.html"]) {
    assert.doesNotMatch(read(page), /connect-src 'self' https: wss:/);
  }
  for (const js of ["app.js", "home.js", "dashboard.js", "relay.js"]) {
    assert.doesNotMatch(read(js), /innerHTML|eval\(|document\.write/);
  }
});

test("agentic browsing files and strong CSP", async () => {
  const { readFile } = await import("node:fs/promises");
  const llms = await readFile(new URL("../llms.txt", import.meta.url), "utf8");
  assert.match(llms, /^# Simple 96/m);
  assert.match(llms, /https:\/\/simple\.msr4096\.com\/privacy\.html/);
  const ard = JSON.parse(await readFile(new URL("../.well-known/ai-catalog.json", import.meta.url), "utf8"));
  assert.ok(Array.isArray(ard.entries) && ard.entries.length >= 1);
  assert.ok(ard.entries.every((e) => e.identifier && e.type));
  const headers = await readFile(new URL("../_headers", import.meta.url), "utf8");
  assert.doesNotMatch(headers, /unsafe-inline|unsafe-eval/);
  assert.match(headers, /Strict-Transport-Security:.*preload/);
});


test("unified settings pattern: floating pill nav, card rows, bubbles, composer", () => {
  const theme = read("theme.css");
  assert.match(theme, /\.bottom-nav\{left:14px;right:14px;bottom:calc\(12px/);
  assert.match(theme, /\.bottom-nav\{[^}]*border-radius:999px/);
  assert.match(theme, /\.chat-list\{display:flex;flex-direction:column;gap:var\(--row-gap\)/);
  assert.match(theme, /\.chat-row,\.person-row\.invite-row,\.group-call-box\{[^}]*border-radius:var\(--box-radius\)/);
  assert.match(theme, /\.bubble\{[^}]*border-radius:20px 20px 6px 20px/);
  assert.match(theme, /\.bubble\.incoming\{border-radius:20px 20px 20px 6px/);
  assert.match(theme, /\.composer\{position:sticky;bottom:calc\(98px/);
  assert.match(theme, /\.badge,\.filter-count[^}]*background:var\(--gold\)/);
  assert.doesNotMatch(theme, /\.badge\{[^}]*background:var\(--danger\)/);
});

test("chats corners round: header, cards, bubbles, composer, nav", () => {
  assert.match(theme, /\.app-page \.navbar\{top:10px;[^}]*border-radius:24px/);
  assert.match(theme, /\.chats-view \.chat-row,\.chat-list \.chat-row[^}]*border-radius:var\(--box-radius\);overflow:hidden/);
  assert.match(theme, /\.bubble,\.bubble\.incoming\{border-radius:20px\}/);
  assert.match(theme, /\.empty-friendly\{[^}]*border-radius:var\(--box-radius\)/);
  assert.match(theme, /\.bottom-nav\{overflow:hidden\}/);
});

test("deepseek 10: scrim, bottom inset, dock hidden in conversation", () => {
  assert.match(theme, /body\.app-page::after\{[^}]*linear-gradient\(180deg,rgba\(247,243,234,0\),var\(--bg\) 72%\)/);
  assert.match(theme, /\.app-wrap\{padding-bottom:calc\(136px/);
  assert.match(theme, /\.chat-list\{padding-bottom:24px\}/);
  assert.match(theme, /body\[data-current-view="chat"\] \.bottom-nav\{display:none\}/);
  assert.match(theme, /\.chat-view \.composer\{position:static;flex:none/);
  assert.match(app, /document\.body\.setAttribute\("data-current-view", view\)/);
});

test("dialer phone fix: round keys, short placeholder, Video pill inside row", () => {
  assert.match(appHtml, /placeholder="Username or phone"/);
  assert.doesNotMatch(appHtml, /Username or phone, e\.g\./);
  assert.match(theme, /\.dial-pad\{grid-template-columns:repeat\(3,64px\)/);
  assert.match(theme, /\.dial-pad button\{width:64px;height:64px/);
  assert.match(app, /video\.className = "dial-video-btn"/);
  assert.match(theme, /\.dial-video-btn\{[^}]*border-radius:999px/);
  assert.match(theme, /body:has\(#dialer:not\(\[hidden\]\)\) #new-call-fab\{display:none\}/);
});

test("call history: audio/video separate, group audio+video combined", () => {
  const calls = appHtml.match(/data-view="calls"[\s\S]*?<\/section>/)[0];
  for (const filter of ["all", "audio", "video", "group"]) {
    assert.match(calls, new RegExp(`data-call-filter="${filter}"`));
  }
  assert.match(calls, /Audio calls[\s\S]*id="audio-call-list"[\s\S]*Video calls[\s\S]*id="video-call-list"[\s\S]*Group calls[\s\S]*id="group-call-list"/);
  assert.doesNotMatch(calls, /id="call-list"|>Recent</);
  // Dialer keeps separate side-by-side audio/video buttons.
  assert.match(appHtml, /<div class="row"><button id="dial-audio"[^>]*>Audio call<\/button><button id="dial-video"[^>]*>Video call<\/button><\/div>/);
  assert.match(theme, /\.dialer \.row\{flex-wrap:nowrap\}/);
  // Local history records normalized type + group + members,
  // including incoming group calls and legacy "audio group" rows.
  assert.match(app, /function normalizeCall\(call\)/);
  assert.match(app, /group: call\.group === true \|\| legacyKind\.indexOf\("group"\)/);
  assert.match(app, /recordCall\(members\.join\(", "\), kind, "outgoing", true, members\)/);
  assert.match(app, /recordCall\(envelope\.from, kind, "missed", !!group, group\)/);
  assert.match(app, /grouped\[call\.group \? "group" : call\.type\]\.push\(call\)/);
  assert.match(app, /data-call-filter/);
  assert.match(app, /callFilter === "all"/); assert.match(app, /callFilter !== name/);
});

test("calls filter pills match chats chips, buttons elsewhere unchanged", () => {
  const calls = appHtml.match(/data-view="calls"[\s\S]*?<\/section>/)[0];
  assert.equal((calls.match(/class="filter-chip" data-call-filter=/g) || []).length, 4);
  assert.match(theme, /\.call-filter-chips\{padding:8px 12px 2px\}/);
  assert.match(theme, /\.filter-chip\{min-height:34px;padding:5px 14px;font-size:14px\}/);
  assert.match(theme, /\.filter-chip\[aria-pressed="true"\]\{background:var\(--gold\)/);
  // Chats and Calls filter buttons fill the full row equally.
  assert.match(theme, /\.filter-chips\{width:100%;overflow:visible\}/);
  assert.match(theme, /\.filter-chip\{flex:1 1 0;min-width:0/);
  // Sultan correction: pill chips in Calls only, not every button.
  assert.doesNotMatch(theme, /button,\.btn-link\{[^}]*border-radius:999px/);
});

test("calls compact: favorites strip, empty sections hidden, fab column reserved", () => {
  const theme = read("theme.css"), app = read("app.js");
  assert.match(theme, /\.favorites-row\{width:fit-content/);
  assert.match(theme, /\.favorite-person\{flex-direction:row/);
  assert.match(theme, /\.call-history-section \.chat-list\{padding-right:0\}/);
  assert.match(app, /totalCalls \? !grouped\[name\]\.length/);
  assert.match(app, /"No calls yet"/);
  assert.match(app, /toDateString\(\) === today\.toDateString\(\)/);
});

test("settings has no app header/search, no duplicate view headings", () => {
  const theme = read("theme.css"), app = read("app.html");
  assert.match(theme, /body\[data-current-view="settings"\] \.navbar/);
  assert.match(app, /<h2 class="visually-hidden">Contacts<\/h2>/);
  assert.match(app, /<h2 class="visually-hidden">Calls<\/h2>/);
  assert.match(app, /<h2 class="visually-hidden">Chats<\/h2>/);
  assert.match(app, /data-view="settings" hidden>\s*<h2>Settings<\/h2>/);
});

test("calls top has no favorites or group card, group start in dialer", () => {
  const app = read("app.html");
  assert.doesNotMatch(app, /id="call-favorites"|id="favorites-label"/);
  const dialer = app.slice(app.indexOf('id="dialer"'));
  assert.match(dialer, /group-call-box/);
  assert.match(dialer, /id="group-audio-call"/);
  assert.match(app, /data-call-filter="group"/);
});

test("category buttons on top, dialer overlay sheet, history behind it", () => {
  const calls = appHtml.match(/data-view="calls"[\s\S]*?<\/section>/)[0];
  const chipsAt = calls.indexOf("call-filter-chips");
  const dialerAt = calls.indexOf('id="dialer"');
  const historyAt = calls.indexOf("Call history");
  assert.ok(chipsAt > -1 && historyAt > chipsAt && dialerAt === -1);
  for (const f of ["all", "audio", "video", "group"]) {
    assert.ok(calls.indexOf(`data-call-filter="${f}"`) > -1, f);
  }
  const sheet = appHtml.slice(appHtml.indexOf('id="dialer"'));
  assert.match(sheet, /class="dialer-sheet" role="dialog" aria-modal="true" aria-label="New call"/);
  assert.match(sheet, /id="dialer-close"[^>]*aria-label="Close dialer"/);
  assert.doesNotMatch(appHtml, />Dialer</);
  // Normal call-button order: input, keypad, then Audio/Video.
  const inputAt = sheet.indexOf('id="dial-input"');
  const padAt = sheet.indexOf('class="dial-pad"');
  const audioAt = sheet.indexOf('id="dial-audio"');
  const contactsAt = sheet.indexOf('id="dial-contact-list"');
  const groupAt = sheet.indexOf("group-call-box");
  assert.ok(inputAt > -1 && inputAt < padAt && padAt < audioAt);
  assert.ok(contactsAt < inputAt && audioAt < groupAt);
  assert.match(theme, /\.dialer input\{text-align:left/);
  assert.match(theme, /\.dial-pad\{grid-template-columns:repeat\(3,54px\)/);
  assert.match(app, /getElementById\("dialer-close"\)\.addEventListener\("click", closeDialer\)/);
  assert.match(app, /event\.key === "Escape"\) closeDialer\(\)/);
});

test("category behavior: audio/video/group only, all shows all", () => {
  assert.match(app, /function applyCallCategory\(\)/);
  assert.match(app, /dialer\.setAttribute\("data-category", callFilter\)/);
  assert.match(app, /groupBox\.open = callFilter === "group"/);
  assert.match(theme, /#dialer\[data-category="audio"\] #dial-video/);
  assert.match(theme, /#dialer\[data-category="video"\] #dial-audio/);
  assert.match(theme, /#dialer\[data-category="group"\] #dial-input/);
  assert.match(theme, /#dialer\[data-category="group"\] \.dial-pad/);
  assert.match(app, /callFilter === "audio" \? \["audio"\]/);
  assert.match(app, /callFilter === "video" \? \["video"\]/);
  assert.match(app, /var mainKind = callFilter === "video" \? "video" : "audio"/);
  assert.match(app, /if \(callFilter === "all"\) row\.append\(avatar, main, video\)/);
});

test("all calls fab opens audio video group options, categories direct", () => {
  assert.match(appHtml, /id="call-options"[^>]*hidden/);
  for (const kind of ["audio", "video", "group"]) {
    assert.match(appHtml, new RegExp(`data-call-option="${kind}"`));
  }
  assert.match(appHtml, />Audio call<\/button>[\s\S]*>Video call<\/button>[\s\S]*>Group call<\/button>/);
  assert.match(app, /if \(callFilter === "all"\) \{[\s\S]*options\.hidden = !options\.hidden/);
  assert.match(app, /setCallCategory\(button\.getAttribute\("data-call-option"\)\);[\s\S]*openDialer\(\)/);
  assert.match(app, /options\.hidden = true;[\s\S]*if \(dialer\.hidden\) openDialer\(\)/);
  assert.match(theme, /\.call-options\{position:fixed/);
});

test("calls category persists across refresh via hash and storage", () => {
  assert.match(app, /var CALL_FILTER_KEY = "simple96_call_filter"/);
  assert.match(app, /var callFilter = restoreCallFilter\(\)/);
  assert.match(app, /#calls\(\?:\[[/]-\]\(all\|audio\|video\|group\)\)\?/);
  assert.match(app, /localStorage\.getItem\(CALL_FILTER_KEY\)/);
  assert.match(app, /function persistCallFilter\(\)[\s\S]*persistNavState\(\)[\s\S]*"#calls\/" \+ callFilter/);
  assert.match(app, /function setCallCategory\(kind\) \{\s*callFilter = validCallFilter\(kind\);\s*persistCallFilter\(\);/);
  assert.match(app, /setCallCategory\(chip\.getAttribute\("data-call-filter"\)\)/);
  assert.match(app, /return "#calls\/" \+ state\.callFilter/);
  assert.match(app, /simple96CallFilter: callFilter/);
  assert.match(app, /applyCallCategory\(\); \} catch \(error\) \{\}\s*showView\(restoredState\.view/);
});

test("dialer full size bottom above navigation, empty history full width", () => {
  assert.ok(appHtml.indexOf('id="dialer"') > appHtml.indexOf("</main>"));
  assert.match(theme, /\.dialer\{position:fixed;inset:0;z-index:80/);
  assert.match(theme, /align-items:flex-end/);
  assert.match(theme, /\.dialer-sheet\{width:min\(616px,100%\);max-height:calc\(100dvh - 112px\)/);
  assert.match(theme, /#dial-contact-list\{max-height:168px;overflow-y:auto/);
  assert.match(theme, /body:has\(#dialer:not\(\[hidden\]\)\)\{overflow:hidden\}/);
  assert.match(theme, /\.chat-list:has\(\.call-history-empty\)\{padding-right:0\}/);
  assert.match(theme, /\.call-history-empty\{width:100%;box-sizing:border-box;border-radius:999px\}/);
  assert.match(app, /getElementById\("dialer"\)\.addEventListener\("click"/);
  assert.match(app, /if \(event\.target === this\) closeDialer\(\)/);
});

test("dialer anchored above navigation, category top history middle", () => {
  assert.match(theme, /padding:0 12px calc\(96px \+ env\(safe-area-inset-bottom\)\)/);
  assert.doesNotMatch(theme, /body:has\(#dialer:not\(\[hidden\]\)\) \.bottom-nav/);
});

test("order category history contacts above dialer at bottom", () => {
  const sheet = appHtml.slice(appHtml.indexOf('id="dialer"'));
  assert.ok(sheet.indexOf('id="dial-contact-list"') < sheet.indexOf('id="dial-input"'));
  assert.ok(sheet.indexOf('id="dial-input"') < sheet.indexOf('class="dial-pad"'));
});

test("audio video categories have no repeated heading or wording", () => {
  assert.match(app, /document\.body\.setAttribute\("data-call-filter", callFilter\)/);
  assert.match(theme, /body\[data-call-filter="audio"\] \[data-call-section="audio"\]>\.settings-group-label/);
  assert.match(theme, /body\[data-call-filter="video"\] \[data-call-section="video"\]>\.settings-group-label\{display:none\}/);
  assert.match(app, /callFilter === "audio" \? "No calls yet"/);
  assert.match(app, /callFilter === "video" \? "No calls yet"/);
  assert.match(appHtml, />Audio calls<\/h3>/);
  assert.match(appHtml, />Video calls<\/h3>/);
});

test("calls audit: own name visible, self-call warns, no repeated wording", () => {
  // Sultan 2026-12-27: own name is part of the platform and stays
  // visible in Calls contacts and history; tapping it only warns.
  assert.match(app, /seen\[myUsername\(\)\] = true/);
  assert.doesNotMatch(app, /return name !== myUsername\(\);\s*\}\)\.sort/);
  assert.doesNotMatch(app, /if \(!call\.group && call\.who === myUsername\(\)\) return/);
  assert.match(app, /preview\.textContent = name === myUsername\(\) \? "You"/);
  assert.match(app, /setStatus\("calls-status", "That is your own username\.", "warning"\)/);
  assert.match(app, /setStatus\("dial-status", "That is your own username\.", "warning"\)/);
  assert.match(app, /setStatus\("call-status", "That is your own username\.", "warning"\)/);
  assert.match(appHtml, /id="calls-status"/);
  assert.match(app, /No autofocus: the keyboard must not cover/);
  assert.doesNotMatch(app, /Tap to audio call|Tap to video call/);
  assert.match(app, /callFilter === "audio" \? "Call" : "Audio call"/);
  assert.match(theme, /body\[data-call-filter="group"\] \.call-history-label\{display:none\}/);
});


test("conversation: header and composer fixed, only messages scroll", () => {
  assert.match(theme, /body\[data-current-view="chat"\]\{height:100dvh;overflow:hidden/);
  assert.match(theme, /body\[data-current-view="chat"\] \.navbar\{display:none\}/);
  assert.match(theme, /\.chat-view\{position:fixed;inset:0;[^}]*height:100dvh;display:flex;flex-direction:column/);
  assert.match(theme, /\.chat-view\[hidden\]\{display:none\}/);
  assert.match(theme, /\.chat-view \.chat-header\{flex:none\}/);
  assert.match(theme, /\.chat-view \.messages\{flex:1 1 auto;min-height:0;max-height:none;\s*overflow-y:auto;overscroll-behavior:contain/);
  assert.match(theme, /\.chat-view \.composer\{position:static;flex:none/);
});

test("all calls history keeps sections/buttons, sign + full time", () => {
  const calls = appHtml.match(/data-view="calls"[\s\S]*?<\/section>/)[0];
  // Nothing removed: headings, sections and both buttons stay.
  assert.match(calls, />Call history<\/h3>[\s\S]*>Audio calls<\/h3>[\s\S]*>Video calls<\/h3>[\s\S]*>Group calls<\/h3>/);
  assert.equal((calls.match(/data-call-section=/g) || []).length, 3);
  assert.match(app, /: \["audio", "video"\]\)\.forEach/);
  // History row: audio/video sign, direction + full time.
  assert.match(app, /typeIcon\.appendChild\(callIcon\(call\.type\)\)/);
  assert.match(app, /preview\.append\(typeIcon, document\.createTextNode\(direction \+ " · " \+ when\)\)/);
  assert.match(theme, /\.call-row-preview\{[^}]*white-space:normal;overflow:visible;text-overflow:clip/);
  assert.match(theme, /\.call-type-icon svg\{width:15px;height:15px\}/);
  assert.match(app, /\.sort\(function \(a, b\) \{ return b\.at - a\.at; \}\)/);
});

test("one card size across chats calls contacts settings", () => {
  assert.match(theme, /--card-radius:22px;--card-padding:12px 14px;/);
  assert.match(theme, /--card-gap:12px;--card-min-height:72px;--avatar-size:48px;/);
  assert.match(theme, /--card-button-size:44px/);
  assert.match(theme, /\[data-view="chats"\] \.chat-row,\[data-view="calls"\] \.chat-row,/);
  assert.match(theme, /\[data-view="contacts"\] \.chat-row,\[data-view="contacts"\] \.person-row,/);
  assert.match(theme, /#dial-contact-list \.chat-row,\.settings-box,\.call-history-empty,/);
  assert.match(theme, /width:100%;box-sizing:border-box;\s*border-radius:var\(--card-radius\);padding:var\(--card-padding\);\s*min-height:var\(--card-min-height\);gap:var\(--card-gap\)/);
  assert.match(theme, /\.avatar,\.settings-icon,\.favorite-person \.avatar,/);
  assert.match(theme, /width:var\(--avatar-size\);\s*height:var\(--avatar-size\)/);
  assert.match(theme, /\.call-actions \.icon-btn,\.favorite-star\{width:var\(--card-button-size\);/);
  assert.match(theme, /\.call-history-section \.chat-list\{padding-right:0\}/);
});

test("incoming outgoing missed declined history in all categories", () => {
  // Outgoing recorded at call start; incoming starts as Missed
  // and upgrades only when the answer is sent.
  assert.match(app, /recordCall\(contact, kind, "outgoing"\)/);
  assert.match(app, /recordCall\(members\.join\(", "\), kind, "outgoing", true, members\)/);
  assert.match(app, /recordCall\(envelope\.from, kind, "missed", !!group, group\)/);
  assert.match(app, /markIncomingAnswered\(envelope\.from\)/);
  assert.match(app, /updateCallDirection\(waiting\.id, "incoming"\)/);
  // Caller hangup before answer and 30s timeout stay Missed.
  assert.match(app, /signal\.kind === "end"/);
  assert.match(app, /wasMissed/);
  assert.match(app, /\}, 30000\)/);
  assert.match(app, /"Missed " \+ kind \+ " call from @"/);
  // Ending an unanswered incoming call is Declined, not Missed.
  assert.match(app, /updateCallDirection\(waiting\.id, "declined"\)/);
  assert.match(app, /signal: \{ kind: "end", callKind:/);
  // Labels + sign/time row in every category (grouping is by
  // type/group, direction never changes the section).
  assert.match(app, /call\.direction === "missed" \? "Missed"/);
  assert.match(app, /call\.direction === "declined" \? "Declined" : "Outgoing"/);
  assert.match(app, /\["incoming", "missed", "declined"\]/);
  assert.match(app, /grouped\[call\.group \? "group" : call\.type\]\.push\(call\)/);
  assert.match(theme, /\.call-row-preview\.missed\{color:var\(--gold-dark\);font-weight:800\}/);
});

test("composer: round gold send arrow, empty disabled, keyboard safe", () => {
  assert.match(appHtml, /interactive-widget=resizes-content/);
  assert.match(appHtml, /id="message"[^>]*enterkeyhint="send"/);
  assert.match(appHtml, /id="send" class="send-btn"[^>]*aria-label="Send message" disabled/);
  assert.match(appHtml, /<path d="M12 19V5"\/><path d="m5 12 7-7 7 7"\/>/);
  assert.match(app, /function syncSendButton\(\)/);
  assert.match(app, /addEventListener\("input", syncSendButton\)/);
  assert.match(theme, /\.chat-view \.composer\{display:flex;align-items:center;gap:6px;/);
  assert.match(theme, /\.chat-view \.composer \.send-btn\{[^}]*width:48px;height:48px;[^}]*border-radius:50%;\s*background:var\(--gold\)/);
  assert.match(theme, /\.chat-view \.composer \.send-btn:disabled\{/);
  assert.match(theme, /\.chat-view \.composer \.location-btn\{flex:none;width:44px;height:44px;/);
  assert.match(theme, /\.chat-view \.composer input\{[^}]*font-size:16px/);
});

test("refresh reloads latest once and pull-to-refresh stays on", () => {
  const gate = read("gate.js");
  const theme = read("theme.css");
  const headers = read("_headers");
  assert.match(theme, /body\{overscroll-behavior-y:auto;/);
  assert.doesNotMatch(theme, /body\{overscroll-behavior-y:none;/);
  assert.match(headers, /Cache-Control: no-store, must-revalidate/);
  assert.match(gate, /fetch\(location\.pathname, \{ cache: "no-store"/);
  assert.match(gate, /simple96_reloaded_for/);
  assert.match(gate, /addEventListener\("pageshow", checkForNewVersion\)/);
  assert.match(gate, /lastVersionCheck = Date\.now\(\)/); // zero startup fetch
  assert.match(gate, /< 300000/);
  assert.equal(existsSync(new URL("../native-auth.html", import.meta.url)), false);
  assert.match(gate, /visibilitychange/);
});


test("refresh restores exact view conversation info and category", () => {
  const gate = read("gate.js");
  assert.match(app, /var NAV_STATE_KEY = "simple96_nav_state"/);
  assert.match(app, /contact: validateUsername\(contact\)\.ok \? contact : ""/);
  assert.match(app, /infoPage: validInfoPage\(currentInfoPage\)/);
  assert.match(app, /callFilter: validCallFilter\(callFilter\)/);
  assert.match(app, /return "#chat\/" \+ encodeURIComponent\(state\.contact\)/);
  assert.match(app, /return "#info\/" \+ state\.infoPage/);
  assert.match(app, /if \(!route\) return; \/\/ Cleaned\/invalid hash: keep exact saved view\./);
  assert.doesNotMatch(app, /if \(view === "info"\) return "settings"/);
  assert.doesNotMatch(app, /without one, Chats list/);
  assert.match(gate, /data-restore-view/);
  assert.match(gate, /simple96_nav_state/);
  assert.match(theme, /html\[data-restore-view="calls"\] \.view-section\[data-view="calls"\]/);
  assert.match(theme, /display:block!important/);
});

test("conversation restore keeps fixed flex frame and chips align with cards", () => {
  assert.match(theme, /html\[data-restore-view="chat"\] \.view-section\[data-view="chat"\]\{display:flex!important\}/);
  assert.match(theme, /\.filter-chips,\.call-filter-chips\{padding-left:0;padding-right:0\}/);
  assert.match(theme, /\.filter-chip\{display:inline-flex;align-items:center;justify-content:center\}/);
});

test("notifications switch: exact settings style, permission only on toggle", () => {
  const sw = read("sw.js");
  const headers = read("_headers");
  // Same row and switch markup as Privacy, labelled Notifications.
  assert.match(appHtml, /notifications-row[\s\S]*?Message and call alerts[\s\S]*?notifications-toggle/);
  assert.match(appHtml, /id="privacy-toggle" type="checkbox" role="switch" aria-label="Privacy"/);
  // Permission is requested in exactly one place, reached only
  // from the toggle; load refresh never asks.
  assert.equal((app.match(/Notification\.requestPermission/g) || []).length, 1);
  assert.match(app, /ensurePushSubscription\(true\)/);
  assert.match(app, /ensurePushSubscription\(false\)/);
  assert.match(app, /function refreshPushSubscription\(\)/);
  assert.match(app, /Notification\.permission !== "granted"/);
  assert.match(app, /refreshPushSubscription\(\);\n  if \(savedName\)/);
  // Subscribe, signed register/unregister, sign-out unregister.
  assert.match(app, /navigator\.serviceWorker\.register\("sw\.js"/);
  assert.match(app, /pushManager\.subscribe\(\{\s*userVisibleOnly: true/);
  assert.match(app, /applicationServerKey: applicationServerKey/);
  assert.match(app, /"\/push\/config"/);
  assert.match(app, /"\/push\/register"/);
  assert.match(app, /"\/push\/unregister"/);
  assert.match(app, /"push-register"/);
  assert.match(app, /"push-unregister"/);
  assert.match(app, /unregisterPushNotifications\(true\)/);
  assert.match(app, /subscription\.unsubscribe\(\)/);
  // Button must never fail silently and whole row is tappable.
  assert.match(appHtml, /id="notifications-summary"/);
  assert.match(app, /Blocked\. Allow notifications in browser settings/);
  assert.match(app, /Could not turn on\. Check connection and tap again/);
  assert.match(app, /notificationsRow\.addEventListener\("click"/);
  assert.match(app, /privacyRow\.addEventListener\("click"/);
  assert.doesNotMatch(html, /id="connect" type="button" disabled/);
  assert.match(homeJs, /gate-closed/);
  assert.match(app, /navigator\.serviceWorker\.ready/);
  assert.doesNotMatch(app, /catch\(function \(\) \{\n        notificationsToggle\.checked = false;\n        try \{ localStorage\.setItem\(NOTIF_KEY, "0"\); \}/);
  // Service worker is never cached immutably; CSP allows it.
  assert.match(headers, /\/sw\.js\n  Cache-Control: no-cache/);
  assert.ok(headers.indexOf("/sw.js") > headers.indexOf("/*.js"));
  assert.match(headers, /worker-src 'self'/);
  assert.match(appHtml, /worker-src 'self'/);
  assert.ok(sw.length > 0);
});

test("service worker: generic notifications, foreground suppress, click routing", () => {
  const sw = read("sw.js");
  assert.match(sw, /addEventListener\("push"/);
  assert.match(sw, /showNotification/);
  assert.match(sw, /sent you a message/);
  assert.match(sw, /Incoming " \+ data\.callKind \+ " call from /);
  assert.match(sw, /Missed " \+ data\.callKind \+ " call from /);
  // Foreground clients suppress the notification.
  assert.match(sw, /client\.focused \|\| client\.visibilityState === "visible"/);
  // Click routing: conversation for messages, calls view for calls.
  assert.match(sw, /addEventListener\("notificationclick"/);
  assert.match(sw, /app\.html#chat\//);
  assert.match(sw, /app\.html#calls\/all/);
  assert.match(sw, /openWindow\(url\)/);
  // Payload fields read are only type/from/callKind: no content.
  assert.doesNotMatch(sw, /data\.(body|lat|lng|text|location|sdp|candidate)/);
});

test("waking retry: same envelope, about 20 seconds, retryable kinds only", () => {
  assert.match(app, /function isWakingRetryable\(envelope\)/);
  assert.match(app, /envelope\.type === "text" \|\| envelope\.type === "location"/);
  assert.match(app, /signal\.kind === "offer" && !signal\.restart && !signal\.rebuild/);
  assert.match(app, /var deadline = Date\.now\(\) \+ 20000/);
  assert.match(app, /result\.status === 409 && result\.json &&\s*result\.json\.waking === true/);
  assert.match(app, /sendEnvelopeOnce\(envelope\)/);
  assert.match(app, /waking: result\.waking === true/);
  // Outgoing unanswered end is marked missed; decline is not.
  assert.match(app, /if \(!waiting && !answered\) endSignal\.missed = true/);
});

test("asset version bumped consistently for push release", () => {
  for (const page of ["index.html", "app.html", "dashboard.html",
    "privacy.html", "terms.html", "support.html",
    "manifest.webmanifest"]) {
    assert.doesNotMatch(read(page), /20261227bf/, page);
  }
  assert.match(appHtml, /src="app\.js\?v=20261229gatefix"/);
  assert.match(appHtml, /href="theme\.css\?v=20261230transfer"/);
});

test("OIDC discovery and JWKS for FCM Workload Identity", () => {
  const discovery = JSON.parse(read(".well-known/openid-configuration"));
  assert.equal(discovery.issuer, "https://simple.msr4096.com");
  assert.equal(discovery.jwks_uri,
    "https://simple.msr4096.com/.well-known/jwks.json");
  assert.deepEqual(discovery.id_token_signing_alg_values_supported,
    ["ES256"]);
  const jwks = JSON.parse(read(".well-known/jwks.json"));
  assert.ok(Array.isArray(jwks.keys));
  // Production WIF public key is published. A private "d" must
  // never ship in the website JWKS.
  assert.equal(jwks.keys.length, 1);
  assert.equal(jwks.keys[0].kid, "simple-96-wif-2026-12-27");
  for (const key of jwks.keys) {
    assert.equal(key.kty, "EC");
    assert.equal(key.crv, "P-256");
    assert.equal(key.alg, "ES256");
    assert.equal(key.use, "sig");
    assert.ok(key.kid && key.x && key.y);
    assert.equal(key.d, undefined);
  }
  const headers = read("_headers");
  assert.match(headers,
    /\/\.well-known\/openid-configuration\n  Content-Type: application\/json/);
  assert.match(headers,
    /\/\.well-known\/jwks\.json\n  Content-Type: application\/json/);
});

test("Android official structure: dialer, settings, chat", () => {
  assert.match(theme, /48px minimum touch/);
  assert.match(theme, /\.dialer-sheet::before/);
  assert.match(appHtml, /data-dial="2" aria-label="2">2<small>ABC<\/small>/);
  assert.match(appHtml, /Friends can find you by phone or Gmail/);
  assert.match(theme, /\.bubble\{max-width:min\(82%,520px\)/);
});

test("web push has no SVG notification icon and refresh restore is error-isolated", () => {
  const sw = read("sw.js");
  assert.doesNotMatch(sw, /icon: "icon-192\.svg"/);
  assert.match(app, /if \(!message\) toggle\.checked = on;/);
  assert.match(app, /addEventListener\("pagehide"/);
  assert.match(app, /try \{ applyNavState\(restoredState\); \} catch/);
  assert.match(app, /showView\(restoredState\.view, "root"\);/);
});

test("gate: storage-edit bypass fails, signed token passes", async () => {
  const vm = await import("node:vm");
  const gate = read("gate.js");
  const subtle = globalThis.crypto.subtle;
  const b64url = (buf) => Buffer.from(buf).toString("base64url");
  async function makeKey() {
    const pair = await subtle.generateKey(
      { name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    return { pair,
      publicJwk: await subtle.exportKey("jwk", pair.publicKey),
      privateJwk: await subtle.exportKey("jwk", pair.privateKey) };
  }
  async function mint(key, username) {
    const iat = Date.now();
    const payload = b64url(JSON.stringify({ u: username, iat }));
    const sig = await subtle.sign({ name: "ECDSA", hash: "SHA-256" },
      key.pair.privateKey,
      new TextEncoder().encode(`simple96-session|${username}|${iat}`));
    return `${payload}.${b64url(sig)}`;
  }
  function runGate(store, lookup) {
    const redirects = [];
    const storage = {
      getItem: (k) => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
      removeItem: (k) => { delete store[k]; },
    };
    const sandbox = {
      localStorage: storage,
      sessionStorage: { getItem: () => null, setItem: () => {} },
      location: { pathname: "/app.html", search: "", hash: "",
        replace: (url) => redirects.push(url) },
      document: {
        documentElement: { setAttribute: () => {} },
        currentScript: { src: "https://simple.msr4096.com/gate.js?v=t" },
        addEventListener: () => {}, hidden: false,
      },
      window: { addEventListener: () => {} },
      crypto: globalThis.crypto,
      TextEncoder, TextDecoder, URL, URLSearchParams, atob, btoa,
      fetch: lookup,
      setTimeout, clearTimeout, console,
    };
    vm.runInNewContext(gate, sandbox);
    return redirects;
  }
  const settle = () => new Promise((r) => setTimeout(r, 60));
  const victim = await makeKey();
  const attacker = await makeKey();
  const keypairOf = (key) => JSON.stringify(
    { privateKey: key.privateJwk, publicKey: key.publicJwk });
  const serverHasVictim = async () => ({ json: async () => (
    { ok: true, publicKey: victim.publicJwk }) });

  // 1. Old boolean flag forged in storage: gate stays closed.
  let store = { simple96_username: "sultan", simple96_session: "1",
    simple96_device_keypair: keypairOf(attacker) };
  let redirects = runGate(store, serverHasVictim);
  await settle();
  assert.deepEqual(redirects, ["index.html?return=app"]);

  // 2. Username + keypair alone never restores a session.
  store = { simple96_username: "sultan",
    simple96_device_keypair: keypairOf(victim) };
  redirects = runGate(store, serverHasVictim);
  await settle();
  assert.deepEqual(redirects, ["index.html?return=app"]);
  assert.equal(store.simple96_session, undefined);

  // 3. Token signed by an attacker's fresh keypair: signature is
  // valid locally but the key is not the server-registered key
  // for the username, so the gate clears it and goes home.
  store = { simple96_username: "sultan",
    simple96_session: await mint(attacker, "sultan"),
    simple96_device_keypair: keypairOf(attacker) };
  redirects = runGate(store, serverHasVictim);
  await settle();
  assert.deepEqual(redirects, ["index.html"]);
  assert.equal(store.simple96_session, undefined);

  // 4. Real token from the registered device key: gate opens.
  store = { simple96_username: "sultan",
    simple96_session: await mint(victim, "sultan"),
    simple96_device_keypair: keypairOf(victim) };
  redirects = runGate(store, serverHasVictim);
  await settle();
  assert.deepEqual(redirects, []);

  // 5. Offline refresh with a real token: signature check passes,
  // server re-check waits, session kept.
  store = { simple96_username: "sultan",
    simple96_session: await mint(victim, "sultan"),
    simple96_device_keypair: keypairOf(victim) };
  redirects = runGate(store, async () => { throw new Error("offline"); });
  await settle();
  assert.deepEqual(redirects, []);

  // 6. Explicit sign out closes the gate even with a real token.
  store = { simple96_username: "sultan", simple96_signed_out: "1",
    simple96_session: await mint(victim, "sultan"),
    simple96_device_keypair: keypairOf(victim) };
  redirects = runGate(store, serverHasVictim);
  await settle();
  assert.deepEqual(redirects, ["index.html"]);

  // 7. Token minted for another username never opens this gate.
  store = { simple96_username: "sultan",
    simple96_session: await mint(victim, "someone_else"),
    simple96_device_keypair: keypairOf(victim) };
  redirects = runGate(store, serverHasVictim);
  await settle();
  assert.deepEqual(redirects, ["index.html?return=app"]);
});
