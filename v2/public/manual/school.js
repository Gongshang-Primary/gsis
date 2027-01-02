// Screenshots are attached by module and chapter ID in the manual catalogue.
const chapter = (id, title, role, path, intro, steps, tips = []) =>
  ({ id, title, role, path, intro, steps, tips });
const staff = 'School staff';
const manager = 'Admin or Power User';
const admin = 'Admin';

const contacts = {
  id: 'contacts',
  title: 'Contacts',
  summary: 'Find staff, build a contact list, update a profile and make an email signature.',
  chapters: [
    chapter('directory', 'Find a colleague', staff, 'Contacts › Directory',
      'The directory combines contact details with assignments from the published Deploy plan.', [
        'Check the plan shown above the list. Choose Refresh if a new plan has just been published.',
        'Type part of a name in Search contacts. Choose Columns to show the details you need. On a phone, open Tools first.',
        'Open the TTb name to check the person’s details. Choose Call if a phone number is available.',
        'Select + to download a contact card. Open the file on your phone to add the person to your contacts.'
      ], [
        'Use Show inactive staff to check previous staff. Ordinary users see only the name and role for inactive staff.',
        'Importing a contact card twice can create duplicate entries on your phone.'
      ]),
    chapter('filters', 'Find a team and copy its addresses', staff, 'Contacts › Directory › Add filter',
      'Build a list from individual groups, teaching assignments or duties. Check who is included before using it.', [
        'Choose + Add filter. Select a category such as Levels, Subjects, Specialist, Dept, Committees, CCAs, PLT, Events, Duties or Groups.',
        'Type in Find a value and select the individual entries. Use Match ANY for at least one selected value or Match ALL for every selected value.',
        'Add more categories to narrow the list. For example, P3 and English together find staff who teach English at P3.',
        'Choose Show contacts using the count on the button. Check the filters and the names. On a phone, open Tools.',
        'Use Columns to show the email address you need, such as GSPS Email. Choose Copy column and select that column. Only visible columns are available to copy.',
        'Check the pasted addresses before using them. Choose Clear filters to start again.'
      ], [
        'Copy column skips blank values and removes duplicate email addresses. The address count can be smaller than the staff count.',
        'Keep exported lists within the school. Directory imports compare the workbook with the screen. Use Edit Info to change a saved profile.'
      ]),
    chapter('profiles', 'Edit a staff record or add a contact', admin, 'Contacts › Edit Info',
      'Match the person to the right school account before adding or changing a record.', [
        'Search for the existing TTb name. Check the staff member’s identity and school email to avoid creating a duplicate.',
        'Enter the verified GSPS email. Keep the CES and iCON addresses in their own fields. Select Save changes.',
        'For someone outside Deploy, choose Add contact. Enter the display name, add the school email if known and check the status. Confirm with Add contact.',
        'If a save is unconfirmed, keep the same screen open. Choose Retry save in Edit Info or Add contact in the new record form. The same request is checked again to avoid a duplicate.',
        'Return to Directory, refresh and check the record. Use Show inactive staff if needed.'
      ], [
        'For staff from Deploy, a Contacts status change lasts until the next publication. Correct lasting changes in Deploy. Select the published status to clear the override.',
        'Power Users can inspect active profiles. Only an Admin can change another person’s details.'
      ]),
    chapter('personal', 'Update your own details', staff, 'Contacts › DIY edit',
      'Your signed in account must match one active contact.', [
        'Check the displayed name. If your record is missing or belongs to someone else, ask a Contacts Admin to check the GSPS email link.',
        'Edit Preferred Name and Mobile No. Enter a unique eight digit number starting with 8 or 9, or leave it blank. Only an Admin can change the school email link or statutory name.',
        'Select Save changes and wait for confirmation. If you see Retry save, check the values and try again.',
        'Your details change immediately. Pending automatic Roster and Venues notices check the same staff record and school account before using the new mobile. Earlier messages stay on record without sending again.'
      ], ['Reload can discard unsaved changes. Check the saved record before leaving the page.']),
    chapter('signature', 'Set up your email signature', staff, 'Contacts › My signature',
      'Create a signature image from your profile, roles and teaching subjects.', [
        'Check the preview. It uses your preferred name, or your statutory name if Preferred Name is blank. Correct your preferred name in DIY edit. Ask an Admin to check your role and teaching assignments.',
        'Choose Download PNG. Contacts checks the latest saved name again. Follow the guide below the preview to install the image in your mail app.',
        'In Gmail, open Settings › See all settings › General › Signature. Choose Create new and insert the image. Set the defaults and save.',
        'In desktop Outlook, open a new message. Choose Message › Signature › Signatures, create a signature and insert the image. Check the default account.',
        'Open a new message and check the signature size and details before sending.'
      ], ['Admins choose which subjects can appear under Signature settings, then select Save changes. Download and replace the image after a profile change.']),
    chapter('contact-access', 'Check who can see and edit records', admin, 'Contacts › Users',
      'A contact record and a module role serve different purposes.', [
        'Use the standard school account for directory access, personal updates and signatures.',
        'Grant Power User for staff who need to inspect active profiles. Grant Admin for staff who maintain records, settings or access.',
        'Use Change role or Delete to remove extra access. Review the account in Users afterward.'
      ], ['Removing a special role leaves the ordinary directory access available to school accounts. Adding a contact does not grant an Admin role.'])
  ]
};

