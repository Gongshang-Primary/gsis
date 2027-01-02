# Keep duty edit controls synchronized with the save receipt

Model: Codex. Claimed 3 January 2027 at 03:39 Singapore on codex/v2-duty-receipt-gate-536.

After PR 536. Reproduce the return to auto failure from PR 532 and hold choices in both views until the previous save is verified. Use the real test Worker with an intentionally delayed reply. Do not raise timeouts or alter production data.
