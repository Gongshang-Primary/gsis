# GSiS V2 suite review

31 December 2026, Singapore

## Roster

Open **Roster › SMC Duty Roster**. Give each team its own row. Set both dates, choose the officers, exclude any closures and check the selected dates. Use **Review coverage** to find a gap. Do not count a weekday as a school day until the closure list is checked.

The [first release](https://github.com/Gongshang-Primary/gsis/pull/334) and [editable lineup](https://github.com/Gongshang-Primary/gsis/pull/335) passed seven GitHub checks each. The production preview counted 4 to 17 January 2027 as 14 dates or 10 weekdays. Cancelling left the lineup empty. There was no assignment, change of submission route or import of a baseline timetable. The next build writes the month in words below the browser date fields.

The date view reads one draft. Opening a full editor still loads the full roster. Every write goes through the server's current record, role and revision checks. Tests include a late response during navigation, concurrent edits and a staff account that loses access at handover. A date response must never overwrite the complete roster.

In the [local morning simulation](scripts/roster-benchmark/README.md), 200 synthetic staff and 187 dates with 600 lesson rows each produced these results.

| Exercise | Result |
| --- | --- |
| 30 reports and 30 exact retries | 30 unique receipts |
| 30 independent confirmations | All saved. All 30 duplicate confirmations were rejected. |
| 90 lessons needing relief | 90 assigned, no double booking |
| Admin response for one day | 112,150 bytes, compared with 13,190,057 bytes for the full editor |
| Admin read time, median of three loaded runs | 80 ms for one date, 3,514 ms for the full editor |
| Save a five day team | 112,911 bytes. The full timetable remained on the server. |

## Calendar

An administrator asked Helper for a comparison of both 2027 calendars. The preview showed 445 unchanged staff entries and 57 unchanged parent entries. Both previews were cancelled. These totals describe published managed entries. They do not count every external event in Google.

Calendar now indexes remote titles and start times once per comparison. A legacy match still requires both times, the old title rule and no existing source tag. Entries with guests, locks or uncertain ownership keep their existing protection. Both feeds omit hidden drafts. The simulation checks the next 50 eligible changes again after completing a batch.

| Preview against 1,500 synthetic remote entries | Before, median ms | After, median ms |
| --- | ---: | ---: |
| 1,500 staff events | 6,161.5 | 95.8 |
| 750 parent events | 41.0 | 21.7 |

Run `node scripts/benchmark-calendar.mjs` in `v2`. Each value is the median of five local comparisons. The test covers the comparison logic only. It sends no network requests. The shared host experienced variable CPU contention.

## Other modules

* [Deploy and Contacts](DEPLOY-CONTACTS-REVIEW.md) cover the current publication, PAL grants, per plan access, profile receipts, directory filters and workbook exports.
* [Campus and Venues](CAMPUS-REVIEW.md) covers the campus maps, routes, bookings and room buffers. The 2D map has 130 placed rooms. The model has 131 routes to a door or an approach point. Verify uncertain entrances on site.
* [Equipment](EQUIPMENT-REVIEW.md) covers LORD, STARLORD and OVERLORD. Only a physical check resolves an unverified return. An automatic closure alone cannot establish custody.

## Workspace and manual

All nine links opened in a signed in production workspace. The 2D map needed one reload after a remote renderer crash. The manual search for “duty period” returned the scheduling chapter first. The follow up updates its protected screenshot and adds more search terms. The private image pack stays outside Git.

Run `node_modules/.bin/playwright test --config=scripts/benchmark-suite.config.js --reporter=line` after installing locked dependencies and setting CHROMIUM in `v2`. This opens a fresh local school with no external services, uses 1366 × 880 and 390 × 844 viewports, and checks page errors, unsuccessful requests, offsite HTTP requests and whole page overflow. It measures navigation until the initial module controls render plus two frames. For Layout the measure ends at the map or viewer shell. The separate campus tests measure the model itself.

The first 22 entry checks passed. Timings under concurrent local tests do not predict production latency. Some longer browser tests exceeded their time limits on this host. Use the linked CI run and the dated production evidence in the pull request for release status.

## Release limits and recovery

The live school still needs its approved baseline timetable and named duty teams. The new lineup is independent of school terms. No new school access, provider delivery, notification relay, change of submission route or live booking is part of this software release. Never infer delivery from a local mock or a provider preview.

To roll back the suite, restore the preceding checked Worker version with its private asset set. Retain the data and additive equipment indexes. Preserve the lineup and its linked daily access records. Keep physical checks open until confirmed. Review pending receipts before retrying any action. See [Roster recovery](ROSTER-RECOVERY.md).
