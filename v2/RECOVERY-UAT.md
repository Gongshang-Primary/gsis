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

## Planning and directory checks

1. Local Chromium with synthetic data at 360, 390 and 1366 pixels. The Workspace, Deploy, Roster, Shared STAPLER, Contacts and Deploy workload guide had no page overflow. Empty plans, an empty directory and absent timetables displayed guidance. Enter opened both menus and Escape restored focus. A populated directory returned no matches for an unknown query. Escape cleared the search and closed the filter dialog with focus restored. Roster search opened Relief calculations on Enter. The next Tab reached How relief works. The formula disclosure opened and closed by keyboard.
2. At 320, 360, 390 and 1366 pixels, the empty PAL panel and a long editor choice fitted within the page. The teacher calculation dialog displayed five MathML expressions. Escape returned focus to the selected load status.
3. SRC 183. All six Shared STAPLER Chromium cases passed against an isolated database. Changes, Preview draft and the application dialog flag repeated class, teaching group or room labels in the same period. Check the actual lessons before proceeding. A single lesson with several teachers counts once. Blank rooms and suspended lessons are ignored. A deliberate overlap can still be saved, confirmed and applied. These checks only compare labels after normalising case and spaces. Different spellings and the membership of combined classes require human review. No live plan was edited.
4. Calendar and Roster. Simulated 31 December at 23:59:59 and 1 January at 00:00:01 Singapore time with browsers in Singapore and Los Angeles. New sessions selected the correct Singapore date. Roster respected explicit date links. An idle tab kept the old date. Use Today in Calendar or reopen Roster after midnight and check the date before working.
5. Calendar week navigation. Both directions now include the first and last partial weeks of each year. At 390 pixels, the January 1 cell appeared in view. The draft remained unsaved while navigating away and back. All seven Calendar movement cases passed, including Monday starts and the split week. An independent date loop checked both directions at 5,304 week or year boundaries across 2000 through 2099.
6. The broader Calendar run passed all 13 browser cases in isolation, including concurrent drafts, saved day notes, formatting, split weeks and recurring events. A separate rerun of the seven movement cases verified the final phone viewport assertion.

## Dot 341B after production release

On 31 December at 21:43 to 21:44 Singapore time, fresh authenticated tabs showed Shared STAPLER first. All 15 definitions preceded the formulas. None of 96 worked examples overflowed at 1348 pixels. LORD showed one iPad, seven Samsung Tablet and two MacBook Neo labels. The grid and both selectors covered 22 periods. Inventory displayed the three types. The visible STARLORD iPad image matched. No other device thumbnail was available. The operator left a private booking closed and made no changes. An earlier instruction prevented further Deploy inspection. Do not infer live PAL or workload acceptance from the local tests.

## Accessibility and equipment review for SRC 205

LORD now takes one Tab stop across the timetable. Arrow keys move between available periods or carts. Home and End move to the first and last available periods in a row. Enter selects. Synthetic checks cover focus, the period description and skip behaviour. The equipment dashboard uses taller targets with higher contrast. The manual recognises SIUE and indexed variable searches.

Local axe checks of Calendar, Roster and Layout at 360 and 1280 pixels found no remaining violations in the initial views under the tested WCAG A and AA rules. The initial scan caught low contrast and inconsistent control names. Roster now separates task titles from their accessible descriptions. Calendar note buttons include the visible text and date. Map controls use the displayed label with the longer description separately. These results cover the tested screens only.

## Evening review

Dot 341D passed all five checks at 21:48 to 21:49 SGT on 31 December. No match messaging, clearing search, keyboard navigation into Relief calculations and collapsing and reopening its equations all worked. Shared STAPLER showed a new plan prompt without acquiring a lock. The LORD and OVERLORD return chapters opened and returned to the manual index. No production data changed.

The independent staff development review used 135 synthetic plans, 1,080 staff rows, 11 Excel downloads and eight save and reload checks. Teacher Ttb Load, School Stats, published Roster state and relief calculations agreed. With two separate groups at two periods each, both switches enabled gave four periods. Either switch alone gave two and neither gave zero. Occupancy remained four. Duplicate entries for the same group counted once. Roster reads the latest published plan. The review does not establish the live distribution.

A local quiet hours case expected a routine instruction to send immediately after 21:30. The corrected tests use a fixed midday clock and a separate night case. The simulated provider received nothing at 21:30 or 05:44:59.999, one submission at 05:45 and no repeat. An ambiguous submission still blocks retries. No production provider setting changed.

The first Roster tile revision allowed a different tile to intercept pointer input in the isolated styles. Scoping the hit area to each tile fixed the two affected browser journeys. The first offline workbook import also timed out. The rerun and all 745 local service tests passed on 4b2f9947. All 22 local entry screens across 360 and 1280 pixels passed the selected automated accessibility rules. Inspection at 320 pixels then caught wrapping in the manual and a Calendar row partly below the screen. The Calendar regression now checks the full selected day and table viewport.

Dot 341C and 341E completed the nine module review. Calendar audience filters, Venues availability and approvals, Layout fit and zoom, and Contacts search reset passed. The 3D view used its fallback. Deploy showed an empty PAL list, both PD and IMP enabled, no extra Staff Devt column and five readable formulas. The live distribution was consistent with the enabled groups. Keep staff counts in the school records.

SRC 206 and 207 use generated timetables. Two consecutive terms of 60 weekdays each saved and reloaded under local workerd with SQLite, including 100 staff and 36,000 lessons per term. A separate 81 staff rehearsal restored both terms. Production storage capacity with historical data remains unverified. No school timetable was imported.

SRC 208 checks used synthetic accounts. All 47 targeted server checks and 11 browser checks passed. A listed User opened every Deploy menu page without sending a write request or opening a live editing connection. Power Users could inspect access history. Admin controls stayed restricted. PAL editing still requires a separate grant. Unlisted accounts failed entry and state checks. Role changes invalidated old sessions. No live role changed.

One local offline STAPLER run observed the closed preview table before its close event removed it. The test now waits for the closed element to leave the document. Both offline checks passed three consecutive runs with the original content assertions.

## Release of SRC 205 to 208

At 22:36:43 SGT on 31 December 2026 Cloudflare confirmed deployment e7a6cbbb-43cf-4e72-b6ec-935527c187ba at 100% on version 58e48f1d-29e9-48ce-b716-b6cdd2aa4706. Rollback version ef3abbaa-713a-48ca-933a-ca6d001ee3c7. All 24 bindings and runtime settings matched. The release retained 34 private guide images and their index.

