# GSiS V2 acceptance guide

Open https://gsis.gsps.edu.sg/ for V2. The previous workspace remains at https://gsis-v1.gsps.edu.sg/. Sign in once with a school account. Each module checks its own access list. A fresh login is required after the update. Sign out ends this browser session across V2. The first two administrators are Ngiam Song Wee and Cleo Tan. Employment, appointment, committee and reporting line never grant permissions.

## Initial access and data

| Product | Who can enter | First check |
| --- | --- | --- |
| Deploy | Named Admin and Power User | Create a plan, edit a cell, save, publish twice and recover a separate draft from Plans. |
| Contacts | School account | Check the current publication. An administrator can add a directory entry or link a school email. DIY permits statutory name and mobile only. |
| Roster | School account | Submit or withdraw a personal request. Schedule the duty manager and test the instructions below. |
| Calendar | School account | Propose an event. A manager reviews the proposal and publishes the calendar separately. |
| Venues | School account | Set up a room as Admin. Test recurring bookings, turnaround time, amendment and cancellation. A colleague sees occupied times without private booking details. |
| Layout | Public | Check the campus in 3D. Publish a plan to check mapped class allocations. |
| LORD | School account | Reserve equipment, record collection and make a partial return. |
| STARLORD | Public | Verify availability and status without borrower names or notes. |
| OVERLORD | Named accounts | Create assets, group them by cart and inspect outstanding returns as a manager. |

User is the ordinary role. Power User manages operations. Admin manages configuration, access and recovery. Select Users inside each product to grant a role by email. Removing a specific role returns a school account to the product's default access. Layout has a staff sign in button. STARLORD always opens in public display mode. Managers use /v2/starlord/signin. Use synthetic entries during acceptance. Published Layout details and STARLORD displays are public.

## V2 workspace

The nine rounded icons use the same links on mobile and desktop. Calendar retains the original school artwork. Public pages work without a login. The shared session lasts eight hours. Sign out before changing users on a shared device.

## Wide sheet tables

SRC 192, 31 December 2026. This applies to read only reports, editable grids and table previews throughout GSiS V2.

* Give each horizontal viewport one scrollbar immediately above its frozen headings. It stays visible when the page, a panel or a dialog moves down a long table. Multirow headers stay together. Keep pinned names aligned with their cells.
* Keep the native lower scrollbar. Dragging either bar, using the keyboard or panning the body moves the same columns without changing the current row. Vertical scrolling remains available over the table.
* Show the upper bar only when the columns overflow. Update it after a resize, compact view, column change, filter, data refresh or reopening a panel. Never add the bar to a workbook, printed page or PDF.
* For a shared view such as Classes & TGs, move the six level panels together. Independent tables each control their own columns. Leave single column lists, cards without a column grid, maps and other canvases alone.
* Use `sheet()` for standard tables. For a custom grid, give `installTableScroll` its overflow container, sized contents and any heading to freeze. Release the returned controller when replacing the view. Do not put it inside a data row or duplicate the headings.

To check the behaviour, open Teacher TTb Load and scroll several screens down. Use the upper bar to reach the last subject, then return to TTb Name. Try the lower bar and keyboard as well. Check that the same teacher stays in view and that Load status still sorts. Check the equivalent actions on a phone, inside a dialog and in a grid with grouped headings.

## Calendar collaboration and parent details

Select **Open Calendar menu** and choose **Events** for the year grid. Select a date and category cell to add or propose an event. Use **Find date or event** in Events or Weekly view. Drag an event to move it. Hold Ctrl or Option while dragging to copy it. **List** includes Excel import for editors. **Weekly view** shows Monday through Sunday. A standard school account can submit proposals and track them under **My submissions**. Stats, Parent publishing and Google calendars require additional access. Published Day notes appear to staff only and stay out of both Google calendars.

The calendar shows changes after each save. Two editors can update separate fields on the same event. Simultaneous changes to the same field show a warning and keep the second form open. Copy the conflicting value before closing the form, then review the current version. Publication, year setup and Google sync require the revision the editor reviewed. During a network interruption, reopen Calendar if the latest version does not appear.

