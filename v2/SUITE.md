# GSiS V2 acceptance guide

Open https://gsis.gsps.edu.sg/ for V2. The previous workspace remains at https://gsis-v1.gsps.edu.sg/. Each service has its own sign in and access list. The first two administrators are Ngiam Song Wee and Cleo Tan. Employment, appointment, committee and reporting line never grant permissions.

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

User is the ordinary role. Power User manages operations. Admin manages configuration, access and recovery. Select Users inside each product to grant a role by email. Removing a specific role returns a school account to the product's default access. Public products have a Staff sign in button. Use synthetic entries during acceptance. Published Layout details and STARLORD displays are public.

## Relief allocation

1. Open Roster and select the date. An administrator or Power User schedules individual school accounts on duty. Only administrators and the officers assigned to that date see proposed relief and control visibility. Scheduling does not grant a permanent role.
2. Enter baseline staff, lessons and absences. A staff request needs review and a recorded absence before it produces a gap. Use a stable staff identity. The copy preview can carry staff and lessons from a prior date. It excludes daily helpers, absences and assignments.
3. Enter R remaining before today. A baseline teacher with no R is ineligible for automatic relief. Record annual Given and entitlement where available. Review the balances when copying a day. Only published assignments with matching staff IDs can contribute to carried counts.
4. Add ad hoc staff for the date and set their available periods. Check employment rules, exclusions and continuity. The default order is daily ad hoc, then FAJT, CAJT and SRE, then other eligible officers. Set one to nine layers. Move employment groups between them and change the business rules per layer.
5. Try eight total periods, three relief periods and five consecutive periods as the daily limits. Enter a manual allocation. Fill blanks preserves existing cover. Full automatic allocation can replace automatic assignments. Both retain manual allocations.
6. Within the current employment layer, the largest remaining weekly R gap takes priority. Rotate among ties. Ad hoc helpers have no weekly R and rotate by Given. A protected period counts immediately. A block advances Given by its full length.
7. Review gaps and evidence. Reassign manually if necessary. The duty manager or administrator releases the roster. Check the visible result in an ordinary school account. Hide it and confirm the school view changes. A previous download or Drive export remains accessible to its existing readers.
8. As Admin, open Runs and connect the correct Google Drive account. Complete Set up school folder. The browser needs Drive consent to write into an app managed folder. Verify the folder lists the school domain as a reader and no public permission. Private text reports retain run detail. School text reports contain visible allocations without absence reasons or private notes. Review pending uploads after reconnecting. Closing the browser stops the uploader.

## Roster relief calculations

All school users can read the settings. Only an administrator may change business rules or the R formula settings. Check the Relief calculations table as an administrator or an officer on duty. It reads the last published Deploy workload. Roster owns the settings. An officer on duty can preview and apply the saved calculation by staff ID. Existing values are protected unless replacement is selected. Check availability for any newly added staff.

* Teaching average uses assigned teaching periods and the V1 relief headcount. This includes UT and SRE but excludes 4/5, FAJT and CAJT. Deploy School Stats uses its own planned workload measure.
* Weighted workload W equals Form, PD, safety duties and other counted periods, plus (1 + SIUE / 100) × (teaching + offload fraction × teaching average).
* Normal R is the whole number of periods below or equal to the positive budget gap multiplied by 60 / 84. Defaults are 84 full time and 67.2 for 4/5. FAJT uses 65 periods and a factor of one. CAJT follows FAJT. Timetabled SRE uses the FAJT basis.
* A weekly cap can reduce R. For UT, subtract total actual periods from the cap. For other capped staff, subtract Form and teaching. Never count a blocked period as relief given.
* SIUE defaults to 190%. PE, Art and Music default to 90%. Blank inherits the general value. For several applicable rates use the lowest selected rate.

## Google calendars

Open Calendar and select Google calendars. Staff can subscribe to the original school and parent calendars. Calendar Admin can change unused destinations, connect their school Google account and review a published year against one destination at a time. Enable Google Calendar API and grant the Calendar events scope to that account. Google must also grant the officer write access to the target.

Check the chosen calendar, dates and selected events before confirming. The parent calendar receives parent text for shared events only. Planning notes stay private. Saving settings or publishing within GSiS does not write to Google. Synchronise up to 50 reviewed changes per batch. Review again after an error. Reconcile existing external entries manually. V2 never takes ownership of legacy events. Use separate test calendars during UAT because the default destinations are live subscriptions.

