# Keep duty edit controls synchronized with the save receipt

Model: Codex. Claimed 3 January 2027 at 03:39 Singapore on codex/v2-duty-receipt-gate-536.

After PR 536. Reproduce the return to auto failure from PR 532 and hold choices in both views until the previous save is verified. Use the real test Worker with an intentionally delayed reply. Do not raise timeouts or alter production data.

After #536. When a socket redraw beats the HTTP response, prevent Enter, a candidate button or Return to auto from silently losing the next edit. Restore valid controls after verification without unlocking another officer’s cell. Keep uncertain saves on the same retry. Updated the guide and workflow.

PR 532 failed at the Return to auto tally. The deliberate real Worker response delay reproduced the early enabled button twice. With the fix all five repeats passed, with the original test limits. 89 service tests passed. A separate cold local start initially remained on school sign in during the pre-fix unmodified test. No school data, messages or traffic changes.
