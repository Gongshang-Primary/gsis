// Plain text only. Screenshots and their captions are associated by module and chapter ID.
const chapter = (id, title, role, path, intro, steps, tips = []) =>
  ({ id, title, role, path, intro, steps, tips });
const staff = 'School staff';
const manager = 'Admin or Power User';
const duty = 'Admin or duty officer';
const admin = 'Admin';

const home = {
  id: 'home',
  title: 'Workspace',
  summary: 'Sign in, choose a module and manage access.',
  chapters: [
    chapter('sign-in', 'Sign in with your school account', staff, 'GSiS › School sign in',
      'Use one school session across the V2 modules. Each module checks your access separately.', [
        'Open gsis.gsps.edu.sg. Select School sign in and choose your @gsps.edu.sg account.',
        'Check the email shown on the workspace before you open a module. If you see another account, sign out first.',
        'Select the module you need. It opens in a new tab. Check the plan, year or date on that screen before making changes.',
        'Save open work before you leave a shared device. Choose Sign out of V2 to end the session across the browser.'
      ], ['The school session lasts up to eight hours. If sign in has expired, sign in again and check whether your last change was saved.']),
    chapter('workspace', 'Choose the right module', staff, 'GSiS › Workspace',
      'Start with the task. A room, an event and the equipment for it can require separate actions.', [
        'To return home, select GSiS at the top of the page. In LORD and OVERLORD, select the school logo. The public STARLORD display has no home link. In this guide, select Manual to return to the list of modules.',
        'Open Contacts for a staff record. Use Deploy for form teachers, teaching assignments, duties and the published plan.',
        'Open Roster to report an absence, arrange relief or plan a suspended timetable. Check that you are in V2 before following the Roster chapters.',
        'Enter an event in Calendar. Reserve its room separately in Venues. Open Layout for a campus map or walking route.',
        'Book, collect and return devices in LORD. Use STARLORD for the public display and OVERLORD for stock, evidence and issues.'
      ], ['Layout and the STARLORD display have public views. Keep private staff or pupil details out of public labels.']),
    chapter('module-roles', 'Give or change access', admin, 'Module › Users',
      'Grant the least access needed for the task. A role in one module does not give that role in another.', [
        'Open Users in the intended module. In Deploy, open Menu › Audit › Users. Check the current role and the Admin count.',
        'Choose Add users. Enter school email addresses separated by semicolons. Everyone entered together receives the same role.',
        'Select a role, check the addresses and confirm. For an existing account, choose Change role instead.',
        'To remove an explicit role, select Delete on the correct account and review the confirmation. Check Access history and ask the user to sign in again.'
      ], [
        'Keep at least two Admins. Add and verify a replacement before removing an existing Admin.',
        'Contacts, Calendar, Venues, Roster and LORD give school accounts standard access. Removing an assigned role there leaves that basic access. Deploy and OVERLORD require explicit membership.',
        'A Venues Power User needs a separate Room owners assignment before they can approve requests for that room.',
        'A Roster duty assignment and a Deploy PAL editor entry apply only to their specified dates or plans. Check these separately.'
      ]),
    chapter('module-import', 'Add a batch of users', admin, 'Module › Users › Import Excel',
      'Use one workbook per role. Check the account list before confirming any additions.', [
        'Download the blank Excel template. Keep the headers. Leave User blank and fill in Email and Role for each new account.',
        'Use one school email per row and the same role throughout the workbook. Remove duplicate addresses.',
        'Select Import Excel and choose the workbook. Check Review additions, then confirm Add users.',
        'Compare the new entries with your list. Use Change role to correct an existing account.'
      ], ['If another Admin has edited the list, refresh and check the new state before retrying.']),
    chapter('table-tools', 'Scroll, filter and export a table', staff, 'Tables › Columns and Excel',
      'A screen may show only part of a record set. Check the filters and date before handing a file to someone else.', [
        'If the table is wider than your screen, drag the scrollbar above the headings. You can move across the columns without leaving your row. The bottom scrollbar works too.',
        'With a keyboard, press Tab until the top scrollbar has focus. Use the left and right arrows to move across, or Home and End to jump to either side.',
        'Open a column header to filter its values. Use Columns to choose the fields you need. Use Compact or Fit where available to reduce the space between rows.',
        'In a searchable staff field, type part of the name. Check the full matching entry before choosing it.',
        'Choose Export Excel. Where offered, Export Visible uses the current view and Export All includes the full table. Export Blank gives you the structure for an import.',
        'Open the downloaded file and verify its scope. For the complete daily relief or STAPLER plan use Export day to Excel.'
      ], ['Keep downloaded files in approved school storage. Hiding an online record cannot recall a file already downloaded.'])
  ]
};

const calendar = {
  id: 'calendar',
  title: 'Calendar',
  summary: 'Plan the school year, prepare parent information, publish and sync through Helper.',
  chapters: [
    chapter('calendar-views', 'Find a date or print the week', staff, 'Calendar › Menu › Weekly view',
      'Teachers see visible publications. Editors can work on a draft and use Published to compare it with the last release.', [
        'Select Open Calendar menu at the top left. Choose a view such as Weekly view or Events. Your role determines which views appear. To leave the menu without switching views, choose Close menu or press Escape.',
        'Check Calendar year. In Weekly view, set Week containing or use the week arrows. If a week crosses New Year, the arrows show the December and January dates separately. Select Today to return to the current date in Singapore. On a phone, swipe across Weekly view to see other days beside the pinned column.',
        'In Events and Weekly view, an orange PG marks an event cloned to Parent Calendar. Staff only events and events hidden from publication have no PG. Check Parent view for the title and details that families will see.',
        'In Events or Weekly view, use Find date or event. Enter a date such as 20/03, a month and year, or a full date. You can also enter part of an event name or a tag such as [HBL]. Upper and lower case both work.',
        'Events shows matching dates. Weekly view shows the whole week for each match. Both views bring the first matching event into view. Keep typing to narrow the results. Select Clear to see the other dates again.',
        'In Weekly view, keep your search to print only matching weeks. Select Clear to include the full year. Choose Print / Save PDF, check the dates in the preview and select the pages you need.',
        'For a table, open Events and choose List. A standard school account can suggest a missing event through My submissions. Stats, Parent publishing and Google calendars require additional permissions.'
      ], ['If a teacher cannot find a year, check whether it is visible to teachers. A saved draft alone is private to editors.']),
    chapter('calendar-year', 'Set up a planning year', admin, 'Calendar › Menu › Year setup',
      'Create a separate year before adding terms, categories or recurring events.', [
        'Choose New year, enter the year and select Create year. Confirm you are looking at the intended year.',
        'For an empty year with an existing planning file, choose Import planning year. Paste the Calendar JSON. Include approved parent content only if it has been checked. Preview the event, term, hidden and parent counts before Apply to draft.',
        'Use Add term to set each term and its dates. Select First week is week zero only when that matches the school calendar.',
        'Open Category schedule and choose a category. Switch on Use fixed weekdays and periods. Select the allowed days and the first and last period for each day. Choose Apply schedule, then Save.',
        'For an all day entry, choose All day for both periods. Clear Use fixed weekdays and periods to allow any start day. Existing events keep their dates and times.',
        'Check the starting schedule against the timetable. Assembly uses Monday P1 to P2, 07:30 to 08:30. FTT uses Wednesday P1, 07:30 to 08:00. CCE / FTGP uses Friday P1 to P2, 07:30 to 08:30.',
        'Review Edit categories and Split shifts. Enter two distinct shift names and complete time pairs where needed. Apply changes and Save.'
      ], ['The planning import is for an empty year. To add rows to an existing year, use the Events list.']),
    chapter('events', 'Add, edit or hide an event', manager, 'Calendar › Menu › Events',
      'Use a hidden event for a date that is still tentative. Hidden events stay out of the next publication.', [
        'Select an available cell where the date and category meet. Striped cells are unavailable. You can also choose Add event and select the date and category yourself.',
        'Check Date and Until. Both show the selected date for a single day. For an event that spans several days, set Until to the last day. Check From and To below them. A scheduled category fills in both times.',
        'Choose Tag if available. Event name shows your choice in brackets. Type the name without repeating the tag. Choose Repeat for a recurring event.',
        'Check Category. If rooms are available, open the arrow beside Venue. Type part of a room name or unit number. Tick each room you need and select Done. Use Add custom for an unlisted location or type directly in Venue. Separate locations with a semicolon.',
        'Use Notes for the staff Google Calendar description. Anyone who can add or edit this event can enter the text. Keep private information out of Notes. Excel does not import or export this field.',
        'Select Staff or Staff and parents. If parents will see it, supply a Parent title and check the wording in Parent details.',
        'Check “Keep hidden from general staff? Usually used for tentative planning.” For new events the box starts ticked until the first publication of that year. After that it starts clear. Editing an existing event keeps its saved choice.',
        'Clear the box to include the event in the next publication. Tick it to keep the event with editors.',
        'Select Apply changes. Check the date in the grid, then select Save to share the draft with other editors.',
        'In Edit event, check Created by and Last edited by for the saved entry. Not recorded means the identity is missing from the saved history.',
        'To amend or remove an event, open it or use Edit or Delete in List. Check whether the change applies to one occurrence or a series before saving.'
      ], ['Entering a venue here does not reserve it. Complete the booking in Venues.', 'Hiding a previously published event requires a new publication to change the staff view. Review any existing Google entry separately.']),
    chapter('calendar-series', 'Repeat, move or copy an event', manager, 'Calendar › Menu › Events › Edit event',
      'Use a series for repeated dates. Copy an event if the new item should change independently.', [
        'Select Daily, Weekly or Custom weekdays. Set the interval and the count or final date. Keep all dates in the selected year.',
        'Review the occurrence dates before applying. Choose This occurrence to change one date. Choose Entire series only when the other dates should change too. Check each removal date. The preview uses the actual dates of moved events.',
        'In Events, click an event to edit it. Drag it with the mouse to move it. Hold Ctrl or Option while dragging to copy it. PG is a label and does not move the event.',
        'In Weekly view, drag with a mouse. On a touch screen, hold the event for half a second, then drag it to the new date. With a keyboard, focus the event and press Alt+M. In either dialog, choose Move or Copy and check the date before you select Apply.',
        'Check the target date, category and any shift in the draft. Select Save to share the changes with other editors.'
      ], ['Moving one occurrence keeps its series link. A copy is independent. Review any dates that will disappear before updating an entire series.']),
    chapter('calendar-excel', 'Import event rows from Excel', manager, 'Calendar › Menu › Events › List',
      'To rename or move existing events, use Export All. Keep the hidden _PlanRowId column unchanged.', [
        'Open the correct year and choose List, then Export Excel. Export All includes private planning notes from earlier versions. Use Export Visible to omit those notes. Check the file before sharing.',
        'For an import, keep the original workbook headers. The current Notes field for Google Calendar stays in the event editor.',
        'Use the selected year for both dates. Enter dates as year, month and day in the template format. Enter 24 hour times as text. Match the category and any configured shift labels.',
        'Check flagged rows before applying the workbook. Correct dates, start and end times, category and parent title. A year can hold up to 5,000 events.',
        'Select Import Excel and check the preview. Rows without IDs match by date, start time and title. Remove exact duplicates of new events. If two rows match one event, keep one row and try again.',
        'Choose Apply events. Matched events keep their visibility. Unmatched rows become hidden drafts. Review each one before clearing the hidden setting. Its venue stays private to staff even after you unhide it.',
        'Select Save. Reopen the list and compare the amended records with the source.'
      ], ['Omitted events stay in place. An unknown row ID creates a hidden draft.']),
    chapter('calendar-proposals', 'Submit or decide an event proposal', 'User, Power User or Admin', 'Calendar › Menu › My submissions or Submissions',
      'A proposal lets a teacher suggest an event without editing the school calendar.', [
        'Open Events and select an available date and category cell, or choose Propose event. You can also start in My submissions.',
        'Check Date, Until, From and To. Select a tag if available, enter the event name and choose Repeat if needed. Check the category, shift and audience. Use the arrow beside Venue to search for rooms and tick each venue you need. Select Add custom for an unlisted location or type directly in Venue. Review any parent details and visibility choice.',
        'Enter only information suitable for staff in Notes. Select Submit. Check My submissions for its status. The event still needs editor approval and publication.',
        'If the proposal is still pending, its author can choose Withdraw.',
        'As an Admin or Power User, save any local edits first. Open Submissions and review the details. Choose Add to draft, select the category and any shift or tag, then confirm. Choose Decline if it should not proceed.',
        'Check the accepted event in the relevant year. Publish the year when it is ready for teachers.'
      ], ['The event year must exist before a proposal can be accepted.']),
    chapter('calendar-notes', 'Choose who can read a note', manager, 'Calendar › Menu › Events',
      'An event note, a daily note and a parent description have different audiences.', [
        'As Admin, select the Day notes cell for the date and type directly in the grid. Press Shift+Enter for a new line. Press Escape to cancel the current edit.',
        'Press Enter or move out of the cell to keep the change in your draft. Choose Save to share the draft with editors. Publish when staff should see the note.',
        'In the event editor, use Notes for the staff Google Calendar description. Staff sync uses the published text. When you see Private notes from earlier versions, you can edit that text separately. It never transfers to Notes automatically.',
        'For parent information, edit Parent details and check Parent view before publication and sync.'
      ], ['The Day notes hint reads “For info. Not synchronised to Google Calendar”. These notes also stay out of Parent view.']),
    chapter('calendar-format', 'Use tags and display rules', admin, 'Calendar › Menu › Glossary and Conditional Formatting',
      'Make important dates easier to recognise without changing the event title.', [
        'Open Glossary and use Add Tag to define a tag for the selected year. Apply it to the intended events.',
        'Open Conditional Formatting. You can edit every rule, including Today, PSLE, Holiday (both School and Public), Celebrations, Home-Based Learning, Protect Time, Weekend and Ramadan.',
        'Choose Edit on a rule or select Add Rule. Set the rule name and match type. Add notes if needed. Choose at least one colour for Fill, Text or Border and check the sample. To pause a rule, clear Active. Choose Apply Rule, then Save at the top.',
        'When two rules set the same colour, the higher rule takes priority. Drag a rule or use the arrows. Choose Reset order to discard the move. Save Priority Order shares the new order with editors immediately. If asked to save all Calendar edits, check the listed years. Choose Save all changes only when those edits are ready.',
        'The Weekend rule fills the whole Saturday or Sunday cell in grey by default. To change this colour, edit Weekend and choose Fill.',
        'For Ramadan, check Ramadan dates for the selected year. Review a matching date and a date outside the range.',
        'To remove a rule, choose Delete, confirm and select Save at the top. Check the calendar before publishing. Removing a rule leaves the events in place.'
      ], ['A colour is a display aid. Always read the event title and audience before publishing.']),
    chapter('parent-calendar', 'Prepare an event for parents', 'Parent Calendar, Power User or Admin', 'Calendar › Menu › Parent publishing',
      'The Parent Calendar role can choose the parent audience and write the parent text. Main event details stay with the school calendar editors.', [
        'Find the school event by date and title. The button under Clone to parent shows its current status. Click No to start a parent version or Yes to edit one. An orange PG in Weekly view marks a cloned event.',
        'Select Staff and parents. Write a clear Parent title and Parent details. Remove internal instructions and private names.',
        'Choose Apply changes and Save. Open Parent view and check the date, time, title, venue and description as a family would read them.',
        'Ask an Admin or Power User to publish and sync the parent calendar. To withdraw the parent version, choose Staff and save.'
      ], ['A hidden event cannot be cloned. Changing the audience to Staff clears the parent title and details in this editor. The parent version shares the main event dates.']),
    chapter('calendar-publish', 'Release or hide a year for teachers', manager, 'Calendar › Publish',
      'Save shares your draft with editors. Publish releases the saved calendar to teachers. Google sync is separate.', [
        'Check Calendar year and the event count. Review Parent view, hidden events and daily notes. Save all pending edits.',
        'Choose Publish or Publish changes. Check the year and counts in the prompt, then confirm Show to teachers.',
        'Look for Visible to teachers. Open Published to verify the release.',
        'If access must be withdrawn, choose Hide from teachers and confirm Hide calendar. The saved draft and last publication are retained.'
      ], ['If the calendar changes while the prompt is open, review the saved year again. Hiding a year leaves Google events in place.']),
    chapter('calendar-helper', 'Set up Helper and calendar destinations', 'Admin and designated Helper account', 'Calendar › Menu › Google calendars › Calendar settings',
      'Helper provides ongoing Google Calendar access. The Admin selects destinations and an authorised editor reviews each sync.', [
        'As Admin, open Calendar settings. Check the School calendar and Parent calendar separately. Use distinct shared calendar IDs or subscription URLs. Select Save settings.',
        'For first connection or renewed consent, sign in to GSiS with the designated Helper account. Choose Helper setup, then Connect Helper.',
        'Confirm the Helper identity in Google and approve Calendar access. Wait for Helper connected. Return to Calendar.',
        'Sign back in as the school editor before reviewing changes. Confirm the destination name in the review.'
      ], ['Helper setup appears only for the configured Helper account. A destination with sync history is locked until its existing links are reconciled. Setup sends no events.']),
    chapter('calendar-sync', 'Sync one publication to Google', manager, 'Calendar › Menu › Google calendars',
      'The sync reads the last publication, even when a newer draft exists. Review staff and parent destinations separately.', [
        'Save any local edits or discard them if you no longer need them. A pending edit can block sync even when the year has a publication.',
        'Open Diagnostics for the selected year. In Calendar to test, choose School calendar or Parent calendar. Choose Check configuration to inspect Helper setup, destination, publication, sync status and the latest receipt.',
        'Select Test Google access to read the permission Google reports. Sync requires writer or owner access. This check sends no event changes.',
        'Choose Reconciliation dry run to compare the last publication with Google. Check the counts, then use Review to inspect differences. If a receipt is incomplete, reconcile before retrying. Repeat for the other destination.',
        'Confirm the year and review Published. Select Sync staff or Sync parent. Read the destination name and compare the Google and published event columns.',
        'Two events can have the same title and start time. Match the row number in Sync selection to the review list. Compare the end time and location. If these also match, check the original entries before syncing. Keep separate events separate.',
        'Review managed match means a published event has the same title and start as an older GSiS event on Google, but a different ID. Compare both entries. Check whether someone recreated the event. Sync skips the matched row even when removals are on.',
        'If the original has a separate Update that moves it to another date, check and apply that change first. Review again for the new event. To change a synced event, edit the original GSiS entry where possible. If you cannot identify the original, leave removals off and ask a Calendar Admin to check before you continue.',
        'For the staff destination, check the published Notes. For the parent destination, check Parent details. Day notes and older private planning notes stay out of both Google calendars.',
        'In Sync selection choose one change or the next batch of up to 50. Keep removals clear unless you have checked the listed V2 events and intend to remove them.',
        'If another editor saves changes during the preview, close it and review again. Wait for the result after confirming. If Google confirmed a batch but the screen could not refresh, keep the receipt and reload before preparing another sync.',
        'Tick the destination and changes confirmation. Select Sync selected changes. Compare the number confirmed with the number selected.',
        'Review again for remaining changes. If a response is lost or the batch stops, refresh and review the latest Google state before another attempt.',
        'Open the destination and check a date, title and description. Repeat the review separately for the other calendar.'
      ], ['A hidden year can still have a last publication. Check that it is the intended source. Review any older events created outside V2 separately.']),
    chapter('calendar-conflict', 'Keep your changes after a save conflict', 'Calendar editors', 'Calendar › Save',
      'Two editors may change different fields of the same event. A warning means a change still needs your review.', [
        'Copy the values you need to keep before discarding anything. Check which years have unsaved edits.',
        'Compare your draft with the latest shared values. Discard reloads the shared version and removes local edits for the listed years.',
        'Reapply only the changes still needed. Save and verify the result before publishing or syncing.'
      ], ['Save commits all changed years together. Refresh recovery depends on the current browser tab and its available storage.'])
  ]
};

