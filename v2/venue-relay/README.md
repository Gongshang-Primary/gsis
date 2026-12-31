# Venues approval notices

An approval request goes only to current Venues Power Users assigned to that special room. Each owner gets a separate notice. An administrator can still decide a request. Admin status alone does not subscribe a person to notices. The booking holder’s WhatsApp status update is independent. Check Approvals even when no message arrives.

## Before activation

1. Confirm the school sender, approved owners and permitted delivery channels. In a private Venues session check the room, the special room setting and the owner assignments.
2. For WhatsApp, confirm that the school connection, automatic dispatch and Venue bookings category are enabled. Verify the approved **gsis_venue_booking_v1** template against the six fields in [wa-catalog.mjs](../server/wa-catalog.mjs). Each recipient needs a unique active contact with a usable mobile number. A missing approval blocks delivery.
3. For email, use a separate standalone Google Apps Script project owned by the authorised school sender. Use [Code.gs](Code.gs) and [appsscript.json](appsscript.json). This project needs no web app, Drive access, spreadsheet or inbox. Leave the Roster and LORD projects unchanged.
4. Run `setupVenueMailRelay` as the sender. Check the public client identifier in the script property `VENUE_MAIL_PROJECT_AUDIENCE`. Never copy an identity token. The audience must differ from school login, Calendar, LORD and Roster.
5. Configure the Worker with that client identifier as `VENUE_MAIL_AUDIENCE` and the sender’s lowercase school address as `VENUE_MAIL_EMAIL`. Only when authorised to start delivery set `VENUE_MAIL_ENABLED` to `true` and run `startVenueMailRelay` once. The timer polls once a minute for up to six individual jobs. Email has no dependency on WhatsApp or a mobile number.

## Verification and recovery

Use synthetic data for local testing. Run `node --test tests/venue-mail*.test.mjs tests/wa-venues.test.mjs tests/wa-dispatch.test.mjs` from V2. These checks use test doubles.

For an authorised live check, confirm the test booking and recipients first. Check the recipient, room and delivery in both channels separately. An email receipt marked accepted records MailApp acceptance only. Check the inbox independently. The message excludes the booking purpose and holder’s name.

Each email claim checks the current booking, room assignment, Venues role and expiry. Each booking revision has at most one email job per recipient. A claim never becomes available for a second send. Review uncertain or blocked receipts against the school sender before acting. A notice already claimed may be in transit.

To pause, run `stopVenueMailRelay` and disable the Worker flag. Review outstanding claims before restarting. New bookings during a disabled period do not create email jobs. Earlier queued jobs may still be eligible when restarted. Do not replay them manually. No relay setup or provider send is part of the local test run.
