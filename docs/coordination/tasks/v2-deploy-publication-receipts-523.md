# Keep one publication per reviewed Deploy action

Model: Codex. Claimed 3 January 2027 at 02:10 Singapore on codex/v2-deploy-publication-receipts-523.

After PR 523. Shared operation receipts and recoverable retry for Publish and Republish. Synthetic records only. No deployment, school publication, messages or cutover.

Deploy Publish and Republish keep one operation ID per confirmation. A retry returns the original receipt and fresh state without republishing, changing history or broadcasting. A newer edition stays live. Republish requires a fresh confirmation in older tabs. Publish accepts older callers bound to a single draft revision. The same actor must retain editing access. Closing the dialog and starting again is a separate operation.

Three initial failures reproduced. All three now pass. A local run had 105 of 106 passes while the Worker reloaded during the silent socket check. The isolated rerun passed all three checks under unchanged limits. The final 120 local checks passed including all Worker tests, manual route and nine independent retry and rollback checks. All seven local browser checks passed, including dropped replies for both buttons, before the last token type and nested copy hardening. Synthetic only.

Hold inventory release. A receipt prevents duplicate commits but does not establish review freshness. Booking impact review, timetable identity and mandatory Contacts checks remain separate gates. Roll back as a unit to the prior verified build and retain receipts. No school writes, cutover or deployment.
