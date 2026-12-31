# V2 Roster 188 · Period reports and daily relief

* Status: review
* Owner and implementer: Codex
* Review: independent verification requested
* Date: 31 December 2026, Singapore
* Branch: codex/v2-roster-188
* Base: ef375fa0fd0c74a301b7e6ad959e334a5b9f412b in PR 332. Main at 07b4ead55668459a49815794ae527255662134d5 tracks the separate legacy product. Keep this claim on the V2 release line to avoid changing the old product.
* Current head: [PR 333](https://github.com/Gongshang-Primary/gsis/pull/333).
* Scope: V2 Roster report and allocation rules, applied timetable matching, tests, manual and verification. Review module access and the term duty source separately from code.
* Excluded: changing the legacy writer, publishing relief, changing notification settings, sending live tests or storing school data in Git.
* Acceptance: staff can report specific periods without a timetable. Assign Relief requires an overlapping lesson in the effective timetable. A date with an applied suspended plan must use that plan alone. Protect unmatched reports, private details and existing decisions.

## Verification and handoff

Local tests in Asia/Singapore covered service rules, browser behavior, a simulated concurrent report burst and offline reopen. See PR 333 for run links, exclusions, live status and rollback. This change does not designate V2 as the authoritative writer. The Users screen was verified separately after a module level access update. One identity remains unresolved. Do not infer daily assignments from term groups without an approved schedule.