## WhatsApp in Roster

1. Open WhatsApp testing as Roster Admin or Power User. Review the 55 saved Gongshang Primary templates, including the older button variants. Select a language and enter the fields and recipient. Contacts opens separately. Confirm the preview and full number before each real test. Use a consenting recipient and synthetic data. Some approved templates contain fixed links to older services.
2. To activate sending, use [Meta System Users](https://business.facebook.com/latest/settings/system_users/?business_id=1367896852088548) and the [Meta setup guide](https://developers.facebook.com/documentation/business-messaging/whatsapp/get-started#step-5-create-a-system-user-and-generate-a-permanent-access-token). Assign the school app and WhatsApp account to a system user with management access. Generate a token with business_management, whatsapp_business_management and whatsapp_business_messaging. Set WHATSAPP_ACCESS_TOKEN as an encrypted secret on gsis-v2-deploy only. Keep it out of chat, source and documents.
3. Refresh the list from Meta. Only approved templates with supported fields can send. A manual test works independently of automatic dispatch. Provider acceptance does not prove delivery. Check uncertain outcomes in Meta before repeating a send. Ten manual attempts per account per minute are allowed.
4. Only Roster Admin can enable automatic dispatch under WhatsApp dispatch. Default is off. Switching off cancels pending sends. It cannot recall a request already sent. Inspect the latest 100 entries. The service masks numbers and removes message payloads on claim or cancellation. Job history expires after 90 days. Switch changes remain recorded.
5. Check a visible assignment, revision, cancellation, and teacher acknowledgement. The latest publication and permanent staff ID identify the recipient. Missing or ambiguous mobile numbers stop dispatch. Acknowledging cancels reminders for the current publication. Scheduled checks use Singapore time, the next configured roster day and period starts from 07:00 for P0 at 30 minute intervals. A reminder is due 20 minutes before an unacknowledged lesson, with escalation to on duty SMC at 10 minutes. The morning check at 06:30 reports on the 06:29 run. It does not run the allocator.
6. Venue notifications need approval of the exact gsis_venue_booking_v1 contract in server/wa-catalog.mjs, followed by a refresh. Peer requests, absence on behalf, contact review, conditional instructions, Stapler, inbox and forwarding have template contracts only until their V2 event sources are connected. LORD booking remains deferred. No legacy notification service is used.

## Verification and recovery

Local checks use simulated provider responses. Run node --test server/*.test.mjs tests/*.test.mjs, node tests/suite-roster.mjs and npx playwright test suite.spec.js whatsapp with TZ=Asia/Singapore. Check phones and calendar targets separately before any real test. No external messages or calendar mutations are needed for automated tests.

For rollback, turn off automatic dispatch, stop calendar sync and restore the preceding V2 Worker version 1568ea13 with its assets and existing bindings. Preserve job history, acknowledgements and the original publication records. A code rollback cannot reverse confirmed Google updates or provider submissions.

## Rollback and limits

The new workspace uses a separate Durable Object named school-v2-uat. The earlier school object has not been erased. The first administrator visit to Deploy copies its plans into Recovery points. The new workspace starts with one unpublished UAT plan. A rollback must switch all login, socket and data paths together. Do not merge records by teacher name. Existing V1 and v0.9 services remain separate. Product defaults such as the subject catalogue are retained when creating a plan.

The V1 and v0.9 source comparison used docs/v1/V09_V1_TRACE_LEDGER_2026-11-15.md, docs/v1/product, the V1 allocator and the supplied four slide relief presentation. V2 uses explicit publication, user maintained settings and manual overrides. V2 keeps its own records. Legacy equipment photos remain in the original service. The presence of nine destinations does not certify parity with all legacy operations. Check Google sign in, Drive consent and school sharing in the real tenant before operational use.

## GitHub verification

The queue workflow compares the entire branch with its common ancestor on main. A V2 change runs the locked V2 install, a local Worker build, service tests, Roster scenarios, the session test and the complete browser suite. No Cloudflare credentials or production writes are needed. Files shared with the older products include the relief rules, Calendar source, original Contacts page and notification contracts. Changes to those inputs run both checks. Mixed product changes keep the legacy regression shards. V1 retains its separate product workflow.

The required full-suite result fails when scope detection fails or a selected suite fails, is cancelled or is skipped. The workflow does not change notification settings. Check the failing job and commit before deciding whether a message affects the current version. To revert the routing, restore verify-queue.yml from commit 3006d286.
