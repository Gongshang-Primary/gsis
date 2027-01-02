# Align duty summary dates with the Classic allocation calendar

Model: Codex. Claimed 2 January 2027 at 21:45 Singapore on codex/v2-duty-calendar-488.

After PR 488 including the order fix. Prevent premature summaries for a later school day and suppression of the proper next day summary. Verify clock boundaries and closures through the real dispatch code with a recording provider. Do not enable or send any live notice or change existing delivery evidence.

## Sunday handover

The claim started from PR 488 and now includes PR 489. Classic scheduledTick uses the following calendar date in Singapore. Before correction the V2 dispatcher selected Monday on Friday and suppressed an unchanged Sunday summary. Only read the following date in an eligible evening slot. Recheck the exact date at dispatch so a retained early job cannot pass a second time. Withhold automatic runs and summaries for explicitly unverified school days. Keep existing acknowledgements, earlier attempts and delivery evidence. No change to the Roster authority, release switch, WhatsApp settings or school schedule.

## Evidence

Four new checks failed on the previous code, including an obsolete queued notice. After correction 184 local service checks passed. With only Monday saved, Friday and Saturday had no submission. On Sunday the recorder saw zero before 16:00, one first duty summary at 16:00 and no unchanged repeat. A Saturday teaching exception had its own Friday status. Six synthetic officers received six messages with zero assignments and no additional administrator or ordinary teacher. The 06:29 allocation and 06:30 outcome remain separate. No live provider or school write. Check history and the dated operational team before release. Reverting the date check can reintroduce premature sends.
