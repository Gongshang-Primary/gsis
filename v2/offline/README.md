# Offline Roster

In Roster, choose **Download STAPLER**. Open the saved HTML file in a desktop browser. Both tools work without a connection. Neither sends notifications, publishes results nor synchronises changes.

## Export from aSc

1. Open **gsps.edupage.org**, select **Timetable online** and choose the timetable.
2. Select **Export**, **XLS**, then **Summary timetable of teachers**.
3. Select **Change**. Set these five rows in order. Use Subject, Class, Classroom, Group, then Time.
4. Set **Background Color** to the dash option. Confirm and download the original `.xls` file.

Older four row exports work too. Keep the same order and omit Time. Period numbers control scheduling. A Teachers Summary saved as `.xlsx` also works. If a teacher has two lessons in one period, choose which one to use before importing.

## STAPLER v4.3

This is the default download. Enter the event, a weekday date and the number of periods including period 0. Choose **Start blank plan**. Add teachers and lessons, then set suspensions and cover.

To start with a timetable, choose the Teachers Summary file, then select its week, weekday and date in Plan. Choose **Load day**. STAPLER copies only that day. Changes to the timetable file cannot change your plan.

Use **Save Plan State** or **Save Relief State** to keep that date as JSON. To work on a different date, save first, then choose **New date**. You can reopen older dated STAPLER backups that include a workbook. Save again to keep just the selected day. Use the updated tool to reopen new backups.

**Export Plan Excel** and **Export Relief Excel** each create a new workbook for the selected date. Relief shows cover and absent periods. It excludes reasons for absence. Use JSON to resume editing.

## Roster V2 offline

Choose this option for V2 allocation. The default file is blank. Administrators and officers scheduled for duty on the selected date may include that day's proposal. The copy contains names, assignments, absence periods, relief balances and relevant weekly counts. It excludes attendance notes, contacts, accounts, other dates' plans, archived runs and original staff identifiers.

Choose an unused weekday, select **Import aSc**, open the Teachers Summary and check the timetable week. **Use this day** copies the staff and chosen day's lessons. Check employment, weekly R and available periods in **Staff**. Enter absences in **Absences**. You can also import V2 Excel sheets in order using **Staff**, **Timetable** and **Absences**. Each screen has an **Export Blank** template.

Run **Auto relief**. Select **Assign** to change cover manually. **Fill gaps** keeps all existing assignments. Download each run's text report in **Runs**.

**Export plan Excel** includes the selected date's lessons, suspensions, teachers and classes. In Relief, **Export day to Excel** includes all relief for that date, including unfilled periods. Each workbook covers one date.

Save an HTML copy to keep all dates in the current file, or export a JSON backup and reopen it with **Open JSON**. STAPLER v4.3 uses a separate JSON format. Store populated files securely. Anyone with the file can read it, including any local notes. Later changes to online access cannot revoke a downloaded file.

## Compare baseline

Use **Compare baseline** for a temporary comparison. Classic STAPLER reads a Teachers Summary for the chosen day and week. V2 offline reads a V2 Timetable Excel export or a V2 offline JSON date. Closing the window discards the comparison. No baseline file, path, identifiers or results are saved with the working plan.

The online absence calendar stays in Roster. Offline absence periods only describe local cover needs.

## Build and verify

Run `npm run assets` in v2. The build stores the templates as inert JSON assets. The source file for v4.3 stays intact. The standalone files bundle the aSc readers, Excel tools and allocation logic. Each file restricts execution to the bundled scripts and denies network connections.

Run `node --test tests/*stapler*.test.mjs tests/roster-offline-day.test.mjs` to test downloads, permissions, aSc imports, date isolation, Excel, JSON and reopening saved copies.
