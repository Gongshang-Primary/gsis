# GSiS Deploy V2

This slice covers Plans, Classes, Venues, PAL, Subjects, Subject Load, Subject Type, Subject Specifics, Fortnight Split, Users and Plan history. Other menu destinations are reserved. Each plan owns its data. Copies include saved state only. A publication is a stored V2 snapshot. It does not update V1 Contacts. New Plans start with an independent copy of the school venue register. PAL starts off. Only an Administrator may change it.

## Excel templates

Each sheet toolbar has separate Import Excel and Export Excel buttons. Export Excel offers Export All, Export Visible and Export Blank. Import Excel opens the workbook picker and preview. Export Blank creates a single worksheet with all headers, including collapsed columns, and no data. Export All includes data. Export Visible respects the current view. Fill in the template outside Deploy, import it on the intended page, review the highlights, then apply and save. Omitted rows remain untouched. Blank editable fields in supplied rows clear values where permitted.

Use fixed Order for Classes, Subjects and Subject Type. Use Level for Subject Load and unit number for Venues. New ordered rows must continue the sequence. Plans accepts notes for existing plans with Save note per row. Users accepts new accounts for one role per batch with administrator confirmation. Plan history and access history support local workbook comparisons that never write audit records. Layout is a spatial report, not a sheet editor.

## Subjects

Each Plan owns the ordered subject rows. New Plans and drafts without a subject list start with the 30 suggestions in server/subjects.mjs. Editing the long or short name preserves the row ID. Use the ID for links and the saved row order for display. Sorting and filtering affect only the current user’s view. Duplicate copies the saved list independently.

### Subject Type

Power Users and Administrators can set Class only, TG only or Both for each subject. Unconfigured subjects default to Class only. All three buttons share one lock and one saved mode. Order and names follow Subjects. Excel import requires the original Order and names plus a single Yes per row. Use permitsSubject for the corresponding class or teaching group eligibility check when adding assignment flows.

### Subject Specifics

Each subject has independent Specialist, Append to name and Offload switches, initially off. Use a plain suffix such as MTL. The UI supplies parentheses. Offload uses a percentage from 0 through 100 or a nonnegative weekly TTB cap in whole or half periods. In Excel enter Yes or No for Specialist, a suffix or blank, and a percentage or a value such as 15.5 periods. Clearing a setting removes it on Save. These settings belong to the Plan and follow subject ID through renames.

### Subject Load

The six rows P1 to P6 start blank. Columns follow saved Subjects in fixed order and use each subject ID for edits and locks. A new subject starts blank at every level. Renaming a subject keeps its values. Enter zero, whole periods, half periods or n/a. Clear the cell to return to blank. Duplicate copies the saved loads independently. Excel import checks the selected Plan’s headers and supplied levels before staging changes.

## Venues and PAL