const deploy = {
  id: 'deploy',
  title: 'Deploy',
  summary: 'Plan classes, teachers and duties. Check workload and publish a saved revision to other modules.',
  chapters: [
    chapter('plans', 'Choose the right plan and draft', 'All Deploy users can view. Admins and Power Users can edit.', 'Deploy › Menu › Plans',
      'Deploy opens on the current publication when available. A plan can have a newer working draft while its previous revision is still in force.', [
        'Check the plan name, year, term and revision. Users select a draft under View plan. Editors choose Load. A draft may change before publication.',
        'As an editor, choose New plan for a blank plan. To reuse an existing setup, select the source and choose Duplicate. Give the copy a distinct name.',
        'Check the plan dates and record the purpose of the new revision. Save the note separately.',
        'After editing each page, select Save changes. Return to Plans to check which revision is still in force.'
      ], ['A draft only reaches other modules when you publish it. Dates do not schedule a switch.']),
    chapter('programme', 'Set up classes, venues and subjects', manager, 'Deploy › Menu › Settings › Program',
      'Build the class and subject lists before assigning staff. Save each page before moving on.', [
        'Open Classes. Check each class, level and short name from P1 to P6. In Venues, review the List and match rooms to classes.',
        'A new plan starts with the latest published Deploy rooms. Refresh venues adds missing rooms without replacing your draft edits. Before the first publication these actions use the school starter list.',
        'When another planner saves a different value in the same venue field, compare Saved and Mine. Choose Use saved or Keep mine for each conflict. Check the room and save your changes. Edits to different fields can be saved together.',
        'Only Deploy maintains the physical list. Publish the plan to update Venues and Layout. Set room owners, booking rules and availability in Venues.',
        'Rename or renumber the same physical room on its existing row. A new room using an old unit number starts closed in Venues. It does not inherit earlier owners, bookings or links.',
        'Open Subjects. Keep existing subjects when adjusting their names or order. In Subject Type choose Class only, TG only or Both for each subject.',
        'Set periods in Subject Load. Use Fortnight Split to check the weekly or fortnightly distribution against that load.',
        'In Subject Specifics, review Specialist, Append to name and Offload where relevant. Enter a name suffix without surrounding brackets.',
        'Select Save changes and check Info › Checks for any timetable mismatches.'
      ], ['A TG is a teaching group. If a subject is missing from a class or TG in IP, check its type and level first.']),
    chapter('teachers', 'Prepare staff and exclusions', manager, 'Deploy › Menu › Settings › HR',
      'Check the staff list before assigning lessons. A teacher can be employed and still be unavailable for deployment.', [
        'Check Appointments, Groups and Group Membership. Review Offload Factors for each affected role.',
        'Open Teachers. Check for an existing record before choosing Add row. Enter the Basic Name, review the timetable name and set the status.',
        'If another planner changes the same field, compare Saved and Mine. Choose Use saved or Keep mine before saving. Edits to other fields stay in your draft.',
        'Choose Deploy for staff available for assignment, Active for current staff outside deployment or Inactive for former staff.',
        'As an Admin, use Add from Contacts to select an existing contact. Add to saved draft writes the record directly. For Refresh from Contacts, review the proposed names and statuses before Apply to draft.',
        'For a complete review, save or discard local edits first. As an Admin choose Pull latest Contacts. Compare the saved and latest revisions. Select the draft or Contacts value for each difference. Check names, statuses and any assignments that would be removed.',
        'Check new teachers, previous preferred names and changes to appointments or acting duties. To take an appointment, the ID and role details must agree in both lists. If they differ, keep the draft or reconcile the appointment list first. A directory role label cannot grant an appointment.',
        'Open Other matches to review preferred names. Save pull to draft records the review time in Singapore and the Contacts revision. It leaves the published directory alone. If the reply is lost, choose Retry save. If the directory or draft changed, close and pull again.',
        'Open Exclusions. Use one row per teacher and mark the excluded levels from P1 to P6 with an ×. Add any necessary notes.',
        'Check Span of Control and select Save changes. Review warnings in Info › Checks.'
      ], ['If a staff member is missing from a teacher picker, check the loaded plan, the staff status and the relevant exclusions before adding another record.']),
    chapter('ip', 'Assign teachers to classes and teaching groups', manager, 'Deploy › Menu › Deploy › IP',
      'Use the class or teaching group row and the subject column to identify the lesson.', [
        'Find the class and choose + teacher in the form teacher or subject cell. Type part of the timetable name in Find a teacher and select the correct person.',
        'For a teaching group, select + TG. Choose the level, participating classes and an eligible subject. Check the name and apply the group.',
        'Assign the group’s teachers. Use Edit venues to check where each group meets.',
        'Select Save changes. Open Info › Classes & TGs and check the teacher, subject and participating classes.'
      ], ['A teacher cannot fill both form teacher slots for the same class. If a PAL assignment follows the form teacher automatically, check PAL settings before changing it.']),
    chapter('live-edit', 'Work together when a cell turns orange', manager, 'Deploy › Settings › HR › Exclusions or Deploy › IP',
      'An orange outline with a name and “is editing” means a colleague is working in that cell. The mark shows who has the cell open.', [
        'Read the name beside the outline. Leave that cell to your colleague and continue in another cell.',
        'When the outline clears, check the latest value before making your change. Choose Save changes and wait for confirmation.',
        'If the connection drops, wait for editing to resume. Compare your draft with the latest saved value if a conflict appears.',
        'Keep the agreed value and save again. Check the row after the save.'
      ], ['The outline can clear before you see a saved change. It does not confirm a save. Use Discard changes only when you can lose your local edits.']),
    chapter('pal', 'Manage PAL form teachers and exceptions', 'Admin and authorised PAL editors', 'Deploy › Settings › Program › PAL',
      'The form teacher switch applies to P1 and P2. Only an Admin or a listed PAL editor can change the switch or override an assignment. The list is specific to the selected plan.', [
        'Check the plan name. Check the PAL switch before editing a class. Turning it on includes each class’s form teachers automatically. Turning it off keeps current form teachers as manual assignments.',
        'Under PAL editors, an Admin can search Select a Deploy user and choose Add editor. This one list controls the switch and manual PAL assignments for this plan.',
        'Start with no editors or add as many as needed. Choose Remove beside an editor to withdraw access. With an empty list, only Admins can edit PAL.',
        'For a class exception in Deploy › IP, choose Override FTs and assign the intended teachers. An empty override leaves that class with no PAL teachers.',
        'Choose Reset to auto to follow the plan switch again. Check any manual teachers that remain. Save the draft and review the class before publication.'
      ], [
        'A listed User can open Edit PAL from Published plan, PAL or IP. Check the plan name before editing. Changes save to the draft. The published plan stays in force until the next publication.',
        'In the IP view for Users, (FT) marks an automatic form teacher assignment. [Manual only] means that only the teachers chosen for that class teach PAL, even when the switch is on.',
        'Other draft pages stay read only for Users. A Power User also needs a place on the plan’s PAL list to edit PAL.',
        'If staff choices disappear after a failed edit, select Refresh PAL. Check the saved value and whether you still have access before making another edit.',
        'Check access for every new plan. If someone is missing from the picker, check Audit › Users first.'
      ]),
    chapter('placements', 'Assign teams and duties', manager, 'Deploy › Menu › Deploy › Department, Committees, CCAs, PLTs, Events or Duties',
      'Use the Program list to define each activity. Use the matching Deploy page to assign people.', [
        'Open Settings › Program and check the activity name. Save any changes to the list.',
        'Open the matching page under Deploy. Choose the team, find a teacher by part of the name and assign the intended role.',
        'Check the person’s previous roles before moving them to a new department. Changing department replaces their previous department roles.',
        'For a PLT, check the membership before assigning IMP. Save changes and review the team.'
      ], ['Use Safety Duties for work with specific days and times. The regular Duties list has a separate purpose.']),
    chapter('safety', 'Schedule safety duties without clashes', manager, 'Deploy › Menu › Deploy › Safety Duties',
      'A teacher with overlapping safety duties blocks publication.', [
        'Open Duty names, times and days. Choose Add duty, enter the name and check each day, start time and end time.',
        'Choose the staff member for each assignment. Save changes.',
        'Open Info › Checks. Follow a clash back to Safety Duties and change the time, day or teacher. Save and check again.',
        'Review individual assignments in Info › Duty Cards. Use Export PDF on the duty page when you need a copy.'
      ], ['Check both assignments in a clash. A time change can affect everyone on the same duty.']),
    chapter('workload', 'Explain a teacher’s load status', manager, 'Deploy › Menu › Info › Teacher Ttb Load',
      'Sort by Load status beside the timetable name. Select At load, Underload, Overload or Over cap to open the calculation for that teacher.', [
        'Check Demand against School Stats. Demand equals planned periods divided by eligible teachers. On a narrow screen, scroll across a long equation to see the result.',
        'Review the teacher’s offload factors and any manual override. Multiply demand by the retained percentage, then apply any weekly cap to get the target.',
        'Read the Offloaded Range. The lower limit rounds 90% of the target down. The upper limit rounds 110% up, subject to the cap. Both endpoints count as At load.',
        'In Subject Specifics, switch on Staff Devt for the subjects that count as professional development (PD). The PD total includes their assigned periods and eligible groups. A teacher with two roles in one group counts once.',
        'Use a class PD entry when the teacher has no PLT. A named IP group matching a placement counts once. Subtract PD once from TTb Occupancy. Compare the remaining periods with the range. Check total occupancy against the weekly cap separately. Over cap takes priority.'
      ], [
        'At two periods per group, one group adds two PD periods and two groups add four. For a teacher with 25 other periods and two groups, TTb Occupancy is 29. Subtract the four PD periods once to get 25 compared periods.',
        'A Head of Department has no fixed target here. Check the retained percentage and current demand. Full offload shows At load unless the cap is exceeded.'
      ]),
    chapter('workbooks', 'Check an Excel import before saving', manager, 'Deploy › Data table › Import Excel or Export Excel',
      'Use a workbook exported from the same page. Some pages allow comparison only.', [
        'Select Export Excel. Use Export All for a full copy, Export Visible for the current selection or Export Blank for a template.',
        'Keep the original headers and any hidden row identifiers. In IP, keep the class or TG name and enter one timetable name per line.',
        'Choose Import Excel and select the .xlsx file. Read the page instructions and check the highlighted changes. Correct invalid values and select Check changes if prompted.',
        'On editable pages, select Apply to draft. Check the affected rows before Save changes.'
      ], ['Replace all rows removes any omitted rows. Never use it with a filtered export unless those removals are intended.']),
    chapter('checks', 'Review checks and publish', manager, 'Deploy › Menu › Info › Checks',
      'Publish sends the saved revision to connected modules immediately. Unsaved changes are excluded.', [
        'Save each edited page. Confirm the plan name, term and revision in Plans.',
        'Publish checks Contacts automatically. If Contacts changed, open Teachers. Ask a Deploy administrator to choose Pull latest Contacts and save the review, then reopen Publish. A failed check leaves the draft and live version unchanged. Choose Retry review when the directory is available.',
        'Check the number of preferred names to update. Publication applies the reviewed names and the saved timetable names. It preserves personal mobile numbers and email addresses. If the directory changes before you confirm, pull again.',
        'Republish checks the selected edition. If the comparison is missing or out of date, an administrator can copy the edition to a new draft. Pull Contacts in that draft, review the assignments and publish the copy when ready.',
        'In Checks, open the page named on each blocking row. Resolve overlapping safety duties, save and run the review again.',
        'For a room rename, edit the existing row in Deploy. If a room is still used by Roster, Publish and Republish stop you from moving its timetable to a different room by reusing its name or unit. Check the date shown with the Roster planner.',
        'Review remaining warnings, including teacher load, exclusions, class venues and fortnight splits. Decide whether each exception is acceptable.',
        'Read the Venues review in Publish or Republish. It counts rooms added, renamed and retired. Check how many future bookings and pending requests would be cancelled. If you agree, tick the cancellation box. You can close the window without publishing.',
        'If the review changes, reopen it and check the new figures. Started bookings and other dates in the series stay in place. Check delivery separately. Publication does not prove a message reached the booker.',
        'Choose Publish. Check the plan and warning count in the confirmation window. Select Publish again only when this revision should take effect.',
        'Wait for Snapshot published. Check the revision in Plans and refresh a connected module such as Contacts to verify a known change.'
      ], ['Warnings allow publication. A future start date does not delay it.']),
    chapter('recovery', 'Recover a draft or restore a publication', admin, 'Deploy › Menu › Audit › Plan history and Plans',
      'Decide whether you need a separate draft for review or an immediate change to the live publication.', [
        'Check Plan history for the affected plan and time. Record which revision is currently in force.',
        'To inspect a saved copy, find the relevant Recovery point or entry in Trash and choose Recover as new plan. Give it a distinct name and review it in Checks.',
        'If the connection fails during Publish or Republish, retry in the same window. A receipt shows if it succeeded earlier and a newer edition stays live. If you closed the window, check Publications before starting again.',
        'To restore a previous publication immediately, open Plans › Publications. Verify the exact publication and choose Republish. Check the live revision afterward.',
        'Use Back up to Drive for a separate copy of the saved plan. Confirm the file in the intended school Drive account.'
      ], ['Republish leaves the working draft in place. Drive backups include plan identifiers and notes but exclude history. Keep the file private.']),
    chapter('deploy-access', 'Choose a Deploy role', admin, 'Deploy › Menu › Audit › Users',
      'Deploy checks its own access list. A school account without an active Deploy entry cannot open Deploy.', [
        'Give User only to staff who may read all Deploy pages, including working drafts, published reports, settings, history and the access list. This role alone cannot change anything.',
        'Give Power User to staff responsible for editing and publishing working plans. Check PAL permissions separately.',
        'Give Admin to staff responsible for access and recovery. Review current grants and access history when duties change.'
      ], ['If the wrong data appears, check whether the person is looking at the published plan or a working draft before changing their role.'])
  ]
};

