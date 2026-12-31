# Roster Daily Updates mail

This optional relay starts disabled. It has no web app and creates no trigger on upload. Publishing relief, saving a report time and preparing an email draft are separate from sending mail.

## What it sends

A designated school mailbox receives a plain text copy. Up to 49 other active `@gsps.edu.sg` addresses receive blind copies. The Worker supplies the first visible Daily Updates report for today in Singapore. It checks that the roster is still visible when the relay claims the report. Later revisions leave the original report intact.

Each minute the registered trigger can claim one job from `https://gsis.gsps.edu.sg/v2/roster-mail`. The Worker allows one claim per Singapore date during the hour after the scheduled time, ending at midnight if earlier. Each claim is valid for up to 90 seconds. The relay rechecks the deadline just before calling MailApp.

## Set up without sending

1. Create a private standalone Apps Script project using the designated school execution account. Use a dedicated Google Cloud project and OAuth audience. Keep it separate from LORD and school sign in. Limit editor access to maintainers who may run code as this mailbox.
2. Copy `Code.gs` and `appsscript.json`. In Project Settings, select the option to show the manifest in the editor. Preserve the Singapore time zone, explicit scopes and fixed URL allowlist.
3. Run `setupRosterMailRelay` as the execution account. Review and grant identity, outbound requests, trigger management and mail permissions. Setup stores only the public OAuth audience in the `ROSTER_MAIL_PROJECT_AUDIENCE` Script Property. It leaves the timer off.
4. In the V2 Worker, set `ROSTER_MAIL_AUDIENCE` to that property and `ROSTER_MAIL_EMAIL` to the execution account's lowercase school address. Leave `ROSTER_MAIL_ENABLED` unset. Keep identity tokens out of project properties, logs and chat. The script requests a fresh identity from Google for each poll.

## Start only after approval

1. Check school defaults and date overrides. Existing automatic settings may become eligible immediately. Confirm the mailbox may hold a copy of the staff report.
2. Set `ROSTER_MAIL_ENABLED` to the string `true` on the Worker. Run `startRosterMailRelay` once as the same account. It replaces this handler's previous timer. Verify one minute trigger and successful executions. Running the handler manually has no effect.
3. In **Roster → Daily Updates → Recipients and report settings**, select the date or school defaults. Review the subject, Singapore time and recipients. Exclude the execution mailbox. An Admin can select **Send automatically** and save. Start with a single authorised date and recipient.
4. Check the Roster receipt and confirm receipt with the authorised recipient. A successful Apps Script execution can mean the queue was empty.

## Check an interrupted send

| Worker status | Meaning and action |
| --- | --- |
| Claimed | The job was reserved. If the status stays here, check the execution and mailbox before taking action. |
| Accepted | MailApp accepted the request. Confirm delivery separately. |
| Blocked | The relay stopped before submission. Check the date, address list, quota and configuration. |
| Uncertain | A submission may have reached Google. Reconcile the mailbox and recipient before any manual action. |

There is no automatic resend. A lost response can leave a claim unresolved. The Worker keeps the daily claim. The script keeps the last 64 job IDs and outcomes as a second replay check. It writes no report content, recipients or identity tokens to its properties or logs.

## Suspend or roll back

1. Remove `ROSTER_MAIL_ENABLED` from the Worker to stop new claims. A request already in progress can still complete.
2. Run `stopRosterMailRelay` as the timer owner. Verify the timer is gone. Keep the daily claim records and the recent attempt list.
3. Reconcile outstanding claims before using the manual email draft. If retiring the project, remove the two Worker identity settings and revoke the script's access under the execution account.

## Local verification

From `v2`, run `TZ=Asia/Singapore node --test tests/roster-mail-relay.test.mjs`. The tests use a local Apps Script double with synthetic reports, identities, triggers, HTTP responses and mail calls.
