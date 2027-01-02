# GSiS Contacts V2

For each teacher, review Basic Name, Status, appointments and acting duties. The comparison includes role IDs and titles. A role whose ID or title differs from the draft catalogue needs reconciliation in Appointments first. Independent directory role labels are for reference only. An omitted inactive teacher remains inactive when the directory entry reappears. A missing previously linked profile stops the pull.

Set preferred names for new teachers in the pull review. For existing teachers, compare the last reviewed and current preferred names and check any private draft proposal. Removing a teacher excludes the proposal from publication.

In Deploy › Teachers, **Refresh from Contacts** stages selected name and status changes locally. **Pull latest Contacts** compares every linked teacher with the saved draft. Only administrators can save this review. Save or discard local edits first. Match by permanent staff identity, never by display name. Add missing staff separately with **Add from Contacts**.

Review Basic Name, effective Status and Preferred Name. Choose explicitly when the draft and Contacts disagree. Check the list before removing assignments. **Save pull to draft** writes one saved revision with a Singapore time and Contacts revision. A directory or plan change during review blocks the save. **Retry save** repeats the same choices after an interrupted reply. A preview, local edit or partial comparison cannot record a successful pull.

Preferred name choices are private to the administrator review until publication. They stay out of the planning grid, spreadsheet, recovery history and public plan data. Saving a pull leaves existing publications and the current Contacts profile intact.

Deploy checks the current Contacts revision both when you open Publish and when you confirm it. A new empty draft starts at the current directory revision. A duplicate inherits the original comparison, including a stale one. A duplicate does not carry a private preferred name proposal. An old plan without evidence needs an administrator pull. A successful publication establishes the next comparison point. It does not change the time of the last explicit pull.

A profile edit, including a teacher’s own mobile edit, blocks publication until an administrator reviews the latest Contacts and saves the pull. A failed check leaves the live version alone. Retry the check or reopen Teachers. If the source changes during confirmation, review it again. Republish checks its own immutable edition. An administrator can copy an edition with missing or outdated evidence to a separate draft and review it there.

Publication applies the saved timetable names and only the reviewed preferred name changes. It preserves mobile numbers, email addresses, permissions and other profile fields. An existing edition stays unchanged. Retrying a completed publication returns its original receipt and cannot replay an old preference over a later teacher edit.

