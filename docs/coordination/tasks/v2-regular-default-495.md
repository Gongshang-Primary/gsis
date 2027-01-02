# Restore Classic eligibility defaults for verified regular teachers

Model: Codex. Claimed 2 January 2027 at 22:56 Singapore on codex/v2-regular-default-495.

After PR 495. SRC 314. Reconcile Classic regular eligibility with explicit school overrides and time off. Check automatic and manual choices, scheduled and peer work, reopening and privacy. No seed, live action or cutover. Claude reviews the exact head.

Owner direction SRC314. Restore Classic relief eligibility on verified teaching days. Staff display and scheduling use the same dated, temporary default. An active matching regular account needs a verified schedule source and bell times. Preserve employment exclusions, workload holds, R, teaching, absence, cover, daily activation, approved off days and explicit period restrictions. Never populate missing hours. Apply R marks changed calculated balances for future stale checks. Existing unmarked balances stay as supplied. Check availability still opens in meeting mode.

Synthetic verification. The original implementation failed 11 of the first 33 eligibility cases. After the fix 390 service tests passed. Clean browser checks passed for teacher and admin P0, P13 and P16 meeting gaps, explicit zero R, restricted hours, confirmed off and return to default. The local Cloudflare runtime matched 5,280 staff dates with independent single day and weekly reads. An alternating 96 staff by 55 day comparison reduced repeated SQL reads from 386 to 5 with the same matches. No imports, Staff edits, sends or changes on school data. Await authenticated UAT on an approved release. Classic remains official.
