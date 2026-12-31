# Deploy and Contacts review

31 December 2026, Singapore • Local Worker and Chromium • Synthetic records only

## What changed

1. Contacts includes form teachers in the level shown on their directory row. Adding a subject still requires an assignment at that same level. A name with a comma stays one filter choice.
2. A failed PAL save or refresh clears the old staff choices. Select **Refresh PAL** to read the current draft and access again. The Worker already rejected a revoked grant.
3. **Edit Info** and **Add contact** check the existing save receipt if the result is uncertain. A retry uses exactly the same request and values. A rejected edit stays correctable. A confirmed save followed by a failed refresh asks the user to reload the directory.
4. The Contacts Excel preview now compares each workbook row with the person who has that exact TTb Name. Reordering or omitting other rows no longer highlights the wrong extension. Applying and saving already used this name match.

## Checks

The local Worker used two plans, 36 form classes and 150 synthetic staff. There were 130 deployed teachers, 12 other active staff and 8 inactive records.

* Deploy opened the published plan despite a different saved tab choice. A listed User edited only the authorised draft. A 390 px browser checked staff search, automatic form teachers, a manual override, reset and revocation. Reset restored the form teachers and retained the manual teacher. The Worker refused edits to the other plan, publication, full IP and other subjects.
* The load workbook had 130 rows. All 36 form teachers had five occupied periods. The other 94 had zero. The directory exported one filtered record with visible columns only. Ordinary users could see inactive names without private profile fields.
* Concurrent writes to one profile field returned one success and one conflict. The winning request could be replayed safely. No changes to school permissions or records were made.
* The baseline passed all 105 Node checks in 195.9 s. This included plan permissions, manual overrides, Year Head identity and pending access, contact projection, concurrent edits, workload and reader restrictions. The three new filter and PAL cases failed before correction and passed after it. Two lost response cases also failed before correction.
* In focused runs, 38 distinct Playwright cases passed. These included all eight original v0.9 Contacts cases and a real Worker retry after a save completed and both responses were interrupted. The interrupted save test took 11.9 s. The subject loads workflow passed in 45.6 s on a fresh Worker after reaching the initial 75 s limit. The multilevel IP test saved one teaching group across two levels, changed its reference from two to four periods, and checked cancel and reload. It passed alone in 46.9 s after a timeout and a Chromium crash in the shared runs.
* Four additional runs passed in 2.2 minutes after the Excel correction. The preview test failed before the change and passed in 15.4 s after it. It reversed two rows, omitted a third contact, checked the highlighted change and confirmed that Apply left the server unchanged until Save. The omitted extension stayed intact. The Classes workbook, original Contacts workbook and interrupted save cases also passed. Two of these four cases overlap the 38 above, giving 40 distinct cases.
* A separate broad planning run is excluded from these counts. The scoped results do not certify every Deploy or Contacts workflow.

## Local measurements

The same Worker handled four batches of six concurrent reads per role and endpoint. All 96 returned data for the expected account. Times include response transfer and JSON decoding. Other local test processes shared the machine.

| Read | p50 | p95 | Largest response time |
| --- | ---: | ---: | ---: |
| Deploy published User | 356 ms | 898 ms | 927 ms |
| Deploy Admin | 1,732 ms | 2,764 ms | 2,786 ms |
| Contacts User | 879 ms | 1,632 ms | 1,634 ms |
| Contacts Admin | 337 ms | 784 ms | 789 ms |

One browser run took 6.89 s to open Deploy, 3.80 s to show the teacher loads and 4.99 s to open Contacts. The admin Deploy response was about 342 KB against 20 KB for a published User. These small local samples cannot establish production capacity. Check deployed response sizes and timings during a representative morning peak.

## Reproduce

Use a clean checkout with the sibling Roster readers and original Contacts page. Run from `v2` with Node 24, dependencies installed and `CHROMIUM` set to the browser path.

```sh
export TZ=Asia/Singapore WRANGLER_SEND_METRICS=false
npm run assets
node scripts/deploy-contacts-review.mjs
node --test --test-concurrency=2 server/{auth,contacts,contacts-projection,exclusions,ip,occupancy-report,pal-access,school,teacher-policy,uat}.test.mjs tests/{checks-coverage,contacts-refresh,deploy-reader-independent,deputy,safety-labels,span-contacts,staff-picker,teacher-contacts,teacher-link}.test.mjs
node_modules/.bin/playwright test tests/contacts*.spec.js tests/pal-access.spec.js tests/classes.spec.js:152 tests/ip.spec.js:210 tests/loads.spec.js:29 --timeout=180000
```

The isolated runs used loopback port 8891, separate temporary storage and a 15 s assertion window. The checked in Playwright configuration uses port 8791 and a shorter assertion window. The v0.9 tests used the original sibling HTML verified against GitHub blob `eb8fe76829ada6f13419ccddd2b2bcc07b7d4fc8`. The changes require no database migration. Rollback restores the previous Contacts administrative and directory clients and PAL panel together with the shared Excel client. Live Google authentication, production records, deployment and live screenshots remain outside this local review.
