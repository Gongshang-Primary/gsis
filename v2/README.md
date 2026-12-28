# GSiS Deploy V2

This first slice covers Plans, Classes and the audit view. Other menu destinations are reserved. Each plan owns its data. Copies include saved state only. A publication is a stored V2 snapshot. It does not update V1 Contacts. Venue refresh requires a configured VENUES_JSON source.

## Local checks

Use Node 24 and Chromium. Set CHROMIUM if the browser is outside /usr/bin/chromium. Run npm ci, npm test, node --test server/*.test.mjs and npm run build sequentially with TZ=Asia/Singapore. The build is a dry run. Use npm run dev on loopback only. Never forward the local test server or configure LOCAL_EMAIL in production.

## Production handover

Use the school account and a dedicated gsis-v2-deploy Worker. Set ACCESS_ISSUER to the school Access team URL, ACCESS_AUD to the application audience and ADMIN_EMAILS and optional KP_EMAILS to explicit comma separated addresses. Verify the Access allow policy independently. Do not expose workers.dev. The School SQLite Durable Object is separate from V1. No V1 records are imported.

At preparation time Access covers gsis.gsps.edu.sg/deploy/api. The additional gsis-v1.gsps.edu.sg domain serves the V1 web Worker. Verify the new V1 Google origins, Drive callback, Core configuration, sign in and writes before moving traffic. Extend Access to /deploy and route /deploy and /deploy/* to the new Worker together. Check the login challenge, signed in access, saved plan reload and WebSocket connection. Keep unrelated paths unchanged during the switch.

For rollback remove only the new Worker routes, restore the prior V1 origin and narrow the V2 Access path back to /deploy/api. Keep both data stores intact. Verify V1 sign in before retiring any host.