Choose Staff and parents to enter the Parent title and Parent details. Check Parent view before publishing. Parent details becomes the Google event description when an administrator synchronises the parent calendar. Clearing that field also clears its previous description on sync. Anyone who can add or edit an event can enter **Notes** for the staff Google Calendar description. Older private planning notes stay separate. Publishing inside GSiS and sending updates to Google are separate steps.

## Offline Roster

Choose Download STAPLER on the Roster home page. STAPLER v4.3 opens existing timetable Excel files and its own JSON backups. Roster V2 offline runs the V2 relief rules and accepts its own Excel and JSON formats. Both tools accept the original aSc Teachers Summary in four or five rows. Both downloads are single HTML files. They cannot send messages or synchronise changes. Save a backup before closing. Protect populated copies as staff records. See [offline instructions](offline/README.md).

## Equipment and REIGN

LORD books, collects and returns devices. A partial return keeps the remaining quantity open. Use the loan reference to identify the same record in OVERLORD and STARLORD. The class or activity and subject are required public labels. Do not put private information there. The public board shows only today's Singapore bookings without staff accounts or notes.

The EQUIPMENT binding points to the separate gsis-v2-equipment D1 database. On first access it copies the prior V2 equipment document once. A matching revision is required to write inventory, bookings and the audit event in one transaction. The prior document remains available for recovery. V1 and v0.9 data are separate. Reconcile outstanding equipment before using V2 for operational loans. If reverting to a version before D1, suspend writes and reconcile the D1 records before allowing bookings.

In OVERLORD, an administrator selects REIGN, checks the date range and chooses Connect Google Drive. Use the same school account and the existing REIGN Archives folder. Export to Google Drive creates a JSON archive, HTML report and Markdown statistics. It does not purge records or change sharing. The reports reflect current recorded quantities for the chosen bookings. Three local downloads are available without Google authorisation.

Configure REIGN_FOLDER_ID on the V2 Worker. The browser requests drive.file. If the app has no access to the existing folder, select it in Google Picker. The Google project needs Drive and Picker enabled. If a browser key is required, use GOOGLE_PICKER_API_KEY restricted to Picker and the V2 origin. Check the account and exact folder, then verify the three receipts before relying on live archiving.

## Roster absence calendar

Open **Report Absence** on Roster Home. Check the school account or search for the teacher if authorised. Choose the dates, whether relief is needed and the reason. Select the affected periods. Lesson instructions are optional. Review each lesson and use one note for consecutive periods of the same lesson. Use the general note for the whole report.

In **Own arrangements**, select a period and choose an available colleague in its column. Filter by part of a name or refresh the list. Repeat for each period. **Keep arrangements** returns to the draft without sending anything. Review the details before submitting the report.

A saved report has a receipt. If the reply is lost, choose **Retry same report**. A conflict needs a fresh review. Use **Manage my absences** to edit or cancel your own entries. **Manage school-wide absences** shows the records you can manage for a selected date or range. Administrators and Power Users can enter another school alias or full school email. An SMC officer can do so on duty dates only. Others can see and manage only their own entries. The calendar validates the school domain without a staff directory lookup. Check spelling before saving.

The calendar works without a Deploy publication, staff list or timetable. It leaves relief, Google Calendar and GSiS Calendar unchanged. An administrator can flag an absence type as **Leave School Early**. With dispatch and that category enabled, a first report queues an information notice for duty SMC even without a timetable. Confirmation, edits and cancellation send no additional notice. Check delivery separately. **Relief periods** holds separate manual cover inputs, including previous period entries. Recording, editing or cancelling a calendar entry leaves existing cover unchanged. Review the cover separately. For a period report, the duty officer or administrator can confirm timetable cover after checking the staff match and eligible periods. Shortening confirmed cover requires a separate review.

**Download STAPLER** offers two independent offline planners. See [offline instructions](offline/README.md) for starting blank and comparing a baseline without saving a link.

## Roster acceptance checks

SRC 259 and 260 are in development and unverified. Test both relief choices. Check that interrupted lessons have separate notes. Verify that reviewing, filtering and keeping arrangements create no report, peer request or notification. Use a synthetic account and mocked delivery for any submission checks.

