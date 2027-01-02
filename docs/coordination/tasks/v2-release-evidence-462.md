# Record version 217 and reconcile current school operating notes

Model: Codex. Claimed 2 January 2027 at 16:43 Singapore on codex/v2-release-evidence-462.

After PR 462. SRC 275 and 280 to 289. Reconcile the version 217 evidence, archive and availability limits, the verified Venues notices and the exact subject column lookup. Preserve historical decisions. Documentation only. No deployments, changes to notification settings or school data.

## Verified at 16:43 Singapore on 2 January 2027

The [V2 release](https://github.com/Gongshang-Primary/gsis/pull/462) serves 100 percent of V2 traffic. [GitHub Actions](https://github.com/Gongshang-Primary/gsis/actions/runs/53271451200) passed 2208 service cases, 939 browser tests and all four regression groups. See [deployment history](../DEPLOYMENTS.md) for rollback. The stacked pull requests remain open. Deployment did not merge them.

### What changed

1. [Contacts](https://github.com/Gongshang-Primary/gsis/pull/450) displays a column for each subject. [Class guidance](https://github.com/Gongshang-Primary/gsis/pull/458) distinguishes an absent class from no matching teacher. The release keeps CCE EL distinct from CCE and EL. A local phone exercise displayed 37 columns including FT for 158 synthetic staff. All 216 searches passed.
2. [Review remaining teachers](https://github.com/Gongshang-Primary/gsis/pull/459) preserves existing overlapping reports. The person reporting the absence reviews the remaining selection before submission.
3. [Published instructions](https://github.com/Gongshang-Primary/gsis/pull/460) distinguish an explicit choice from an unavailable note. On shared lessons the choice needs proof for every absent participant. Teaching instructions take precedence and SMC directions remain visible.
4. [Original planner](https://github.com/Gongshang-Primary/gsis/pull/461) keeps keyboard control after grid redraw. Close an open card dialog, clear the selection and return to management separately. If the lock is renewing, wait for confirmation and try again. The moved lesson remains in the draft.
5. [Venues](../../../v2/SUITE.md#room-owners-in-venues) allows owner settings on every room. An approved template for a pending request does not cover the first confirmed booking. See Owner notices.

### Scope of the checks

The [school relay](https://docs.google.com/document/d/15y3RLRg9VvZpEjWzLgikpIm1LfRgUZFOuyoy8KFFSKo/edit) records signed in desktop results. Dot 450B checked the published 2027 T1 revision 136. The SS assignments for 4Rp and 3P each had one teacher. Their union had two and intersection zero. No 4Rs class existed. Dot 458A verified the guidance and the cleared OVERLORD panel. Physical phone results remain open.

Dot 453A verified the archive links and source information. Deploy edition 16 matched 96 staff against Roster revision 15. Working periods and R were blank for all 96. Keep those distinct from the computed proposals. The archive defaults to My relief history. Select other views manually. Comparing archived totals still requires matching periods, source coverage and evidence of completed duties.

Both synthetic school rehearsals checked 480 lessons across 100 teachers and 40 classes, with and without recess. The teacher and class views agreed. Confirmation preserved the working day. Apply affected only the selected lesson. A quiet local release showed P9 above the original P0 with all 17 periods aligned. The morning simulation covered 90 lessons once each after 30 concurrent reports, 30 retries, 30 confirmations and 30 rejected duplicate confirmations. It used explicit availability.

The 11 entry screens loaded at 1366 by 880 and 390 by 844, with three samples per screen. No overflow, page errors or outside requests. The isolated equipment run accepted one of 16 requests for the same cart. The Calendar comparison checked 1500 school events and 750 parent events with 1500 remote entries in memory.

These checks did not modify the school timetable, create bookings, send real messages or authorise migration. The official Roster remains unchanged. Keep the current baseline, history and receipts.
