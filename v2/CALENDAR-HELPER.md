# Calendar sync through Helper

Only the configured Helper account can connect Google. Staff use their own V2 sessions. Only Calendar administrators can review and confirm a publication for sync. Publishing alone sends nothing to Google.

## Deployment

1. Enable the Calendar API for the Google web client that signs in to V2. Keep its existing authorised JavaScript origin.
2. Set the Worker variable CALENDAR_HELPER_EMAIL to the dedicated school account and set CALENDAR_CLIENT_SECRET as a Worker secret for the existing GOOGLE_CLIENT_ID. Do not put a credential in source control, chat or an ordinary variable.
3. Give the account event editing access to the school and parent destinations. The server checks both destinations against the existing shared calendar IDs. To change these, configure CALENDAR_SCHOOL_ID or CALENDAR_PARENT_ID in the Worker and reconcile any previous sync history before changing Calendar settings.
4. Sign in to Calendar as Helper. Choose Helper setup, then Connect Helper. Grant Google event access using that same account. Google returns a one time code to the site. The Worker verifies the account and scope before saving the offline grant in private Durable Object storage outside the Calendar document. Reconnect after revocation or client rotation.
5. Sign out of Helper. As a Calendar administrator, open Google calendars and review the selected published year. Check the destination and changes. Deletions are excluded unless explicitly included.

## Verification and recovery

Use one isolated staff event on a past date. Confirm one proposed creation, submit and check the destination independently. Remove the event in V2 and republish the isolated year. Review again with removals enabled and confirm only that event is selected. Check that both calendars are clear. Keep the current year draft untouched.

The server reconstructs each batch from the publication and a fresh Google read. A review expires after five minutes or an instance restart. The first 50 eligible changes are reviewed together. Partial receipts require another preview. Existing external events are preserved. Audit records identify the requesting administrator. Google writes use Helper with guest updates suppressed.

To stop access, revoke the Helper grant in Google and remove the Worker secret. To roll back the code, restore the previous verified Worker version and assets together. A rollback does not undo confirmed Google changes. Do not use personal sync after rollback.
