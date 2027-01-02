# GSiS Deploy V2

Each plan owns its settings and assignments. Duplicating a plan copies the saved state, including staff identities. The new draft gets a separate history and a reference to its source. New plans copy the latest published Deploy inventory. Before the first publication they use the school starter list. Refresh venues adds missing rooms while preserving draft edits. A physical room keeps its ID across a rename or unit change. A replacement with a new ID starts closed and cannot inherit the previous room’s bookings, policy or links. PAL starts off. Admins manage one PAL editor list for each plan.

## Plans and history

When two planners change the same teacher field, compare **Saved** and **Mine**. Choose **Use saved** or **Keep mine** for that field. Another planner can still change unrelated fields independently. Recheck any restored draft before saving.

Deploy checks current and future baseline and applied STAPLER room labels when publishing or restoring an edition. Rename a room on the same row to keep its identity. Replacing a room or moving an occupied label to another room requires resolving the timetable first. A room in a saved STAPLER draft has no effect until Apply.

For editors, opening or reloading Deploy selects the plan currently in force. Its working copy can include newer edits. Check Status for the published revision. Use Load to choose another plan. Live updates keep that selection until reload. If the published plan is unavailable, Deploy restores the last plan you chose in this tab if it still exists.
Publish makes a saved revision available immediately to connected modules. Dates are informational. Unsaved edits remain in the editor. Info › Checks lists blockers and warnings for the selected saved plan. Select a page in that list to review the source. Editors can use Publish on Checks or Plans. Both show the same confirmation before publishing the saved revision. Overlapping safety duties block publication. Warnings allow publication.

If you lose the reply, retry in the same confirmation window. Both Publish and Republish return the original edition for that request. A later edition stays in force. Closing the window and starting a fresh confirmation creates a new request, so check Publications first.

Use Publications on Plans to republish a previous version without changing the saved draft. On Plans, Undo save and Redo save apply to the most recent eligible edit in the same open tab. Newer saves, locks and permission checks may prevent reversal. A reversal creates a history event. Review Audit › Plan history for the latest 50 events. Load older events as needed. Where available, select the change count to compare previous and current field values.

Administrators use Trash on Plans to recover a deleted plan under a new name. It is a separate draft. The currently published plan cannot be deleted. Recovery points also provide separate drafts from snapshots taken before selected changes, including publication and row removal.

For a private copy, load a plan and select Back up to Drive. Authorise the same school account and wait for Backup verified. The JSON contains staff IDs and notes. The browser checks the file size, checksum and sharing status before showing a link. Keep it private. The backup creates a recovery point in Deploy. Use that point to recover a draft. A standalone JSON file cannot be uploaded through the Excel importer.

## Excel templates

Editable sheets offer Import Excel and Export Excel. Info sheets are read only. Export Blank supplies headers without data. Export Visible respects the current view. Export All includes every row and column. Full exports of ordered source lists include a hidden _PlanRowId. Keep the hidden column intact when sorting and use a blank template when moving data between plans.

Import a workbook on the matching page and review the preview. Formulas must have cached results saved by Excel. Repair invalid cell values in the preview and choose Check changes. The default import keeps omitted rows. On eligible source sheets, select Replace all before choosing the workbook to remove omitted rows after confirmation. Apply to draft, then save. Undo and Redo retain up to 50 changes in the open settings editor. Saving, discarding or leaving the editor ends this local history.

Use fixed Order for Classes, Subjects and Subject Type. Use Level for Subject Load and unit number for Venues. New ordered rows must continue the sequence. Plans accepts notes for existing plans with Save note per row. Users accepts new accounts for one role per batch with administrator confirmation. Plan history and access history support local workbook comparisons that never write audit records. Layout is a spatial report, not a sheet editor.

## Subjects

Each Plan owns the ordered subject rows. New Plans and drafts without a subject list start with the 30 suggestions in server/subjects.mjs. Editing the long or short name preserves the row ID. Use the ID for links and the saved row order for display. Sorting and filtering affect only the current user’s view. Duplicate copies the saved list independently.

### Subject Type

Power Users and Administrators can set Class only, TG only or Both for each subject. Unconfigured subjects default to Class only. All three buttons share one lock and one saved mode. Order and names follow Subjects. Excel import requires the original Order and names plus a single Yes per row. Use permitsSubject for the corresponding class or teaching group eligibility check when adding assignment flows.

### Subject Specifics

