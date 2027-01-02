# Venues booking notices

An approval request goes only to current Venues Power Users assigned to that room. Each owner gets a separate notice. An administrator can still decide a request. Admin status alone does not subscribe a person to notices. The booking holder’s WhatsApp status update is independent. Check Approvals even when no message arrives.

Email and WhatsApp carry notices only. A review link opens Venues. The assigned owner or an Admin signs in and chooses Approve or Decline on the website. Neither a link click nor a reply makes a decision.

When a change to the baseline or applied suspended timetable cancels a confirmed booking, notify the booking holder by email and WhatsApp. The reason identifies which timetable requires the room. The email includes the room, date, weekday, period boundaries and review link. WhatsApp uses the dedicated timetable cancellation template. Neither notice asks an owner to approve the cancellation.

## Before activation

1. Confirm the school sender, approved owners and permitted delivery channels. In a private Venues session check the room, its booking policy and the owner assignments.
2. For WhatsApp, confirm that the school connection, automatic dispatch and Venue bookings category are enabled. Verify all four templates against [wa-catalog.mjs](../server/wa-catalog.mjs). **gsis_venue_approval_v1** is for assigned owners. The heading “Booking request” precedes the first placeholder. Its five body fields are requester, venue, date with weekday, first period with start time and last period with end time. The sixth field supplies the booking reference to the review button. **gsis_venue_booking_v1** remains the separate six field status notice for the person who booked. **gsis_venue_owner_v1** covers notice only rooms. **gsis_venue_cancellation_v1** covers timetable cancellations. Each WhatsApp recipient needs a unique active contact with a usable mobile number. A missing approval blocks delivery.
3. For email, use a separate standalone Google Apps Script project owned by the authorised school sender. Use [Code.gs](Code.gs) and [appsscript.json](appsscript.json). This project needs no web app, Drive access, spreadsheet or inbox. For an existing relay, install the updated Code.gs before enabling booking receipts. Earlier validators reject the new notices. A Worker release does not update Apps Script. Leave the Roster and LORD projects unchanged.
4. Run `setupVenueMailRelay` as the sender. Check the public client identifier in the script property `VENUE_MAIL_PROJECT_AUDIENCE`. Never copy an identity token. The audience must differ from school login, Calendar, LORD and Roster.
5. Configure the Worker with that client identifier as `VENUE_MAIL_AUDIENCE` and the sender’s lowercase school address as `VENUE_MAIL_EMAIL`. Only when authorised to start delivery set `VENUE_MAIL_ENABLED` to `true` and run `startVenueMailRelay` once. The timer polls once a minute for up to six individual jobs. Email has no dependency on WhatsApp or a mobile number.

6. Leave `VENUE_MAIL_RECEIPTS` unset until the dedicated sender, updated relay and correct audience have been verified. Drain pending timetable notices before changing this setting. With separate approval, set it to `true` to require active Contacts verification for cancellations and enable booking receipts. With only the original switch, the existing approval and timetable cancellation route remains in service.

## What staff receive

A free room confirms available dates. For a room that notifies its owners, the first available date confirms and repeats require approval. An approval room holds every date for review. Check the signed in booking for preparation notes. Email omits private remarks.

The holder receives a separate email when an explicit booking is confirmed, amended while confirmed or cancelled. A withdrawn pending request has its own wording. A current assigned owner receives a notice for a directly confirmed booking in a room set to notify. An approval decision does not send a second owner notice. These rules also apply after school hours. Ordinary timetable occupancy, unchanged records and draft timetable edits send no confirmations.

Booking receipts require a single active Contacts identity and a valid school email when queued and when claimed. An email reassigned to a different person cannot inherit the queued notice. A missing phone or unavailable WhatsApp template does not prevent email. A blocked email does not stop WhatsApp.

## Verification and recovery

In WhatsApp settings, check Venues email separately. Review the last authenticated relay poll, oldest waiting notice, pending work and recent outcomes. A configured switch alone cannot verify a running school timer. Each channel keeps its own result. Only retry a rejected WhatsApp message using its reviewed action. A lost email acknowledgement can be repeated with its original result. Never send a second copy to resolve an uncertain result.

Use synthetic data for local testing. Run `node --test tests/venue-mail*.test.mjs tests/wa-venues.test.mjs tests/wa-dispatch.test.mjs` from V2. These checks use test doubles.

In isolated tests, check each timetable reason and the booking holder address. Confirm that an ordinary cancellation cannot trigger the timetable notice. Verify the event wording in the WhatsApp template and the reason in the email independently.

For an authorised live check, confirm the test booking and recipients first. Check the recipient, room and delivery in both channels separately. An email receipt marked accepted records MailApp acceptance only. Check the inbox independently. Check that both approval notices show the same room, date, day and times. For example, a booking from P4 to P6 shows “From P4 09:00 to P6 10:30”. The requester appears by display name when a single active school contact matches. Otherwise the notice says “A staff member”. Keep the purpose and contact details out of the message.

WhatsApp places the review link on a button so the long address stays out of the body. Email includes the full school link on its own line. In either case, sign in and check the latest booking before deciding. Opening a link cannot grant approval rights or confirm a booking.

Each email claim checks the current booking, room assignment, Venues role and expiry. Each booking revision has at most one email job per recipient. A claim never becomes available for a second send. Review uncertain or blocked receipts against the school sender before acting. A notice already claimed may be in transit.

To pause, run `stopVenueMailRelay` and disable the Worker flag. Review outstanding claims before restarting. New bookings during a disabled period do not create email jobs. Earlier queued jobs may still be eligible when restarted. Do not replay them manually. No relay setup or provider send is part of the local test run.
