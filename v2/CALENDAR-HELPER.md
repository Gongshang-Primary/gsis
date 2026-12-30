# Calendar sync through Helper

Only the configured Helper account can connect Google. Staff use their own V2 sessions. Calendar administrators and Power Users can review and confirm published events for sync. Only administrators can change destinations. Publishing alone sends nothing to Google.

## Deployment

1. Keep `GOOGLE_CLIENT_ID` unchanged. It controls school sign in. Helper uses this same client by default. To use a separate OAuth web application for Helper, set the Worker variable `CALENDAR_CLIENT_ID` to its client ID.
2. Enable the Google Calendar API in the selected Helper client's project. Add the V2 site origin, `https://gsis.gsps.edu.sg`, to the web client's authorised JavaScript origins. The approval popup requests `openid`, `email` and `https://www.googleapis.com/auth/calendar.events`.
3. Set `CALENDAR_HELPER_EMAIL` to the dedicated school account. Store the selected web client's matching secret as the Worker secret `CALENDAR_CLIENT_SECRET`. Keep the secret out of ordinary variables, source control and chat.
4. Give the account event editing access to the school and parent destinations. The server checks both destinations against the existing shared calendar IDs. To change these, configure CALENDAR_SCHOOL_ID or CALENDAR_PARENT_ID in the Worker and reconcile any previous sync history before changing Calendar settings.
5. Sign in to Calendar as Helper. Choose Helper setup, then Connect Helper. Grant Google event access using that same account. Google returns a one time code to the site. The Worker verifies the account and scope before saving the offline grant in private Durable Object storage outside the Calendar document. Reconnect after revocation or client rotation.
6. Sign out of Helper. As a Calendar administrator or Power User, open Google calendars and review the selected published year. Check the destination and changes. Deletions are excluded unless explicitly included.

## Changing clients

Changing the effective Helper client ID invalidates its stored grant. Set the matching secret and reconnect as Helper before an administrator reviews any sync. To switch back to the school client, remove `CALENDAR_CLIENT_ID`, restore the matching secret and reconnect. Reconnecting sends no events. A separate Helper client does not change school sign in.

## Verification and recovery

Use one isolated staff event on a past date. Confirm one proposed creation, submit and check the destination independently. Remove the event in V2 and republish the isolated year. Review again with removals enabled and confirm only that event is selected. Check that both calendars are clear. Keep the current year draft untouched.

The server reconstructs each batch from the publication and a fresh Google read. A review expires after five minutes or an instance restart. Select one reviewed change or the next batch of up to 50. Changing the selection resets confirmation. A legacy school event with identical start and end times and matching title after removing a category prefix or birthday qualifier remains external. Partial receipts require another preview. Existing external events are preserved. Audit records identify the requesting editor. Google writes use Helper with guest updates suppressed.

To stop access, revoke the Helper grant in Google and remove the Worker secret. To roll back the code, restore the previous verified Worker version and assets together. A rollback does not undo confirmed Google changes. Do not use personal sync after rollback.
