# GSiS Deploy V2

This first slice covers Plans, Classes and the audit view. Other menu destinations are reserved. Each plan owns its data. Copies include saved state only. A publication is a stored V2 snapshot. It does not update V1 Contacts. Venue refresh requires a configured VENUES_JSON source.

## Local checks

Use Node 24 and Chromium. Set CHROMIUM if the browser is outside /usr/bin/chromium. Run npm ci, npm test, node --test server/*.test.mjs and npm run build sequentially with TZ=Asia/Singapore. The build is a dry run. Use npm run dev on loopback only. Never forward the local test server or configure LOCAL_EMAIL in production.

## Production sign in

Use the school Google web client ID as GOOGLE_CLIENT_ID. Its authorised JavaScript origins must include https://gsis.gsps.edu.sg. The Google Identity Services button returns a signed ID token for verification by the Worker. No client secret or Google Drive permissions are required. Configure ADMIN_EMAILS and optional KP_EMAILS explicitly. Only verified school accounts on these lists can enter. Sessions last eight hours. Sign out revokes the current session and closes its live connections.

Keep gsis-v2-deploy on /deploy and /deploy/* with workers.dev disabled. Cloudflare Access must not intercept these paths. The School SQLite Durable Object is separate from V1. To roll back to an Access based version, reinstate its Access application and verify its audience and issuer before restoring the previous Worker. Never remove the School namespace.

After npm run build, run node tests/google-session.mjs to verify login and revocation against the bundled Worker with synthetic identity keys. For production verification check the Google button, an authorised login, a saved plan reload and sign out.
