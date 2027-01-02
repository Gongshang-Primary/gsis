# Preserve Venues reservations when Deploy replaces a room

Model: Codex. SRC 282. Claimed 2 January 2027 at 10:34 Singapore by Codex. Codex Specifications and UATs provide advisory review. Continues the V2 suite task in [SRC 190](v2-suite-190.md). Branch codex/v2-venue-identity-418 from 9193a6918630ea742327df876d9b0adbdbd281fa, PR 418. The next PR will identify the exact head and checks.

An isolated school reproduced two confirmed bookings at one time when a room changed its identifier and an older room shared the same unit. An empty publication could prevent cancellation. Exercise and fix V2 register selection, validation, visibility, room administration, linked reservations, date filters and corresponding tests and guidance. Confirm ordinary unique unit, retired room history and approval paths separately. Keep permissions, database bindings and school records unchanged.

Use synthetic fixtures under Asia/Singapore. Require an independent review, service regression, browser regression and build checks before routing V2 traffic. No changes to legacy, source publication, real bookings, approvals or notifications. Revert the candidate to the prior verified V2 build if required. No deployment yet.

Updated 2 January at 10:45 Singapore. The base now includes PR 418 at 71599a71. Keep unit checks for new reservations separate from automatic timetable cancellations. Preserve the exact room for a closed manual block. Retain recorded history and avoid implicit unlinking. The V2 manual now covers closed rooms and typing a full year.

Service tests under TZ=Asia/Singapore with node --test --test-concurrency=1 tests/*venue*.test.mjs passed 101 cases after three new failures reproduced first. Chromium first lost focus on the first year digit in My bookings as reported in Dot 417B. The corrected native controls recorded all four input events for both dates and retained optional clearing. The full browser suite is running. No live writes, room changes, notifications, policy changes or release yet. SRC 283 to 285 will follow separately.