const lord = {
  id: 'lord',
  title: 'LORD',
  summary: 'Book equipment, collect it, record a return or hand a booking to a relief teacher.',
  chapters: [
    chapter('book', 'Reserve devices for a class', staff, 'LORD › Home › Book Devices',
      'Any staff member signed in with a school account can book. Have the date, lesson periods and device count ready.', [
        'If you see the sign in page, choose Gongshang teachers. Use the Google button that appears and select your @gsps.edu.sg account.',
        'Check the borrower. To book for a colleague, an Admin or Power User can choose their active contact with a linked school email.',
        'Choose the date and check the device type below the cart name. The green line tracks Singapore time on today’s grid. Grey slots are unavailable.',
        'Select the first period for a cart. Start appears in red on yellow. Select the last period on the same row. The range turns dark blue with Start and End in white. For one period, select the same cell twice.',
        'Check both periods. Start period shows the start time and End period shows the finish time. For example, P2 to P3 covers 08:00 to 09:00.',
        'With a keyboard, press Tab to reach the grid. Move with the arrow keys. Home and End jump to the first and last available periods on that row. Press Enter or Space to select each end.',
        'Check Number of devices. It starts at 42 or the cart capacity if lower. Adjust it as needed. The booking reserves the whole cart. Select Headphones or Styluses if needed. Notes are optional.',
        'Under Class / TG or activity, type part of a class or teaching group from the published Deploy plan. Select a match or type your own activity. Enter the Subject.',
        'For another cart, select its first and last periods in the grid. Your earlier selection stays in the booking. You can select up to 12 bookings.',
        'To clear a yellow Start, choose Clear start or press Escape. At “Clear this start?” choose Keep to continue or Clear start to remove only that Start.',
        'Changing the date clears a yellow Start without asking. Completed blue ranges stay in the list with their device counts and Notes. Select Start and End on the new date or choose an earlier range from the list before confirming.',
        'On a phone, tap a completed range. On a computer, point to the range and choose Clear selection. At “Clear this selection?” choose Keep to leave it in place or Clear selection to remove that range. Clearing the last range resets Number of devices and clears Notes.',
        'Review each cart, date, device count and period range. Select a range to correct its quantity, even on an earlier date. Use a whole number up to the cart capacity or 200, whichever is lower. Choose Confirm booking for one selection or Confirm batch for several. Check the count before confirming. Find your references in Manage Bookings or use Bookings for a colleague’s loan.'
      ], [
        'If you leave the form open past midnight, check the booking date before you save. Your draft keeps its original date.',
        'Class, activity and subject can appear on the public display. Keep personal details and private notes out of those fields.',
        'Leave at least one period free between bookings on the same cart. Use the longer gap if the cart requires one. For a one period gap after P3, start at P5. Only an Admin who records a reason can shorten the gap. Nobody can overlap a reservation.'
      ]),
    chapter('amend', 'Change or cancel a booking', 'Borrower or Admin', 'LORD › Home › Manage Bookings',
      'Use the current booking status to decide what you can change.', [
        'Find the loan reference and check the date, equipment and borrower. Confirm the status is Booked.',
        'To cancel your reservation, choose Cancel and review the confirmation before continuing.',
        'For a correction before collection, an Admin can find the reference under Bookings and choose Edit booking.',
        'If the borrower has declared later collection, the booking must stay with that borrower. To change the borrower, check availability, cancel the old booking and make a new one. Isolated test loans have no Edit booking action.',
        'If you change the date after choosing only Start, the last complete range moves to the new date. Check both periods before saving.',
        'Changing Equipment keeps a pending Start if the new cart is available. Select End to finish. Check availability and choose Save booking changes.',
        'Reopen Manage Bookings and verify the new details or cancellation.'
      ], ['A receipt can show the original details. Check the current record before handing over equipment. After collection, use the return process.']),
    chapter('collect', 'Record a collection with photos', 'Borrower or authorised collector', 'LORD › Home › Collect Devices',
      'Count equipment as it reaches you. Record what you received, even if the booking asked for more.', [
        'Select the booking by date, class and reference. Check the cart, then choose Collect.',
        'Count devices in each group and enter the actual quantities. Check accessories separately. Do not enter more than the reserved amount.',
        'For each photo prompt choose Take photo or Choose photo. Check that the equipment is visible and the file is within the 24 MB limit.',
        'Record any ICT issue and explain differences. Choose Collect and wait for Collection recorded.',
        'Check Pending Return for the quantities now in your care.'
      ], [
        'Keep pupils, staff names and personal screens out of photos. Review each preview before submission.',
        'An unfinished draft can remain on this device for up to 24 hours. Use Discard draft when leaving an unwanted draft on a shared device.'
      ]),
    chapter('return', 'Return equipment and check the balance', 'Borrower or authorised collector', 'LORD › Home › Return Devices',
      'Use the collection record to check the equipment and accessories now due back.', [
        'Choose the correct reference and select Return. Count each device group and accessories as you hand them back.',
        'Enter the actual quantities. If items are missing or faulty, explain the difference and record the issue.',
        'Follow each photo prompt, including the empty trolley if requested. Check the trolley and its orientation before confirming the declaration.',
        'Submit the return. Check Pending Return for any balance and follow up with the equipment team if the figures disagree.'
      ], ['A partial return can leave items outstanding. Never enter a full return to clear the list when items are missing.']),
    chapter('adhoc', 'Help a relief teacher collect or return', 'Ad hoc relief teacher', 'LORD › Sign in › Ad hoc relief teachers',
      'The Ad hoc relief teachers option appears on the sign in page. Staff signed in with a school account see the usual collection and return options instead. For a specific booking today, the borrower can use Copy ad hoc link and share it privately.', [
        'Choose Ad hoc relief teachers on the LORD sign in page or open the link from the borrower. Enter your name and your own eight digit Singapore phone number starting with 6, 8 or 9.',
        'Leave the booking ID blank and select Continue to see today’s available bookings. Under Collect Devices, search by class, subject, device or loan number.',
        'Choose Select booking. Count the equipment, follow the photo prompts and select Confirm collection.',
        'To return later, use the same mobile number. Check Pending Return and open Return Devices. Enter the quantities, add the requested photos and select Confirm return.',
        'Check the result and sign out, especially on a shared device.'
      ], [
        'Use the number agreed for school messages during the relief duty. Collection and return reminders can reach that number by WhatsApp.',
        'If two bookings look alike, check the reference with the teacher who made the booking before you collect.'
      ]),
    chapter('declarations', 'Report a missed collection or return', 'Borrower', 'LORD › Manage Bookings',
      'When a normal record is missing, the borrower can explain what happened. The report becomes available 30 minutes after the relevant start or end time.', [
        'Check the loan reference. Choose Report collection status after a missed start or Report return status after a missed end.',
        'For collection, report whether you did not collect, will collect later if still available, or collected without a photo. Enter the actual counts where requested.',
        'For return, report whether you still have the items or returned them without a photo. Read the proposed effect on the booking.',
        'Enter a reason of 10 to 500 characters, check any cancellation or follow up required and choose Submit report.',
        'Review the status again. If verification is needed, ask the equipment team to check the physical items.'
      ], ['A report without a photo can leave the return unverified. Use the standard collection and return forms whenever possible.'])
  ]
};