const roster = {
  id: 'roster',
  title: 'Roster',
  summary: 'Record absences, build daily timetables, assign relief and check what staff can see.',
  chapters: [
    chapter('roster-home', 'Run the morning relief check', duty, 'Roster › Home',
      'The current Roster remains official until the school owner approves the switch to V2. These instructions describe V2. Keep live duties in the official Roster.', [
        'Check the Roster date, SMC on duty and timetable status. Use Find a task to open a page by name. If Roster stays open past midnight in Singapore, a reminder shows both dates. Save unfinished work before changing the selected date.',
        'Open Manage school-wide absences. Review incoming reports and confirm the periods that need cover. Check Manage ad hoc relief for available teachers.',
        'Open Assign Relief. Review existing choices and unfilled periods. Use Fill gaps if current assignments should stay.',
        'The usual evening checks start at 16:00 Singapore time for tomorrow only. Confirm the current times in WhatsApp settings. A closed day does not move the check to a later date. The last draft check is at 06:29. The 06:30 outcome is a separate duty team notice. Check the recorded result and delivery status.',
        'Check Daily Notify and publish when ready. Verify what staff can see and review WhatsApp status separately.'
      ], ['A scheduled draft can prepare cover. The duty team decides when to release it.']),
    chapter('simulate-allocation', 'Rehearse a relief allocation', duty, 'Roster › Simulate allocation',
      'An Admin or the duty officer for the source date can rehearse a school day. No school changes or messages leave the rehearsal.', [
        'Select the Roster date for the real timetable. Choose Uploaded baseline or Applied STAPLER. A confirmed plan alone is unavailable. Choose the simulated school day separately and select Load simulation.',
        'Check the source, revision, Singapore time and R balances. The copy uses saved rules, verified teachers and weekly commitments. It starts without real reports, same day cover or requests.',
        'Choose a teacher and the periods away, then select Add absence. A period outside relief hours can still appear in the timetable. Select the teacher again to update or cancel.',
        'To rehearse one period at a time, select Offer each period separately before adding the absence. In Peer cover, choose the absent teacher, a lesson and a colleague. Select Simulate request, then View as the colleague to accept or decline. The requester can withdraw an open offer.',
        'In Simulated Duty SMC, add an officer. This choice grants no real access and leaves the school lineup unchanged. In Cover, choose Review as officer and a simulated duty. Choose Review simulated duty to compare eligible teachers, workload and R. Check unavailable teachers for the reason.',
        'To replace peer cover, check the periods the volunteer keeps. Use the button naming the new teacher. Simulate holding open keeps a gap for manual action. Simulate no relief waives that period. Return to Auto lets the next check fill it.',
        'Review the hold deadline and the start time separately. Move clock only advances time without a draft. Accepting charges R once for each agreed duty. The balance can go below zero. Confirm retained periods after a change. An expired request cannot be accepted after a conflicting duty is removed.',
        'Select Next check to reach the next scheduled draft or enter a Singapore date and time and select Check now. A late check runs only the current slot. Repeating a slot cannot charge R twice.',
        'Check Cover, Staff, availability and R, then the Simulation log. Keep for comparison holds one result while you try another. Undo last step reverses one change. Reset rehearsal clears the steps. Clear comparison removes the retained result.',
        'Open Release and messages. Choose a simulated duty officer, then Preview release. Review the names, duties and exclusions. Changed duties covers changes only. Include missed notices also checks for unchanged duties with no notice. Release without messages updates the copy quietly.',
        'Choose Simulate release to update the teacher views in this copy. Under Simulated receipts, try acceptance, rejection or uncertainty. Only a first rejection can be retried, once within 15 minutes and before expiry. Only an Admin can retry in daily use. Uncertain submissions hold further notices for that teacher.',
        'Choose View as for a recipient. Compare the simulated release with the usual baseline. Acknowledge the duties as that teacher. A read receipt alone does not count. Undo last step reverses one action in this copy.',
        'Load a new copy if the source changes. Leaving the page clears the rehearsal.'
      ], ['A proposed allocation is for training only. It does not establish that the school published cover or sent a notice.']),
    chapter('duty-roster', 'Schedule the duty team', manager, 'Roster › SMC Duty Roster',
      'Only an Admin or an officer assigned to the selected date can edit and publish relief for that day.', [
        'Administrators can open Duty change history to check the latest 100 changes. Check the dates and members carefully. A saved period can change access immediately.',
        'Choose Add duty period. Use a separate row for each team, even if the change falls in the middle of a term.',
        'Set Start date and End date. Read the month shown below the fields. Both dates count. Use the same date twice for one day. Choose Weekdays only to skip Saturdays and Sundays.',
        'For example, 4 to 17 January 2027 gives 14 dates, or 10 weekdays before closures. A second team can start on 18 January.',
        'Choose Find a duty officer. Type part of each SMC member’s name and verify the school address. Reuse a duty team copies the members of a previous team. You can change the list.',
        'Enter closures under Skip dates using YYYY-MM-DD. Separate the dates with commas or new lines. Open Review dates, check the list and confirm. Then select Save changes.',
        'Use Edit period to move a handover or shorten a rotation. Remove ends the selected period. Completed dates retain their original team. If you see an overlap, check the other team before changing the dates.',
        'Choose Review coverage to check the full year for gaps and handovers. Enter closure dates before counting gaps. Use Daily dates to check specific days or older individual assignments.'
      ], ['A Power User can arrange duty access. The Power User role alone does not give daily publishing rights.']),
    chapter('absence', 'Report, change or cancel an absence', staff, 'Roster › Report Absence',
      'Anyone signed in with their @gsps.edu.sg account can report their own absence, even without a timetable. The duty team reviews cover separately.', [
        'Check your school account. If you can report for another teacher, search for their name and check the email address. Set the dates, choose Yes or No for relief and give the reason. If you add teachers after entering a reason, check the new names before sharing those details.',
        'Select a card for every period you will be away, including free periods. For example, select P1 and P3 if you are available for P2. Check any warning about a report that already exists.',
        'Review the affected lessons. This step does not submit the report. If you can report for several teachers, check every teacher and date. Lesson instructions are optional. Consecutive periods can share one instruction when the lesson, teaching team, room and existing text match. Enter up to 8,000 characters per instruction. A teaching note longer than 750 characters stays in Roster. The WhatsApp notice asks the teacher to sign in for the full text. The general note accepts up to 8,000 characters and stays with the duty team. Use Note for this teacher and date to replace the common note for one absence. Leave out private details.',
        'Choose No relief instructions to omit all teaching and general notes for the selected teachers and dates. Check the confirmation first. Colleague arrangements remain. This choice stays on when teachers or dates change. Select it again to include matching text. For a large report, follow any size warning and split the submission into smaller groups. Check each receipt before continuing.',
        'After changing dates or teachers, review the new list. The earlier general note clears. Enter a replacement only if it applies to everyone selected. Matching lessons and dated notes stay with their original teacher and date.',
        'If a review expires or a lesson changes, open Earlier instructions excluded under the same teacher and date. Check the period, class and subject. Copy only the text that still applies. Select the colleague again. Discard earlier drafts removes the old entries shown there. A change of teacher can prevent recovery.',
        'If you reopen review in this form, check the teacher and date. When periods change, revisit each date to restore matching notes and select colleagues again. If a selected lesson changes, Submit warns before leaving out its note. Cancel to review the lesson. No relief instructions excludes lesson text and general notes for every selected teacher and date. Your cover choices stay in place. Clear the option to recover your draft text before submitting. Leaving the form discards unsaved work.',
        'For cover you have arranged, open Own arrangements. Select your lesson in the first row. Choose Provide cover or Combine class in that column. Search by name to narrow the list. Selected choices stay visible when you move to another period. Use Refresh to check availability again.',
        'If no colleagues appear, clear the search and select Refresh availability. Ask the duty team to check the dated timetable, commitments and Contacts links.',
        'Repeat for each period, even when two periods share one lesson note. Choose Keep arrangements to return to your draft. A timetabled learning activity can qualify even when it has no class label. A duty cannot be combined. This does not contact colleagues or submit the report.',
        'Check the teacher, dates, periods and arrangements. Submit the report and wait for a receipt. If the reply is lost, select Retry same report so the same request is checked again.',
        'When another report overlaps, choose Review combined absence. Check Before, After, Added and Released for each teacher and date. Already covered needs no new save. Continue to instructions adds a contribution without replacing earlier reports. Choose Edit existing to correct just one report.',
        'If you merge into a single existing report, check which notes and arrangements will remain. Go back to preserve a draft if you do not agree. When another report still requires a period, Shorten or cancel keeps its cover. Correct that report first.',
        'If bell times change, compare the reported and current hours. Each period keeps its number. An old entry may have no recorded time. Check with the duty officer if the new hours change your availability.',
        'After a reload, use Check last save or My save receipts. Look for your save time and number. A save receipt confirms the report only. Check Manage my absences for the current entry before you submit again.',
        'Open View to check whether cover is required. Edit general note works even when there are no lessons. Use it for a message to the duty team. To give teaching directions, edit the lesson instructions instead.',
        'In Manage my absences, open Edit relief instructions to update notes or withdraw an arrangement before confirmation. Check changed lessons and colleagues again. For confirmed periods use Lesson cover.',
        'Before confirmation, open Edit own arrangements on the saved report. Check the period, colleague and class. Compare Before and After, then select Save proposals. No request goes to the colleague. The duty team reviews the proposal. For agreed duties, use Lesson cover.',
        'Save or finish your review before leaving the page. If you choose to discard your entries, the browser clears the unsaved notes. After a lost reply, check the receipt before entering anything again.',
        'To cancel several calendar entries, filter the list first. Select all matching entries includes other pages. Review each date, address and time before choosing Delete selected. You can cancel up to 366 entries together. Confirmed lesson cover stays active until you change it separately.',
        'Open Manage my absences. Use Edit to correct a current or future entry or Delete to cancel it. Review the relief choice, reason and general note. If the date changes, arrange help for the new lessons separately. Tell the duty team if cover has already been arranged.'
      ], ['If you have permission to submit for someone else, check their school email before saving.']),
    chapter('relief', 'Turn a report into relief periods', duty, 'Roster › Manage school-wide absences',
      'Review each lesson that needs cover. A calendar absence and a timetable absence are separate records.', [
        'Choose the date range. Check Absent Teachers and Relief Assignments. Look for missing staff matches, overlapping reports and changes since the last check.',
        'On Relief Assignments, select a date. Where authorised, use Roster view to compare draft and published duties. Inspect unassigned periods in the draft. Export Visible includes all matching pages for the chosen date and view.',
        'Check for an active lesson in the reported periods. Roster matches the teacher to the baseline timetable or to the suspended timetable applied in STAPLER for that date.',
        'Open the row menu and choose Review timetable relief. Check the teacher, unavailable periods and affected lessons. Select Confirm relief periods.',
        'Use Relief periods for manual cover needs. If a teacher returns earlier, select Shorten or cancel and check the future periods to release.',
        'Return to Assign Relief. If a cover teacher reports being away, review the flagged period. For an accepted peer arrangement, choose Release peer cover and confirm the affected period. Assign a replacement and publish the correction.',
        'Fill gaps can replace an automatic choice when that teacher reports being away. It keeps protected duties and periods that have started.'
      ], ['Reports without a matching lesson stay in Manage school-wide absences. If a lesson is missing, check Contacts, the timetable and the applied date before trying again.', 'Editing or cancelling an absence report leaves existing cover in place.']),
    chapter('requests', 'Ask for relief for specific periods', staff, 'Roster › My requests or Requests',
      'Use a relief request to ask the duty team for cover. Report an absence separately if you will be away.', [
        'Select the date and choose Request relief. Replace the default range with the exact periods needed.',
        'Enter a short operational note if needed. Leave out medical or personal details. Choose Submit request.',
        'Check the status in My requests. Choose Withdraw if the request is still pending and you no longer need cover.',
        'As the duty officer, open Requests and check the lessons. Choose Approve or Decline. For an approved request, record the need under Relief periods and check Assign Relief.'
      ], ['Approval alone leaves the lessons unassigned. Check the published duties before relying on cover.']),
    chapter('baseline', 'Export aSc and import the timetable', admin, 'Roster › Baseline Timetable › Baseline upload',
      'If Timetable validity and the weekday boxes are missing, check that Deploy has a published plan with staff. Reopen Roster after publication.', [
        'At gsps.edupage.org open Timetable online. Select the intended timetable. Choose Export, XLS, then Summary timetable of teachers.',
        'Select Change. Set the rows to Subject, Class, Classroom, Group and Time in that order. Set Background Color to the dash option. Confirm and download the original .xls file.',
        'Choose Baseline upload. Under Timetable validity, set Valid from and Valid till. Both dates count. The latest end date is Friday of the twelfth week, counting the start week as week one.',
        'To keep both original weeks, choose Complete source for administrators. Check Preview complete source, including periods and any unfamiliar labels. The default keeps selected dates only. View complete source appears only for a file saved with this option. The full source does not create lessons on skipped dates.',
        'Open Form classes and recess. Check each class from both weeks. Add only a verified classroom. For each level choose its recess periods, None for no recess, or Not recorded if you cannot verify the timing.',
        'Under Weekdays to import, read each row from Monday to Sunday. Saturday and Sunday show Unavailable because the Teachers Summary covers weekdays. Leave dates marked In use unticked.',
        'Check each School holiday and Public holiday. Roster leaves the whole date off when the published staff Calendar marks a holiday, even if the event has a start time. Tick Active for each holiday you need, including a test date. If Calendar is unavailable, check the dates yourself. You can still import.',
        'Select all ticks ordinary weekdays and keeps your holiday choices. Clear all unticks every date. Check the selected count.',
        'Choose the original Teachers Summary file, up to 8 MB. For an alternating timetable, use the Week column to the left of Monday. Choose Odd or Even for the first row. Later weeks alternate by default, even across a skipped week. Change individual rows as needed. If you change Valid from, your manual week choices stay with the same Mondays.',
        'Under Resolve lesson clashes, check the teacher, week, weekday, period and time. Compare the subjects, classes, venues and groups. Select anywhere on the card for the lesson you want to keep. To change your choice, select another card in that group. This affects only the import.',
        'Review Link teachers. Roster links unique identical names automatically. Check amber rows where names differ. Red rows indicate missing or duplicate links. For each, choose the correct published Deploy teacher. Each teacher can be linked only once.',
        'Choose Review dates to return to Timetable validity. Changing a clash in the same file keeps your teacher links. Choosing a file again starts a new review.',
        'Leave missing Subject, Class or TG, and Venue fields blank. For example, a PD or BLK period can have no class. A completely empty period stays free. Keep each label within 120 characters and remove control characters.',
        'Choose Save timetable to import directly. Preview lessons is optional. Use it to check a teacher’s week before you save. Saving can cancel confirmed venue bookings that newly conflict with the timetable. This does not publish the relief roster.'
      ], ['If Deploy changes during review, reload Roster and check the teacher links again before importing or reusing a timetable.', 'Select at least one available weekday before saving.', 'For four rows, keep the same first four fields and omit Time. Period numbers drive scheduling.', 'For ranges longer than two weeks, split imports above 36,000 lessons into shorter ranges.']),
    chapter('reuse-timetable', 'Reuse a timetable or copy one day', duty, 'Roster › Baseline Timetable',
      'Use the original import to extend a timetable. Copy a working day if you need its edited lessons.', [
        'As Admin, open Saved timetables. Find the original by name, dates and teacher count. Choose View timetable to inspect the week. Excel downloads the original import. Check the Saved timetable, Lessons and Teachers sheets. Later changes to the working day stay separate.',
        'Change the name, From or To and select Save dates/name. Use up to 160 characters for the name. Changing these dates leaves the original lessons and existing working days unchanged.',
        'Choose Prune to hide an entry. Select Show pruned timetables to find it again. You can still download it. Choose Restore before reusing it.',
        'For today, choose Activate today. Check the timetable week and the source day. If today is already in use, Roster will keep the existing day. Otherwise, tick the review box and choose Add timetable days.',
        'To add other dates, choose Reuse saved timetable. Select the original, Start date, Through date and First week. Reuse covers up to two weeks per save.',
        'Check each proposed weekday and skip dates that should remain untouched. Tick the review box and choose Add timetable days.',
        'For a single working day instead, open Copy earlier day. Review the source and target dates before copying staff and lessons.',
        'Check Staff and weekly R on each new date. Activate daily helpers separately. Check that absences and cover refer to the right date.',
      ], ['Reuse relies on the current published Deploy staff list. A changed publication or occupied date can block the save. Refresh and review the proposed dates.']),
    chapter('staff-data', 'Prepare staff and lessons', duty, 'Roster › Staff and Timetable',
      'Each roster date needs its own staff, timetable, availability and starting relief balances.', [
        'Open Staff on the target date. Use Add from Deploy to include missing published teachers. Check names and employment groups before adding anyone manually.',
        'Enter the weekly R balance before today. Check employment limits, the timetable link and any reported absence.',
        'Open Timetable and choose Edit lessons. Select the class or teaching group, teacher, subject, period and room. Mark a lesson suspended if it should not run.',
        'Check the teacher and class views. Use Check availability to inspect the relevant period. Find meeting time can show when several teachers are free together.'
      ], ['A blank timetable slot alone does not establish relief eligibility. Check absences, availability and workload limits.']),
    chapter('availability', 'Find a common period or an eligible teacher', staff, 'Roster › Check availability',
      'Meeting times compare lessons. Relief eligibility also considers the rules for assigning cover.', [
        'Choose the date and select each teacher. Everyone sees the same meeting or lunch check. An applied STAPLER plan replaces the baseline for that date.',
        'Look for All free. A blue gap has no known conflict but needs confirmation. Lessons, known time off, absences, cover and pending arrangements can make someone unavailable. The screen keeps the reasons private.',
        'Choose Refresh availability after changes. Export CSV saves the current comparison. Ask the teachers before reserving time.',
        'For cover, a duty officer can choose Check relief eligibility and review Eligible teachers and Exclusions. Relief balances do not affect meeting times.'
      ], ['A suspended lesson does not block a meeting slot in this view. A common free period does not reserve anyone’s time.']),
    chapter('relief-budget', 'Check and apply relief balances', duty, 'Roster › Relief calculations',
      'R is the number of relief periods available. Roster uses workload from the published Deploy plan and the school’s saved calculation settings.', [
        'Open Calculation formulas for the symbol key. Tᵢ means weekly teaching periods for teacher i. Compare Allowance and Workload with the worked example. Use Tab to reach a long equation. Press the left and right arrow keys to read it without moving the teacher table. Check the staff list and the published workload. Review teaching, form teacher time, duties, offload and any applicable weekly cap.',
        'As Admin, review the budget and preparation allowance before changing the formula. Choose Apply settings to use a change, or Reset fields to return to the saved figures.',
        'Choose Apply R. Review who will change. Retain existing values unless replacement is intended. Select Confirm apply R only after checking the preview.',
        'Roster checks the actual timetable for the date. An applied suspension replaces the baseline for that day. A present regular teacher with R left can cover a gap if all other rules permit it. Check existing cover, absences, employment restrictions and the daily and consecutive limits.',
        'A four fifths appointment reduces the weekly workload. It does not establish a day off. Use Report Absence when the teacher will be away. Activate daily ad hoc teachers separately for the actual date and periods.',
        'Review Apply R on each new date after earlier duties are final. It subtracts published relief earlier in that week. Check later dates again if an earlier publication changes.',
        'In Opening balances, choose Paste balances to enter rows or open a local CSV. When configured, Open CSV from Drive reads one chosen export. Check the previous day and accounting year. Compare each match and review every exclusion. Applying matches changes the draft only.',
        'A Classic JSON proposal needs the previous calendar day in the same year. Check the source independently. A local file cannot establish the archive origin or prove that a duty was completed.',
        'Export opening CSV uses whole annual values from this draft. Keep the file private. Use Excel for blanks, fractions or weekly R. A CSV export cannot verify a historical archive.',
        'Use Opening balances for earlier annual or weekly figures. Only an Admin can edit them. Check the effective date, source and reason before saving. Compare the result with Workload. Use Opening history to check the original values and any later corrections.'
      ], ['A teacher with a baseline timetable and no remaining R is ineligible for automatic relief. Check employment caps and earlier duties again after a deployment change.']),
    chapter('ad-hoc', 'Add an ad hoc teacher and share duties', duty, 'Roster › Manage ad hoc relief',
      'An ad hoc teacher is engaged for one date. A private link is available for eligible published duties today.', [
        'Choose the correct date. Select Add from Contacts. Search for the person, verify their identity and enter their available periods. Select Add to this date.',
        'Use Whole day or Clear periods, then select the periods you need. Check P0 and existing assignments. For a new person, review similar names first. Choose Add new contact. Enter the basic name, employment modifier and mobile number. Create inactive teacher saves a permanent Contact. Check the selected periods and Add to this date separately. If the first reply is lost, choose Retry same creation. If activation fails, use Add from Contacts to continue with the saved person. A manual entry for this date alone cannot receive a private link.',
        'An inactive teaching contact can cover only the periods you selected on this date. Check their identity before assigning relief. Publishing and private delivery each have separate checks. Verify the mobile and delivery status before relying on a message.',
        'For today, choose Private duties on that teacher’s row. Check the periods, select Create new link and use Copy link. Share it privately with the intended teacher.',
        'Use Revoke link if it was misdirected. A replacement invalidates the earlier link. Hiding the roster revokes the link. Showing it again requires a new link.'
      ], ['The link expires at midnight Singapore time. Copying a link does not send a message.']),
    chapter('lesson-cover', 'Arrange peer cover and lesson instructions', staff, 'Roster › Lesson cover',
      'A colleague can agree to cover a lesson before the duty team releases the roster.', [
        'Open My lessons for the date. Check the class and period. Choose Ask a colleague, select an available colleague and choose Send request.',
        'If a period starts or gets covered, the old request expires. For an open period, choose Ask a colleague for that period. Check the times and send a new request. Returning a period to automatic allocation does not restore the old request.',
        'Open Cover requests to review replies. The recipient can Accept or Decline a pending request. The requester can Withdraw while it is pending.',
        'Select Add instructions or Edit instructions on the lesson. Enter the work or materials needed and choose Save instructions.',
        'Check My Relief Duties after publication. The duty officer can still change a peer arrangement before release.'
      ], ['The assigned relief teacher can read your instructions and may receive them by WhatsApp. Leave out personal details.']),
    chapter('assign', 'Assign relief and fill gaps', duty, 'Roster › Assign Relief',
      'Protect completed work first. Fill gaps keeps existing choices unless a new absence removes automatic cover. Auto relief can replace automatic choices.', [
        'Choose the absent teacher and period. A confirmed absence needs an active lesson to generate a duty. A recess duty can appear without an absent teacher. Check the class, room and any cover already in place. Use All teachers or All periods to widen the view.',
        'Review the candidate’s day and choose Assign. Use Combine only if the classes can be taught together. Check the workload before leaving the lesson.',
        'For agreed peer cover, choose Review beside a different teacher. Check the class, period, both R balances and the periods the colleague keeps. Choose Replace only when the names and period are correct. Escape, Discard choice or leaving the lesson cancels this review.',
        'The replacement changes the draft. Check Decision history. Publish any correction separately. Teachers should follow My Relief Duties until the revised duties appear.',
        'After leaving a period, wait for Duty saved and the revision. Another officer can see the change before your receipt arrives. The next choice becomes available after confirmation. If offered, use Retry decision to check the same request.',
        'To edit subject groups, open Settings in Assign Relief. Choose System rules, then Subject families and teaching groups. Add a family, list codes separated by commas and choose the default relief rule. A code can belong to one family only.',
        'Open Teaching group exceptions. Review the published Deploy source and choose Use published teaching groups. Search by group or subject. Choose a family and a relief rule separately. Inherit follows the family unless you set an explicit group decision.',
        'Clear linked exceptions before removing a family. Missing groups stay visible for review. Check Use these rules for new dates too before saving. Other saved dates keep their earlier rules.',
        'In Assign Relief, open a period to check the subject family and teaching group rule. No relief required leaves the lesson on screen for a manual choice. Auto and Fill skip it. A subject excluded from the timetable relief list does not appear here.',
        'A support role can have a duty without a class in STAPLER. It cannot take classroom relief. If a typed ad hoc name matches a restricted entry, ask Contacts to check the identity before assigning cover.',
        'Use No relief needed when a lesson deliberately requires no cover. Use Resume cover to reopen it. Choose Return to auto to release a protected choice where offered.',
        'Open Scheduled drafts to check planned times in Singapore. Check the saved run separately. Use Started periods to protect periods already under way. Choose Fill gaps or Auto relief, then review every unfilled period and any clashes in Class view.',
        'A backfill can move several new automatic assignments to cover an extra lesson. Each move must leave the previous lesson covered. Check the moves in Allocation log. An unfilled period still needs review.',
        'Check proposals for each affected lesson. Open the linked period, check the colleague and decide whether to combine the classes. A proposal leaves the decision with the duty officer.',
        'If a save is interrupted, compare your choice with the online duty. Retry only the reviewed assignment. If the timetable changed, refresh and check the date again.',
        'Open Allocation log to see what the run considered. Review the saved rules, rejected choices and earlier duties that held a block together. A ranking score estimates capacity. Weekly and consecutive limits still apply. Counts can overlap. Earlier runs may show only a sample. Recheck changes on Daily Notify before publishing.'
      ], ['Auto relief preserves manual, peer and SMC decisions. A combined lesson adds no extra R charge.', 'Reasons marked visible to staff can appear in the allocation log. Do not include private absence details.']),
    chapter('notify', 'Publish relief and check delivery', duty, 'Roster › Daily Notify',
      'Publishing makes the selected timetable, relief assignments and allocation log visible to staff. Enabled alerts may also be queued.', [
        'Check the date, unfilled periods, deliberate no cover decisions and changes since the visible release. Review staff facing reasons.',
        'Use Review by teacher to check cover by absent teacher or relief teacher. This view does not select message recipients.',
        'Choose Publish and check the date. Use Changed duties and cancellations for corrections. All eligible teachers also includes unchanged duties that have no previous notice.',
        'For a suspended day, check Morning timetable changes in WhatsApp settings. It starts off. When enabled, review the changes on the school date. The teacher receives one notice for timetable changes and relief together, including a change with no cover duty. Apply alone sends no notice.',
        'Only periods when the teacher is present count. A full day absence excludes the timetable notice. Check the exclusions for changed logins, shared numbers and missing timetable evidence. Check delivery before trying an unresolved send again.',
        'If the applied timetable, teacher accounts or attendance change during review, check the updated list before publishing. A teacher opening a release link sees the lessons saved with that release. Timetable shows later applied changes.',
        'Choose Quiet to publish without release messages. Separate scheduled reminders keep their settings.',
        'If the publication response is lost, choose Check saved publication. This checks the original release without sending it again. Check the archive and WhatsApp status separately before any further action.',
        'Select Review publication. Check the recipients and exclusions. Choose Publish and queue or Publish quietly. Verify the published day and the WhatsApp status. A queued notice still needs delivery.',
        'Moving a bell later cannot reopen a published period that already started. If a started period changed, the publication review keeps the previously issued hours for the whole day. Check later duties against those hours. If earlier times are missing, confirm them with the duty officer.',
        'If you see Bell change · Reminders paused, check the new hours with the teacher. Review unsent changes before queuing an update. Confirm the intended recipients. The update resumes reminders for those changed periods.',
        'Open WhatsApp status. Confirm the recipients and correct missing or shared numbers in Contacts before sending. Review unsent changes includes eligible additions and cancellations.',
        'Check Awaiting acknowledgement for outstanding replies. Search for a teacher by name. These filters change the list only. A bulk review still includes the whole eligible group.',
        'If a correction is needed, amend the working day and publish again. Review who is affected and check delivery status.'
      ], ['Hide roster hides the release inside Roster. Show roster restores the last publication. Unpublished edits remain private. Earlier downloads and shared Drive files can still be read.', 'If a delivery result is uncertain, verify it with the provider before retrying.']),
    chapter('duties', 'Read and acknowledge your duties', staff, 'Roster › My Relief Duties',
      'Read the latest release for the selected date, especially when opening an earlier message.', [
        'If the message includes a timetable change, choose Review timetable update. Compare the saved lessons and any relief. Select Acknowledge once for the whole release. A delivery or read receipt is separate. If the timetable cannot load, retry before acknowledging.',
        'Compare Today’s published timetable with Usual baseline under the same period headings. Today follows Singapore time even if you select another date for duties. It updates at midnight or when you return to the tab. Your selected date stays the same. The upper row includes released changes, absences and relief. Check the note below the table for the source of the lower row. An upload and a working day can differ. Earlier releases may lack that information. If a bell changed, only matching start and end times are compared. No matching time means the original slot cannot be compared. A blank cell alone does not show that you are free.',
        'To find your next suspended timetable, open Shared STAPLER. Choose a date under My suspended timetables, or set Suspension date and select My suspended timetable. Applied dates appear immediately for linked accounts. Ask the duty team to check your link if a date is missing.',
        'Check the published hours. Older duties may show reference times. After a change to the start or end of your period, review the new hours and acknowledge the updated publication. Check uncertain hours with the duty officer.',
        'Select the date and check each period, class, room and instruction. Contact the SMC officer on duty if a duty conflicts with your timetable.',
        'Check cancellations separately. A cancelled period is no longer a duty. If the clock changed, check the published hours before using the current school timetable.',
        'Check Today, Upcoming and Past duties. Assigned by shows a recorded source where available. With a verified account link, Your timetable can show today’s saved lessons or applied plan before relief is issued. If the link has changed or is missing, ask the duty team to check it. A missing link does not mean a free day.',
        'Open My published duty history for earlier visible V2 assignments. A receipt covers the duties in that publication. It does not prove message delivery. Earlier Google records and previous teaching notes are separate.',
        'Review requests from colleagues and requests you sent. If you decline, give a reason for the requester. Leave personal details out.',
        'Select Acknowledge my duties. Read the full list and choose Acknowledge.',
        'Look for My duties · Acknowledged. If a later correction changes your duties, review the revised list and acknowledge again.'
      ], ['One acknowledgement covers the listed duties for that date.']),
    chapter('timetable', 'Look up or print a timetable', staff, 'Roster › Timetable',
      'All signed in staff can see the saved timetable for dates it covers. An applied STAPLER plan takes priority for its date. Lessons are visible before Daily Notify releases relief duties.', [
        'Set the date. Choose Teacher, Class or TG. Search for a timetable name or class and select the correct match. Choose a teaching group by class, or by level for a numbered language group. Unspecified level means the file gave a group without a matching class. A class label alone does not identify a teaching group.',
        'In a teacher’s weekly grid, read Monday to Friday down the left. Read the times above the period numbers. Check the subject, class, venue and group in each lesson. For a suspended day, check the working lessons against the baseline first. Review both Odd week and Even week if the timetable alternates. Only dates you can access appear with lesson details.',
        'If a suspended day has no linked weekly pattern, use Calendar week below the comparison. The five weekday rows show the dates you can check. Unavailable does not mean the teacher is free. This view cannot identify an Odd or Even week.',
        'For an imported timetable, an administrator can also use Saved timetables › View timetable or Preview lessons during upload. Select Teacher and Week beginning. For an alternating timetable, check the odd or even label beside the date.',
        'Choose the fields and periods to display. Check the room and any shared teaching group.',
        'Use Save PDF / Print or the Excel option. Check the date in the output before circulating it.'
      ], ['If no timetable appears, ask the duty team to check which saved timetable covers the date.']),
    chapter('stapler', 'Find suspension dates and open a plan', 'Admin, duty officer or approved planner', 'Roster › Shared STAPLER',
      'Choose Shared STAPLER in the upper section of Roster Home to plan online. Download STAPLER in the lower section is for offline use. A STAPLER plan holds the full timetable for one date. Later baseline changes cannot edit it.', [
        'Select Refresh dates to see the latest plans you can access. Check the date, saved version, confirmation and access. Ordinary timetable dates alone do not appear.',
        'Choose Preview STAPLER to inspect a saved plan without taking an editing lock. The preview excludes unsaved work. Refresh online records checks the saved plan again. Select Close preview to return to the dates.',
        'If the latest draft differs from the confirmed or applied plan, select the revision you need. Check the revision number above the grids. The draft can include lessons that staff do not see.',
        'Use Open STAPLER for the original planner. Teacher POV and Class POV show the same cards. Drag the divider up or down to resize the grids. Drag a card to a period or select it and then choose its destination. Use Card Pit for unplaced cards.',
        'Teacher POV follows the saved aSc teacher order, with extra teachers at the end. Class POV follows Deploy › Info › Classes and TGs. Each level shows its form classes, then its teaching groups. A group spanning levels can show the same lesson more than once. Use a teacher or form row as the destination when moving a card.',
        'Plans started blank can use the aSc order for that date without changing the starting comparison. Without a matching source the saved order remains. Check the teacher and group rows in your local draft after importing a file and before saving.',
        'Read each period from the top. Current lessons come first. Grey cards underneath show the starting timetable. A grey card on its own means that original lesson is no longer in that cell. Group copies and grey cards do not add to the class totals.',
        'On a small screen, tap Teachers, Classes or Pit to go to that section. Your selected card stays selected. Tap Controls to return to the top. If a section is hidden, use its button in the heading to show it. If the planner takes too long to open, tap Cancel loading and try again.',
        'For a shared lesson, move along any of its class rows to keep all the classes. Moving to another class asks you to replace the list. Check the names before accepting. Use Undo to reverse a local move.',
        'On a laptop, choose Fit periods to see the full standard day. Choose it again for wider cards. Use Manage recess for individual breaks. Select a purple break to move it, or drag it within the same class row. Manage suspensions lets you choose a linked group or remove a marker. Removing a marker leaves parked cards in the Card Pit.',
        'Use Download recovery JSON to retain the V2 draft. Export Classic 4.3 JSON is for compatible offline plans only. If a break or a group suspension cannot be represented, use the recovery file. Import JSON shows a review before replacing the local draft.',
        'If an added teacher in the file shares a name with a school teacher, check who taught the lesson. In Review teacher matches, a Roster administrator managing that date must choose the right person before import. Check blank workbook rows, parked cards and original teachers on cover too. Earlier files may lack the added teacher label. Uploading a file again clears the choices.',
        'For dated worksheet rows, choose Open plan, Start editing, Files, then Import timetable rows. On a phone, open Plan tools first. Choose or paste the prepared JSON for this date. Review rows and check each teacher, class and period against the original. Select verified matches and review again. Do not guess.',
        'When Excel defines the whole day, use a verified full day file. Choose Replace all and park prior lessons. Check Teacher matches, Class matches, Teacher periods and Teachers losing all active lessons. Check the original starting lessons and the number moving to the Card Pit. Unlisted teachers have no active lessons. The uploaded timetable, availability and absences stay unchanged.',
        'Replace timetable replaces all active lessons. Replace selected teacher days includes blanks for those teachers. Overlay named periods keeps other periods. Check retained rows, recess, unlisted teachers and planning notes. Choose Use rows in local draft. Undo is available before saving.',
        'Expand Active lessons during review and when you reopen the plan. Each teacher card appears in every listed class. A group or duty without a class appears only in Teacher POV. Check missing memberships against the source before adding a class.',
        'Subtract teacher periods without a class from Teacher POV. Add the extra class appearances. The result should equal Class POV. A single instruction may cover several teachers and periods. Check the instruction totals and expand Planning notes to search the full text.',
        'Keep similar names separate. Linking a planning teacher keeps their original instructions as notes under the earlier names. If a duty changes, open Planning notes in Plan management and choose Review changed instructions. Check each previous duty. Choose Keep as notes in local draft or undo the change. Instructions for new duties need a fresh review.',
        'To write instructions without a file, choose Files, then Write planning notes. Add a date note or search for a duty. Check all teachers and periods shown before editing. Choose Keep in local draft. Search Planning notes by teacher, period, room or text inside the planner.',
        'For private instructions, start editing in Plan management and choose Files, then Download private planning notes. This second file contains readable teacher names, duties and private text. Keep it in authorised school storage. Ordinary timetable recovery JSON excludes notes.',
        'Restore the timetable on the original date first. Choose Restore private planning notes. Review current and incoming notes, including any local changes. Check the teachers and bell times before replacing notes in the local draft. A changed teacher link or duty must be resolved separately. Undo is available before saving.',
        'Choose Preview draft. Review the changes before choosing Save draft. Check the saved version and reopen the plan. Planning notes are for planners. Keep the original worksheet for recovery. Notes do not transfer to staff, notifications, timetable exports or the working day. Confirmation and application are separate decisions.',
        'Before changing a whole period, check Teacher POV or Class POV. Class POV skips lessons without a class. Search hides rows on screen only. Use Preview changes to check the number of affected cards. The row controls include matching cards in Card Pit. Enter in a period text field opens the preview. Choose Apply to row or Apply to period to edit the draft.',
        'Check Planning notes for workload warnings. The figures follow local edits when the selected week is verified. Unavailable figures do not confirm that a teacher can take more lessons.',
        'Use Export Excel for the plan day. When Export week Excel is available to an administrator, the selected day includes unsaved edits. Other weekdays use the original imported week.',
        'Choose Show baseline comparison to see the starting day for this plan. Check Cell differences and any unmatched details. A later upload cannot replace this comparison. Use Save to online, then Confirm after reviewing the saved version. In Plan management the duty team can review Apply separately.',
        'Choose Open plan to manage a saved date. For a new day, set Suspension date and choose Add new suspension date. If prompted, choose an SMC sponsor under Planning access and select Request planning access. The sponsor or Admin can approve this date and leave a comment.',
        'Check the working day and the uploaded week. For a saved date, choose Preview upload on its row. A date manager can check the uploaded teacher and class grids even while someone else is editing. This does not create, replace or lock the saved plan. School times are for reference. Close the preview to return to the date.',
        'Choose Start from uploaded baseline to copy the verified upload into the original planner. Choose Copy these lessons once to use the working day. Check the date and the number of teachers and lessons. For all starting points, check After starting. Open STAPLER opens the original grids. Choose Stay in plan management for setup and version controls. Starting creates the plan and takes the editing lock. Cancel leaves the date unchanged. Later uploads cannot replace an existing plan. Start blank keeps the staff list without lessons or a starting comparison. Check the starting point before confirming. An officer who manages both dates can use Copy a confirmed day.',
        'To start empty directly from the list, set Suspension date and choose Create blank standalone plan. Check the date and confirm with Create plan. Include school teachers or choose Start without school teachers and enter a plan name. Check school or custom times. For an existing plan, use the actions on its row.',
        'Managers can choose Rename in Suspension dates. Check the date and version, enter the new name and select Save name. This keeps the lessons and confirmation. You can rename an applied plan without moving its date.',
        'Managers can change an unused plan date, reset the plan or delete it after everyone finishes editing. If a carried recess conflicts with the new date, choose a date with matching recess periods or start a separate plan. For a deleted or moved date, choose Show deleted plans. Restore plan returns the draft to its original date. Reset history lets you preview a retained revision and restore it as a draft. Confirm again before applying.',
        'After a connection error, check the result on Suspension dates. A verified change shows the original date and new revision. If the result is uncertain, refresh and check the saved plan and archives before repeating an action.',
        'If a sponsor leaves duty and access expires, use View request to ask again. Restoring the duty officer does not restore a previous approval.',
        'If a plan shows In use, check with the editor first. An administrator can choose Release abandoned lock from the dates page. Check the name and expiry. A renewed lock needs a fresh review.',
        'From Plan settings, choose Plan classes to add an empty class or rename a custom class. Deleting a custom class moves its lessons to Card Pit and removes that class from each card. Other classes, teaching groups and the spacing of a block stay together. Its recess and suspension markers are removed. Use History to restore an earlier revision.',
        'In Plan staff, choose Add published teacher or Custom teacher for planning only. To replace a planning name, choose Link a planning teacher. Select both names and verify the person. A shared phone number does not establish identity. Check the saved lessons and Card Pit after linking. Before applying, resolve all planning teachers and use school times.',
        'For support staff, use Add teacher and Review staff link. In Plan staff choose Add from Contacts. To keep an existing guest’s cards, choose Link a planning teacher to Contacts. Check both names, the date and the status before you save.',
        'Use Add guest teacher for a local planning name. For a permanent record, save the plan first. Choose Add teacher, then Add new teacher. Enter the basic name, mobile and employment modifier. Check the SRE default. Review similar names before you confirm a different person.',
        'To keep a guest’s cards, select that name under Planning teacher to link. Check both names and the number of cards, including the Card Pit. Confirm they are the same person. Review private instructions under the original name before assigning them again. Choose Add a separate teacher only for a different person.',
        'Create inactive teacher saves one inactive contact and adds the teacher to this draft. Ask a Contacts administrator to complete the record. If the reply is lost, choose Retry same creation. After closing the plan, check Contacts and the draft before starting again.',
        'Inactive Contacts are for planning only. Move their duties to the Pit before Apply. Only an active Contact can take a duty without a class or teaching group. A manager must check each duty before Apply. This adds no relief eligibility or R. MK staff and ambiguous matches are excluded.',
        'Choose Suspend teacher or class. Select the periods and give a reason. Suspending one teacher leaves the other teachers on a shared lesson. Suspending a class parks the entire shared lesson. A grey mat keeps the reason. Removing a mat leaves the cards in the Pit.',
        'Choose Both to see teacher and class grids. Drag the divider sideways to scroll both grids or vertically to resize them. Use the bottom handle to change the total height. Close Card Pit to gain space. Expand grids keeps Edit cards, Undo and Redo available.',
        'When the Pit contains cards, select Focus Pit. Search by teacher, class, subject or room. Select one card and choose Show grids. Your filters stay in place. Select a destination to place the card.',
        'Select a card and its destination, or drag the card. Arrow keys skip comparison rows. Enter or Space places the card in the selected cell or Card Pit. Escape cancels a move. Moving from a lesson block changes only the chosen period.',
        'In Edit multiple cards, blank fields keep existing values. When filling a teacher row, New Class applies to empty periods only. Use Clear group to remove a teaching group. You can put a replacement lesson over a suspension mat.',
        'Under Add lesson, choose Fill empty periods only to skip occupied cells. To prepare several unplaced cards, choose Keep in Card Pit and enter up to 100 copies.',
        'Use Manage recess to add breaks. Move a single class or choose Move level together for forms with the same level and recess. Custom classes move separately. Review affected lessons before moving a break. Check the Pit for displaced cards and parked recesses. Reset recesses restores the original breaks. Check Recess supervision in Changes and again before Apply. A moved break changes supervision only where the rule follows the timetable. An officer must still assign cover.',
        'On a phone, open Plan tools for Files and Plan settings. Edit cards contains lesson, recess and suspension actions. Open Grid and absences for comparison and refresh.',
        'Use Compare day timetable to see the original lessons beside your changes. Compare plan start refers to a separate starting plan. Check both the start and end times. Expand Earlier lessons without matching times to review periods that moved or changed length. If the original times are unavailable, check the school timetable before deciding. Earlier cards cannot be dragged. In an expanded view, use Escape to cancel a move or return to the plan.',
        'Managers can choose Refresh absences without losing draft changes. If verification fails, retry before assigning cover. Apply checks again. Move or park new lessons that conflict with reported periods. An unchanged lesson can still need relief. Weekly workload estimates use this plan for the selected date and baseline lessons for the other days. Check unavailable values and cap warnings. Relief is excluded.',
        'To change only a group, choose Edit multiple cards, then a class. Under Period choose Choose several. Enter 2,4 for P2 and P4. Select Change fields and enter New group. Check the number of changed and created periods before Update draft.',
        'Choose Edit multiple cards to change matching periods together. Undo and Redo work until the revision is saved. The Excel day sheet excludes unplaced cards.',
        'In Files, choose Export day to Excel for this date alone. Suspended marks a teacher or class even if a replacement lesson occupies that period. The workbook omits suspension reasons. Review the edited periods and any cells marked Moved or removed.',
        'Administrators can use Export plan week to Excel when the original import, selected week and lesson times still match. Older plans may have no source record. Use Export day to Excel if the week cannot be verified. Check the source dates and the draft status before sharing.',
        'In History, a manager can choose Inspect to read an earlier version without editing, including on a past date. During editing, use Review on a saved draft to compare a version before restoring it. Check teacher changes, including links that changed under the same name. Inspect saved grids and cards lets you search teachers, classes, the Card Pit and suspension mats. Compare the cards that will disappear before restoring.',
        'After a reset, open Reset history and preview the archived revision. Compare both grids, the Card Pit and suspension mats. Search only filters the preview. Check the date and both revision numbers. Tick the review box and choose Restore revision to back up the current plan and restore an unconfirmed draft. For an interrupted edit, Review saved version shows the starting point and leaves the unsaved copy in your tab.',
        'Selecting a period in Classes affects lessons with class rows. Standalone teaching groups and lessons without classes stay unchanged. Check how many cards are outside the current view before applying.',
        'In Add lesson, search the published subject and venue labels or type your own. Subject, Venue and Group each accept 500 characters. The class list accepts 120 characters. A long paste is refused as a whole. Shorten the original text and try again.',
        'In a team lesson, select the teacher to replace. Check the selected name before moving to another teacher. Moving the lesson to a different time or the Card Pit moves the team. Open a displaced lesson in the Pit to review its linked relief.',
        'For a level recess move, review all affected classes, including any hidden by search. Check the old and new times. A lesson sent to the Card Pit no longer occupies its period. Opening Move recess starts with one class.',
        'When a workbook heading points to Full text, find the sheet and cell in that tab. Read the parts in order. Print with the row and column headings so each section keeps its date and teacher or class.',
        'Use All rows to move a card beyond the first 15 rows. On a phone, use the range selector beside each search field. A search in the teacher grid leaves the class grid unchanged.',
        'If another planner saved while your edits were interrupted, select Merge changes when available. Compare the original, your change and the current version. Choose each disputed field. Create merged draft keeps the result in this tab. Preview it and save separately. If both copies changed a lesson that may have been split, compare the complete copies. Keep one and repeat the missing edits before saving.',
        'Before changing dates, wait for a pending save. If its reply is missing, select Refresh plan and read the result before trying again. Signing out clears recovery copies for every date in this tab. Save or download any drafts you need first.',
        'Open Files and download recovery JSON before making large changes. Store it securely. A large V2 backup above 8 MiB needs the current planner. Check that the import preview opens and matches the draft before closing the tab. To recover, start editing, select Import JSON, review the date, names, timings and warnings, then replace the draft. In Review native setup compare any new teachers, classes and period times. Restore compatible setup and lessons adds unlinked teachers and uses the file times only in this draft. A manager must resolve teacher links and school times before Apply. Check each parked recess in the Card Pit. Place it on the grid or reset it before relying on its original time. Review existing relief separately. Keeping the original lesson or converting cover to a timetable card does not file an absence or assign relief. Preview and save separately.',
        'Before replacing a draft, review current cards that change or disappear, including teachers missing from the file. For a shared class check each linked class and its group. A manager must review new class names. For a Classic file with an embedded workbook, the browser checks the selected sheet and weekday locally. Check the school week if prompted.',
        'Review teachers with no cards separately from teachers missing from the workbook. To retain other teachers, choose Keep teachers outside the workbook. This parks any current lessons replaced for workbook teachers. Replace all removes other lessons from the draft. Review the list before continuing.',
        'Classic can keep a continuous suspension for one teacher or one whole class. For group suspensions, separate ranges or recess, keep the V2 recovery file. You also need it for marker reasons and identifiers.',
        'If a saved plan has linked cover, choose Review existing relief. Keep or replace the covering teacher, restore the original teacher or make the current teacher permanent on that card. Use Remove cover to Card Pit to return the original lesson and park the cover. Check the period and any displaced lesson before continuing. Older files may only identify the original teacher. Classic export drops these links.',
        'After reloading the same tab, compare recovered edits with the online plan. Start editing and choose Use my draft only after checking the date, teachers and version. A tab copy expires with your session. Keep a secure file for longer recovery.',
        'For an existing plan choose Start editing. Use Add lesson, or select a card and choose Edit selected. Check the teachers, class or TG, subject, periods and room. Mark any suspended lessons and choose Update draft.',
        'Check Teachers and Classes. Use Changes or Preview draft to review possible overlaps. A repeated class, TG or room label in the same period may be intentional for team teaching, split groups or combined classes. Suspended lessons are excluded. Check different spellings and combined labels yourself.',
        'Correct unintended overlaps. Choose Preview draft, then Save draft. The overlap list is advisory. Use Finish editing when ready to hand over. Choose Back to dates to find another plan.'
      ], ['Only one editor holds the date at a time. If access expires, refresh and compare the saved version before reapplying any local work.', 'If no staff list is available, ask the duty officer to prepare the date or check the published Deploy plan.']),
    chapter('stapler-review', 'Confirm, apply or recover a day plan', 'Approved planner and duty team', 'Roster › Shared STAPLER › Changes and History',
      'Confirm records agreement. Apply changes the working timetable and immediately shows it to all Roster users. Daily Notify releases relief assignments separately.', [
        'Open Changes and review Teacher and time changes. Check each affected teacher and interval against Day start. Managers can also check Current Roster. A lesson split into several cards may still cover the same time. Resolve missing links or clock differences before using totals.',
        'Review each class, teacher and suspended period on the saved draft. Select Confirm plan and verify the new version. Saving, restoring and confirming keep the last applied timetable visible.',
        'Open the date for editing as an Admin, duty officer or sponsored planner with Apply access for that plan. Check Changes to Roster. A restored lesson can have a new card link even when the timetable stays the same. Check Changed card links and review existing relief before applying.',
        'For a split lesson, keep one original card. Check the class, subject and teaching team across all original periods. Review each room separately. An unchanged period keeps valid cover. A removed period can reopen a gap.',
        'Before confirming, check the number of confirmed venue bookings affected by the saved version. Review conflicts in Venues. Choose Apply to Roster and check the date, version and replacement. Approve cancellations only if authorised. If the review changes, refresh and check again. Apply does not publish the relief roster.',
        'If Roster reports changed school times, download your local draft first. Refresh Roster and review the plan against the new hours before applying it. Check Venues after applying a suspended timetable. A new lesson can displace a room booking. Inspect the resulting timetable and existing absences. Check availability and weekly R for newly added staff. Allocate relief and use Daily Notify when ready.',
        'To recover an earlier version, open History, review its cards, staff and period times and choose Restore as draft. A plan manager must restore changes to staff links or timings. Check the result and confirm it again before any new application.'
      ], ['You cannot alter a period that has started. Review remaining duties and pending colleague requests. Previously issued relief stays on the last Daily Notify record until the next release.', 'Restoring a draft leaves the operational timetable in place.']),
    chapter('roster-offline', 'Work offline and reopen a backup', staff, 'Roster › Download STAPLER',
      'Download the tool before the connection is lost. Each tool saves its own files. Neither publishes, sends messages nor syncs changes back to Roster.', [
        'Choose STAPLER v4.3 for a single day or Roster V2 offline for the V2 relief rules. Authorised officers can include a copy of the selected day in the V2 file. Select Download HTML and open it in a desktop browser.',
        'In Classic, choose Start blank plan or select a Teachers Summary, week, weekday and matching date. Choose Load day. Use Save Plan State or Save Relief State before switching dates.',
        'In V2 offline, choose an empty weekday and select Import aSc. Check the week and select Use this day. Review Staff, Timetable and Absences before running Auto relief.',
        'Check Teaching group only when a lesson has a group but no form class. Earlier imports can have a single label for either. Check the source before changing the label.',
        'Shared cover needs a single identified venue. If you see a warning about an earlier decision, review the room and each affected lesson. Choose Release earlier decision to reopen the periods separately. Check both classes before publishing.',
        'If a saved decision no longer matches the timetable, open Relief and choose Release earlier decision. Select the period and confirm. The absence stays in Absences until you edit or delete it. Peer cover stays protected.',
        'Use Compare baseline for a temporary check. Close it to discard the comparison. In V2, choose Save HTML copy or Export JSON to keep local dates.',
        'Before closing V2 offline, check that the downloaded file opens and contains your latest changes. Select I verified my saved copy to clear the warning. If you edit again, save and check a new copy.',
        'Use Open JSON in the matching tool to resume. If V2 rejects the backup, your open plan stays in place. Choose a valid STAPLER JSON export.'
      ], ['Classic saves one selected date. A V2 offline backup can hold several local dates. Each Excel export covers just one day.', 'Anyone with a populated file can read its contents. Keep it in approved school storage.']),
    chapter('daily-excel', 'Export a complete day to Excel', duty, 'Roster › Assign Relief, Daily Notify or Shared STAPLER',
      'Use the day export when another officer needs all teachers and classes, even if you are looking at a single period.', [
        'Select the target date. In Assign Relief, Class view or Daily Notify, choose Export day to Excel. Open the file and check Relief, Relief teachers, Classes and Absent teachers.',
        'In Shared STAPLER, select Export day to Excel. Check Plan, Teachers and Classes. Inspect the date, version or draft label and suspended lessons.',
        'In Roster V2 offline use Export plan Excel for the timetable and Export day to Excel in Relief. In Classic choose Export Plan Excel or Export Relief Excel.',
        'Check the date on every sheet and verify one class against the screen. Use Export table only when the current table is what you need.'
      ], ['A workbook is a snapshot. Exporting does not confirm, apply or publish a plan. Keep editable backups separately.']),
    chapter('statistics', 'Check relief load and explain a decision', duty, 'Roster › Workload, Statistics and Allocation log',
      'Use the saved run to explain a particular assignment. Current settings may differ from those used that morning.', [
        'Open Workload on the relevant date. Compare the working duties with the publication. Check any combined lessons before counting extra relief.',
        'Open Statistics and select This week, Year to date or a shorter range. Check the teacher and date before comparing totals. Unavailable means the record cannot establish a total. A count labelled known includes only supported entries. Timetable absences exclude reports awaiting confirmation. Published charges show recorded assignments. They do not establish attendance. An opening balance replaces earlier charges, so do not add them again.',
        'In Activity details, Admin can look under Published as (if different) for the name used when a duty was published. Check the teacher and date if the current draft uses a new name.',
        'When names match, check the record number beside each teacher. Use Teacher record in Activity details to find the same person. The numbers apply only within this report. They can change with the date range or your access. Use Compare Classic to check identities across files.',
        'In By teacher, Days with unknown periods counts each affected date once. Known periods still count. If two teachers have incomplete records on Monday, Running totals counts two teacher days. Check Activity details before using the figures.',
        'An Admin can use Compare Classic to check an unfiltered Statistics workbook or report JSON on this device. Review differences in coverage before comparing totals. No records are imported. A Classic opening proposal needs a separate review in Opening balances.',
        'A matrix identifies teachers by name. If a name matches different staff records on separate dates, check identities against the original records even when the counts agree.',
        'In Compare Classic, check the teacher identities even when totals match. With a Classic Statistics JSON file, open Reported periods by teacher ID. None recorded means the file supplied an empty list. Unknown means the original periods could not be verified. Check missing dates separately.',
        'In My Relief Duties, choose Why this duty? beside a lesson to read its recorded decision. This does not acknowledge the duty. Older entries can lack evidence.',
        'In Allocation log, choose the roster date and Download daily log for one plain text file. It lists visible publications in order. For example, 2 January 2027 gives 2027 01Jan 02 - log.txt. Download text saves an individual record.',
        'Not required means no relief is needed. Held means the officer left a manual blank. Download full duty history saves a separate private file. Do not share that file with staff.',
        'An Admin can check the upload in Allocation log. A reservation has not started writing. Hiding the roster prevents a new write. A write already in progress can finish. Check an unverified file in Drive before trying again.',
        'Open How relief works. Choose My calculations for your weekly relief quota and published charges. Open Formula and terms to check the values. The calculation uses full precision. A previous date can have a different opening balance.',
        'Choose Business rules. Check the source, date and revision. Review the group order and limits. Expand How preferences work and Period and subject rules. The current rules can differ from the rules for a past run.',
        'Choose Read a log. Select Open allocation log, select the date and choose View log for the publication. Find your class and period.',
        'For school copies, connect as an administrator with the configured staff reader group and a dedicated Shared Drive folder. Leave the tab open. Retry pending checks the saved file before uploading. If a change is unresolved, keep the earlier copy and check with the administrator. Hiding a date does not recall a shared file.',
        'Run by identifies who started the automatic choice. A manual override records who changed it. A peer exchange is a separate agreement. Published by identifies who released the timetable. A later run that keeps the choice does not replace the original operator.',
        'Use Copy prompt for the current rules and questions only. A log may reflect earlier settings. Check the recorded decision first. Remove names and private details before sharing any extracts.'
      ], ['Keep private run reports with authorised staff. A staff facing reason must contain no absence details.']),
    chapter('archive', 'Compare published versions of one day', duty, 'Roster › Archive',
      'Use the archive to check what changed after the first release.', [
        'Select the date. Open Archive and choose a version under Publication. Check its time in Singapore.',
        'Find the period and class. Compare the relief teacher, absent teacher and source with the later publication.',
        'Check Daily Updates for the visible roster. For a correction, edit the working day and review Daily Notify before publishing.'
      ], ['Selecting an older publication for review leaves the current release in place.']),
    chapter('daily-updates', 'Prepare the daily report', duty, 'Roster › Daily Updates',
      'The first visible report is a record of the original release. Check later corrections separately.', [
        'Select the date. Use Refresh report and compare the first visible release with the latest duties.',
        'Check the authorised recipients and contents. If available, choose Download report (.txt) or Download email draft (.eml).',
        'Review the email draft in your school mail client before sending. Check the delivery history first to avoid sending it twice.',
        'If the school mail relay is connected, an Admin can select Send automatically in Recipients and report settings. Review the time, recipients and whether the change applies to one date or to school defaults. A date override takes priority.',
        'Automatic email uses the first visible report. It can leave only on the report date, while visible, within one hour of the chosen Singapore time. A separate school relay account receives a copy. If delivery is uncertain, verify the sent message before taking further action.'
      ], ['A saved time or downloaded email draft is not proof of a sent email.']),
    chapter('whatsapp', 'Review Roster messages', 'Admin, Power User or today’s duty officer', 'Roster › WhatsApp Inbox',
      'Replies go from the school number. Check the full recipient before sending any message.', [
        'Open WhatsApp Inbox. Find the conversation, check the number against Contacts and read the latest inbound message. Use Refresh conversation if needed.',
        'If another officer changes the conversation or a new message arrives, review the latest activity and assigned officer. Check your draft before choosing Review reply again. A handoff, resolution or removal also requires a current review.',
        'For an open reply window, enter the text and select Review reply. Check the number and message, then choose Send reply. After the reply window closes, use an approved template.',
        'If you lose a reply confirmation, leave this tab open. Choose Check original reply. Check the conversation before considering Retry same reply. Text and template drafts are separate and clear when you close or reload the page.',
        'Sending means the request is in progress. After one minute without a result, check the conversation before retrying. Roster does not automatically resend. Accepted means Meta took the request. Sent means WhatsApp sent the message. Only Delivered confirms arrival on a device. Read means WhatsApp reported a read receipt.',
        'Rejected means the provider refused the request. An Admin can retry an eligible rejection once. Daily Notify follows the retry. Both attempts remain in dispatch history.',
        'Failed means delivery failed. Before a permitted resend, check the number beside the failed attempt and the proposed destination. Uncertain means delivery is unknown. Check with the teacher before acting. A bell change cannot release another copy while the outcome is uncertain.',
        'Keep the conversation visible to see delivery updates. The Inbox checks pending replies up to eight times. Automatic checks leave your draft in place and never resend a reply.',
        'If delivery still shows as pending, choose Refresh conversation. Check the latest status before sending again. A delay alone does not mean the reply failed.',
        'Mark the conversation read or choose Resolve after the work is complete. Choose Reopen if follow up is needed.',
        'As Admin or Power User, inspect WhatsApp dispatch for delivery status. A queued job can still fail. Investigate uncertain results before any retry.'
      ], ['Only an Admin can enable automatic dispatch. Review the sender, destinations, template links and message categories before making a live change.', 'Send test sends a real message. Use only the agreed test recipient.']),
    chapter('whatsapp-settings', 'Check the school sender and test a notice', manager, 'Roster › WhatsApp settings and WhatsApp testing',
      'Keep connection checks separate from live sending. A manual test can reach a real phone even when automatic dispatch is off.', [
        'In WhatsApp settings check the sender, callback status and latest signed event. As Admin, use Check connection to refresh the number and templates without messaging anyone.',
        'Review Notice categories and the schedule. Check any warning about missing approvals. As Admin, review the choices and confirm Save settings.',
        'Check each notice in Venues WhatsApp. With both switches on and a checked sender, GSiS rechecks pending approval requests and timetable cancellations once when the saved catalogue is at least 15 minutes old and the queue is idle. Check dispatch history for delivery.',
        'Check Venues email separately. Look for the last relay check and the oldest waiting notice. Mail service acceptance does not confirm inbox delivery. Ask the school sender to check an uncertain result before taking action.',
        'If approval is still pending, review the other categories first. Refresh from Meta under WhatsApp testing replaces the full catalogue and can make other notices eligible.',
        'Open WhatsApp testing. Choose Refresh from Meta if needed. Select an approved template and use test data. Choose Review test. Check the agreed recipient before selecting Send test.',
        'As Admin, choose Connect and enable only when both dispatch and the school menu should go live. To change dispatch alone, open WhatsApp dispatch and choose Enable dispatch or Disable dispatch.',
        'Check the status and dispatch history. Confirm receipt separately if the outcome is uncertain.'
      ], ['A connection check verifies the sender. Incoming replies and delivery receipts also depend on the callback.']),
    chapter('roster-config', 'Set rules and recurring instructions', admin, 'Roster › System config',
      'Review settings before the first duty run of a term. Check which dates and staff each change affects.', [
        'In System rules, open Duty SMC WhatsApp summaries and Edit summary times. Enter Singapore times separated by commas or spaces. Evening checks cover tomorrow. Morning checks cover today. An empty field switches off that group of checks.',
        'Restore default summary times puts the Classic times in the draft. Review times, check both lists, then Save summary times. This applies to all dates immediately. Cancel changes in the outer window cannot undo it. Removed times lose their queued summaries and retry options. Check dispatch and both categories separately in WhatsApp settings.',
        'Open System config. Review staff groups, layer order, exclusions and limits for total, relief and consecutive periods. Check any date specific settings before saving.',
        'Under System rules, check Periods requiring relief. P0 through P12 are selected by default. The timetable and bells determine which periods you see. Unticked lessons still count as teaching. Existing duties remain for review. Settings saved outside the displayed range are retained.',
        'An employment restriction removes a period from a group. It cannot open a period outside the general selection. The saved wildcard patterns govern excluded subjects and breaks in consecutive teaching.',
        'Use Absence types to check each type, its timing, permitted periods and required details. Deactivate a type to keep it out of new reports while preserving previous entries. Leave School Early can queue a notice for duty SMC on the first report when enabled.',
        'Save absence types after editing or reordering the list. If Unsaved changes appears, cancel the discard prompt to keep working. A failed save keeps your changes on this page.',
        'In Recess Regression choose fixed periods for a level or select Follow timetable. Check every affected date, class and period. An applied STAPLER break takes precedence over a recorded level default. A blank time needs review. None means no break. Fixed periods stay unchanged. Check the classes and confirm the classroom separately if it is blank. Review existing decisions in Assign Relief before removing a plan.',
        'Save name changes the group name for all plans. It keeps the current plan open without saving its dates or periods. Choose Activate for a new plan or Save changes for an existing plan. Clear resets the plan and keeps the group name.',
        'In Review recess changes, check added and removed periods together. A move can remove an old duty and add a new one. Already in another plan means the same class and period share a duty. Check who is assigned before publishing.',
        'In Custom Notifications choose Add directions. Check the draft and published matches. A selected class, level and teaching group must occur together in the same lesson. Existing rules keep their original matching behaviour. Use Pause when the instruction no longer applies.',
        'Teaching group names can recur across classes and dates. Check Teaching group scope. Choose Limit to class or enter each class on a separate line. Choose Include all matching classes only if the instructions apply wherever the group name matches the filters. Loaded dates cannot show every future match.'
      ], ['Check one affected date and one unaffected date. Older publications retain their recorded instructions.']),
    chapter('roster-health', 'Recover from a missed draft or failed save', admin, 'Roster › System Health',
      'Use the recorded outcome and Singapore time to decide what needs a fresh check.', [
        'Choose Check again. Check the roster date, latest draft outcome and next check. A report receipt and a draft run are separate records.',
        'Choose Storage and monthly checks. Select Storage breakdown to see the size of saved data across all dates. Each STAPLER revision counts once. Baseline imports and weekly patterns appear separately. The total covers only the listed content. It is not a bill or a measure of remaining space.',
        'Select scheduled checks, absence report receipts or daily mail receipts. Open a month and use More records to inspect results older than 30 days. Relay acceptance alone does not confirm delivery. Times are in Singapore time. This view keeps the original receipts in place. It does not delete data or rerun anything.',
        'From 4 pm Singapore time the scheduler checks the next calendar day. For example, a Friday evening check can show no active timetable for Saturday even when Monday is saved. Check the next saved date. If a lesson is missing, open Baseline Timetable and inspect Roster days. An earlier check keeps its original result after a later upload.',
        'The duty summary goes to verified officers for the roster date. The first evening check is at 4 pm Singapore time. Later routine checks send an update when absences, cover, peer arrangements, availability warnings or publication status change. Check the 6.29 am allocation separately from the 6.30 am outcome. An uncertain send needs review before any repeat.',
        'If a duty summary or its manual retry shows Sending or Uncertain, check the provider result first. Later checks hold summaries for that officer and date. Other officers remain independent. Never repeat an uncertain send.',
        'For a failed draft, check the timetable and staff availability. Open Assign Relief and use Fill gaps to retain existing choices.',
        'For a missing absence response, look for the report before adding another. Use Retry same report on the original form when available.',
        'Review Daily Notify and the published result. In WhatsApp dispatch, compare Duty date with When and Due. Older summaries could go out days early. A blank duty date gives no evidence of the target. Check recipient and status before assuming a summary is missing. A matching earlier submission can prevent a repeat.',
        'A colleague request includes lesson times and the recorded venue. For a partial cancellation, check both the cancelled periods and those still assigned. If a notice is sending or uncertain, check delivery before taking action. Provider acceptance does not prove the teacher has read it.'
      ], ['A successful draft still needs an officer to review and publish. If the problem persists, report the date, time and exact warning without copying private records.'])
  ]
};

