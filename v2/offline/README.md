# Offline Roster

In Roster, open Relief and choose **Download STAPLER**. Open the downloaded HTML file in a desktop browser. Both tools work without a connection. Neither sends notifications, publishes results or synchronises changes.

## STAPLER v4.3

This is the default download. It preserves the supplied planner. Open a teacher timetable workbook or an existing STAPLER JSON file. Choose the affected date and plan timetable changes, suspensions and cover. Save the plan or relief state as JSON to resume work. Export the timetable as Excel for distribution.

## Roster V2 offline

Choose this option for the V2 allocation engine. The default file is blank. Administrators and officers scheduled for duty on the selected date may include that day's proposal. The copy contains names, assignments, absence periods and relief balances. The download excludes attendance notes, contacts, accounts, other dates, archived runs and original staff identifiers. Store populated files securely.

Use Staff, Timetable and Absences to import V2 Excel sheets in that order. Export Blank gives the current template on each sheet. Check weekly R and available periods before running Auto relief. Select Assign to change cover manually. Fill gaps keeps all existing assignments. Download each run's text report in Runs.

Save an HTML copy to keep all changes, or export a JSON backup and reopen it with Open JSON. These backups are for Roster V2 offline. STAPLER v4.3 uses its own workbook and JSON formats. Anyone with the populated file can read it. An offline copy cannot enforce changes to online access after download.

## Build and verify

Run `npm run assets` in v2. The build stores the templates as inert JSON assets. Only the downloaded files run the scripts. Each file restricts execution to the bundled scripts and denies network connections. The standalone v4.3 source is kept intact. The V2 bundle reuses the calendar workflow, allocation engine and Excel tools.

Run `node --test tests/suite-stapler.test.mjs` to test the downloads, permissions, Excel and JSON, manual assignment protections, offline runs and reopening saved copies.
