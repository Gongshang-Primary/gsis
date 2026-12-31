# GSiS V2 task register

31 December 2026 SGT · SRC 193 · Coordinator owns handover. Update each row at assignment, after testing and at release. Link the commit or PR, test evidence, next action and remaining decision. Keep personal records in the school documents. A passing test does not establish a live outcome.

| Source | Owner | Acceptance | State |
| --- | --- | --- | --- |
| 194 | Deploy | PAL editor list accepts zero or more entries per plan. Admin access persists. No preset names. | In review |
| 195 | Deploy | Remove redundant Staff Devt column. Verify enabled subject totals for one and two PD groups in exports and Roster. | In review |
| 196 | Equipment | Show device type under each booking row label. | In review |
| 197 | Equipment | Edit device type in Inventory. Match STARLORD images to saved types. | In review |
| 198 | Equipment | Book and edit by period. Admin can bypass buffer only. | In review |
| 199 | Equipment | Inspect collection photos in an authorised dialog. | In review |
| 200 | Equipment | Compare old booking bars and restore confirmed edit dialog. | In review |
| 201 | Equipment | Check green time line in LORD and OVERLORD at simulated school times. | In review |
| 202 | Roster | Shared STAPLER is primary. Offline download remains available. | In review |
| 203 | Deploy and Roster | Define symbols first. Typeset equations and worked results. Preserve calculations. | In review |

## Recovery checks

1. Coordinator verified Cloudflare served PR 340 at 100% on version 73b1a1b8 at intake. PRs 334 through 338 precede this release. PR 339 was superseded by 340. Leave historical PRs intact.
2. School timetable owner must confirm the approved 2027 Term 1 teacher summary before activation.
3. School duty lead must confirm named SMC teams and dates. Review coverage before granting duties.
4. Roster team must verify migration counts, recovery, peak load and provider receipts before changing the official route. Existing Roster remains authoritative.
5. Offline users need the latest STAPLER download. Distribution remains unconfirmed.
6. Coordinator must reconcile the migration chat if it becomes readable. Preserve pending imports and avoid duplicate messages.

## Verification log

[PR 341](https://github.com/Gongshang-Primary/gsis/pull/341) · [UAT cases](RECOVERY-UAT.md). Local tests checked the home order and capped relief calculation at 360 and 1280 pixels. The previous test expected the offline download first. The revised test now asserts the requested order. A lock timeout passed on isolated rerun without changing its limit. An offline manual check encountered a managed browser file restriction. Check the clean repository run before promotion.

The school Drive search found no confirmed timetable or named lineup. Verify the source file, date coverage, SMC membership, exclusions, notification readiness and recovery separately. Keep existing permissions and delivery settings unless a specific change is approved. The PAL upgrade retires system assignments and preserves deliberate editor choices.

## Review and release evidence

See the [school documentation index](RECOVERY-DOCS.md) for records and pending operational checks. Cross review caught a direct PD lesson missing from occupancy, a generic laptop label hiding an identified device, and an explicit device reset being lost. Regression cases cover these paths.

The isolated morning rehearsal used 200 simulated staff, 187 dates and 600 lesson rows per date. It saved 30 reports in 17 ms, accepted 30 retries in 7 ms, saved 30 confirmations in 77 ms, rejected all 30 duplicate confirmations and assigned all 90 lessons. These are local test measurements. School peak latency and real delivery remain unverified.

| Area | Release check | Remaining evidence |
| --- | --- | --- |
| Deploy | PAL scope and workload reconciliation | Inspect current plan without publishing a draft |
| Roster | Recovery tests and simulated morning | Approved source timetable, dated duty teams, verified snapshot, recovery and school approval |
| LORD, OVERLORD and STARLORD | Period, custody and display checks | Inspect a permitted real collection and first eligible evening receipts |
| Contacts and Calendar | Run access and calendar regression checks | Preserve current published identity and event links |
| Layout and Venues | Run viewer and booking regression checks | Preserve occupancy boundaries and room access |
| Manual and offline tools | Check online guide and isolated downloads | Refresh offline copies and record authorised screenshots |