const venues = {
  id: 'venues',
  title: 'Venues',
  summary: 'Find a room, request a booking, review clashes and manage room availability.',
  chapters: [
    chapter('book', 'Book one period or a weekly series', staff, 'Venues › Book a venue',
      'Sign in with your school account. Check Booking policy on Room dashboard. Any room can have owners or open without one. A pending request holds the time while you wait for a decision.', [
        'Choose the date. Open rooms appear first. Choose Show closed rooms to include rooms that cannot be booked. If all rooms are closed, choose View room schedules to check timetable use and reservations. Administrators can choose Manage rooms to review booking settings.',
        'Use Find a room to search by unit or name. Check capacity and booking conditions.',
        'Select the first and last periods in the same room. Each period lasts 30 minutes. The booking day runs from 07:00 to 18:00 Singapore time.',
        'Timetable entries show their original period number and actual start and end times. A custom P1 can overlap more than one booking period. Check the times before selecting a room.',
        'For a weekly booking, choose Repeating and set Weeks. Include the first date in the count. For example, 3 means this date and the next two weeks.',
        'Choose Review booking. Check the room, date, periods and group size. Add a purpose or preparation note if needed. Only an Admin can book for another school account.',
        'Select Save or Request approval. Check each date under My bookings before announcing the venue.'
      ], [
        'With No owner, every available date confirms immediately. With Confirm and notify owners, the first date confirms when free and later dates require approval. With Require owner approval, each date needs a decision.',
        'If the last assigned owner loses Venues access, the room closes. Ask a Venues Admin about access. You can still cancel an existing booking.',
        'If one date clashes with a lesson, closure or booking, split the series around that date. Naming a room in Calendar does not reserve it.'
      ]),
    chapter('venue-history', 'Amend or cancel a booking', staff, 'Venues › My bookings',
      'Decide whether to change one date or cancel the rest of a series.', [
        'Use Show to select the status. Set From date and To date. Type all four digits of the year. You can leave either date blank. Choose Clear filters if the entry is missing.',
        'After a change to the baseline or applied suspended timetable, refresh My bookings and check Cancelled bookings. A new clash cancels the affected confirmed booking unless it has already ended. Shared spaces and buffers count. Other dates in a series stay booked if they do not clash.',
        'Look for “Cancelled · Baseline timetable conflict” or “Cancelled · Suspended timetable conflict”. Book another available room. Email and WhatsApp notices explain which timetable changed. Check the website even if no notice arrives.',
        'An existing pending request still needs a decision when you amend it in the same room. If you move it, check the new room’s policy. Keep the first occurrence before the others. To change the order, review the affected bookings with the room owner first.',
        'Choose Amend to change one occurrence. Select whole periods for the changed booking. Check the approval message before saving. If all details match the original, the action stays disabled. Choose Cancel to close the form and keep the current approval.',
        'To release one date, choose Cancel and confirm with Cancel booking.',
        'To release this and later active bookings in the same series, choose Cancel remaining. Check every listed date, room and period before selecting Cancel series. A later booking may have moved to a different room.',
        'Check Cancelled bookings and the dates left in Upcoming. A cancelled or declined entry cannot be amended.'
      ], ['Older bookings may show exact times. You can cancel them without changing those times.']),
    chapter('venue-approval', 'Approve or decline a request', 'Admin or assigned room owner', 'Venues › Approvals',
      'An Admin can review all requests. A Power User can decide requests only for their assigned rooms. Check Approvals even if no message arrives.', [
        'WhatsApp and email are for notices only. Use the review link or open Venues and sign in with your school account. Approve or decline on the website. Opening a link or replying to a message does not decide the request.',
        'Open Approvals. If column filters hide all requests, clear them in the column headings. Check the requester, room, period, purpose and group size.',
        'Use Room dashboard to check lessons, setup time and nearby bookings. Review each date separately.',
        'A Timetable conflict blocks approval if a lesson overlaps the room, a linked space or the turnaround time. Ask the organiser to amend the request or select Decline to release the slot.',
        'Select Approve to confirm or Decline to release the slot. Check the date again in the confirmation. A request you made yourself still needs a separate decision.',
        'If the timetable or room changed while you reviewed a request, refresh and check availability again.'
      ], [
        'For a room you own, open Room dashboard and select Booking policy. Choose Confirm and notify owners or Require owner approval. Check Owner notices for current and upcoming confirmations in rooms using the first option. These notices need no decision.',
        'In Roster, WhatsApp settings shows Venues WhatsApp. Automatic dispatch and Venue bookings must both be on. Check each message type for its own approved template. Confirm delivery in dispatch history. Always check Approvals and Owner notices in Venues.',
        'Only an Admin can amend a booking for someone else, set room owners, or change a closure or timetable block.'
      ]),
    chapter('venue-setup', 'Open a room and set booking rules', admin, 'Venues › Room settings',
      'Deploy supplies the published room register. The same ownership choices apply to every room. Existing bookings keep their status when the policy changes.', [
        'Check the unit and room name. Ask the Deploy planner to add or change rooms and publish the plan. A draft does not change the rooms here.',
        'When Deploy reuses a unit, check its existing bookings before reopening it. An earlier reservation can still block the same space. If the previous room is unclear, check capacity, owners and links on the closed room before you open it.',
        'After a rename, update Roster before you reuse an old room label. A current match takes priority. If a label is missing, Venues checks the previous eight Deploy publications and accepts only the same room in the same plan. Check the affected periods on Room dashboard.',
        'In Room settings, select Edit. Under Room ownership, choose No owner to confirm every available date, including repeats. To name owners, choose Assigned owners. Tick at least one current Venues Power User under Room owners. Manage Power User access in Users.',
        'For assigned rooms, choose Booking policy. Confirm and notify owners lists the first confirmation in Owner notices. Later dates require approval. Require owner approval sends every date to Approvals. Rooms previously marked special keep approval until you change the policy.',
        'When booking receipts are enabled, the holder receives email for confirmations, amendments and cancellations. Owners in notify mode receive a separate notice. Check the signed in booking for preparation remarks. Timetable lessons alone do not send confirmations.',
        'If approval is pending, changing owners queues a notice for each newly assigned Power User through the enabled channels. An owner who stays assigned and the person who booked do not get repeat notices. Ask the new owner to check Approvals.',
        'Choosing No owner removes assignments when you save. An Admin can decide existing pending requests. Removing the last owner’s Power User access closes the room. Review ownership before reopening.',
        'Set Capacity or enter 0 if unknown. Set Buffer from 0 to 180 minutes. Link rooms that cannot be used together under Shared space. Add booking conditions. A closed linked room can still have reservations. Keep that link unless the rooms can now be used together.',
        'To update room settings in Excel, use Export All and keep the hidden room IDs. Leave the Shared space unit unchanged to keep the same link. Clearing that cell removes the link. If several rooms have the same unit, choose the exact room in Edit venue.',
        'If a new link or buffer would make an existing booking clash with the Roster timetable, the change cannot be saved. Check both rooms. You can shorten the buffer or remove a link to reduce an existing clash.',
        'Check the selected owners and policy. Set Open for bookings to Yes and save. Check this room and any linked rooms on Room dashboard.'
      ], [
        'For Excel changes, match the unit number and use Yes or No for Open. Imports keep current owners and approval rules, including when you use an older workbook. Change ownership in Edit. Omitted rooms remain.',
        'If two retired rooms still link to each other, resolve open bookings and blocks on both. Choose Edit, Remove shared space and check both names before removing the link.',
        'Close a published room to stop new bookings. Only Deploy can retire a room. Venues keeps historical room names and bookings for review.'
      ]),
    chapter('venue-blocks', 'Reserve timetable use or close a room', admin, 'Venues › Room dashboard',
      'Check the applied Roster timetable first. Add a manual timetable block only for use that is missing. Use a closure for maintenance.', [
        'Choose the room and date. Check Occupied times, including pending bookings and linked spaces.',
        'Resolve any existing clash with the booking owner first. Move or cancel an affected booking only after checking the correct occurrence.',
        'Choose Add closure or Block timetable. Set the times, reason and number of weeks if it repeats.',
        'Select Save. The block takes effect immediately. Check its first and last dates in Room dashboard.',
        'For a manual block, use Amend or Cancel under All bookings. Correct a Roster lesson in Roster.'
      ], ['If a room will stay closed indefinitely, use Room settings to stop new requests.']),
    chapter('venue-dashboard', 'Explain why a room is unavailable', staff, 'Venues › Room dashboard',
      'Use the dashboard to distinguish an occupied room from a buffer, a timetable lesson or a closure.', [
        'Choose Today or select a date. Set From and To to cover the full time you need.',
        'Check Availability in the rooms table. If a room is Busy, compare Occupied times and the buffer. A different unit beside a time means a linked space is in use.',
        'After a timetable change, refresh Room dashboard. Check Occupied times and Room bookings for the new lesson. Select Include cancelled and declined to check which reservations the timetable displaced.',
        'Under Room bookings, set Through for the last date to check. Use Find rooms, then select rooms individually or choose Select filtered. Clear rooms removes all selections.',
        'Use Show more for further entries. The list covers the selected dates. From and To control availability for the first date only.',
        'Open Book a venue for the grid and its key. Pending and Booked both reserve time. Buffer protects the gap around a booking. Timetable and Closed mark unavailable periods.'
      ], ['Staff can check availability without seeing another person’s full booking details. Ask an Admin or the assigned room owner to review the date and room if needed.'])
  ]
};

