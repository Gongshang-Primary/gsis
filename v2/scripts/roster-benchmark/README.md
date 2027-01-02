# Roster morning benchmark

Run from `v2` with Node 24 and the locked development dependencies installed.

```sh
node scripts/roster-benchmark/run.mjs
```

The runner uses local esbuild and the workerd binary installed with Wrangler. Each invocation creates a fresh temporary SQLite store and removes the bundle and store on exit. The test config has no listener or network binding. Global fetch points to an empty local directory. No Cloudflare account, school credentials, live data or provider access is needed.

## What it checks

The fixture creates 187 dates, 200 synthetic staff and 600 lesson rows per date. It issues concurrent HTTP requests in process through the Worker router and the School Durable Object. It uses the existing localhost sign in path. Only setup and the simulated morning alarm use private test methods. No test route is added to the application.

| Stage | Required outcome |
| --- | --- |
| 30 staff report P1 through P9 at revision 0 | Every account sees only its own report and receives a distinct receipt. |
| Repeat all 30 requests with the same IDs | Each retry returns its original receipt and report. Revision stays at 30. |
| Three duty officers review the same date | Each sees the same 30 reports. The fixture uses the browser preview and review data for every confirmation. |
| Send all 30 confirmations at revision 30 | One saves first. The other 29 pass a fresh check against the saved timetable. Each response covers just the selected date. |
| Repeat every confirmation | All 30 return HTTP 409. The draft still has 30 distinct absences and 90 distinct lessons needing cover at revision 60. |
| Run the 06:29 Singapore draft for 5 January 2099 | Revision 61 has 90 assignments. Every lesson is covered once. No absent teacher receives cover and no teacher is double booked. |
| Compare the Admin date and range reviews with the full editor | The reviews return one and two dates. Each matches the corresponding day in the editor with all 187 dates at revision 61. |
| Add a duty team for five dates | Revision 62 returns one draft with six duty dates and 181 missing duty warnings. The complete timetable stays on the server. |

## Reading the results

Each stage prints the HTTP status counts, total elapsed milliseconds, individual request median, 95th percentile, maximum and total response body bytes. Request times include queueing, response decoding and local SQLite work. The scheduled draft prints its own elapsed time. A failed assertion exits with a nonzero status. Timing has no pass threshold.

Run at least three times on the same host when comparing revisions. Record the workerd version and median batch time. Host contention affects the readings. This measures local application behaviour. Production network latency, Google sign in, browser rendering, live notification delivery and real school data need separate verification.
