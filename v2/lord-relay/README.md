# LORD receipts and custody photos

Use a private standalone project. Leave the original workbook and script intact. The script does not expose a web app. Only its time trigger calls V2.

1. Save Code.gs and appsscript.json. Restrict editor access to trusted maintainers. Editors can change code run by the trigger owner.
2. In Project settings, set LORD_PHOTO_FOLDER_ID to the existing shared drive LORD Photos root. Do not use the REIGN archive. Keep inherited permissions. The Drive scope allows broad access, so use the school service account with limited files.
3. As the designated school account, authorise setupLORDRelay. This verifies permission to add children and reports the project audience and execution mailbox. Never copy an identity token.
4. Set LORD_SCRIPT_AUDIENCE and LORD_SCRIPT_EMAIL on the V2 Worker together. Pin the dedicated project audience, never the login client. Run runLORDRelay to check the connection before enabling traffic in a maintenance window. Start startLORDRelay once. Check Executions for successful polls. The trigger runs every minute and claims at most six jobs per run.
5. Verify a controlled booking, collection and partial return using authorised test resources. Reopen the booking. Verify the mail and the photos in the same session folder. Confirm no exposure on STARLORD. Do not replay historical bookings.

## Operations

Only new bookings enqueue receipts. Cancellation discards queued receipts. A claimed message may already be in transit. Sent means MailApp accepted the send. It does not establish inbox delivery.

Capture one photo for each positive item quantity, up to twelve per action. The browser strips camera metadata by reencoding to JPEG. V2 temporarily stores the photos in the equipment database. Stored requires a matching SHA256 on Drive. Collection and returns share the session folder. Successful acknowledgements erase the queued payload. File IDs stay private.

Review means the transfer failed or its acknowledgement was uncertain after ten minutes. Preserve evidence and reconcile with the mailbox or restricted Drive folder before any manual action. There is no automatic resend. Failed jobs retain their payload for investigation. Monitor Google quotas and trigger failures.

To suspend, pause custody changes, drain pending work, run stopLORDRelay and remove both Worker settings. Never leave an enabled queue without an active trigger. Removing the settings disables the proof requirement. No folder permission changes or deletion are needed.
