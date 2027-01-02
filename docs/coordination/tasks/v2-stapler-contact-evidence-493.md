# Distinguish STAPLER contact fields from lock times

Model: Codex. Claimed 2 January 2027 at 22:38 Singapore on codex/v2-stapler-contact-evidence-493.

After PR 493. PR 488 CI found the numeric prefix of a synthetic mobile in a legitimate lease expiry. Reproduce it, check both mobile formats and protected keys, retain the existing choice and persistence assertions. Test evidence only. No changes to runtime or data. Claude reviews the exact head.

## Result

PR 488 run 53308999718 matched the digits 8999 inside the lock expiry 1798899995649. Reusing that timestamp reproduced the original failure, 11 of 12 tests passing. The test now compares the actual synthetic numbers and profile keys. Positive controls check compact, formatted, country code and masked forms, nested saved content and protected keys. It retains the existing teacher choices, hidden identifier and saved plan checks.

353 focused checks passed. No production code or configuration change. The earlier failed run remains part of the evidence. Hosted verification pending. Rollback affects the fixture only.