Use a test school and synthetic identities. The [page review](ROSTER-UI.md) records development scope and outstanding live checks.

* In **Baseline Timetable**, an administrator opens **Saved timetables** to check names, dates and teacher counts. **Save dates/name** changes the saved entry. **Prune** hides it. Choose **Show pruned timetables** and **Restore** to bring it back. **Activate today** opens a review and cannot replace a working day. For an aSc import, choose **Baseline upload**. Expand **How to export from aSc / EduPage**. In Timetable online choose the timetable, Export, XLS, Summary timetable of teachers, then Change. Select Subject, Class, Classroom, Group and Time in that order. Set Background Color to the dash option. Older files without Time still work. Test both layouts with single and alternating weeks. Compare lesson cards by subject, class, venue and group. Select one per clash, link each teacher to one published Deploy record, and check each date. Leave holidays unticked unless needed. Test a direct save and a separate import with optional preview. Odd and even weeks switch on Monday even when a week is skipped. An included date with existing data or a changed Deploy plan blocks the batch.
* Compare **Preview lessons** with **Saved timetables** › **View timetable**. For an alternating teacher timetable, verify both weeks from Monday to Friday. Check the times above P0 to P16 and the subject, class, venue and group. In **Timetable**, confirm that a user cannot read an unreleased date through an adjacent weekday.
* Choose **Reuse saved timetable** to apply an original import to other dates. Check each weekday, the timetable week and holidays. A save adds only selected unused dates. It does not copy cover choices or notes.
* Choose **Shared STAPLER** and **Refresh dates**. Use **Open plan** for a saved date or **Add new suspension date** for another day. Request approval if prompted. Choose **Start blank**, **Copy these lessons once** or **Copy a confirmed day**. Copying a confirmed day requires permission for both dates. Use **Back to dates** to return to the list. From there, **Create blank standalone plan** starts with the available staff and no lessons. Check the date before selecting **Create plan**. An existing plan opens without replacement. One editor holds the date at a time. Save and compare versions before confirming. Later edits to other days or the baseline cannot change the saved plan. An administrator, that day's duty officer or a teacher explicitly approved for this plan and date can apply the latest confirmed version. In Plan management, check the version and venue cancellations before choosing **Apply to Roster**. Approval does not let a teacher allocate or publish relief. Check the resulting timetable before allocating and publishing relief.
* In **Assign Relief**, **Class view**, **Daily Notify** or **Shared STAPLER**, use **Export day to Excel**. Check that the workbook names the selected date and includes all its rows, even if the screen shows one teacher. **Export table** saves just the current table. Test two dates with different lessons and check both workbooks. See the [offline steps](offline/README.md) for both standalone downloads.
* In **Daily Updates**, an administrator or the duty officer can review the first visible relief report. Check the subject, time and recipients. A downloaded email draft contains staff data. It needs a review in an authorised mail client. A saved time alone sends nothing. The [optional school relay](roster-relay/README.md) and explicit Admin approval are both needed for automatic mail. The first visible report must still be visible within the scheduled hour. An unconfirmed claim needs manual reconciliation.
* Go to **Manage ad hoc relief**. After publishing and showing an assignment for today, select **Private duties**. A duty officer or administrator can copy or revoke a link for that teacher. A new link replaces the previous one. Check the registered mobile number privately. The check does not prove control of a phone. The link expires at midnight Singapore time.
* In a school account, open **Timetable** and **Check availability** on a visible date. The staff view uses the lessons released with the roster. It stays unchanged after a draft edit. Hide the publication and reload. The lesson list should disappear. A timetable gap does not establish eligibility for relief.
* Test a capped officer with a later published duty. The later duty counts against the hard cap. It does not consume opening R twice. Reapply R if Deploy or earlier duties changed. Try a combined lesson and check that it carries zero R.
* In **System Health**, check the last draft slot, outcomes and receipt count. Scheduled drafts never publish. Keep the 06:29 receipt and 06:30 handover as separate checks.

## Relief allocation