Teaching Subj defaults to Yes. Each subject has independent Specialist, Append to name and Offload switches, initially off. Use a plain suffix such as MTL. The UI supplies parentheses. Offload uses a percentage from 0 through 100 or a nonnegative weekly TTB cap in whole or half periods. In Excel enter Yes or No for Specialist, a suffix or blank, and a percentage or a value such as 15.5 periods. Clearing a setting removes it on Save. These settings belong to the Plan and follow subject ID through renames. Use an optional Specialist family name to combine related subjects, such as TL and HTL. Enable Specialist on at least one member and select it manually on each relevant teacher.

### Subject Load

The six rows P1 to P6 start blank. Columns follow saved Subjects in fixed order and use each subject ID for edits and locks. A new subject starts blank at every level. Renaming a subject keeps its values. Enter zero, whole periods, half periods or n/a. Clear the cell to return to blank. Duplicate copies the saved loads independently. Excel import checks the selected Plan’s headers and supplied levels before staging changes.

## Venues and PAL

The [school register](https://docs.google.com/spreadsheets/d/1rea9YQxeEHqCORQz-lzaS8puIr6Dt24fsu6CkyyeHwc/edit?gid=0) is a snapshot of Venues!A2:H144 in server/venue-seed.json. It has 143 unique unit numbers. Keep seed row IDs stable when updating this snapshot. The seed is independent of the signed in planner’s Google Drive access. Refresh adds missing defaults to the selected Plan, preserving edits. Existing Plans without an initialised register receive their default rows when read. Their next explicit mutation saves the snapshot. Published snapshots remain unchanged.

Layout uses the original campus SVG and workbook geometry in layout-update/public. Historical classroom assignments, example dates, group labels in the TL room and legacy conditional formatting are excluded. The drawing has 130 registered boundaries. The screen lists the other 13 units separately. Neither Layout PDF nor Layout Excel includes this register. The 3D viewer uses local assets and no Plan data. Modelled routes need physical confirmation before wayfinding use.

The IP editor projects saved assignments into plan.ip.venues keyed by venue row ID, with form, groups and pupil level. The room floor is a different field. The server checks permission for each change to a manual PAL assignment, including Excel imports. An IP save stores independent class and teaching group rows. Venue grouping is display only. Edit venues separates the saved group. A repeated form teacher blocks Save across all class rows.

### Give someone PAL access

Open **Settings › Program › PAL** on the intended draft. Admins can search by part of a name or school email, then add or remove an existing Deploy user. Admins always have access. A Power User needs a place on this list to edit PAL. An ordinary User on the list sees **Edit PAL** in the published reader and can change only the switch and the PAL teachers for that draft. All other permissions stay the same.

The switch adds each P1 and P2 class’s form teachers to its manual PAL teachers. Switching it off keeps the current names as manual assignments. To replace form teachers in one class, choose **Override FTs** in **Deploy › IP**. An empty override assigns nobody. **Reset to auto** follows the plan switch again and retains manual teachers. The first line of a PAL Excel cell may be **[Manual only]** or **[Auto FT]**. Omit the marker to keep the current setting. Enter only manual teachers, one per line.

Each new plan starts with no authorised PAL editors. The upgrade retires automatic grants once and preserves manual decisions and history. Only Admins manage this list. Plan duplication does not copy editor rights. Check [recovery acceptance cases](RECOVERY-UAT.md).

## Local checks

The Roster Worker serves the generated client from the existing suite.js address. Run `node scripts/build-roster.mjs` after changing browser modules while a local dev server is open. Starting dev or running the full build generates it automatically. Individual source modules remain available for fixture tests. The [startup check](tests/roster-startup.spec.js) uses the real local Worker.

Use Node 24 and Chromium. Set CHROMIUM if the browser is outside /usr/bin/chromium. Run npm ci, npm test, node --test server/*.test.mjs and npm run build sequentially with TZ=Asia/Singapore. The build is a dry run. Use npm run dev on loopback only. Never forward the local test server or configure LOCAL_EMAIL in production.

## Production sign in

Staff can sign in from the public workspace at /v2/ or from any authorised module. The V2 school session lasts eight hours and is shared by all V2 modules on the same host. Staff must sign in once after upgrading from separate module sessions. Signing out of any module ends the current browser session across V2 and closes its Deploy connections. Switching accounts rotates that session. Other devices, V1 and v0.9 stay independent. Sign in again in a module after an administrator changes your role there.

Each module has its own individual roles. Every request checks current access. The V2 identity alone grants no administrator privileges. School accounts can use Contacts, Calendar, Venues, Roster and LORD. Deploy requires an explicit role. Users can inspect all Deploy pages, including drafts, publications, settings, access and history. Only a separate grant allows changes. A listed User can also edit the PAL switch and PAL teachers in the named draft. Power Users can edit and publish plans. Only Admins and listed editors can change PAL. Administrators also manage access. OVERLORD requires membership. Layout and the STARLORD display have public views. The STARLORD board always uses public data, even on a browser with a signed in administrator. Staff with display management access use /v2/starlord/signin to open /v2/starlord/?manage=1.

Set GOOGLE_CLIENT_ID to the school Google web client ID. Include https://gsis.gsps.edu.sg in authorised JavaScript origins. The Worker verifies the Google Identity Services token and a short lived challenge for the requested module. Sign in needs no client secret or Drive permissions. Put /v2/, /deploy/ and /contacts/ on the same V2 Worker and host. Keep workers.dev disabled. Cloudflare Access must not intercept the application routes. The School SQLite Durable Object is separate from V1. To roll back to an Access based version, reinstate its Access application and verify its audience and issuer before restoring the previous Worker. Never remove the School namespace.

Each module seeds ADMIN_EMAILS once with at least two distinct school accounts. The live directory then owns roles. Editing the seed cannot reinstate removed administrators. In Deploy, add a replacement in Audit → Users and confirm they can sign in before removing another administrator. KP_EMAILS is only for loopback tests.

After npm run build, run node tests/google-session.mjs to check the bundled Worker with synthetic Google identity keys and local D1. Run node --test tests/school-signin-browser.test.mjs to check the mobile workspace and deep links. For production verification, open one authorised module, switch to a second module without signing in again, and check that signing out ends both sessions on that browser.

### Calendar roles

Calendar permissions apply only to Calendar. Sign in again after a role change.

* **User** can read the calendar published to teachers and propose events for review.
* **Parent Calendar** (`parent-cal`) can choose which eligible events appear in the parent calendar and edit their parent titles and details. This role cannot change the school event, propose events, publish a year or sync Google calendars.
* **Power User** can create, edit and delete school events in an existing year, manage parent entries and publish or hide a year for teachers.
* **Administrator** also manages years, access, calendar settings and Google sync.

In **Parent publishing**, choose **No** under **Clone to parent** to include an event. Enter the parent title and any details, choose **Apply changes**, then **Save**. To remove an entry from the parent calendar, open **Yes** and set **Audience** to **Staff**. The school event stays in place. Hidden events stay out of publication.

Saving updates the shared draft. A Power User or Administrator must publish the changes before an Administrator can review and sync them to Google. See [Calendar editing](CALENDAR-EDITING.md) for the full workflow.

### Fortnight Split

Each Plan lists every subject in saved order for P1 through P6. Weekly targets come from Subject Load. The fortnight target is twice the weekly load. Enter blank or 0 to 200 whole lesson blocks for Triple, Double and Single. An amber warning compares the weighted sum to the target. The two patterns are alternatives. Switching off preserves the independent fortnight pattern. Remarks allow 4000 characters. Excel identifies a row by Level / Subject, for example P1 EL. Use On or Off in Fortnight and leave the calculated totals blank when filling an empty template.

## Program lists and row deletion

Departments, Committees, CCAs, PLTs, Events and Duties start empty in a new Plan. Each uses fixed Order, editable Name and a final Delete action. Duplicating a Plan copies all six saved lists. Delete is excluded from Excel data. Settings deletions require confirmation and Save changes. Discard restores saved rows. Stale deletions and locked records are rejected.

Only source tables offer Delete. Generated rows on Subject Load, Subject Type, Subject Specifics and Fortnight Split have no Delete action. On Subjects, deleting the source also removes its associated loads, type, specifics and split patterns in this Plan. On Venues it clears the corresponding Plan allocation. The explicit venue refresh can restore missing defaults. Plans and Users retain their own administrator confirmations and restrictions. Audit histories remain immutable.

Settings › HR › Appointments uses the shared source sheet with fixed Order, Formal Role Name, Short Name and Delete. Short names must be unique within the Plan. Formal role names may repeat. New Plans start empty and duplication copies the saved list. Import Excel stages edits for Save changes. Export Excel includes the blank template option.

Settings › HR › Groups uses fixed Order, Formal Group Name, Short Name, Is employment tag?, Notes and Delete. The switch defaults to No. Excel accepts Yes, No or blank (No). Group names and short names are unique within this list. Groups belong to the Plan and grant no account privileges.

Settings › HR › Group Membership is a generated checkbox sheet. Saved appointment IDs identify rows and saved group IDs identify columns. Each Plan stores only checked links. New intersections start unchecked. Renaming either source preserves links. Deleting a source removes only its links. Excel matches appointment short names and group headers. Yes checks a cell and No or blank clears it in a supplied row. Omitted rows are unchanged. This sheet grants no application privileges.

Settings › HR › Offload Factors maps one rule to each selected appointment or group. Groups marked as employment tags appear under Employment. The selector separates matching short names by source. Enter 30 for 30% or import Excel percentages. Weekly caps allow half periods. A referenced appointment or group must be removed from the rules before deletion.

Each matched rule applies once. A substantive appointment takes precedence over an acting appointment for a shared group. For an acting appointment use the acting rate. A blank acting rate defaults to 20% for HOD, zero for SH or Jnr KP, and the regular rate otherwise. Multiply retained percentages together. Two 30% rules retain 49% and give 51% offload. A subject offload applies once when the teacher has periods for that subject. The lowest applicable weekly cap still applies.

Enter a percentage under Teachers to replace the calculated percentage. Custom appears in green. A manual value survives role changes, including a deliberate zero. Clear it to save a blank and use zero until the next appointment or employment edit restores the automatic rate. The plan history records changes. Excel accepts a number, a percentage, Auto, or a blank.

Settings › HR › Exclusions uses one row per teacher in the current Plan. Mark P1 through P6 independently. Import X to exclude and a blank to clear. Match by timetable name. Notes are free text. Status is computed from subject assignments at crossed levels and never imported or saved. Warnings do not block Save. A concurrent change of teacher cannot redirect another planner's draft.

Settings › HR › Teachers generates TTb Names from Basic Name, employment tags, selected specialist suffixes, MK membership and custom modifiers. Basic Names can repeat. TTb Names must be unique within the Plan. Notes accept multiline text up to 4,000 characters and round trip through Excel. The server assigns an internal row key for links and a separate staff ID visible to administrators. Only administrators can delete unlinked teachers. Teachers may have no appointment, one appointment or several. Switch Ag. separately for each acting appointment. In Excel separate choices with semicolons and prefix acting roles with Ag. Leave TTb Name and ID blank for a new teacher.

Deploy and Active are current staff. Only Deploy is eligible for lessons. Form teachers sort by level and class order before unassigned Deploy teachers. Active staff sort by first matching group. Inactive staff sort last by TTb Name. IP assignments use teacherId, level (P1 through P6) and subjectId. Form assignments also set formTeacher and classId. Missing assignments are distinguished from an empty list. When a teacher leaves Deploy, review the proposed removal of IP assignments, safety duties and programme placements before saving. Inactive also removes direct reporting links. Use Inactive to retain the contact and staff identity.

Settings › HR › Span of Control uses the Plan's SL group and all Deploy and Active officers. Assignment View and Tree View share reporting lines and a private draft. A move keeps the officer's team together. A detached supervisor's reports remain editable in Teams awaiting assignment. Inactivation or deletion removes only direct links involving that officer. New School Leaders move to Layer 1. The server checks participant eligibility, cycles and the Plan revision. The client reapplies changed lines over newer saved state and flags edits to the same reporting line.

Deploy › Department, Committees, CCAs, PLTs, Events and Duties use the corresponding saved Program columns. Each role accepts multiple Deploy officers. Drag from either roster section, or select a name and click a cell. Click × to remove a placement. The count is distinct officers per column. Moving to another department requires confirmation. Other grids highlight membership in multiple columns in orange. Excel uses one TTb Name per line. Saving checks the Plan revision, current staff, linked groups and changed role locks. Clear placements before removing their source or changing a teacher out of Deploy.

## Reading workload reports

School Stats counts the weekly load of each offered class and TG, including Form, once per assigned teacher and at least once when unfilled. It adds one period for every scheduled Safety Duty. Actual counts only filled assignments. A TG across levels counts once per teacher. Uncovered is the shortfall from planned periods. PD is excluded from all three values.

Schoolwide demand divides planned periods by eligible Deploy headcount. The 4/5 group counts once. School leaders, SENOs, counsellors, UT, FAJT, CAJT and SRE are excluded from this denominator. A zero denominator leaves the demand unavailable.

In Teacher Ttb Load, select Load status beside TTb Name to sort alphabetically or filter by status. Use TTb Occupancy for numeric sorting. The status column is also available in Excel.

Teacher Ttb Load counts professional development in one numeric PD column. Each distinct PLT or IMP group contributes the plan rate, initially two periods. Subject Specifics controls which periods count as staff development. The original PD subject defaults to Staff Devt. IMP follows PD when a plan has no separate IMP subject. A disabled group still occupies time as ordinary work. Other enabled subject assignments count at their weekly load. Named PD or IMP groups matching an IP record count once. An unnamed class PD entry applies when there is no PLT placement. The fixed benchmark is schoolwide demand multiplied by the retained fraction. Changing a teacher’s assigned periods alone does not change the benchmark. Select a status for the calculation, including matched offloads and caps. At 2,976.5 planned periods and 81 eligible teachers, 30% offload yields a target of 25.72 and an inclusive range of 23 to 29. Apply the lowest weekly cap, round the lower 90% limit down and the upper 110% limit up. Subtract PD once and compare the result against those limits. Form and safety duties count once. A breached cap takes priority. Full offload otherwise shows At load.

Specialist figures require a manual subject selection in Teachers. A matching assignment alone cannot label a teacher. A specialist average divides the matching periods by the number of selected teachers with matching periods, including FAJT. Each teacher counts once per family. Offload does not reduce specialist averages. A family with planned periods and no assigned specialist shows a staffing gap. Hover over report headers for the calculation details.

### Deploy frontend UAT, 29 December 2026

Checks uses the same weekday labels as the safety grid for vacancies and overlaps. A teacher status selection arriving before focus now requests the normal edit lock before changing the draft. Frozen columns reserve scroll space for keyboard and pointer targets. Save and reload remain necessary to confirm persistence.

Local checks passed in Singapore time using the safety label unit test and the browser tests for Teachers, IP scrolling and Safety Duties. No change to workload rules, server code, bindings or stored records. Release separately through the V2 Worker and verify Checks after reload. Roll back by restoring the preceding Worker version.

### CCA responsibilities, 29 December 2026

Deploy › CCAs accepts OIC (Boys), OIC (Girls) and Enrichment alongside the existing roles. General OIC stays available. No old assignments are automatically reclassified. Blank Excel cells clear a role. Omitted role rows preserve existing entries. Reload the page before editing. Other programme grids retain their original roles.

The local deployment grid test and all ten placement browser tests passed, including Excel, reload and preservation of omitted rows. The Worker build passed. The change uses existing Plan placements, validation, locks and audit, with no storage migration or new permissions. Verify the saved CCA rows after reload. Before reverting to an older Worker, retain a current CCA export and avoid editing the affected plans on versions that do not recognise these roles.

### Teacher picker access, 29 December 2026

The Appointment, Employment and Subject modifier lists identify the field and the current timetable name on opening, even after sorting. Done closes the list without changing any selections. Escape remains supported. The narrow viewport Teachers browser test passed locally, including multiple tags, an acting appointment, a manual offload and a save and reload. No server changes. Revert the frontend version if the picker cannot be closed.

### Contacts directory, 30 December 2026

Contacts admins can change active status. A linked override lasts until the next Deploy publication, including republication. Restoring a Deploy teacher restores Deploy. Independent profiles retain their own status. Inactive contacts leave active lookups and messaging. This does not change account permissions or past assignments. Deploy admins can preview matching names and statuses under Settings → HR → Teachers → Refresh. Only saved draft edits persist. Matching uses permanent staff IDs. All signed in school accounts can show inactive staff in the directory. Users and Power Users see only their names, roles and inactive status. Contacts administrators retain full directory details. Show inactive staff starts unchecked. Signatures and personal editing still use the active list. The temporary directory retains its previous layout and order.

The initial order is SL, HOD, Jnr KP, form teachers by level and class (Gc, Gt, P, Rp, Rs, I, D, E), then other primary staff. Unrecognised classes follow known classes within the same level. MK follows primary, with Centre Head, Deputy Centre Head, general MK staff, FAJTs and OSOs. Inactive contacts come last. Ties use TTb Name. Assign the leadership titles in the source to distinguish MK heads from other staff.

No migration or permission grant. Reverting the Contacts change restores the old directory. Verify the administrator toggle, ordinary user response and class order after release.