The [school register](https://docs.google.com/spreadsheets/d/1rea9YQxeEHqCORQz-lzaS8puIr6Dt24fsu6CkyyeHwc/edit?gid=0) is a snapshot of Venues!A2:H144 in server/venue-seed.json. It has 143 unique unit numbers. Keep seed row IDs stable when updating this snapshot. The seed is independent of the signed in planner’s Google Drive access. Refresh adds missing defaults to the selected Plan, preserving edits. Existing Plans without an initialised register receive their default rows when read. Their next explicit mutation saves the snapshot. Published snapshots remain unchanged.

Layout uses the original campus SVG and workbook geometry in layout-update/public. Historical classroom assignments, example dates, group labels in the TL room and legacy conditional formatting are excluded. The drawing has 130 registered boundaries. The screen lists the other 13 units separately. Neither Layout PDF nor Layout Excel includes this register. The 3D viewer uses local assets and no Plan data. Modelled routes need physical confirmation before wayfinding use.

The IP editor projects saved assignments into plan.ip.venues keyed by venue row ID, with form, groups and pupil level. The room floor is a different field. Apply requirePalAdmin to all changes to PAL assignments, including imports, and use palTeachers for each class. The switch only adds that class’s P1 or P2 form teachers, preserving manual assignments. An IP save stores independent class and teaching group rows. Venue grouping is display only. Edit venues separates the saved group. A repeated form teacher blocks Save across all class rows.

## Local checks

Use Node 24 and Chromium. Set CHROMIUM if the browser is outside /usr/bin/chromium. Run npm ci, npm test, node --test server/*.test.mjs and npm run build sequentially with TZ=Asia/Singapore. The build is a dry run. Use npm run dev on loopback only. Never forward the local test server or configure LOCAL_EMAIL in production.

## Production sign in

Use the school Google web client ID as GOOGLE_CLIENT_ID. Its authorised JavaScript origins must include https://gsis.gsps.edu.sg. The Google Identity Services button returns a signed ID token for verification by the Worker. No client secret or Google Drive permissions are required. Each module seeds ADMIN_EMAILS once with at least two distinct school accounts. The live directory then owns roles. Editing the seed cannot reinstate removed administrators. An existing administrator can add a replacement in Audit → Users before removing another. Confirm the replacement can sign in. Only Administrators and Power users can enter Deploy. The User role is recorded without granting Deploy entry. Roles and access history belong to the module and are independent of plan copies and Contacts. KP_EMAILS is only for loopback testing. Sessions last eight hours. Sign out revokes the current session and closes its live connections.

Keep gsis-v2-deploy on /deploy and /deploy/* with workers.dev disabled. Cloudflare Access must not intercept these paths. The School SQLite Durable Object is separate from V1. To roll back to an Access based version, reinstate its Access application and verify its audience and issuer before restoring the previous Worker. Never remove the School namespace.

After npm run build, run node tests/google-session.mjs to verify login and revocation against the bundled Worker with synthetic identity keys. For production verification check the Google button, an authorised login, a saved plan reload and sign out.

### Fortnight Split

Each Plan lists every subject in saved order for P1 through P6. Weekly targets come from Subject Load. The fortnight target is twice the weekly load. Enter blank or 0 to 200 whole lesson blocks for Triple, Double and Single. An amber warning compares the weighted sum to the target. The two patterns are alternatives. Switching off preserves the independent fortnight pattern. Remarks allow 4000 characters. Excel identifies a row by Level / Subject, for example P1 EL. Use On or Off in Fortnight and leave the calculated totals blank when filling an empty template.

## Program lists and row deletion

Departments, Committees, CCAs, PLTs, Events and Duties start empty in a new Plan. Each uses fixed Order, editable Name and a final Delete action. Duplicating a Plan copies all six saved lists. Delete is excluded from Excel data. Settings deletions require confirmation and Save changes. Discard restores saved rows. Stale deletions and locked records are rejected.

Only source tables offer Delete. Generated rows on Subject Load, Subject Type, Subject Specifics and Fortnight Split have no Delete action. On Subjects, deleting the source also removes its associated loads, type, specifics and split patterns in this Plan. On Venues it clears the corresponding Plan allocation. The explicit venue refresh can restore missing defaults. Plans and Users retain their own administrator confirmations and restrictions. Audit histories remain immutable.

Settings › HR › Appointments uses the shared source sheet with fixed Order, Formal Role Name, Short Name and Delete. Short names must be unique within the Plan. Formal role names may repeat. New Plans start empty and duplication copies the saved list. Import Excel stages edits for Save changes. Export Excel includes the blank template option.

Settings › HR › Groups uses fixed Order, Formal Group Name, Short Name, Is employment tag?, Notes and Delete. The switch defaults to No. Excel accepts Yes, No or blank (No). Group names and short names are unique within this list. Groups belong to the Plan and grant no account privileges.

Settings › HR › Group Membership is a generated checkbox sheet. Saved appointment IDs identify rows and saved group IDs identify columns. Each Plan stores only checked links. New intersections start unchecked. Renaming either source preserves links. Deleting a source removes only its links. Excel matches appointment short names and group headers. Yes checks a cell and No or blank clears it in a supplied row. Omitted rows are unchanged. This sheet grants no application privileges.

Settings › HR › Offload Factors maps one rule to each selected appointment or group. Groups marked as employment tags appear under Employment. The selector separates matching short names by source. Enter 30 for 30% or import Excel percentages. Weekly caps allow half periods. A referenced appointment or group must be removed from the rules before deletion.

The calculation helper adds matching percentages once per rule, including memberships from appointments. The lowest stated weekly cap applies. Acting alone uses the acting rate, falling back to the regular rate if blank. Direct or substantive matches use the regular rate. An explicit teacher override takes priority. The individual teacher override control remains pending.

Settings › HR › Exclusions uses one row per teacher in the current Plan. Mark P1 through P6 independently. Import X to exclude and a blank to clear. Match by timetable name. Notes are free text. Status is computed from subject assignments at crossed levels and never imported or saved. Warnings do not block Save. A concurrent change of teacher cannot redirect another planner's draft.

Settings › HR › Teachers generates TTb Names from Basic Name, employment tags, selected specialist suffixes, MK membership and custom modifiers. Basic Names can repeat. TTb Names must be unique within the Plan. Notes accept multiline text up to 4,000 characters and round trip through Excel. The server assigns an internal row key for links and a separate staff ID visible to administrators. Only administrators can delete unlinked teachers.

Deploy and Active are current staff. Only Deploy is eligible for lessons. Form teachers sort by level and class order before unassigned Deploy teachers. Active staff sort by first matching group. Inactive staff sort last by TTb Name. IP assignments use teacherId, level (P1 through P6) and subjectId. Form assignments also set formTeacher and classId. Missing assignments are distinguished from an empty list.

Settings › HR › Span of Control uses the Plan's SL group and all Deploy and Active officers. Assignment View and Tree View share reporting lines and a private draft. A move keeps the officer's team together. A detached supervisor's reports remain editable in Teams awaiting assignment. Inactivation or deletion removes only direct links involving that officer. New School Leaders move to Layer 1. The server checks participant eligibility, cycles and the Plan revision. The client reapplies changed lines over newer saved state and flags edits to the same reporting line.

Deploy › Department, Committees, CCAs, PLTs, Events and Duties use the corresponding saved Program columns. Each role accepts multiple Deploy officers. Drag from either roster section, or select a name and click a cell. Click × to remove a placement. The count is distinct officers per column. Moving to another department requires confirmation. Other grids highlight membership in multiple columns in orange. Excel uses one TTb Name per line. Saving checks the Plan revision, current staff, linked groups and changed role locks. Clear placements before removing their source or changing a teacher out of Deploy.
