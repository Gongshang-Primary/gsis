# Roster V2 audit

## Operational boundaries

* V2 uses the Gongshang Primary account. The old service continues to receive live messages until the school switches the Meta callback. Only one service should own automatic replies.
* The Inbox is available to Admin, Power Users and SMC assigned today in Singapore. Recipients and duty access are checked again on the server. Treat profile names as unverified. Never use a typed name to identify a colleague.
* Retain resolved and archived conversations until an Admin confirms removal. This increases storage and privacy exposure. Restrict access to legitimate cases. Removal cannot recall copies already delivered to phones or held by Meta.
* WhatsApp testing permits Admin and Power Users to send to a manually entered number. A direct reply or test can send even when automatic dispatch is off. Confirm the recipient and use synthetic details.
* The original interactive menu uses Report Absence, Urgent Message, School Layout, Collect / Return ICT and Call General Office. Report Absence opens https://roster.gsps.edu.sg/ until the school changes that setting. The urgent path requires a unique verified contact. Link an engaged relief teacher through the Contacts picker and enter availability for the day. A free typed name cannot verify identity.
* The bundled template snapshot has 55 entries. On 2 January 2027 Dot verified 57 usable entries in the live Gongshang Primary catalogue. Recheck the live list before testing. Some approved wording still names older services. The peer request action links to V2. Review fixed wording and button destinations before activation.

## Daily checks

1. Record a calendar absence with a school alias and no timetable. Check that nobody receives a WhatsApp alert. Duty membership edits must also be silent.
2. Save a timetable with an active lesson and at least one uncovered period. Check for a private draft at 06:29 Singapore time. Existing assignments must survive. A day with no SMC should show a web warning. If an alarm is missed, review the allocation log and use Fill gaps.
3. Ask a colleague to cover a block in Lesson cover. Only the recipient can accept. An accepted request is marked peer and may replace automatic cover before publication. Admin or duty SMC can override. Confirm the website still works with messaging off.
4. Enter instructions for one block. After publication, check that only the assigned teacher sees them in My Relief Duties. Change the instructions before dispatch. Only the current text should send. The clarification field links to Roster. It contains no email address or mobile number.
5. Acknowledge the day, republish another teacher's change and check that the first acknowledgement remains. Change that teacher's duties and verify a fresh acknowledgement is required. Check the teacher reminder, duty escalation and web warning. Hide after confirmation and check reminders stop.
6. Shorten or cancel a timetable absence. Review affected cover before confirming. Preserve started periods and cover still needed by another absence. Only already visible duties generate cancellation messages. Older shared rows without saved staff links use current demand.
7. Test an invalid or shared mobile. Daily Notify should flag the teacher and the website should still work. The remaining recipients should be unaffected. Inspect delivery receipts, a definite rejection and a timeout separately.

## Activation and recovery

* Follow [WhatsApp in Roster](SUITE.md#whatsapp-in-roster) to configure secrets and refresh approved templates. Verify a signed inbound event, duplicate suppression, the 24 hour reply boundary, a consenting test recipient and delivery receipts. A provider acceptance alone does not confirm delivery.
* Use the Admin switch to stop queued automatic sends. Restore the prior callback if a later cutover fails. Preserve the database and audit evidence. Keep the legacy services independent.
* Google Drive text exports require an authorised browser session. The scheduled draft stores its report in Roster before any export. Check the school folder after publication.
* Dot 424A confirmed the Venues approval request and timetable cancellation templates in the live catalogue. Owner confirmations and general teacher updates still lack approved WhatsApp templates. See [Venues messaging](SUITE.md#messaging-release-and-recovery) for scope and receipts. Offline STAPLER stays offline.
* Check separate triggers for absence approval by proxy, Contacts review alerts, STAPLER decisions and LORD dispatch before relying on delivery. Enabling Venue bookings does not activate any of them.

## WhatsApp sender check on Cloudflare

A connection check can fail before contacting Meta if the Worker rejects the redirect option. The V2 client uses manual redirect handling across all WhatsApp requests. It never forwards the access token to a redirect target. A redirect during sending leaves the outcome uncertain and stops automatic retry.

Run `npm run build` and `node tests/google-session.mjs` in v2. The test signs in a synthetic Admin and checks the built Worker against a simulated Meta service. Expect one number query and one catalogue query with dispatch off. A separate simulated test message receives a redirect. Verify there is only one attempt. For a live check, use **WhatsApp settings** → **Check connection**. Confirm a new sender check time and refreshed template list. Incoming events depend on the separate Meta callback.

The registered sender and the template catalogue use different Meta resources. Verify the configured phone ID, exact display number and registration on the phone itself. Query templates separately on the messaging account. The check rejects a different number or a disconnected sender. The check makes no change to dispatch or the Meta callback.
