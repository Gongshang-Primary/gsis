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

## Rollback and limits

The new workspace uses a separate Durable Object named school-v2-uat. The earlier school object has not been erased. The first administrator visit to Deploy copies its plans into Recovery points. The new workspace starts with one unpublished UAT plan. A rollback must switch all login, socket and data paths together. Do not merge records by teacher name. Existing V1 and v0.9 services remain separate. Product defaults such as the subject catalogue are retained when creating a plan.

The V1 and v0.9 source comparison used docs/v1/V09_V1_TRACE_LEDGER_2026-11-15.md, docs/v1/product, the V1 allocator and the supplied four slide relief presentation. V2 uses explicit publication, user maintained settings and manual overrides. The app does not import live V1 records, send WhatsApp notifications, synchronise Google Calendar or migrate legacy equipment photos. The presence of nine destinations does not certify parity with all legacy operations. Check Google sign in, Drive consent and school sharing in the real tenant before operational use.
