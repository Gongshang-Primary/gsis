// Each marker uses percentages within the cropped capture. The original
// screenshots are installed in protected release storage, never in Git.
const pic = (id, alt, caption, ...marks) => ({
  src: './images/' + id + '.webp', alt, caption,
  callouts: marks.map(([x, y, width, height, label]) => ({x, y, width, height, label}))
});

export const pictures = {
  'home/workspace': [
    pic('workspace', 'Workspace with nine module cards in three rows', 'Choose a card to open the module in a new tab.',
      [1,14,98,25,'Start with Deploy, Roster or Contacts for staff planning.'],
      [1,44,98,25,'Use Calendar, Venues and Layout to plan school activities.'],
      [1,74,98,25,'For equipment, choose LORD to borrow, STARLORD to view movement or OVERLORD to manage it.'])
  ],
  'contacts/directory': [
    pic('contacts','Directory search, filter and inactive staff controls','Search by part of a name. Include inactive staff when checking an older record.',
      [1,28,32,28,'Type a few letters to narrow the directory.'],
      [33,28,10,28,'Add a filter to narrow a large result.'],
      [8,57,16,18,'Show inactive staff includes former staff in your view.'])
  ],
  'contacts/filters': [
    pic('filter','Available directory fields including Groups, Roles and Specialist','Choose the field first. Each group, subject or role can be selected separately.',
      [1,21,48,13,'Choose Groups for membership or Roles for appointments.']),
    pic('filter-roles','Roles list with Match ANY, Match ALL and a value search','Select each role separately. Search within the list when it is long.',
      [1,5,96,7,'Use ANY for either role. Use ALL for people who hold both.'],
      [1,12,96,5,'Find a value narrows the choices.'])
  ],
  'contacts/personal': [pic('contacts-menu','Contacts navigation including DIY edit and My signature','Open DIY edit to update your own details. My signature uses the saved profile.')],
  'deploy/plans': [
    pic('plans','Plans toolbar with Duplicate, Publications and Recovery points','Check the plan and its status before copying or restoring anything.',
      [27,35,10,32,'Publications opens the released versions.'],
      [42,35,13,32,'Use Recovery points to review saved checkpoints.'])
  ],
  'deploy/programme': [pic('deploy-menu','Deploy navigation with Program settings expanded','Program holds the plan settings. Use Deploy to make assignments and Info to check their effect.')],
  'deploy/live-edit': [
    pic('live-edit','Orange outline and is editing label on a Teacher cell in Exclusions','A colleague has this cell open. Staff names are masked in this original school screenshot.',
      [27,72,31,13,'The label identifies the other editor. Wait before changing this cell.'])
  ],
  'deploy/pal': [pic('pal-screen','PAL form teacher switch in the on position','This plan includes the P1 and P2 form teachers. Check the plan name before changing the switch.')],
  'roster/roster-home': [
    pic('roster-home','Roster shortcuts for absence reports, cover and notification','An officer can review reports, arrange cover and publish the day.',
      [66,15,32,41,'Open Assign Relief to review cover.'],
      [1,59,32,38,'Daily Notify lets you review what staff will see.'])
  ],
  'roster/duty-roster': [
    pic('roster-duty','SMC Duty Roster with Add duty period, Review coverage and Daily dates above the lineup',
      'One row per team and period. The date field uses your browser’s date format.',
      [23,21,11.5,14,'Choose Add duty period to set a start date, end date and team.'],
      [34.5,21,11,14,'Review coverage shows dates without a team.'],
      [45.6,21,9,14,'Daily dates shows individual assignments.'])
  ],
  'roster/absence': [
    pic('roster-absence','Absence periods from P0 to P16 and the Save absence button','Include free periods when you will be away. An absence report does not assign a relief teacher.',
      [1,16,76,30,'Select the affected periods. Check the start times.'],
      [1,77,10,14,'Save absence records the report. Check that it appears in your list.'])
  ],
  'roster/assign': [
    pic('roster-assign','Assign Relief actions above the absence table','Review the date and any existing manual decisions before running the allocator.',
      [27,19,19,17,'Use Auto relief for the plan or Fill gaps to cover remaining periods.'],
      [77,19,8,17,'Publish releases the reviewed plan.'])
  ],
  'roster/notify': [pic('roster-notify','Daily Notify date, Publish and Export Excel actions','Compare the date with the duty roster before publishing or exporting.')],
  'roster/roster-config': [
    pic('roster-config','Priority layers in Roster system settings','Review the order and the scope before saving. This example shows three layers.',
      [1,38,97,29,'The allocator checks the top layer first.'],
      [1,81,27,10,'Choose whether new dates should inherit the rules.'])
  ],
  'roster/roster-offline': [
    pic('roster-download','Download STAPLER dialog showing STAPLER v4.3','Choose the tool that created your saved file.',
      [1,25,94,23,'Select Classic or the V2 offline tool.'],
      [59,76,36,17,'Download the HTML while you are online.'])
  ],
  'calendar/calendar-views': [
    pic('calendar','Weekly Calendar with date navigation, print and publication controls','The year and the week are separate choices.',
      [23,4,6,23,'Check the year.'],
      [1,55,21,23,'Move a week at a time or select an exact date.'])
  ],
  'calendar/events': [
    pic('new-event','Event editor with audience, planning notes and a hide option','Set the intended audience. Keep an unconfirmed event hidden.',
      [49,55,48,13,'Check who should see the event.'],
      [2,83,43,8,'Tick Keep hidden from publication for a draft.'])
  ],
  'calendar/parent-calendar': [
    pic('parent','Parent publishing columns for cloning, title and details','Use Parent publishing to prepare the family version of a staff event.',
      [48,72,16,26,'Select Clone to parent for the chosen event.'],
      [64,72,34,26,'Check the wording families will see.'])
  ],
  'venues/book': [
    pic('venues-book','Venue date, room filters and Single mode','For one booking, choose a date and a room. This capture shows the message when all rooms are closed.',
      [1,34,13,30,'Choose the booking date.'],
      [84,40,7,24,'Use Single for one booking.']),
    pic('venues-repeat','Repeating mode selected in Venues','For repeated bookings, select Repeating and check each proposed date for clashes.',
      [90,40,9,24,'Repeating changes the booking options.'])
  ],
  'venues/venue-approval': [pic('venues-approve','Approvals table with status, date, venue and requester columns','Review the room, date and periods before deciding a request.')],
  'venues/venue-setup': [
    pic('venues-settings','Room settings and Open column','Copying a venue and opening it for bookings are separate actions.',
      [11,26,16,26,'Copy from Deploy brings across the venue names.'],
      [18,82,7,18,'Check the Open column for each room.'])
  ],
  'layout/campus-map': [
    pic('layout','Campus map with colour coded rooms and export options','Read each block and level before using the room code.',
      [10,0,13,7,'Switch between Campus map and 3D.'],
      [72,0,20,7,'Print, save a PDF or export the map to Excel.'])
  ],
  'layout/campus-3d': [pic('layout-fallback','3D graphics message and Open 2D layout button','If the browser cannot start 3D, Open 2D layout returns you to the campus map.')],
  'lord/book': [
    pic('lord-home','Book Devices and Manage Bookings on the LORD page','Choose Book Devices for a new request. Manage Bookings shows your existing requests.'),
    pic('lord-book','First and last selected periods on one cart row','The dark cells show a selection on one cart.',
      [18,20,10,13,'Here P2 and P3 are selected. Check the first and last periods below.']),
    pic('lord-details','Equipment, quantity, period, public class and subject fields','Check what will appear on the equipment display. Keep personal information out of public fields.',
      [1,46,97,22,'Select a class or teaching group, or type an activity. Enter the subject beside it.'])
  ],
  'lord/adhoc': [
    pic('lord-adhoc','Relief teacher collection and return form','The staff member books first. The relief teacher enters their own details.',
      [4,47,92,16,'Use the same mobile number to collect and return.'],
      [4,65,92,8,'Open this option if the borrower sent a private booking link or ID. Otherwise select Continue to see the list.'])
  ],
  'overlord/dashboard': [pic('overlord','Dashboard showing loans, overdue items and cart movements','Check overdue loans first. Select the intended date before searching by cart or loan.')],
  'overlord/inventory': [pic('inventory','OVERLORD Inventory tab with Add asset and quantity columns','Check the collection point, quantity and availability for each cart.')],
  'overlord/notices': [pic('notices','Notification readiness and attempt history','Open Notification readiness before investigating a missing message. Provider acceptance alone does not confirm delivery.')],
  'overlord/reign': [
    pic('reign','REIGN archive controls and closing conditions','Check the period and verify the archive in Drive before closing.',
      [5,49,42,14,'Leave From blank only when you need the full history.'],
      [24,86,49,12,'Verify the exported files before using Close verified period.'])
  ],
  'starlord/board': [pic('starlord','STARLORD header and Singapore date and time','Check the date and time on the display before directing pupils to a collection point.')]
};
