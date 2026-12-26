# Connect Gmail — DONE (2026-12-26)

Status: Google Client ID wired into `home.js`, Connect Gmail live.
Sultan phone test: sign up → Connect Gmail → green tick.

## Original setup steps (completed)

No card, no billing. This creates the public client ID that
switches on the Connect Gmail button on sign up.

1. Open https://console.cloud.google.com/ signed in with your Gmail.
2. Top bar project menu → New Project → name `Simple 96` → Create.
3. Left menu → APIs & Services → Library → search `Google Drive API` → Enable.
4. APIs & Services → OAuth consent screen → External → Create.
   App name `Simple 96`, your Gmail as support + developer email.
   Scopes: add `.../auth/drive.appdata` and `email`. Save.
   Test users: add your own Gmail (needed while app is in Testing).
5. APIs & Services → Credentials → Create Credentials →
   OAuth client ID → Application type: Web application.
   Name `Simple 96 Web`.
   Authorized JavaScript origins: `https://simple.msr4096.com`
   (no redirect URI needed for this button flow).
   Create → copy the Client ID (ends `.apps.googleusercontent.com`).
6. Give Noor only that Client ID (it is public, not a secret).
   Never send a client secret; this flow does not use one.
7. Noor pastes it into `GOOGLE_CLIENT_ID` in `home.js`, pushes,
   and Connect Gmail goes live: scope email + drive.appdata
   (the app's own hidden Drive folder only), token stays on the
   user's device, encrypted chat backup/storage in the user's
   own Drive. Publishing the consent screen later removes the
   test-user limit; Google verification may be asked for then.

## Recovery unlock

Recovery requires Connect Gmail (Sultan, 2026-12-26 18:16 Dubai):
username + phone match + Google sign-in proving Gmail ownership
(connected Gmail hash must match the account) + fingerprint.
Client ID is now configured, so Connect Gmail recovery is live.
Typed Gmail alone still never completes recovery. Plain Gmail is never stored server-side, hash only.