const overlord = {
  id: 'overlord',
  title: 'OVERLORD',
  summary: 'Run the equipment desk, check custody, resolve incidents and close a reporting period.',
  chapters: [
    chapter('dashboard', 'Find the bookings that need attention', manager, 'OVERLORD › Dashboard',
      'Use the timeline to locate a loan and Action required to find work awaiting attention.', [
        'Choose Today to follow the current date through midnight in Singapore. Previous day, Next day and the date picker keep the selected date. Today’s totals still refer to today.',
        'Filter by cart, borrower or loan. Use Expand or Compact to adjust the view.',
        'The green line shows Singapore time on today’s grid. Select a booking and match its reference, borrower and due period.',
        'As an Admin, select a blue bar to edit a booking before collection. Check the new periods and choose Save booking changes. Resolve an open issue before editing.',
        'Select a bar in the Actual row as an Admin to inspect collection and return photos. Use Previous photo or Next photo. Open full photo in Drive if the preview does not load.',
        'Review Action required and the Activity log. Amber marks the one period return grace period. Red means the return is overdue.',
        'As an Admin, use Inspect any booking to review a reference outside the current view.'
      ], ['The clock updates automatically. Choose Refresh schedule to see changes made by colleagues before acting on an alert.']),
    chapter('inventory', 'Add equipment or update a cart', manager, 'OVERLORD › Inventory',
      'Inventory controls what staff can reserve and how much time staff have between uses.', [
        'Check for open reservations and outstanding returns. Choose Add asset or Edit.',
        'If you see Awaiting physical check, you cannot save changes to the affected stock or add it to that cart. A Power User should contact an OVERLORD Admin. As Admin, open Dashboard, then Action required. Check the items in person before choosing Resolve issue.',
        'Enter a unique Asset name and a Collection point. Use the same cart name for assets that belong together.',
        'Choose Device type and check the thumbnail. Use the same type throughout a cart. If the type is unknown, choose Unspecified and verify the equipment before assigning a model.',
        'If the model is missing, choose Add new… under Device type. Enter the model name in New device type. Choose Upload thumbnail and select a JPEG, PNG or WebP image up to 5 MB.',
        'Check the preview before saving. The name and picture can appear on STARLORD. Show only the product. Leave out people, serial numbers, staff details and anything on a private screen.',
        'Set Quantity from 1 to 200. Enter Turnaround periods from 1 to 4. The longest setting among available assets in the cart applies. New and amended bookings use at least one period, including on older carts saved with zero. Existing bookings stay in place.',
        'Check Available, choose Save changes and verify the asset in the LORD booking view.'
      ], [
        'For a temporary withdrawal, clear Available and save. The asset stays in Inventory.',
        'Only an Admin can delete an asset. Check the asset and its cart for open bookings, collected equipment and unverified returns. Resolve these before deleting.',
        'Choose Edit on the asset row. In Edit asset, choose Delete asset. Check the name and cart. Choose Keep asset to cancel or Delete permanently to remove it. You cannot undo deletion. Booking history stays available.'
      ]),
    chapter('reconcile', 'Check outstanding and unverified loans', admin, 'OVERLORD › Dashboard › Inspect any booking',
      'A closed record can still need a physical check. At the end of the day, inspect both outstanding loans and unresolved issues.', [
        'Find the loan and open Custody and issue history. Compare the booking, actual collection, returns, photos and reports.',
        'Count the physical items and accessories. Ask the borrower to complete the normal return with photos if the equipment is still with them.',
        'If all items are physically back and the normal return cannot be completed, choose Close manually. Record the reason and check the resulting issue.',
        'Stripes indicate a loan awaiting a physical check. Count the items before marking the equipment as returned.',
        'In Action required, select the loan marked Awaiting physical check. Once you have counted the items, choose Resolve issue, confirm the physical check and record the reason. Check the history. Keep missing or damaged equipment under review.'
      ], ['When the scheduled close is enabled, it runs at 18:00 Singapore time. It can close outstanding loans as unverified. A closure notice alone cannot confirm the physical return.']),
    chapter('incidents', 'Investigate an issue or missing evidence', admin, 'OVERLORD › Dashboard › Selected',
      'Use the loan history to keep the report, evidence and decision together.', [
        'Open the correct reference. Choose Report issue and record the observed fault or discrepancy.',
        'Review Custody and issue history. In Evidence and email, inspect any photo in Drive and match it to the correct loan and stage.',
        'If a file already exists, use Confirm completed only after verifying its Drive file ID. Retry a failed operation only after checking the original result.',
        'Choose Resolve issue. Record the reason and action taken, then verify the entry in the history.'
      ], ['Retrying an uncertain email can send a duplicate. Retire an email only after confirming that no further delivery is needed. Keep evidence restricted to authorised staff.']),
    chapter('notices', 'Check WhatsApp and Telegram notices', admin, 'OVERLORD › Notifications › Notification readiness',
      'Readiness shows which channels are available. Notification history shows what happened for individual notices.', [
        'Check the readiness of WhatsApp and Telegram before relying on a reminder or an operations alert.',
        'Find the loan reference and notice type among the latest 100 history entries. Check the time and channel before taking action.',
        'Read the result. Accepted means the provider accepted the request. Verify receipt separately when an urgent handover depends on it.',
        'If a notice needs review, check the booking and the previous attempt first. Contact the equipment desk directly for an urgent unresolved loan.'
      ], ['Avoid sending a second notice while the first result is uncertain. Keep phone numbers and message history within the authorised team.']),
    chapter('reign', 'Export records and close a period', admin, 'OVERLORD › REIGN',
      'Export and verify the reporting period before locking it. A period closure affects prior dates as well.', [
        'For an export, set From and Through. For a closure, keep the default period start and set Through to today. Check the dates, outstanding loans and unresolved work.',
        'Choose Connect Google Drive and verify the school account and destination folder. Under Export to Google Drive, select Export records.',
        'Open all three exports. Check the JSON records, HTML report and Markdown statistics against the chosen dates and totals. Use local downloads if required.',
        'After 18:00 Singapore time, confirm that all loans, issues and delivery jobs are settled and all three Drive files are verified. Choose Close verified period.',
        'Read the closing date again. Type the exact CLOSE phrase and date shown, then confirm Close period. Check the recorded closure.'
      ], ['Closing locks the period through the selected date and retains the logs. Keep exports private. Do not close a period just to produce a report.'])
  ]
};