1. Open Roster and select the date. An administrator or Power User opens **SMC Duty Roster** and adds one row per duty period. Select the inclusive Start date and End date and the members for each group. Review exceptions, handovers and uncovered days. Dates before today keep their previous officers when a rotation changes. Only administrators and the officers assigned to that date see proposed relief and control visibility. Scheduling does not grant a permanent role.
2. Enter staff under **Staff** and lessons under **Timetable**. After reviewing a request, enter the periods that need cover under Relief periods. Use a stable staff identity. The copy preview can carry staff and lessons from a prior date. It excludes daily helpers, absences and assignments.
3. Enter R remaining before today. A baseline teacher with no R is ineligible for automatic relief. Record annual Given and entitlement where available. Review the balances when copying a day. Only published assignments with matching staff IDs can contribute to carried counts.
4. Add ad hoc staff for the date and set their available periods. Check employment rules, exclusions and continuity. The default order is daily ad hoc, then FAJT, CAJT and SRE, then other eligible officers. Set one to nine layers. Move employment groups between them and change the business rules per layer.
5. Try eight total periods, three relief periods and five consecutive periods as the daily limits. Open **Assign Relief**. Select a teacher and period to assign cover manually. **Fill gaps** preserves existing cover. Full automatic allocation can replace automatic assignments. Both retain manual allocations.
6. Within the current employment layer, the largest remaining weekly R gap takes priority. Rotate among ties. Ad hoc helpers have no weekly R and rotate by Given. A protected period counts immediately. A block advances Given by its full length.
7. Review gaps and evidence. Reassign manually if necessary. The duty manager or administrator checks **Daily Notify** and selects **Publish** to release the roster. Check the visible result in an ordinary school account. Hide it and confirm the school view changes. A previous download or Drive export remains accessible to its existing readers.
8. As Admin, open **Allocation log** and connect the correct Google Drive account. Complete Set up school folder. The browser needs Drive consent to write into an app managed folder. Verify the folder lists the school domain as a reader and no public permission. Private text reports retain run detail. School text reports contain visible allocations without absence reasons or private notes. Review pending uploads after reconnecting. Closing the browser stops the uploader. The separate daily allocation logs need a dedicated Shared Drive folder and the configured staff reader group. Domain access alone cannot start daily uploads. See [Roster school archive](ROSTER-PARITY.md).

## Roster relief calculations

All school users can read the settings. Only an administrator may change business rules or the R formula settings. Check the Relief calculations table as an administrator or an officer on duty. It reads the last published Deploy workload. Roster owns the settings. An officer on duty can preview and apply the saved calculation by staff ID. Existing values are protected unless replacement is selected. Check availability for any newly added staff.

* Teaching average uses assigned teaching periods and the V1 relief headcount. This includes UT and SRE but excludes 4/5, FAJT and CAJT. Deploy School Stats uses its own planned workload measure.
* Weighted workload W equals Form, PD, safety duties and other counted periods, plus (1 + SIUE / 100) × (teaching + offload fraction × teaching average).
* Normal R is the whole number of periods below or equal to the positive budget gap multiplied by 60 / 84. Defaults are 84 full time and 67.2 for 4/5. FAJT uses 65 periods and a factor of one. CAJT follows FAJT. Timetabled SRE uses the FAJT basis.
* A weekly cap can reduce R. For UT, subtract total actual periods from the cap. For other capped staff, subtract Form and teaching. Never count a blocked period as relief given.
* SIUE defaults to 190%. PE, Art and Music default to 90%. Blank inherits the general value. For several applicable rates use the lowest selected rate.

## Google calendars

An authorised editor opens Calendar › Menu › Google calendars. An Admin can change unused destinations. The designated Helper connects the Google account. Review one destination at a time. Google must allow the Helper to access the destination and write events for sync.

Under **Diagnostics**, choose the year and destination. **Check configuration** checks settings, publication integrity and the latest receipt. **Test Google access** reads the role reported for Helper. **Reconciliation dry run** compares the last publication with Google and reports counts. None of these actions changes events. After a partial receipt, reconcile before reviewing another batch.

Check the chosen calendar, dates and selected events before confirming. The parent calendar receives parent text for shared events only. Staff sync uses published event Notes. Both destinations exclude Day notes and older private planning notes. Saving settings or publishing within GSiS does not write to Google. Synchronise up to 50 reviewed changes per batch. Review again after an error. Reconcile existing external entries manually. V2 never takes ownership of legacy events. Use separate test calendars during UAT because the default destinations are live subscriptions.