const layout = {
  id: 'layout',
  title: 'Layout',
  summary: 'Read the published campus map, locate a unit in 3D and compare walking routes.',
  chapters: [
    chapter('campus-map', 'Find a class and print a campus map', staff, 'Layout › Campus map',
      'The campus map uses the published Deploy plan. A draft change in Deploy will not appear here until publication.', [
        'Choose Campus map. Check the published plan before looking up a classroom. If no published map is available, use 3D to locate a unit.',
        'Use the zoom controls to read the class and unit labels. Choose Fit to return to the full map.',
        'Check Venues without a unique map boundary for rooms the map could not place. Verify the unit against the published Deploy register.',
        'Use Print / Save PDF for the map or Export Excel for the mapped rooms. Check the result before sharing it.'
      ], ['For a misplaced class, ask the Deploy editor to check the room assignment and unit number, then verify the published map again.']),
    chapter('campus-3d', 'Explore a floor or find a unit', staff, 'Layout › 3D',
      'Use the building model to locate a room and check its position relative to nearby blocks.', [
        'Select 3D and open Controls. Start at Whole campus. Use Find a unit to search by room name or unit number across levels.',
        'Choose a result. Check the block and floor. Use Choose a level and Block focus to isolate the area. Turn on Show labels and cut away roofs and upper walls if needed.',
        'Drag to orbit, drag with the right button to pan and scroll to zoom. Switch between Top view and 3D view. Use Fit view to bring the scene back into view.',
        'For a slow device, open Graphics and choose Lighter. If the model fails to load, choose Open 2D layout when available.'
      ], ['Use Whole campus to clear the floor focus. Showcase moves the camera through the campus.']),
    chapter('walking-routes', 'Trace a route between rooms', staff, 'Layout › 3D › Walking routes',
      'Check the start, destination and floor changes before using a suggested route.', [
        'If 3D cannot load, use Walking routes for text directions on the error screen or open the 2D map. Choose Avoid stairs if needed.',
        'The campus map marks room positions. The 3D view uses separate entrances and approach points. Some rooms have a map position but no route to the door.',
        'In Walking routes, choose From and To. You can also open a room and choose Route here to set the destination.',
        'Choose Show route. Open Route options and directions to read the steps in order.',
        'Choose a floor to inspect each part, then All to see the complete route. Check the purple links for stairs or lifts.',
        'To compare a route without stairs, tick Avoid stairs and choose Show route again. Changing either endpoint or Avoid stairs clears the previous route.',
        'Use All paths to inspect the available connections. Choose Clear before planning a new route.'
      ], [
        'Dashed links need a check on site. A missing route can mean the connection has not been mapped.',
        'Confirm lift access, closures and step free access on site. For emergencies, follow the school evacuation plan.'
      ])
  ]
};