const starlord = {
  id: 'starlord',
  title: 'STARLORD',
  summary: 'Read today’s equipment board and set up a display for a specific day or cart.',
  chapters: [
    chapter('board', 'Read today’s public equipment board', 'Public view', 'STARLORD › Today',
      'The public board shows today’s bookings in Singapore time. Staff names and private notes stay off this screen.', [
        'Check the date and last update. Find the class or activity, subject, equipment and booking reference.',
        'If the board says it is waiting for bookings, it cannot yet confirm availability. It retries automatically. Check with the equipment desk before relying on an empty board.',
        'Match the device label and picture to the cart. The board shows iPads, Samsung tablets, HP Acad laptops, MacBook Neo laptops and new models added through Inventory. Ask the desk to confirm an unspecified device.',
        'Read the time and status. Check return means the equipment desk still needs to verify the items. Check the Past strip for earlier slots.',
        'Use LORD for collection or return. Ask the equipment desk to check the reference if the booking is missing.'
      ], ['The board refreshes about once a minute. If it shows Offline, a delay or the wrong date, verify the current booking with the desk before handing over devices.']),
    chapter('display', 'Prepare a filtered display', 'Authorised display manager', 'STARLORD › Sign in',
      'The public board remains a public view even when you have a school session. Use the signed in display controls to change the view.', [
        'Open the STARLORD sign in page at /v2/starlord/signin and use your authorised school account.',
        'Choose a date under Day. Use All dates to see the entire list or Selected day to return to one date. Check Equipment, Date, Periods and Status.',
        'Check the resulting date and bookings. Choose Full screen when the board is ready for viewing.',
        'Clear old filters and check the date again when handing the display to another team.'
      ], ['While visible, the signed in display reloads every two minutes and returns to today. Choose the date or All dates again if needed.', 'Display filters change the view only. Use OVERLORD to investigate a booking or change equipment availability.'])
  ]
};

export const school = [contacts, deploy, lord, overlord, starlord];