## WhatsApp in Roster

1. Open WhatsApp testing as Roster Admin or Power User. Review the live Gongshang Primary catalogue, including the older button variants. Select a language and enter the fields and recipient. Contacts opens separately. Confirm the preview and full number before each real test. Use a consenting recipient and synthetic data. Some approved templates contain fixed links to older services.
2. Reuse the existing school number and existing encrypted credentials. An authorised administrator must enter the saved values in [V2 Worker settings](https://dash.cloudflare.com/803fa9573f2829233f03e0c0290803d9/workers/services/view/gsis-v2-deploy/production/settings). If the access token is lost, consult [Meta System Users](https://business.facebook.com/latest/settings/system_users/?business_id=1367896852088548) and the [Meta setup guide](https://developers.facebook.com/documentation/business-messaging/whatsapp/get-started#step-5-create-a-system-user-and-generate-a-permanent-access-token). The existing school app needs business_management, whatsapp_business_management and whatsapp_business_messaging. Store WHATSAPP_ACCESS_TOKEN as an encrypted secret on gsis-v2-deploy. Keep it out of chat, source and documents.
3. In **WhatsApp settings**, Admin can run **Check connection**. This reads the school number and templates without sending. The last sender check, callback verification and last signed event each have separate timestamps in Singapore time. A saved preview cannot verify sending access. Only approved templates with supported fields can send. A manual test works independently of automatic dispatch. Provider acceptance does not prove delivery. Check uncertain outcomes in Meta before repeating a send. Ten manual attempts per account per minute are allowed.
4. Only Roster Admin can enable automatic dispatch. **Connect and enable** in Settings checks the school sender and live templates, then enables dispatch and the school menu together. It preserves your category choices and requires all three secrets. This action does not change the Meta callback. For outgoing messages only, use **WhatsApp dispatch**. Default is off. Switching off cancels pending sends. It cannot recall a request already sent. Inspect the latest 100 entries. The service masks numbers and removes message payloads on claim or cancellation. Job history expires after 90 days. Switch changes remain recorded.
5. Check **Daily Notify** after making the roster visible. Review WhatsApp status, masked numbers and missing contacts. Correct a shared or missing number before sending. **Review unsent changes** lists assignments and cancellations since the previous visible timetable. Check every recipient. Queued, acknowledged and uncertain notices stay out of this batch. If the list or a contact changes, open a fresh preview. Reviews expire after five minutes or a service restart. Only Admin can retry a definite rejection once within 15 minutes. Check an uncertain outcome in Meta before taking further action.
6. Use **WhatsApp settings** for categories, reminder times, period starts and the five menu choices. Check the existing General Office number and links before enabling the menu. Keep the legacy callback while the old service handles the number. The V2 callback is `https://gsis.gsps.edu.sg/v2/roster/api/whatsapp/webhook`. It needs encrypted `WHATSAPP_APP_SECRET` and `WHATSAPP_VERIFY_TOKEN` in addition to the sender credential. Check the signed webhook and actual delivery receipts during a coordinated cutover.
7. Admins, Power Users and today's duty SMC can open **WhatsApp Inbox**. Assign, resolve, search and reply. Keep the conversation visible for [automatic receipt checks](ROSTER-UI.md#whatsapp-receipt-checks). If the reply is still pending, select Refresh conversation and verify delivery before any retry. A free text reply requires an inbound message in the previous 24 hours. Use an approved template after that window. Conversations remain until an Admin chooses removal. Archive keeps the conversation. Media availability depends on Meta.
8. On days with an active lesson, the Singapore 06:29 run fills remaining gaps privately. The 06:30 check reports the result when automatic dispatch is enabled. Review the allocation log and publish separately. Acknowledgement covers all duties for one teacher and date. Only changes to that person's duties restart it. Default reminders go to the teacher 20 minutes before class and to duty SMC at 10 minutes. Hiding stops reminders silently. SMC schedule changes and standalone calendar absences send no messages.
9. In **Lesson cover**, choose an available colleague or enter instructions for a lesson block. Acceptance records peer cover and protects it from automatic replacement. Duty SMC can reassign before visibility. Instructions appear in **My Relief Duties** for the assigned teacher after release. Keep private student information out of instructions. Use **Shorten or cancel** on timetable absences to release affected future duties. Check [Roster audit](ROSTER_AUDIT.md) for verification steps and limits.

## Room owners in Venues

In Deploy, **Publish** and **Republish** review the saved inventory against the current edition, future bookings and the operational timetable. A rename on the original row keeps its identity. To split or merge physical rooms, retire the source rows and add new rows. Check assigned classes in the draft and confirm every replacement starts closed.

Review the number of future confirmed and pending bookings affected. A retired room or a new clash with the baseline or applied STAPLER timetable cancels only those occurrences. Tick the confirmation only when the count is right. Changes to bookings, the timetable or the published edition require another review. A room that is still used by the timetable needs to be resolved in Roster before it can be reassigned.

Check the history in Venues and verify delivery separately. A successful publication is not proof of delivery. If the reply is lost, retry in the same window. A later edition stays live. A fresh confirmation creates a new request.

Only Deploy can add, rename, renumber and retire physical rooms. Publish the plan to update Venues and Layout. A missing or empty publication leaves no bookable rooms. A newly published room starts closed. An existing room keeps its settings under the same room ID. A reused unit number does not transfer those settings.

In the Deploy List, different room fields can be saved independently. If two planners change the same field, compare **Saved** and **Mine** before choosing **Use saved** or **Keep mine**. Review the unit number and any linked classes. Save changes to commit the draft. Deleting a row and adding a new room creates a separate identity.

In **Room settings**, History marks a room that is no longer published. It stays closed for new bookings, closures and timetable blocks. Review earlier bookings and shared space links before reopening a unit. Changing a link does not move a booking. Export All retains room IDs for Excel. Keep them and the published names and units. Change ownership in Venues.

In **Room settings**, find the unit and choose **Edit**. Check the unit number even if the name matches another room. Choose **Room ownership**. For **Assigned owners**, select current Venues Power Users and choose the booking policy. Set **Open for bookings** to **Yes** when the room is ready. Save and reopen the unit to verify. New rooms from Deploy start closed.

Each room can use any of these options for teacher bookings. Existing approval requests remain pending when a room changes policy. Only a current assigned owner or an administrator can decide a pending request. Check the booking date and any timetable conflicts before confirming a request.

| Room setting | First date in a new booking, if available | Later dates in the series |
| --- | --- | --- |
| No owner | Confirm immediately | Confirm each available date |
| Confirm and notify owners | Confirm the first date and show it in Owner notices | Require approval |
| Require owner approval | Wait for an owner | Require approval |

Use **Purpose or preparation** to tell the owner what equipment or setup you need. Current owners can read these details in **Owner notices** for active or upcoming confirmations and in **Approvals** for requests needing a decision. A pending request that has ended can only be declined. An ended confirmation retains its details for the booker and administrators. Room changes record the unit, stable identifier, booking policy and any owner change in the audit. Preparation notes stay out of the audit.

## Messaging release and recovery

On 2 January 2027, Dot 424A verified automatic dispatch and Venue bookings were both on. The live catalogue showed 57 usable templates. An assigned owner can receive an approval request using `gsis_venue_approval_v1`. A booking cancelled by a timetable change can notify the booker using `gsis_venue_cancellation_v1`. Both were approved in British English. A confirmed booking appears in Owner notices. Owner confirmations and general teacher updates had no approved WhatsApp template. This check established readiness only. Verify delivery separately.

**Venues WhatsApp** shows the switch settings and each notice separately. Pending in catalogue describes the last saved provider result. A template can be approved at Meta while the saved list is still pending.

When both switches are on, the V2 alarm checks a saved pending catalogue once after 15 minutes. It waits for a previously checked sender and an idle queue. It verifies the school sender again and reads the full provider list. Only existing pending approval requests and timetable cancellations can gain approval this way. Any other change, including a different button link, stops the update. The review records the time and catalogue revision. It cannot retry earlier jobs, publish a roster or change dispatch settings.

Check the four labels under WhatsApp settings. If the check leaves the catalogue unchanged, review all affected categories before using Refresh from Meta in WhatsApp testing. That manual operation can change eligibility across the suite. A verified template still requires a real booking event, an eligible recipient and a delivery receipt. A code rollback leaves a successful refresh in place. Disable Venue bookings in Notice categories to stop future Venues sends.

V2 uses a single Graph client for templates, contact cards, menus and text. It reads the complete school catalogue using opaque cursors. A failed connection check preserves saved settings and the catalogue. Saved previews use local V2 data. The server keeps the connection check outcome and callback times in `wa_connection`. It stores no credentials there. A timeout or contradictory response stays uncertain. Check Meta before acting. A quality hold still awaits delivery.

For recovery, review the affected dispatch category and the [deployment record](../docs/coordination/DEPLOYMENTS.md). Restoring an older Worker affects the whole suite. Verify compatibility with saved STAPLER recess spans and the current Contacts columns first. Preserve school storage, current secrets, history and receipts. Check the callback separately if it has moved.

### LORD Telegram reference

The existing Apps Script reads `LORD_TELEGRAM_BOT_TOKEN` and `LORD_TELEGRAM_CHAT_ID` from Script Properties. The values are private. The five minute trigger runs `checkAndSendOverdueTelegramAlerts`. It checks open sessions more than 30 minutes past the expected end. The monitor calls Telegram `sendMessage` with link previews off and checkpoints each successful request under `LORD_V3_BOOKING_END_ALERTED` by session. Closed sessions leave the receipt set. Failed requests remain eligible for another scan. The 18:00 return sweep runs independently. Keep tokens and request URLs out of logs. The school should run only one active monitor for each session. Source reference is `lord-suite/Source/backend/Code.gs` under `OVERLORD_CONFIG`, `checkAndSendOverdueTelegramAlerts` and `sendOverlordTelegram_`. This reference does not activate a second bot.

## Verification and recovery

Local checks use simulated provider responses. Run node --test server/*.test.mjs tests/*.test.mjs, node tests/suite-roster.mjs and npx playwright test suite.spec.js whatsapp with TZ=Asia/Singapore. Check phones and calendar targets separately before any real test. No external messages or calendar mutations are needed for automated tests.

For rollback, turn off automatic dispatch, stop calendar sync and restore the last compatible V2 Worker version with its assets and bindings. Never mix legacy equipment writes with active D1 writes. Preserve job history, acknowledgements and the original publication records. A code rollback cannot reverse confirmed Google updates or provider submissions.

## Rollback and limits

The new workspace uses a separate Durable Object named school-v2-uat. The earlier school object has not been erased. The first administrator visit to Deploy copies its plans into Recovery points. The new workspace starts with one unpublished UAT plan. A rollback must switch all login, socket and data paths together. Do not merge records by teacher name. Existing V1 and v0.9 services remain separate. Product defaults such as the subject catalogue are retained when creating a plan.

The V1 and v0.9 source comparison used docs/v1/V09_V1_TRACE_LEDGER_2026-11-15.md, docs/v1/product, the V1 allocator and the supplied four slide relief presentation. V2 uses explicit publication, user maintained settings and manual overrides. V2 keeps its own records. Legacy equipment photos remain in the original service. The presence of nine destinations does not certify parity with all legacy operations. Check Google sign in, Drive consent and school sharing in the real tenant before operational use.

## GitHub verification

The queue workflow compares the entire branch with its common ancestor on main. A V2 change runs the locked V2 install, a local Worker build, service tests, Roster scenarios, the session test and the complete browser suite. No Cloudflare credentials or production writes are needed. Files shared with the older products include the relief rules, Calendar source, original Contacts page and notification contracts. Changes to those inputs run both checks. Mixed product changes keep the legacy regression shards. V1 retains its separate product workflow.

The required full-suite result fails when scope detection fails or a selected suite fails, is cancelled or is skipped. The workflow does not change notification settings. Check the failing job and commit before deciding whether a message affects the current version. To revert the routing, restore verify-queue.yml from commit 3006d286.