Open [Contacts](https://gsis.gsps.edu.sg/contacts/) for published V2 staff or [Contacts v0.9](https://contacts.gsps.edu.sg/) for current staff. The existing /temp/ bookmark also works. Each page shows its data source in the top bar.

## Getting started

1. A Deploy administrator publishes a Plan. Contacts shows its Deploy and Active staff. Unpublished edits and Inactive staff stay out.
2. A Contacts administrator opens **Edit Info** and fills in GSPS email for each person. Use the full address. To work in Excel, export all rows, keep TTb Name intact, import, review and save. Blank imported fields clear values. Use an exact, unique published TTb Name. Never infer an email address from a name.
3. In V2, use **DIY edit** to set Preferred Name and Mobile No. Saving takes effect immediately. Enter a unique eight digit mobile number starting with 8 or 9, or leave it blank. Ask a Contacts administrator to correct a school email or statutory name. The separate Classic viewer continues to use its original fields.
4. In Directory, tap a name for details and call options. The plus button creates a contact file. On phones, open Tools to select columns, copy a column, use Excel or change display density.
5. Select Refresh to pick up a newly published Plan. Profiles follow the staff ID across Plan duplication and renames. A newly created teacher has a fresh ID and needs a new link. Email, contact details and Contacts roles do not change the Plan.

## Personal details and signature

Use a school account linked to exactly one active profile. A successful save records the staff identity and time. If you lose the reply, retry the same save. A changed account link requires a fresh check. A conflicting mobile number stops the entire save and protects the other person's details.

Open **My signature** after saving. V2 uses the preferred name when set, otherwise the existing statutory name. Preview and Download PNG both check the latest authorised profile. If access changes, refresh Contacts. The school template and designation stay in place. Use the Outlook or Gmail guide to install the new image. Downloading it leaves your email settings unchanged.

## Mobile changes and pending notices

Roster and Venues check the current staff identity, school account, mobile and notice rules when they dispatch. A queued automatic notice follows a changed number only for the same uniquely linked school account. Removing a number, changing the account, losing eligibility or sharing a number stops the affected send. A manually selected number or retry requires fresh review after a change. Previous provider results keep the original masked number. Changing a number does not replay earlier notices.

## Combine directory filters

To find who teaches Social Studies to 4Rp, choose **+ Add filter → SS → 4Rp**. Tick **3P** as well for either class. Use **Match ALL** to find teachers who teach SS to both. You can also type **4Rp SS** or **3P SS** in Search contacts.

Use the exact class code from the published plan. **4Rp SS** and **SS 4Rp** give the same result. Keep spaces in a subject code such as **CCE EL**. Search **4Rp CCE EL** or **CCE EL 4Rp** for that subject. **CCE** and **EL** have their own columns.

When a class code is missing, V2 shows published classes for that level. **0 contacts** means the class exists but no matching teacher appears in that list. Clear other filters and check the published subject assignment. Unpublished changes stay out of Contacts.

On a phone, open **Tools → Columns**. On a computer, open **Columns**. Tick **SS** or any other published subject and choose **Apply**. Each subject column shows the teacher's classes for that subject. Use its heading to filter individual classes, even when a cell lists several. A published teaching group contributes only its covered classes. **FT** remains the form teacher assignment. **Subjects** remains the combined list.

Choose **+ Add filter**, select a field and tick values. Repeat for each field. Contacts must match every field. Within a field, **Match ANY** accepts one or more selected values and **Match ALL** requires every selected value. For example, select P1 under Levels and EL and Science under Subjects with **Match ALL** to find teachers who teach both at P1. If both fields use **Match ALL**, each subject must be taught at every selected level.

Under **FT**, choose a class such as **1Gc** to find its form teachers. Use **All P1** for the whole level. Choosing a specific class replaces the whole level selection and vice versa. Other levels stay selected. Use **Match ANY** to see form teachers from several classes. Only classes with form teachers in the directory appear.

**Show contacts** displays the current count including search and sheet filters. Select it to apply. Tap a pill to change its choices or use × to remove it. **Close** discards pending choices. **Reset choices** clears the panel. **Clear filters** in the directory also clears search and sheet filters.

## Access and storage

Google verifies the hosted domain, email, nonce and audience. A separate login cookie and session namespace give every verified school account directory access. Contacts uses its own module membership list with two initial administrators and a minimum of two. Power users can read Edit Info. Administrators can edit profiles, manage Users and select signature subjects.

The existing School object reads only the latest publication for the directory. Its projection omits staff IDs, private notes, draft Plans, audit and workload data. The contact_profiles, contact_receipts and contact_signature tables hold personal fields, save references and signature subject choices. Writes use the verified account and compare expected values in a transaction. Sensitive filters stay in memory. No automatic migration or sync from the old directory takes place.

## Edit Contacts v0.9

On the original host, choose **DIY edit** to update your own statutory name and mobile number. Use **Save to v0.9**. Administrators can open **Edit Info**, search by TTb Name, edit cells or add a row and select **Save changes**. TTb Name and EO Appt Level are calculated by the existing service. For Excel, start with Export All and match existing rows by unchanged, unique TTb Name. Blank editable cells clear the saved value. Changes are staged until Save changes. SMC members retain view access. Pending recovery blocks edits.

The sheet sends the original staff ID, field, expected value and replacement for each edit. Additions use a stable ID. A save can include up to 300 cells, with each addition counting as 17. Retry save retains the same request while its outcome is uncertain. A confirmed save triggers a fresh load. Classic Contacts at /temp/classic retains the original user management, recalculation and recovery tools. This site uses the existing session and v0.9 API only.

## Verification and operations

The directory draws only the columns selected for display. Hiding a filtered subject keeps its filter active. Check the filter pills above the table. Typing in Search contacts changes matching rows and copy availability without rebuilding the headings or measuring column widths. Use Compact to measure the columns again.

Run `node scripts/benchmark-directory.mjs` after building the assets. Pass the path to an earlier V2 public directory to compare two local builds. Set `CHROMIUM` for a system browser or use Playwright Chromium. The synthetic workload checks 158 staff, 37 labels and 11 inputs per run. The three timing pairs give median and p95 in milliseconds through the input handler, through layout and to the next animation frame. The frame measurement does not prove physical display latency.

Run from v2 with Node 24, dependencies installed and TZ set to Asia/Singapore.

```sh
npm run build
node contacts-temp/build.mjs
node --test server/*.test.mjs
node tests/google-session.mjs
npm test -- tests/contacts*.spec.js tests/users.spec.js
npx wrangler dev --local --config contacts-temp/wrangler.jsonc --port 8800
```

Use synthetic identities and fixtures for browser checks. Local Wrangler serves /contacts/ alongside /deploy/. The v0.9 static build requires the existing same origin /api service, mocked in browser tests. The fonts, image template and illustrated setup steps are copies of the school's signature assets. Keep contacts-OFL.txt with the fonts.

The published V2 site uses gsis.gsps.edu.sg/contacts and gsis.gsps.edu.sg/contacts/* on gsis-v2-deploy. The V1 redirect excludes both paths. Neither route changes during the v0.9 rollout.

Route exactly contacts.gsps.edu.sg/ plus the existing /temp and /temp/* paths to gsis-v2-contacts-temp. Leave /api/* and all original static paths with Pages. The old homepage is reconstructed from the identical original template stamped with the deployed Pages version 0.9.9o. Compare it with the original when the Pages version changes. To revert the homepage, remove only the exact root route. If the asset changes must also be reverted, restore the previous viewer Worker version 70e6b53d after removing that route. Confirm no newer updates first. No database or API rollback is required.

## Directory rollout for v0.9

Codex owns the V2 viewer work on codex/v2-deploy-plans-classes from 5c756573. The owner requested the main v0.9 viewport and working edits. Scope is limited to the static Contacts viewer, a root route and tests. Keep the original Pages deployment, authenticated APIs, Apps Script, Google data and published V2 service intact. Check role restrictions, receipt handling, edits, the old admin tools, the mobile layout and sign in before release.

Released 04d8232a on the v0.9 viewer as Worker version 33797ed0. The exact root route now serves the same assets as /temp/. All 17 Contacts browser tests passed with synthetic staff, including a failed save retry, conflicting edits, role restrictions, account switching, an Excel import and DIY. The live root and classic HTML and changed assets matched the build. Anonymous requests to session, data and DIY returned 401. Live Google sign in and a real staff save were not tested.
