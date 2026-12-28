# GSiS Contacts V2

Open [Contacts](https://gsis.gsps.edu.sg/contacts/) for published V2 staff or [Temp](https://contacts.gsps.edu.sg/temp/) for the current v0.9 directory. The original Contacts home page and its API stay in service. Each page shows its data source in the top bar.

## Getting started

1. A Deploy administrator publishes a Plan. Contacts shows its Deploy and Active staff. Unpublished edits and Inactive staff stay out.
2. A Contacts administrator opens **Edit Info** and fills in GSPS email for each person. Use the full address. To work in Excel, export all rows, keep TTb Name intact, import, review and save. Blank imported fields clear values. Use an exact, unique published TTb Name. Never infer an email address from a name.
3. Staff sign in with their school account. Use **DIY edit** to set Statutory Name and Mobile No. Both DIY editing and **My signature** require exactly one linked profile. Supply a statutory name before downloading the PNG. Open the Outlook or Gmail guide below it.
4. In Directory, tap a name for details and call options. The plus button creates a contact file. On phones, open Tools to select columns, copy a column, use Excel or change display density.
5. Select Refresh to pick up a newly published Plan. Profiles follow the staff ID across Plan duplication and renames. A newly created teacher has a fresh ID and needs a new link. Email, contact details and Contacts roles do not change the Plan.

## Combine directory filters

Choose **+ Add filter**, select a field and tick values. Repeat for each field. Contacts must match every field. Within a field, **Match ANY** accepts one or more selected values and **Match ALL** requires every selected value. For example, select P1 under Levels and EL and Science under Subjects with **Match ALL** to find teachers who teach both at P1. If both fields use **Match ALL**, each subject must be taught at every selected level.

Under **FT**, choose a class such as **1Gc** to find its form teachers. Use **All P1** for the whole level. Choosing a specific class replaces the whole level selection and vice versa. Other levels stay selected. Use **Match ANY** to see form teachers from several classes. Only classes with form teachers in the directory appear.

**Show contacts** displays the current count including search and sheet filters. Select it to apply. Tap a pill to change its choices or use × to remove it. **Close** discards pending choices. **Reset choices** clears the panel. **Clear filters** in the directory also clears search and sheet filters.

## Access and storage

Google verifies the hosted domain, email, nonce and audience. A separate login cookie and session namespace give every verified school account directory access. Contacts uses its own module membership list with two initial administrators and a minimum of two. Power users can read Edit Info. Administrators can edit profiles, manage Users and select signature subjects.

The existing School object reads only the latest publication for the directory. Its projection omits staff IDs, private notes, draft Plans, audit and workload data. The contact_profiles, contact_receipts and contact_signature tables hold personal fields, save references and signature subject choices. Writes use the verified account and compare expected values in a transaction. Sensitive filters stay in memory. No automatic migration or sync from the old directory takes place.

The temporary viewer uses the original host session, directory, teaching assignments, access list and personal edit API. **Save to v0.9** writes through that API. Administrative source sheets are read only there and link back to the source for management. School signature settings use the existing admin API. This viewer has no Deploy binding or API of its own. Removing its two routes leaves the original site intact.

## Verification and operations

Run from v2 with Node 24, dependencies installed and TZ set to Asia/Singapore.

```sh
npm run build
node contacts-temp/build.mjs
node --test server/*.test.mjs
node tests/google-session.mjs
npm test -- tests/contacts-directory.spec.js tests/contacts.spec.js tests/users.spec.js
npx wrangler dev --local --config contacts-temp/wrangler.jsonc --port 8800
```

Use synthetic identities and fixtures for browser checks. Local Wrangler serves /contacts/ alongside /deploy/. The temporary static build requires the existing same origin /api service, mocked in browser tests. The fonts, image template and illustrated setup steps are copies of the school's signature assets. Keep contacts-OFL.txt with the fonts.

Route gsis.gsps.edu.sg/contacts and gsis.gsps.edu.sg/contacts/* to gsis-v2-deploy. Route contacts.gsps.edu.sg/temp and contacts.gsps.edu.sg/temp/* only to gsis-v2-contacts-temp. The latter uses contacts-temp/wrangler.jsonc and a static asset binding. The zone rule named “GSiS V1 product links to gsis-v1” excludes /contacts and /contacts/* so those requests reach V2. For rollback restore just those two paths to the redirect and remove the two Contacts route pairs. Leave all other products in place. If reverting the shared Worker, verify the current version and restore the preceding deployment including assets, leaving stored records and the school object intact.