export const operations = [home, roster, calendar, venues, layout];

// Link each task to the next decision, including work completed in a different module.
const related = {
  'home/sign-in': ['home/workspace', 'home/module-roles'],
  'home/module-roles': ['home/module-import', 'deploy/deploy-access', 'contacts/contact-access'],
  'home/table-tools': ['deploy/workbooks', 'roster/daily-excel'],
  'calendar/calendar-year': ['calendar/calendar-excel', 'calendar/events'],
  'calendar/events': ['venues/book', 'calendar/calendar-series', 'calendar/parent-calendar'],
  'calendar/calendar-proposals': ['calendar/events', 'calendar/calendar-publish'],
  'calendar/calendar-notes': ['calendar/parent-calendar', 'calendar/calendar-publish'],
  'calendar/parent-calendar': ['calendar/calendar-publish', 'calendar/calendar-sync'],
  'calendar/calendar-publish': ['calendar/calendar-views', 'calendar/calendar-sync'],
  'calendar/calendar-sync': ['calendar/calendar-helper', 'calendar/calendar-publish'],
  'calendar/calendar-conflict': ['calendar/events', 'calendar/calendar-publish'],
  'roster/roster-home': ['roster/relief', 'roster/assign', 'roster/notify'],
  'roster/duty-roster': ['roster/roster-home', 'roster/roster-health'],
  'roster/absence': ['roster/relief', 'roster/lesson-cover'],
  'roster/relief': ['roster/ad-hoc', 'roster/assign'],
  'roster/requests': ['roster/absence', 'roster/relief'],
  'roster/baseline': ['roster/reuse-timetable', 'roster/staff-data', 'roster/roster-offline'],
  'roster/staff-data': ['roster/relief-budget', 'roster/availability'],
  'roster/availability': ['roster/assign', 'venues/book'],
  'roster/relief-budget': ['deploy/workload', 'roster/statistics'],
  'roster/ad-hoc': ['roster/notify', 'lord/adhoc'],
  'roster/lesson-cover': ['roster/requests', 'roster/duties'],
  'roster/assign': ['roster/availability', 'roster/notify', 'roster/statistics'],
  'roster/notify': ['roster/duties', 'roster/whatsapp', 'roster/daily-updates'],
  'roster/timetable': ['roster/availability', 'layout/campus-map'],
  'roster/stapler': ['roster/stapler-review', 'roster/roster-offline'],
  'roster/stapler-review': ['roster/daily-excel', 'roster/notify'],
  'roster/roster-offline': ['roster/baseline', 'roster/daily-excel'],
  'roster/daily-excel': ['roster/roster-offline', 'roster/daily-updates'],
  'roster/archive': ['roster/daily-updates', 'roster/notify'],
  'roster/whatsapp': ['roster/whatsapp-settings', 'roster/notify'],
  'roster/roster-health': ['roster/baseline', 'roster/assign', 'roster/notify'],
  'venues/book': ['venues/venue-history', 'layout/campus-map', 'lord/book'],
  'venues/venue-approval': ['venues/venue-dashboard', 'venues/venue-setup'],
  'venues/venue-setup': ['deploy/programme', 'venues/venue-blocks'],
  'venues/venue-dashboard': ['venues/book', 'venues/venue-blocks'],
  'layout/campus-map': ['layout/campus-3d', 'deploy/checks', 'venues/book'],
  'layout/campus-3d': ['layout/walking-routes', 'layout/campus-map']
};

const keywords = {
  'home/sign-in': ['login', 'log in', 'logout'],
  'home/module-roles': ['permissions', 'access control'],
  'calendar/parent-calendar': ['parent-cal', 'parent facing'],
  'calendar/calendar-sync': ['Google Calendar', 'resumable sync'],
  'roster/baseline': ['Teachers Summary', 'aSc 5 row', '4 row', '5row', '4row'],
  'roster/stapler': ['suspension', 'suspended plan'],
  'roster/ad-hoc': ['adhoc', 'relief teacher link'],
  'roster/roster-offline': ['STAPLER Classic', 'aSc 5 row', '4 row'],
  'roster/assign': ['automatic relief', 'auto relief engine'],
  'roster/availability': ['free periods'],
  'venues/book': ['reserve venue', 'room booking'],
  'layout/walking-routes': ['directions', 'stairs', 'accessible']
};

for (const module of operations) {
  for (const page of module.chapters) {
    const key = module.id + '/' + page.id;
    if (related[key]) page.related = related[key];
    if (keywords[key]) page.keywords = keywords[key];
  }
}