Deploy build 90898d592e passed local account checks, including revoked administrator access and prior session invalidation. The manual and single row labels were corrected after the populated menu review. The first GitHub browser run passed 282 cases and failed the last December date check when only future years existed. The test now chooses Today on the fixed Singapore clock. All three Calendar cases passed together. [Final verification](https://github.com/Gongshang-Primary/gsis/actions/runs/52980560555) passed all seven jobs on dd538723.

Public entry checks returned HTTP 200 for the workspace, Deploy, Roster, Calendar, LORD and manual. The anonymous Deploy state request returned 401. No live role change, production upload or booking was made.

Dot 342A passed all five live checks from 22:43 to 22:45 SGT on 31 December 2026.

1. Roster showed seven weekdays from 31 December through 8 January including 1 January. Clear all showed zero and Select all restored seven. Cancel closed the dialog without a file.
2. An Administrator confirmed Deploy build 90898d592e and the access guidance under Audit › Users. Ordinary User permissions and unlisted accounts were tested with synthetic identities only.
3. Calendar moved from 1 January to 28 December, then to 1 January and 4 January, and back to 1 January without unsaved edits.
4. LORD had one Tab stop among 220 grid buttons. Arrow keys moved across periods and carts. Tab exited to Equipment without changing the selection.
5. SIUE and T_i each returned the correct Roster chapter. Deploy access and read only found Choose a Deploy role. The optional search phrase “Deploy reader” returned no matches.

No live uploads, edits, messages, bookings, access changes or publication occurred during these checks.

## SRC 209 · Overnight review

The Deploy reader search phrase failed before the alias was added and found Choose a Deploy role afterward. Six manual browser cases passed locally. The managed browser blocked the local file URL for the offline chapter, which remains a GitHub check. Of 75 campus checks, 74 passed on the first run. Creating a plan for the simultaneous planner test timed out while files were changing. Three isolated reruns passed without changing the test. Check the clean full run before release.

[Planning checks](OVERNIGHT-PLANNING.md) cover Deploy roles and timetable publication changes. [Equipment tests](OVERNIGHT-EQUIPMENT.md) use synthetic images and bookings. Neither suite changes school records.

### Overnight follow up

The first batch passed 748 local service checks and 153 focused Deploy and Roster browser cases. Automated entry checks found no page overflow or violations of the selected accessibility rules across 55 combinations of screen and width. The widths were 320, 390, 768, 1024 and 1440 pixels. These checks did not inspect every subpage.

The second batch preserves corrected labels for the same lesson during date review and keeps keyboard focus when equipment status changes. It refreshes LORD actions as deadlines pass. The manual clarifies which controls appear before a file is selected and when a publication is required. Focused results include 22 import cases and 39 equipment browser cases.

Offline rehearsal now validates saved patterns using their original staff identifiers and dates. Five malformed synthetic snapshots previously passed the structural check. Cases cover a reversed week, an out of range date, a lesson with no teacher, an invalid period and an empty pattern. All 48 recovery and report storage checks passed locally, including valid historical formats. Two synthetic terms also passed with the independent witness. This is not approval to restore school data.

## Booking and navigation review

1 January 2027 SGT. Local checks used synthetic data. No school booking, inventory record or permission was changed.

| Source | What to check | Evidence |
| --- | --- | --- |
| 210 | Select one period twice or choose a range. Confirm a red Start on yellow, then white endpoints on dark blue. Choose another cart, check each quantity and confirm both together. | [Selection cases](tests/lord-selection.spec.js) cover the range, period times, a second cart, smaller capacity, notes and editing. [Original LORD](../lord-suite/Source/lord/assets/app.js#L389) accepted optional Remarks per selection. |
| 211 | Tap a completed range. Keep must preserve both carts. Clear selection must remove only the chosen range. Follow GSiS home with keyboard and touch. | Local tests covered the question, pointer and keyboard controls, nine module destinations and cancel before leaving unsaved work in Deploy and Contacts. The shared school session check passed. |
| 212 | Check the separate ad hoc entry when signed out, including when Google is unavailable. Sign in as school staff and confirm the duplicate entry is absent. | Seven LORD entry checks passed after a keyboard issue was found on the first run. The signed in view passed the equipment checks. |
| 213 | As an Admin open Inventory, Edit asset and Delete asset. First choose Keep asset. Then remove a disposable asset with Delete permanently and reload. Test a Power User, a booked asset and a collected asset separately. | Two local browser cases passed. Keep preserved the asset. Deletion left its sibling in the cart after reload. The Power User saw no delete control. All ten integration checks and 99 targeted Node checks passed. |
| 214 | Compare device previews in Add asset and Edit asset. Choose Add new… and require a name and product image. Save a valid model, reload and verify the STARLORD picture. | The [original laptop picture](../lord-suite/Source/starlord/assets/device-laptop.jpg) and [V2 picture](public/device-laptop.jpg) are identical across all 64,965 bytes. Six browser and 100 targeted service checks passed locally. |

The consolidated equipment run for SRC 210 through 213 passed 47 browser checks with the configured single worker and 99 Node checks. A parallel run against shared revisions had one stale write rejection. The counts overlap across rows.

For SRC 214, [PR 345](https://github.com/Gongshang-Primary/gsis/pull/345) checks covered all four built in previews. JPEG, PNG and WebP files produced 240 × 160 thumbnails. Duplicate models, corrupt images and oversized files were rejected. A saved type remained available after reload. The picture appeared with both current and past synthetic bookings on STARLORD. An external image was ignored. The Add asset dialog was checked at 320, 390 and 1280 pixels. No public school display or inventory record was changed by these tests.

The manual review covered all 87 chapters at 320 and 1366 pixels. All 174 views had a GSiS home link and fit the page. The index remained usable with double size text. A generated private HTML sample omitted the online home link. The local browser blocked file navigation, so the markup check alone cannot confirm offline use.

## Venues review

1. SRC 215. Assign two current Venues Power Users to one room. Check that each sees only their own assignment and can approve or decline its pending requests. Remove the role and retry with the older tab. An unrelated account must see only occupied times.
2. SRC 215, updated for the published directory. Check that Venues cannot add, rename, renumber or remove a room. Try a stale workbook and a direct save. Retired rooms retain their history. Use the latest published Deploy register for physical changes.
3. SRC 216. Publish a room register. New rooms start closed. Check that a retired room with the same unit does not block a replacement. Reject attempts to edit published names or units in Venues.
4. SRC 216. Check the 07:00 and 18:00 boundaries. Accept whole periods only for new bookings and amendments. Preserve older exact times on cancellation. Verify an ordinary weekly request confirms the first free date and reserves later dates pending approval. A special room needs a current Power User and approval for every date, including the first.
5. SRC 216. Apply an overlapping Roster lesson after opening the booking page. The server must reject the conflicting save or approval. Check adjacent rooms, buffers, timetable exceptions and private fields.

Local synthetic verification passed 20 service checks across suite-venues, venue-source, venues-race and wa-venues, four manual route checks and four manual browser checks. A 30 client race produced one accepted booking and 29 stale revisions. A separate synthetic run reconstructed 120,000 nonadjacent occupancy periods over 200 days from 147,766 bytes with no teacher, class or subject text. These checks used disposable data. School publication and live email or WhatsApp delivery remain unverified. See the [venue relay guide](venue-relay/README.md) before enabling email. The WhatsApp template requires approval.

### Venue approval notices

All 64 targeted local tests passed across the Venues and Roster mail relays, WhatsApp notices, catalogue and dispatch. Local tests checked active room assignments, changed roles, stale requests, duplicate claims and uncertain delivery. The Venues browser run passed 23 cases. A synthetic published register with 143 rooms was checked at 320 pixels, including approval and cancellation.

Meta received the Gongshang Primary approval template `gsis_venue_approval_v1`. A status check at 02:07 SGT on 1 January 2027 confirmed review was still pending. The booking holder’s separate status notice needs its own verification. The email relay requires explicit setup. No live delivery was tested.

## Calendar weekly view

1. SRC 217. Check a busy week at 1920 × 1080. Compare event visibility and regular title weight. Confirm that Weekly view has no arrow control beside the card.
2. Drag a synthetic event to another date. Repeat with Ctrl or Option to copy. On touch, hold for half a second and drag. Check the proposed date, choose Move or Copy, then Apply. Check cancellation, ordinary taps and scrolling separately.
3. Focus an editable card and press Alt+M. Check keyboard operation and confirm a reader cannot move an event.
4. SRC 218 supersedes the earlier audience interpretation. Only an event cloned to Parent Calendar should have an orange PG. Compare with Parent view and check that a hidden or staff only event has no marker.

Local Calendar tests passed 79 service checks and seven move checks. At 1920 × 1080, a 237 pixel card fit inside a 241 pixel cell. Three events including one hidden event took 161 pixels. Holding and dragging opened confirmation for a copy. A quick swipe opened no dialog. The guide passed at 320 and 1366 pixels.

## Venue notices and Roster dates

1. SRC 219. In an isolated test, compare the approval email and WhatsApp preview for a special room. Check requester fallback, room, weekday and the first and last period times. The WhatsApp button and email link should open the same request and require school access. Check that the purpose stays private and the booking holder retains a separate status notice.
2. SRC 220. In Roster, choose Import aSc and check Valid from and Valid till. Set a single weekday for both dates. Verify one selectable weekday. Extend the range and check both boundaries before cancelling.

On 1 January 2027, Meta accepted gsis_venue_approval_v1 for review with the heading “Booking request”. Status was pending. All 12 local email checks passed with test doubles, including an ambiguous requester, a changed assignment, duplicate claims and an invalid link. No message was sent. Roster import passed 17 local tests and 21 browser tests.

## Roster week selection

1. SRC 221. Open Import aSc. Check weekday boundaries, a partial first week and a single day. Week precedes Monday. Sunday ends the row. Weekend cells show Unavailable.
2. Use an alternating test workbook. Set the first week to Even, skip one row entirely and change a later row. Compare preview and saved lessons with the chosen weeks.
3. Include a school holiday and a public holiday from the published staff Calendar. Both start off. Select all leaves them off. Tick Active for just one, repeat Select all and confirm only that holiday stays active. Clear all removes every tick.
4. Check a missing Calendar, a hidden event and a year boundary. Keep the range editable and review the dates manually. Test an occupied date in a disposable timetable and verify existing records remain unchanged.

Local checks passed all 64 tests across baseline storage, timetable import, holiday detection and offline recovery. These include week selection after a skipped week. All 22 Roster browser tests passed.

SRC 221 followup. Match a public holiday tag even when the published event and active glossary use different capitalisation. Ignore damaged entries, inactive definitions and hidden events. An unreadable publication gives no suggestions. Database failures must still surface. An explicitly tagged holiday starts off for the whole day even if the event has a time. Gaps between terms alone do not mark holidays. All 27 local checks passed. A separate check across years confirmed that hidden and unpublished events stayed private.

## Calendar formatting

1. SRC 222. Use a disposable planning year. Check that Today, PSLE, Holiday, Celebrations, Home-Based Learning, Protect Time, Weekend and Ramadan each offer Edit and Delete. Test changes to name, match, colours and Active. Reload and check the results.
2. Match two rules to the same date. Give them different fill colours and set text colour on only one. Move a rule with the arrows and reset the order. Repeat by dragging. With an unsaved Calendar edit, choose Save Priority Order. Cancel first and check the pending edits. Then confirm and reload to check both changes. Check each colour separately.
3. Delete a starter rule and reload. Check that the rule stays deleted and the event remains. Verify previously saved custom rules and a year with former system rules. Check that a reader cannot save a change.
4. Compare the draft and published staff views. Changing presentation alone must leave audience, Roster holiday detection and approval state intact.

All 16 Calendar service checks passed locally. The Roster and Calendar guide chapters passed at 320 and 1366 pixels.

On 7fe34f7d, the focused local run passed 105 Node checks, 22 Roster import browser checks and five Calendar formatting and Weekly view checks. The Calendar browser checks included removal and reload at widths from 320 to 1920 pixels. Earlier test counts overlap this run.

## Calendar menu and notes

1. SRC 223. Use the menu on a phone and desktop. Verify Events, Weekly view and every destination allowed for each role. Check that the current year and unsaved edits remain available. Try Close menu, Escape and clicking outside the menu.
2. SRC 224. Check that Day notes shows “For info. Not synchronised to Google Calendar”. Confirm that the Event notes column is absent. Open an existing test event and check that the private note remains intact after an unrelated edit and reload.
3. In a disposable year, verify staff can see a published day note and cannot see a private event note. Check Parent view and both Google previews without sending anything.

## Weekend fill and inline Day notes

1. SRC 225. Inspect Saturday and Sunday at a corner and beside the text. Verify full grey fill in populated and empty weekend cells. Change the Weekend rule in a disposable year and check the whole cell follows its fill. Check ordinary weekdays.
2. SRC 226. Select a Day notes cell as an Admin. Confirm no dialog appears. Type two lines with Shift+Enter, press Enter and compare the local draft with a second session before saving. Press Escape during a new edit and check that the previous text remains. Edit again and move focus away to stage it.
3. Save, reload and check the line breaks. Test an empty note, a concurrent change and a reader without edit access. Keep private event notes and the editor workbook field intact.

Six local browser tests passed across the Calendar menu and weekend fill at 320 and 1920 pixels. The checks covered touch selection, Escape, keyboard focus, pinned date cells, tall rows, a changed fill and disabling or deleting the Weekend rule. Eight separate application checks with synthetic roles passed.

On retest, SRC 226 passed 33 Node checks and three local Worker cases. No school record was changed.

## Events grid

1. SRC 227. Compare cloned and staff only events. Only the cloned card shows PG. No move arrow should remain. A click opens the editor without moving the event.
2. Drag a disposable event, check the destination and cancel. Repeat and apply. Use Ctrl or Option while dragging to copy. Confirm the original remains, and check the audience and publication state.

The local run for SRC 224 passed 30 tests. SRC 227 passed eight movement checks plus the PG, click and drag regressions. These results are separate from the earlier 799 local tests on the staged PR 348 candidate.

## Event Notes

1. SRC 228. As an authorised event creator and editor, check Notes and its hint “Text here will be sync to Google Calendar's event description”. A reader must have no editing permission.
2. In an isolated calendar, mark an event for staff and parents. Give its Notes, Parent details, Day notes and legacy private text four distinct test values. Confirm Private notes from earlier versions appears only when older text exists. Edit that text separately and verify it never prefills Notes. Check a save and reload.
3. Compare a simulated staff sync and parent sync with the last publication. The staff description uses Notes and the parent description uses Parent details. Both must exclude the private value and Day notes. Check the effect of clearing Notes. Do not write to Google Calendar.

SRC 228 passed 36 server and Helper checks and five browser checks. The new description is for the staff destination only. Existing Excel files keep the same layout. The new Notes field is excluded from Excel import and export. No Google Calendar was changed.

## Owner availability

1. SRC 229. Normal revocation already closes a special room when it loses its last owner. In an isolated test, simulate an open special room whose assigned owner is no longer a Power User. Try a new request and an amendment. Both must pause without creating notices.
2. Check that an existing booking can still be cancelled and an Admin can decide an earlier pending request. Verify an ordinary room and another room with one remaining eligible owner still work.
3. Assign a current Power User through Room settings. If closed, reopen the room. Reopen the booking form and test again. Use simulated delivery only.

All 35 local Venues Node checks passed. The stale assignment case was simulated. No school role or booking changed.

## Weekly phone view

1. SRC 230. At 320 pixels, use Today in Weekly view. Check that the pinned column leaves enough room to read the current day, including the date and event text. Scroll to another day and check the pinned column remains visible.
2. Check navigation across a week boundary, a phone orientation change and the full width desktop view.

All three local phone checks passed. The current day was fully visible at 320, 360 and 390 pixels. The 1920 pixel layout remained intact. The earlier PR 349 candidate passed 807 service and 11 browser checks in a separate run.

## Calendar category schedules

1. SRC 231. In an isolated year, click an empty Monday Assembly cell. Check the selected date and category. SRC 232 supersedes the empty space beside Date. Until now appears there. From and To show 07:30 and 08:30 in the second row. Check Until remains available for events that span dates.
2. Check Wednesday FTT from 07:30 to 08:00 and Friday CCE / FTGP from 07:30 to 08:30. Check a striped cell on an unavailable day cannot add an event or accept a move or copy. Existing events must remain readable.
3. As Admin, open Year setup and choose Category schedule. Set a different weekday and period range, apply and save. Reload and verify the allowed cells and default times. Confirm that another year is unchanged.
4. Check a Power User can create a permitted event but cannot change the schedule. Check that a regular user cannot apply calendar settings. Test manual dates, repeat dates and an unscheduled category.

All 55 local Node checks and three targeted browser checks passed. Setup, blocked cells and both guide chapters passed at 320 and 1366 pixels. Live screenshots of Year setup and Add event are pending. Do not save or publish a school test event.

The earlier PR 350 build passed 809 checks locally. The hosted PR 348 run failed on an outdated Add Rule test. The corrected flow passed locally in PR 349.

## Event form and visibility

1. SRC 232 replaces the blank space requested in SRC 231. In a test year, check Date and Until on the first row, From and To on the second, Tag and Event name on the third and Repeat below. Verify keyboard order and phone layout.
2. Select a tag, change it and enter an event name. Verify a single bracketed prefix in the editor and event card. Check that the title remains editable and a year with no tags still accepts an event.
3. Enter a custom Venue and verify it survives Save and reload. Check Category, Audience and parent fields still work.
4. Before the first publication of that year, check the large visibility control starts ticked. Tap its label to clear it. In isolated data, publish and verify the next new event starts unticked. Edit an older event and check its own saved status. Repeat with another year to check independence.

The first publication check timed out. The retest passed with tag changes, a custom venue and visibility defaults. Four focused checks and 15 Playwright checks passed. Publication used synthetic data. Live Add event screenshots remain pending.

## Calendar search

1. SRC 233. In Events, search for a day and month, a full date and a month and year. Search for student in an event named Student Leaders. Try a mixed case tag such as [hBl]. Confirm a date without a match is excluded.
2. SRC 234. Repeat in Weekly view. Verify each matching week appears once and includes the surrounding days. Check a match on an event spanning several days. Verify Clear restores the full view.
3. Try an unknown term and a hidden draft title as a regular staff user. Confirm neither reveals draft information. Check pending editor changes survive filtering.

The local search test matched nine dates across two full weeks. It covered mixed case event text, a bracketed tag, full date, month and year, a missing term and Clear. Search screens passed at 320, 360, 390 and 1920 pixels. All six local manual checks passed at 320 and 1366 pixels. Live search screenshots remain pending.

## Search on a busy day

1. SRC 235 follows SRC 233 and 234. On a 320 × 680 screen, put 12 synthetic events on a Sunday. Search for the title of the last event.
2. Verify the matching card comes into view without manual scrolling. Type another character without selecting the search field again. Repeat in Events and Weekly view.

The test failed before the correction and passed in both views after it. The earlier PR 352 build passed all 816 local checks after correcting the malformed glossary fixture. Live phone verification remains pending.

## Calendar access and submissions

1. SRC 236. Sign in as a standard User in an isolated test. Confirm Stats, Parent publishing and Google calendars are absent. Check the appropriate permissions separately for Parent Calendar, Power User and Admin.
2. Propose a missing event using a grid cell and the event form. Check the dates, times, tag, name, repeat options, category, venue, audience, Notes and visibility. Submit and verify the proposal is pending. Verify no draft event or publication was created.
3. Check that only the author can withdraw a pending proposal. As an editor, test acceptance and decline on different proposals. Verify acceptance updates the draft and does not publish it.

## Calendar diagnostics

1. SRC 237. Use simulated Google destinations. Check a missing configuration, a disconnected Helper, denied read access and a working connection for each destination.
2. Compare Staff and Parent independently with the last publication. Check a changed event, an unchanged event and a protected event. Verify the preview sends no changes and a successful read does not claim a successful write.

All ten Helper tests and two role browser checks passed. They covered Admin and Power User access, restricted standard accounts, configuration, simulated Google permissions, dry run counts, stale revisions and a mismatched destination. No Google event changed. Ten local guide checks passed at 320 and 1366 pixels.

## Event history

1. SRC 238. Create and save an event as one editor. Change it as a second editor. Reload Edit event. Verify the creator stays the same and the last editor changes.
2. Open a legacy event without history and verify Not recorded. Check that an unrelated save does not misattribute it. Confirm the creator and editor stay out of Google descriptions and parent content.

The previous PR 353 build passed 817 local checks. Live menu, proposal, diagnostics and Edit event screenshots await authorised school access.

The local server run for proposals and event attribution passed 53 tests across SRC 236 and 238.

## Calendar venue selection

1. SRC 239. In Add event, select Choose venues and search by part of a room name. Tick a result. Search again by part of a unit number. Tick a second room and add a custom location.
2. Save and reopen the test draft. Confirm all three locations remain. Clear one room and check that the other two locations remain after saving.
3. Repeat with a proposal. Verify selecting rooms creates no booking.

Nine service tests for published rooms passed. At 320 pixels, Chromium passed partial name and unit search, multiple selections, retention of custom text on save and reopen, Escape, width and the 160 character limit. Add custom also passed in the suggestion form. Live checks remain pending.

PR 354 is superseded by the SRC 239 build. An older suite assertion about attribution in a hidden draft failed in PR 354. The focused test results above do not establish a full suite pass.

## Equation spacing

1. SRC 240. In Deploy, check School Stats and a load calculation in Teacher Ttb Load. In Roster, check Calculation formulas and a worked example in Relief calculations.
2. Check subscripts and brackets at normal and enlarged text sizes. Allowance and Workload must show the full height of each expression without a vertical scrollbar.
3. Narrow the table or use a phone. Scroll across any long equation. Confirm the final value is readable and matches the original result.

Local Chromium checks passed at 320, 360 and 1280 pixels. Deploy previously had 4 to 5 extra pixels of vertical scroll height. The shared .school-math container adds vertical padding. Both modules now show zero extra vertical scroll height in these checks. Both manual chapters passed at 320 and 1366 pixels.

## LORD header resizing

Four equipment tests and eight repeats passed locally. Enlarge the header and the grid text, then immediately navigate up the booking grid with the arrow keys. Confirm the focused cell stays visible below the header. At a reduced phone height, verify the focused Subject field stays visible.

## Recreated Calendar events

Follow up to [SRC 237](#calendar-diagnostics). A review found that Google sync could skip creation of a newly published event while proposing removal of its only Google copy. This could happen when someone recreated the original event with a new ID and kept the title and start. Removal required the operator to enable removals.

1. Use simulated School and Parent calendars. Give the previously synced event and the new publication different IDs but the same title and start.
2. Review changes. Check that Review managed match shows the older Google entry beside the new published entry. Check the individual selection and batch with removals on and off. Neither entry should be sent or deleted.
3. Confirm that a separate obsolete event is still eligible for deliberate removal and an unrelated new entry can still be created. Leave real Google calendars untouched.
4. If the original event still exists and has moved, apply its separate Update. Check that a fresh preview then offers Create for the new event.

Both recreated event cases failed before the fix. All 24 local comparison and Helper tests passed after it. Two browser role checks confirmed that the matched row stays out of the selection even with batch removals enabled. The simulated School and Parent destinations retained the original Google copy and description. No live sync was performed.

## Venue picker with the phone keyboard

Follow up to [SRC 239](#calendar-venue-selection). Tap Choose venues and reduce the viewport to represent a phone keyboard. Before scrolling or typing, check that search has focus, the arrow stays beside Venue and the room list remains visible. Repeat at 390 × 546 and 320 × 382 pixels.

The original layout failed. Four local Chromium checks passed after the fix. The automated regression uses 30 rooms. A separate local test exercised the full interface with 200 simulated venues. Physical phone acceptance remains open.

## Pending room approvals after an owner change

SRC 219. A pending special room booking could lack a notice for a newly assigned owner. In a local test, keep one owner, replace another and check the pending request.

1. Check that only the newly assigned Power User gets a new approval notice on each enabled channel. Do not repeat the booking holder’s notice.
2. Keep the retained owner’s outstanding email available. Confirm the removed owner cannot claim it. Check that an unchanged assignment, a resolved request and an expired booking produce no new approval notice.

Three regression tests failed before the fix. All 53 related local tests passed afterwards with synthetic data. No WhatsApp or email was sent. Live delivery remains unverified.

An additional run passed 50 tests after correcting a duplicate notice when responsibility moved from one owner to another and back before dispatch. Check that only the latest valid approval notice can go to the returning owner.

## LORD date changes and clearing the last range

1. SRC 210. Stage a cart just before Singapore midnight in a simulated phone session. After midnight, choose a new date, change the device count and enter different Notes. Check that submitting without selecting periods saves nothing.
2. Select the new range and confirm both bookings in a test account. Check the date, device count and Notes on each record. In a separate run, choose the original list entry to return to that selection.
3. Clear the last range. Check that Notes are empty and Number of devices returns to 42 or the lower cart capacity. Verify that choosing Keep leaves the range and its details intact.

Verify that the warning about a past start time updates as the clock advances without disturbing the Notes field. All three new phone tests failed before the fix and passed afterwards.

## Room links and timetable conflicts

SRC 216. In test data, confirm a booking in one room and schedule a Roster lesson in another. Try linking the rooms from each side. Separately, increase a linked room’s buffer until the booking conflicts with a lesson. Each change must fail and leave the booking confirmed.

Add a later timetable conflict to an existing link. Check that shortening the buffer and removing the link still work. All 11 local venue source tests passed after the fix. The three new conflict tests failed before it.

## Staff development cross check on PR 356

SRC 195. Four synthetic teachers had one PD group, two PD groups, one PD plus IMP, and no groups respectively. The first and third included duplicate assignments. Both export modes were reopened for every toggle combination. All eight workbooks agreed with Deploy and Roster. The duplicate assignments did not add periods.

| Staff Devt toggles enabled | One PD | Two PD | PD and IMP | Neither group |
| --- | ---: | ---: | ---: | ---: |
| PD and IMP | 2 | 4 | 4 | 0 |
| IMP | 0 | 0 | 2 | 0 |
| PD | 2 | 4 | 2 | 0 |
| Neither | 0 | 0 | 0 | 0 |

Disabled groups moved to other workload. The total periods stayed the same. A matching PD lesson in a simulated Roster import counted once. All 26 focused checks passed. No school records were exported.

## Keyboard focus and phone links

SRC 211 and 237. At a width of 320 pixels the Deploy and Calendar home links now offer a 44 by 44 pixel target. Tapping the corner reached GSiS. Desktop alignment at 1280 pixels was unchanged. Keyboard navigation and the existing warning about unsaved Deploy changes passed.

On Google calendars, start Test Google access by keyboard. Repeated Enter must not start a second check. Move focus away before the reply. The result must leave focus on the chosen control. Both roles passed in local Chromium. The diagnostics buttons wrapped at 200% text size without overflowing the panel at widths of 320, 390 and 1280 pixels.

## PR 358 candidate

Local evidence only. Dot 357A checked the preceding release.

1. STARLORD. Reproduced false empty messages at Singapore midnight. All 28 equipment and display browser checks passed after correction. A confirmed empty day shows empty messages. An unavailable feed shows a wait or retry message. The board recovered after a failed rollover.
2. Roster and STAPLER. All 34 Node and 23 browser checks passed. Changing Valid from kept manual odd and even choices with their original Mondays, including when the first row changed. Invalid JSON backups left the open plan intact.
3. Layout. Eleven local browser checks passed, including disabled WebGL at 320 and 1280 pixels. Walking routes and Avoid stairs remained available on the 3D failure screen and after switching to 2D. Focus returned to Campus map.
4. In Roster V2 offline, edit a plan and request Export JSON or Save HTML copy. Verify that requesting a download alone leaves the unsaved changes warning active, including when downloads are blocked. Check the saved file before selecting I verified my saved copy. Edit again and confirm the warning returns. A later edit must invalidate any earlier confirmation button. Classic 4.3 is unchanged.

## Calendar venue keyboard selection

SRC 239. Use synthetic records for both Edit event as Admin and Propose event as an ordinary user. Dot 357B checked partial search on the preceding release only.

1. At 320 pixels, search using a straight apostrophe for a room whose name contains a curved apostrophe. Reverse the test. Press Enter in search and verify the event form stays open.
2. Tab to a room. Tick it with Enter and untick it with Space. Check the original venue text, including punctuation. Neither action should submit the event.
3. Try an existing location and multiple locations separated by a semicolon. Check the guidance. Add one custom name containing punctuation. Escape should return focus to Choose venues. Check the saved draft or submitted test proposal preserves the original and custom locations exactly.

All 38 Calendar checks passed across two local runs. Two export tests were repeated with the generated ExcelJS bundle included.

## Venue buffers beyond the booking window

SRC 216. Use synthetic bookings. Check both the baseline timetable and an applied STAPLER day.

1. Add a lesson at 18:00 in a room with a 30 minute buffer. Reject a 17:30 to 18:00 booking. Do not expose teacher or subject details in occupancy. The 18:00 lesson must not extend the bookable day.
2. Suspend the 18:00 lesson and leave one at 18:30. Allow a booking ending at 18:00 because the buffer ends exactly as the next lesson starts.
3. Link two rooms. Put a 20:30 lesson in one and a booking ending at 18:00 in the other. Try raising the buffer on either side. Reject an overlap, including a 151 minute buffer. Allow exactly 150 minutes. Check the 180 minute limit against a lesson starting at 21:00.

Local results include 46 passing service tests, 252 passing boundary cases and four passing browser tests. No live booking changed.

## Two PD groups plus IMP

SRC 195. This second local run used two PD groups plus IMP for the third teacher. The [earlier run](#staff-development-cross-check-on-pr-356) used one PD group plus IMP. The results below agree across Deploy, Roster and eight synthetic Excel exports. Duplicate roles within one group counted once.

| Staff Devt toggles enabled | One PD | Two PD groups | Two PD groups plus IMP |
| --- | ---: | ---: | ---: |
| PD and IMP | 2 | 4 | 6 |
| PD only | 2 | 4 | 4 |
| IMP only | 0 | 0 | 2 |
| Neither | 0 | 0 | 0 |

## Clearing an unfinished Start

SRC 210. Complete one cart range, then start a second. Choose Clear start or press Escape. At “Clear this start?” check that Keep preserves the highlighted Start and Clear start removes only that Start. Select a period twice to verify a single period booking. Changing date still clears a pending Start without asking. Completed ranges and their details stay intact.

All 38 local equipment browser checks and nine booking service tests passed. Keep and Escape within the dialog preserved Start and restored focus. Clear start moved focus to the original cell and restored the last completed range on the same date or the booking being edited. The 360 pixel phone test showed no grid jump.

### Changing date or equipment during an edit

A synthetic edit with only Start selected could save the wrong periods after a change of date or equipment. The original fault reproduced at 320, 390 and 1280 pixels.

1. Edit a booking and choose a different Start without an End. Change the date. Check that only the unfinished Start disappears. Save the last complete range on the new date and reopen the same booking.
2. Start another edit. Choose a new Start and change Equipment to an available cart. Check that Start stays selected and Save remains disabled until End is chosen. Reopen and verify the saved cart, both periods and booking reference.
3. Try switching to equipment where the pending period is unavailable. Check that the switch is rejected and no change is saved.

After the edit fixes all 12 LORD selection tests passed, including two new cases. The two rounds covered 40 distinct browser cases.

An independent synthetic browser retest passed by touch and keyboard at 320, 390 and 1280 pixels. Changing the date discarded the unfinished P7 and saved 08:00 to 09:00 on the new date. Changing to available equipment required End before saving. A busy cart was rejected. The amended booking held the completed 10:30 to 11:30 range. A two day batch retained its dates, quantities and periods. Selecting Start did not move the grid.

## Calendar export privacy

SRC 228. In an isolated Calendar editor session, open Events, List and Export Excel. Verify the dialog explains the difference without quoting any private text. Reopen both workbooks. Export All includes older private planning notes. Export Visible omits them. Neither should contain generator instructions or the current event Notes used in Google Calendar.

Local results at 360 pixels confirmed the warning for Admin and Power User. Ordinary staff did not see it. The downloaded Export All and Export Visible workbooks were reopened and their contents verified.

All 76 local Calendar tests passed. Check that Export All keeps the hidden row ID and Export Visible omits it. Move or rename a row and check that its matching ID preserves the existing event and visibility. Test an unknown ID and a row without an ID separately. Unknown IDs create hidden drafts. Rows without IDs use date, start time and title. Reject ambiguous matches and repeated updates to one event. Verify that a new draft’s venue stays private to staff after unhiding.

## Double text size in Deploy and Roster

SRC 240. Earlier spacing checks used normal text. At 200% text size, calculation layouts can overflow at widths of 320 and 360 pixels.

1. Use a device scale factor of two and separately double the text size. In Deploy, open Teacher Ttb Load and check a calculation with fractional demand. In Roster, open the formula guide and a worked example.
2. Check widths of 320, 360 and 960 pixels. Verify labels wrap and neither the page nor the panel needs horizontal scrolling. Scroll inside a long equation to check its first and last symbols. Check subscripts and brackets for clipping and vertical scroll.

Both new tests failed before correction. All four equation tests passed locally after the initial fix, including 200% text at double pixel density. The first [PR 360 browser job](https://github.com/Gongshang-Primary/gsis/actions/runs/53031926816/job/164210274395) passed 352 checks and failed one. The Roster equation panel passed its width check, but the full document measured 353 pixels in a 320 pixel viewport. With DejaVu Sans the Relief calculations heading reproduced the 353 pixel width locally. After the CSS correction the document measured 320 pixels. Revision `d4f22785` passed all four local equation tests on Chrome 161, matching the hosted browser version. [The second run](https://github.com/Gongshang-Primary/gsis/actions/runs/53034057991) exposed rounding by one pixel and a test selecting a hidden dialog. Revision `ce626fa3` checks the final visible character of the expression and targets the open dialog. Ten local runs and twelve more with DejaVu Sans passed. The [final hosted run](https://github.com/Gongshang-Primary/gsis/actions/runs/53035532675) passed all 353 browser checks and 846 service tests.

Eleven local Roster browser tests passed. At 320 pixels, Tab brought a long worked equation into view. Left and right arrows scrolled the expression. Extra key presses at either end left the surrounding teacher table in place.

## Calendar workbook validation and Roster rotation

PR 360 revision `7286b7be` passed 846 local service tests. The following browser checks used isolated data. Dot 359A covered the previous build only.

1. Calendar. Reject a start or end outside the selected year. Reject identical new rows before preview and check that nothing was saved. Retain separate new events that differ only by venue. Verify each new record stays hidden.
2. Roster. Focus a worked equation at 320 × 640 pixels. Switch to 700 × 320 and back. Both ends must remain accessible without pressing Tab again. Scroll the table manually and verify it stays in place. Move focus to the guide before switching to 390 × 740. The table must not move back to the old equation.

Both cases passed locally. The rotation check used browser resizing. Live checks on a physical phone remain open.

## OVERLORD inventory during return checks

The initial tests reproduced an inventory change while a physical return was unverified. Both failed before correction. All 92 LORD tests passed on the first local retest. Six synthetic D1 cases checked the role and return restrictions.

1. Try changing an affected asset or adding another asset to its cart as Admin and Power User. Check that open bookings, collections and returns awaiting verification prevent changes. Confirm unrelated carts remain editable.
2. As Admin, verify physical custody and resolve the issue. Check that both roles can now edit the asset and historical booking details remain unchanged. Power Users cannot resolve the issue.
3. Check an older booking with an unverified flag but no recorded issue. Initially the Admin had to report a separate issue. Verify that Action required now lists the loan as Awaiting physical check and offers Resolve issue directly to an Admin. Require a physical count and reason. Verify the resulting history entry before editing inventory.

The direct resolution change passed 29 local Node tests and three browser tests. Cases included normal closure, an older unverified return without a recorded issue and private ad hoc handoff. The Admin had to confirm the physical count and give a reason. Resolution created one audit entry.

In Inventory, check the warning before saving. Selecting a cart awaiting verification must disable Save changes. An affected original asset must also have Delete asset disabled. Check that Admins see the path to Action required and Power Users see the instruction to contact an Admin. On a phone, submit an invalid change from an early field and verify the error scrolls into view.

All nine local inventory browser checks passed. At 320 × 568 pixels both roles saw the appropriate guidance and the full rejection message was visible. Blocked attempts sent no writes.

## Renamed rooms in queued notices

SRC 219. Rename the unit and room after assigning a new owner to a pending booking. Check the current unit in the requester notice and the current unit and room name in the approval notice. Cancellation or changed requester identity must suppress both. Revoking the new owner’s role must suppress the approval while preserving the eligible requester notice.

All four scenarios passed within a run of 52 local checks covering WhatsApp dispatch, Venues email and booking logic. Providers were simulated. No real notice was sent.

The expanded run passed 53 checks. Four date reversals followed by a replay retained only the latest pending notice for each booking, recipient and notice type. The other booking and earlier accepted, uncertain and sending records stayed unchanged. Independent checks also passed when the owner and requester each changed from A to B and back to A. No provider traffic occurred.

## Module home links and Calendar density

1. SRC 211. Load Deploy, Calendar, Contacts, Roster, Venues, Layout, LORD, OVERLORD and the STARLORD management view at widths of 320, 360 and 1280 pixels. Use the management view because the public display has no navigation. Check each home link at all four corners. Confirm nearby controls stay clear, the header fits and a corner tap returns to GSiS. Both synthetic browser tests passed. Phone targets measured at least 44 × 44 pixels without an extra header row.
2. SRC 217. Load Weekly view at 1920 × 1080 with 42 events. Check that event titles and times remain visible. Five local Calendar checks passed. The week row measured 435 pixels with no clipping.

The expanded local run passed three navigation tests and ten sign in checks. At 320 and 360 pixels, Venues kept the full GSiS label separate from Sign out at 200% text. The standard and Roster sign in layouts offered a GSiS target of at least 44 × 44 pixels. These measurements used browser viewports. Physical devices still require separate checks.

## Roster labels after a room rename

SRC 216. Use isolated records to check timetable occupancy after a room rename. All 53 local tests passed, including 24 venue source checks. The Deploy publisher retained the room ID.

1. Publish a room, then rename it in Deploy. Leave the previous unit, name, short name or combined label in a baseline lesson or an applied STAPLER lesson. Check that the lesson still blocks the room.
2. Give another current room the old label. Verify an exact current match takes priority over all older names. Check that the lookup reads history only for unmatched labels.
3. Limit the search to the previous eight Deploy publications overall, then filter by the current plan and room ID. Check copied plans, replaced room IDs, malformed data and labels outside this window. Verify the availability result gives no historical room details and does not write to Roster.

## Venue lists with no results

Dot 361A found no status message in the empty Approvals table. Two local browser checks passed after the change, including at 320 pixels. All 27 checks in the broader Venues run passed.

1. With no bookings, verify that My bookings, Approvals and All bookings each explain why the table is empty. An owner with no requests should see “No bookings await your approval.”
2. Hide all rows with a column filter. Verify the message directs you to the column headings. Clear the filter and check that the rows return and the message disappears. In My bookings, a date or status filter should instead point to Clear filters.

## Timetable changes after booking

SRC 216. Confirm a test booking in a free room. Apply a STAPLER timetable that adds a lesson in the same room and period. The original local case showed that the reservation stayed confirmed. Verify that the overlap is visible to the appropriate people, the reservation stays intact and new conflicting reservations remain blocked. Move the lesson and check that the warning clears after refresh.

Two new tests failed before the fix. All 29 local browser cases and 38 service cases passed afterwards. The booking stayed confirmed with no writes. Independent synthetic Chrome 161 checks passed at 320 and 1280 pixels. Verify the Timetable conflict badge beside the date in My bookings and All bookings, in the dashboard agenda and in Occupied times. The person who booked, the assigned Power User and an Admin can see it. Staff with no role in the booking and former room owners cannot. Use a former owner who is not the person who booked.

## Morning manual checks

The guide now explains the school logo link in LORD and OVERLORD, the public STARLORD display without navigation, weekly printing with an active search, and Events › List. The code review confirmed that the weekly grid omits unmatched weeks before printing. No school files were printed.

The three revised instructions and eight related steps rendered at 320 and 1366 pixels without page overflow or script errors. All 22 local checks passed. Four manual access tests and six isolated browser tests also passed, including keyboard navigation, enlarged text, chapter links and offline preview. The isolated browser run excluded the separate Worker test.

## Optional lesson fields and preview

1. SRC 241. Import PD and BLK without a class or TG, a lesson without a subject and a lesson without a venue. Check the teacher, period and supplied labels after saving. A completely empty period must stay free. Check labels at 120 and 121 characters and with a control character.
2. SRC 242. Save a valid timetable directly. Repeat with Preview lessons and compare results. Change a selection after preview, then save without another preview. Check that the result reflects the current selection and that a single save sends one import.
3. Verify that the import still requires an Admin, a selected weekday, valid teacher links, resolved lesson clashes and the current published plan. Confirm that an occupied date stays protected.

## Roster and Venues owner decisions

1 January 2027 SGT. All five cases are pending verification. Use isolated records and simulated delivery. Treat the PR 364 warning checks as historical evidence.

1. SRC 243. Check the official Roster link and the V2 guide. A V2 release or baseline import must not switch the official service. The owner has not approved a transfer.
2. SRC 244, updated for the published directory. Retire a synthetic room in Deploy. Reload Venues and check the historical room is closed. Check that a cancelled booking still shows its original unit and name. Test an empty publication and a missing publication. Neither permits a new room, closure or timetable block.
3. SRC 245. Open an ordinary room without an owner. Confirm it remains bookable when free. Keep a special room closed without a current owner. Check the form, import and server paths. Assign a current Power User, open the special room and check its approval policy. Remove the last owner or revoke that role. Ensure the special room closes again.
4. SRC 246. Confirm a booking, then apply an overlapping baseline change. Repeat with a suspended timetable applied through STAPLER. Check the cancelled entry and the timetable change reason. Check email and WhatsApp separately against the booking holder. Repeat the same update and check for duplicate notices. Repeat with a shared space and a buffer. Verify that bookings already ended, a draft alone, a nonoverlapping period and unrelated dates in a series remain unaffected.
5. SRC 247. Open each notice link while signed out. Sign in and check that the request remains pending until the user makes a decision on the website. Verify that an assigned owner or Admin can decide, another account cannot, and a reply by email or WhatsApp cannot change the booking.

Local evidence. All 18 baseline and STAPLER checks passed, including rollback, retained history and unaffected dates in a series. All 64 simulated notice checks passed. They covered duplicate triggers, changed recipients and reasons, expired claims, reinstatement and unavailable WhatsApp configuration. No live provider checks or messages were involved. Production verification remains pending.

All 32 synthetic Chromium cases passed, including deletion of a disabled test room with its cancelled history preserved. Confirm “Cancelled · Baseline timetable conflict” and “Cancelled · Suspended timetable conflict” in My bookings, All bookings, Room dashboard with history included and the booking holder link. A special room must have a current owner and be open before approval. The production UAT18 record was untouched by these checks.

## Public manual and school screenshots

[SRC 250 and 251](MANUAL.md). The owner approved all 34 current screenshots for public access. The previous requirement to hide those screenshots on sign out is superseded.

1. Open /v2/manual/ without signing in. Search by task and role, follow a chapter link, reload it and use Back. Repeat at phone width. Check that Admin instructions are readable and that protected module data still requires authorisation.
2. Compare the public image list and all 34 pictures against the reviewed set. Verify that each approved picture opens directly without a session. Check enlargement, labels and navigation. After signing out, reload and verify that both the text and approved pictures remain available.
3. Use isolated fixtures to check an unrelated image and a replacement file. Every replacement needs a new filename. Verify that an unlisted filename requires school sign in for both GET and HEAD. Unreviewed pictures must stay out of public chapter views, image listings and direct responses. A text only development build must still support chapter search.
4. Check that the Worker handles manual requests before static assets and returns no store headers. Keep the original school files, private offline copy and any identifiable captures outside Git.

The owner confirmed landing page access. Earlier tests at `eeaa8d68` checked the previous image policy. Four updated route tests passed locally, including public GET and HEAD for the 34 reviewed filenames. [PR 369](https://github.com/Gongshang-Primary/gsis/pull/369) passed [all seven jobs](https://github.com/Gongshang-Primary/gsis/actions/runs/53093692827), including 886 service and 372 browser checks.

After the 13:36:54 SGT release, anonymous GET requests matched all 42 expected file hashes, including the 34 WebP images and image index. The live index contained exactly 34 unique approved filenames. An unlisted image and the Roster and Venues state endpoints each returned HTTP 401. Dot 369A was requested. Independent browser acceptance remains pending.
## Concurrent venue edits

Open one Deploy room list as two authorised planners. Edit capacity in one draft and notes in the other. Save each and check both values after reload. Repeat with two different capacities. The second planner must review Saved and Mine before saving. Restore an unsaved draft and verify that the conflict persists. Try each decision and retain the separate notes change.

Confirm a stale submission for two fields cannot partially update the room. An identical edit can converge. Reject an old editor that submits a conflicting value without an original or a current plan revision. An addition must not borrow a removed or previously published room ID. Verify the room identity again before publishing.
