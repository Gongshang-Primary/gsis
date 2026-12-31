# GSiS V2 recovery acceptance checks

Use a private test workspace and synthetic accounts. The local build starts from [PR 340](https://github.com/Gongshang-Primary/gsis/pull/340). Local tests do not establish school approval, deployment or live acceptance. Keep account details, pupil data and collection photos out of Git.

See the [school records](RECOVERY-DOCS.md) for scope and evidence links.

## Acceptance cases

1. **Deploy PAL access.** Upgrade a plan with automatically assigned editors and pending names. Check that the boxed list starts empty and remains empty after reload. Confirm that Admins can add several editors and remove all of them. Confirm separate plans, manually granted access and ordinary Deploy permissions remain intact.
2. **Deploy staff development.** With two periods per group, assign a teacher to zero, one and two groups. Expect 0, 2 and 4 PD periods. Repeat a role in the same group and check it counts once. Toggle Staff Devt for a subject and compare Teacher Ttb Load, School Stats, Roster and Excel. Check full occupancy against caps and remove the extra Staff Devt column.
3. **LORD device descriptions.** Open Book Devices on a phone and desktop. Check the type under each cart or laptop name against Inventory. Check the period grid remains aligned.
4. **Inventory and STARLORD.** Save iPad, Samsung tablet, HP Acad laptop and MacBook Neo on separate test assets. Reopen each record, compare labels, exports and thumbnails. Check unknown records remain identifiable without guessing.
5. **Booking rules.** With P2 to P3 booked, test P4 and P5 as a regular user and an Admin. Only the Admin may use P4. Both may use P5. Neither may overlap an existing booking. Repeat while editing, and check period boundaries and override history.
6. **Collection inspection.** Open a collection with multiple synthetic photos. Check every image in its popup and close it. Confirm a user without permission cannot access the same evidence. Check an empty collection.
7. **Booking popup.** Compare the old OVERLORD handler with the new grid. If confirmed, select a blue booking, change its periods and save. Reopen and verify the saved result. Cancel a second edit and verify the first change remains.
8. **Time indicator.** Simulate Singapore school hours in both LORD and OVERLORD. Check a green vertical line follows time as the grid scrolls. Check another date and times outside the grid.
9. **Roster home.** Check Shared STAPLER appears above Download STAPLER on desktop and mobile. Open the online workspace and verify offline download remains available to the same roles.
10. **Deploy and Roster mathematics.** Read each formula and worked example in display order. Define each symbol first, including the teacher index and weekly teaching periods. Compare displayed arithmetic with saved inputs and independently calculated totals. Check zero denominators, caps, fractional periods, narrow screens and exported values.

## Results

The test cases above are acceptance criteria. Only completed checks with recorded evidence count as verified. Live screenshots and school confirmation remain pending.

### Local evidence

1. Deploy and Roster. 24 Node tests passed in `server/pal-access.test.mjs`, `server/occupancy-report.test.mjs`, `tests/checks-coverage.test.mjs` and `tests/roster-quota.test.mjs`. These cover automatic grant retirement, manual additions and removals, PD totals of 0, 2 and 4, the Excel value provider, overlapping roles, IMP duplication and 900 relief calculations against V1.
2. LORD, OVERLORD and STARLORD. The equipment agent confirmed legacy device descriptions, photo inspection, blue booking edits and a moving time indicator. The agent reported 98 of 98 Node checks passed across `tests/lord*.test.mjs`, `server/lord*.test.mjs` and `tests/table-scroll-equipment.test.mjs`. All 15 Chromium cases passed in `tests/lord-*.spec.js`, `suite-equipment.spec.js` and `starlord.spec.js`. A simulated private Drive route verified the preview. Live inspection of protected collection photos remains pending.
3. Roster and shared maths. The build lead reported both cases in `tests/math.test.mjs` passed. The targeted `tests/roster-ui.spec.js` case verified the primary Shared STAPLER tile, definitions before equations and an example capped at two periods at 360 and 1280 pixels.
4. Deploy. 12 targeted Chromium tests passed in `tests/ip.spec.js`, `tests/pal-access.spec.js`, `tests/placements.spec.js` and `tests/templates.spec.js`. The initial template assertion expected every subject to be teaching. The revised test checks 29 teaching subjects, PD as Staff Devt, an explicit disabled PD toggle after save and reload, and reactivation. Teacher calculations use native MathML and keep data exports numeric.
5. Staff guide. The equipment agent reported four of four manual route checks and five of six browser cases passed. Managed Chromium blocked the local file URL for the offline guide. Offline verification is outstanding.
6. Independent review found a directly assigned PD lesson without a PLT was omitted. A regression test first reproduced zero instead of two. Deploy and Roster now count direct PD, count matching group records once and preserve separate named groups. A class PD entry is a fallback when no PLT is recorded.
7. A synthetic 360 pixel viewport check showed no horizontal page overflow in the PAL editor box, Teacher Ttb Load or calculation dialog.
8. The first browser rerun after the direct PD correction timed out on the IMP page while the local Worker showed Connecting. The same 12 cases passed together on a fresh local Worker.
9. The independent equipment review found that a generic laptop label could hide a verified legacy type, and an explicit Unspecified selection could be reclassified. Regression checks now cover both. The server still restricts photo file IDs to OVERLORD Admins and rejects overlapping edits.
10. A separate Chromium check downloaded Teacher Ttb Load using Export All. Reading the workbook with ExcelJS confirmed numeric PD and TTb Occupancy values of 4, 2 and 0 for three synthetic teachers, zero compared periods, the IMP group label and no Staff Devt column.
11. Local integration. All 744 service tests passed on the final service rerun. The Wrangler dry run completed. See [PR 341](https://github.com/Gongshang-Primary/gsis/pull/341) for separate GitHub checks.
12. Visual inspection found a worked relief equation extending beyond the Details cell after resizing. The responsive width fix keeps it inside the cell. The new Chromium assertion passed at 360 and 1280 pixels. The formula guide uses native MathML with a definition list above all equations.
13. Local Roster assessment after the layout correction. All nine tests in `tests/roster-ui.spec.js` passed. All 19 relief scenarios passed. The local school sign in check passed across nine modules, including kiosk privacy, role changes and sign out.

## Production baseline and extended checks

Dot inspected the live release preceding PR 341 on 31 December 2026 at 21:38 to 21:39 Singapore time. Batch 341A confirmed nine modules and ten manual sections. Searching for concurrent edit opened the Deploy chapter. The selected 2027 T1 plan showed Published r112 and no pending edits. No separate draft revision was visible. Download STAPLER appeared first. Relief equations preceded definitions. All ten LORD booking rows lacked type subtitles. The operator made no changes. Repeat these checks after rollout before accepting the new interface.

An isolated local browser run passed all 38 Calendar, Layout and Venues tests, including concurrent edits, linked room conflicts, private occupancy, stale saves, 3D recovery and the 2D fallback. These tests used fixtures. They do not establish live acceptance.
