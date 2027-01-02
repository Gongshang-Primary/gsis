# Keep Report Absence instructions attached to the reviewed teachers and lessons

Model: Codex. Claimed 2 January 2027 at 11:05 Singapore. Codex implements on codex/v2-report-review-420 based on PR 420 at b76278f1. Codex Specifications and UAT review independently. Continues SRC 275 to 282 and [the Roster task](v2-stapler-parity-380.md). Exact revision and checks will follow in the PR.

Synthetic review found that a Contacts relink or a change to the teaching team can leave the same visible label but change who receives a proposal. A change to the start date can silently drop teacher and lesson notes. Check the original v0.9.9y Report Absence and V2 submission, preview, colleague and retry paths. Scope covers V2 roster report and own arrangement code, related validation and UI, documentation and synthetic tests. Clarify the separate availability and R requirements. No real requests, messages, quota edits or school data changes.

Preserve receipt replay, existing absences, the uploaded timetable, current permissions and legacy authority. Validate with local synthetic service and browser tests, independent role review, build and GitHub Actions. Revert to the prior verified V2 build for rollback. No deployment yet.
