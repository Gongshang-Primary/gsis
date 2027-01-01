# GSiS V2 recovery records

31 December 2026, Singapore. SRC 193 records the recovery and SRC 194 to 203 cover Tasks 01 to 10 in order. Use the [task register](TASKS.md) to check ownership and the [acceptance log](RECOVERY-UAT.md) for completed checks. [PR 341](https://github.com/Gongshang-Primary/gsis/pull/341) builds on [PR 340](https://github.com/Gongshang-Primary/gsis/pull/340).

## Roster baseline import · 1 January 2027 SGT

[Requirements for SRC 241 and 242](https://docs.google.com/document/d/1YPFYNMJEWszb3eqUpFNIAf0FIr6zb4-bx2WTGzVH8XE/edit#heading=h.p6ao71xmvr4m) extend SRC 206 and 221. [Acceptance criteria](https://docs.google.com/document/d/1QOeyBGlvErxnDrM9PsfTYCAcH3jMjH-66r5hDXtK_wc/edit#heading=h.nwjofa3cb8h) distinguish empty lesson fields from free periods. Live captures of the import controls and saved timetable remain pending.

## Production and acceptance

[PR 364](https://github.com/Gongshang-Primary/gsis/pull/364) received 100% of traffic at 06:12:49 SGT on 1 January 2027. [All seven jobs passed](https://github.com/Gongshang-Primary/gsis/actions/runs/53044555743). See the [release and rollback record](https://docs.google.com/document/d/1DDimc_aneQSxV0GEtR3nVwc0Ef0U2cTPBcXNDVFLDhI/edit#heading=h.os05hah0uiwv). Venues now displays Timetable conflict. The [warning and permission checks](https://docs.google.com/document/d/1QOeyBGlvErxnDrM9PsfTYCAcH3jMjH-66r5hDXtK_wc/edit#heading=h.aghstn2e5isa) used isolated data. Authenticated production acceptance remains open.

[PR 363](https://github.com/Gongshang-Primary/gsis/pull/363) received 100% of traffic at 05:54:49 SGT on 1 January 2027. [All seven jobs passed](https://github.com/Gongshang-Primary/gsis/actions/runs/53042432922). See the [release and rollback record](https://docs.google.com/document/d/1DDimc_aneQSxV0GEtR3nVwc0Ef0U2cTPBcXNDVFLDhI/edit#heading=h.dqbp07o2appe). [Room history and list checks](https://docs.google.com/document/d/1QOeyBGlvErxnDrM9PsfTYCAcH3jMjH-66r5hDXtK_wc/edit#heading=h.kx7i2bp3n43o) used isolated data. Authenticated production checks remain open.

[PR 362](https://github.com/Gongshang-Primary/gsis/pull/362) received 100% of traffic at 05:37:12 SGT on 1 January 2027. [All seven jobs passed](https://github.com/Gongshang-Primary/gsis/actions/runs/53040212047). See the [release and rollback record](https://docs.google.com/document/d/1DDimc_aneQSxV0GEtR3nVwc0Ef0U2cTPBcXNDVFLDhI/edit#heading=h.c6phl3q3g786). The [navigation and Calendar checks](https://docs.google.com/document/d/1QOeyBGlvErxnDrM9PsfTYCAcH3jMjH-66r5hDXtK_wc/edit#heading=h.g58iwov59xw5) used simulated displays. [Dot 362A](https://docs.google.com/document/d/1QOeyBGlvErxnDrM9PsfTYCAcH3jMjH-66r5hDXtK_wc/edit#heading=h.mdlr56fr1gcf) ran from 05:42 to 05:44 SGT. The authenticated school session had expired. Enter returned to the nine home cards from the public Layout map and the sign in pages for Contacts, Venues, Roster and STARLORD management. The five signed in views remain unverified in this check. Public STARLORD refreshed at 05:42 and showed no current or upcoming bookings. No downloads or changes occurred.

[PR 361](https://github.com/Gongshang-Primary/gsis/pull/361) received 100% of traffic at 05:19:49 SGT on 1 January 2027. [All seven jobs passed](https://github.com/Gongshang-Primary/gsis/actions/runs/53037921029). See the [release and rollback record](https://docs.google.com/document/d/1DDimc_aneQSxV0GEtR3nVwc0Ef0U2cTPBcXNDVFLDhI/edit#heading=h.j2vxigqqt3zf). The [automated checks](https://docs.google.com/document/d/1QOeyBGlvErxnDrM9PsfTYCAcH3jMjH-66r5hDXtK_wc/edit#heading=h.w9xp62y4go0m) used isolated records and simulated providers. [Dot 361A](https://docs.google.com/document/d/1QOeyBGlvErxnDrM9PsfTYCAcH3jMjH-66r5hDXtK_wc/edit#heading=h.m8bflfvakh90) used the live Administrator account from 05:22 to 05:24 SGT. Roster marked 1 January as a holiday with Active unchecked. OVERLORD showed 31 inventory rows and the Add asset form. Action required had no outstanding returns. Venues Approvals had zero rows and no empty message. Neither the stock lock nor approval warnings could be checked live. No files were uploaded, changes saved, decisions recorded or messages sent.

[PR 360](https://github.com/Gongshang-Primary/gsis/pull/360) received 100% of traffic at 05:02:07 SGT on 1 January 2027. [All seven jobs passed](https://github.com/Gongshang-Primary/gsis/actions/runs/53035532675). See the [release and rollback record](https://docs.google.com/document/d/1DDimc_aneQSxV0GEtR3nVwc0Ef0U2cTPBcXNDVFLDhI/edit#heading=h.ur9ethh20zdn). The [browser and service checks](https://docs.google.com/document/d/1QOeyBGlvErxnDrM9PsfTYCAcH3jMjH-66r5hDXtK_wc/edit#heading=h.sfjd31t0hqny) used isolated records. [Dot 360A](https://docs.google.com/document/d/1QOeyBGlvErxnDrM9PsfTYCAcH3jMjH-66r5hDXtK_wc/edit#heading=h.g1k21thnscmg) used the live Administrator session from 05:07 to 05:10 SGT at 1363 × 936 pixels. Five Deploy formulas and all 404 Roster mathematical elements fitted without overflow or clipped symbols. Calendar warned that Export All includes private planning notes from earlier versions and Export Visible omits them. Dot closed the dialog without downloading or changing anything. Narrow layouts and 200% text remain local checks.

[PR 359](https://github.com/Gongshang-Primary/gsis/pull/359) received 100% of traffic at 04:14:11 SGT on 1 January 2027. [All seven jobs passed](https://github.com/Gongshang-Primary/gsis/actions/runs/53029240496). See the [release and rollback record](https://docs.google.com/document/d/1DDimc_aneQSxV0GEtR3nVwc0Ef0U2cTPBcXNDVFLDhI/edit#heading=h.ty412wbv395b). [Dot 359A](https://docs.google.com/document/d/1QOeyBGlvErxnDrM9PsfTYCAcH3jMjH-66r5hDXtK_wc/edit#heading=h.uvqm3nfldumz) ran in the live Administrator desktop session from 04:17 to 04:19 SGT. In LORD, Keep and Escape preserved Start and restored focus. Clear start removed it and kept confirmation disabled. In Calendar, Enter toggled a matching room without closing or submitting the form. No booking or event was saved. The separate phone and enlarged text checks used simulated data.

[PR 358](https://github.com/Gongshang-Primary/gsis/pull/358) received 100% of traffic at 03:53:32 SGT on 1 January 2027. [All seven jobs passed](https://github.com/Gongshang-Primary/gsis/actions/runs/53026524771). The public pages checked returned HTTP 200. An unauthenticated request for private Deploy state returned HTTP 401. See the [release and rollback record](https://docs.google.com/document/d/1DDimc_aneQSxV0GEtR3nVwc0Ef0U2cTPBcXNDVFLDhI/edit#heading=h.4rpkzvusunsw). [Dot 358A](https://docs.google.com/document/d/1QOeyBGlvErxnDrM9PsfTYCAcH3jMjH-66r5hDXtK_wc/edit#heading=h.sl9xpi7dgw44) checked the live system from 04:02 to 04:04 SGT. Walking routes worked on the screen shown when 3D graphics were unavailable and after switching to 2D. The default route used stairs. Avoid stairs used a lift. Escape returned focus to Walking routes. Physical access and 3D rendering remain unverified. STARLORD refreshed from cached data at 02:51 to a live result at 04:03 showing no current or upcoming bookings. This check did not span midnight.

[PR 357](https://github.com/Gongshang-Primary/gsis/pull/357) received 100% of production traffic at 03:29:15 SGT on 1 January 2027. [Seven checks passed](https://github.com/Gongshang-Primary/gsis/actions/runs/53023285844). See the [release and rollback record](https://docs.google.com/document/d/1DDimc_aneQSxV0GEtR3nVwc0Ef0U2cTPBcXNDVFLDhI/edit#heading=h.beds1lnf6658). [Dot 357A](https://docs.google.com/document/d/1QOeyBGlvErxnDrM9PsfTYCAcH3jMjH-66r5hDXtK_wc/edit#heading=h.kiq29dthn461) ran on desktop from 03:32 to 03:35 SGT. The Administrator pressed Enter on the GSiS links in Deploy and Calendar and reached Home. Check configuration kept keyboard focus. Tab moved to Test Google access. The approved destination matched and no sync was active. Review was cancelled. No writes, messages or phone checks occurred.

[Dot 357B](https://docs.google.com/document/d/1QOeyBGlvErxnDrM9PsfTYCAcH3jMjH-66r5hDXtK_wc/edit#heading=h.p48oyxygdalp) ran as Administrator from 03:37 to 03:38 SGT. One existing event showed Created by as Not recorded and displayed a value for Last edited by. Searching for “Meet” returned two room checkboxes. Cancel left Save disabled. This confirms display only. No new attribution was saved or checked.

[PR 356](https://github.com/Gongshang-Primary/gsis/pull/356) received 100% of production traffic at 03:07:09 SGT on 1 January 2027. [Seven checks passed](https://github.com/Gongshang-Primary/gsis/actions/runs/53020279628). The [release record](https://docs.google.com/document/d/1DDimc_aneQSxV0GEtR3nVwc0Ef0U2cTPBcXNDVFLDhI/edit#heading=h.c2n4f1sja4k0) records the build and rollback. [Dot 356A](https://docs.google.com/document/d/1QOeyBGlvErxnDrM9PsfTYCAcH3jMjH-66r5hDXtK_wc/edit#heading=h.dog3k21lqamw) ran on desktop from 03:12 to 03:14 SGT. Calendar Events and Weekly view each returned five matching events. Clear worked in both views. The venue picker opened without horizontal overflow. The test browser could not check phone widths.

In LORD, changing the date cleared an unfinished Start and preserved both completed ranges. Selecting the second range restored its Notes and device count. Keep preserved both ranges. Clear removed only the chosen range. Clearing the last one restored 42, emptied Notes and disabled confirmation. No booking or other change was saved.

[Dot 355A](https://docs.google.com/document/d/1QOeyBGlvErxnDrM9PsfTYCAcH3jMjH-66r5hDXtK_wc/edit#heading=h.r0v5odf284cw) checked the previous production build `0e67b85c66` at 02:48 to 02:52 SGT. The Administrator session made no changes. Deploy and Roster equations fitted. Calendar accepted two rooms and custom text before cancellation. The proposal form opened. Historical attribution showed Not recorded. Google reported owner access. Dry runs found 445 unchanged school entries and 57 unchanged parent entries.

Contacts search, Venues availability and the Layout 2D fallback worked. LORD showed 42 devices by default. OVERLORD displayed the HP Acad Laptop image. STARLORD had no active bookings. Manual search for “Deploy reader” returned the correct chapter. Standard staff menus, saved attribution, 3D routes, phone booking interactions, active STARLORD images, uploads and actual notice delivery still needed live checks.

## Room and notice followup

The [last verified UAT18 state](https://docs.google.com/document/d/1QOeyBGlvErxnDrM9PsfTYCAcH3jMjH-66r5hDXtK_wc/edit#heading=h.47hwbxfzg9wd) is disabled with one cancelled booking. Permanent deletion remains open. Verify the exact room and preserve the cancelled booking history. Confirm current room owners separately. No owner change or delivery test was part of the desktop acceptance runs.

## Checks after PR 356

1. SRC 219. At 03:09 SGT on 1 January, Meta still showed Pending review for the venue approval template. No separate booking holder template was visible. Approval was still pending at 04:48 and 06:00 SGT. No outbound test was run. Verify template approval, email relay setup and delivery separately.
2. Roster. Two local Chromium checks and 38 service tests confirmed that imports require Admin access and users must choose between duplicate names. Live role checks remain open.
3. SRC 237. Both local Calendar diagnostics role tests passed. Keyboard focus stayed on the control during use. Repeated activation did not start a second check, and completing a check after navigation did not move focus back. At 200% text size the panel fitted at 320, 390 and 1280 pixels. Dot 357A later confirmed focus retention on desktop. The enlarged text checks were local.
4. [Local access checks](https://docs.google.com/document/d/1QOeyBGlvErxnDrM9PsfTYCAcH3jMjH-66r5hDXtK_wc/edit#heading=h.o1ayqorwjt5i) included seven browser checks and 17 Node checks. Ordinary staff could not use Calendar Helper. Deploy denied unassigned school accounts and allowed assigned readers to inspect pages without writing. The desktop sessions for Dot 355A through 357A used Administrator access. They cannot establish these restrictions for other roles.

## School documents

These links open the new sections of the existing records listed in [PR 295](https://github.com/Gongshang-Primary/gsis/pull/295). All eight sections were read back after saving. The original records and access permissions are unchanged outside these additions.

1. [Project manager](https://docs.google.com/document/d/1DDimc_aneQSxV0GEtR3nVwc0Ef0U2cTPBcXNDVFLDhI/edit#heading=h.6pca6g14myve)
2. [Source archive](https://docs.google.com/document/d/1tV-hF1FAj9gJGPrboX6KpushcqHJIXO8TNtnTnhcsFo/edit#heading=h.2begkh6gumtd)
3. [Specifications](https://docs.google.com/document/d/1YPFYNMJEWszb3eqUpFNIAf0FIr6zb4-bx2WTGzVH8XE/edit#heading=h.si777l29w8oo)
4. [Acceptance checks](https://docs.google.com/document/d/1QOeyBGlvErxnDrM9PsfTYCAcH3jMjH-66r5hDXtK_wc/edit#heading=h.vzx0tdupw3xy)
5. [Architecture](https://docs.google.com/document/d/1FWWv15gDGY_A0RXDy7kFV5PI3eh7nzcBAROMBxYGXDE/edit#heading=h.jf5gk1x8eqd7)
6. [Implementation](https://docs.google.com/document/d/17_AwGY3uZnDn5jU92SRLHNw_nufY8WrMFb4kx2tP9vE/edit#heading=h.oo6wvs5b7x01)
7. [Review](https://docs.google.com/document/d/10-7E4Hu78IMEAMBx0dwdRdrO45C22bbFozxZU33qHu0/edit#heading=h.hyp68jxit9by)
8. [Test evidence](https://docs.google.com/document/d/1-vMmPAqdcwmeysV1H__smol_Ls0vHcDWXdn2i0uQGl8/edit#heading=h.yo5mye7z5aq0)

The [release instruction](https://docs.google.com/document/d/1tV-hF1FAj9gJGPrboX6KpushcqHJIXO8TNtnTnhcsFo/edit#heading=h.w4owqw74052g) covers code deployment. Keep the current Roster official until the school separately approves transfer. The separate historical UAT register denied access to the school helper account. Use the active acceptance and test evidence records above.

## Reconciliation

The owner supplied ten requests. The archive retains the original wording and records the interpretation of the equation example. Prior PAL guidance is linked from SRC 194. Two archived copies and the current LORD booking sheet agree on device classifications for the ten previously booked resources. No historic HP assignment was found in those rows. Keep school identifiers, screenshots and photos out of Git.

The search across both connected Drives found no confirmed duty lineup or approved 2027 Term 1 teacher summary. A working deployment spreadsheet and presentation cannot serve as approval. Do not treat a failed search as proof that a record does not exist. Confirm the source with the school before activating a timetable or assigning duties.

Record local tests, hosted checks, deployment and live evidence separately. A synthetic booking does not establish that a protected photo is accessible in the authorised school browser. Check that no export, message or import already succeeded before trying again.

## Operational evidence

1. [LORD notices](https://docs.google.com/document/d/1DDimc_aneQSxV0GEtR3nVwc0Ef0U2cTPBcXNDVFLDhI/edit#heading=h.nfurekczmimh). An earlier approved Telegram test received one acceptance. No eligible loan existed at the evening setting check. Confirm the first qualifying closure against Telegram and WhatsApp receipts. Do not send a duplicate or infer physical return.
2. [Daily Updates](roster-relay/README.md). The last release record reported scheduled mail inactive. A private email draft, a scheduler claim, provider acceptance and delivery require separate evidence.
3. [Roster benchmarks](SUITE-REVIEW.md). The newer synthetic run completed 30 reports in 19 ms and 30 confirmations in 116 ms. Live morning performance remains unverified.
4. [Recovery](ROSTER-RECOVERY.md). Reconcile a verified snapshot against the authoritative records, check message receipts and test the return path before operational transfer.

## Browser acceptance

[SRC 204](https://docs.google.com/document/d/1tV-hF1FAj9gJGPrboX6KpushcqHJIXO8TNtnTnhcsFo/edit#heading=h.2ey9h43bjbyj) routes UAT through Dot. The private handoff failed. The coordinator posted [request 341A](https://docs.google.com/document/d/1QOeyBGlvErxnDrM9PsfTYCAcH3jMjH-66r5hDXtK_wc/edit#heading=h.ih0yy7b0n65p) in the current thread for retrieval.

[341A results](https://docs.google.com/document/d/1-vMmPAqdcwmeysV1H__smol_Ls0vHcDWXdn2i0uQGl8/edit#heading=h.5zjb63hu8aco). Dot used authenticated Chrome on PR 340 at 21:38 to 21:39 Singapore time. All nine modules and ten manual sections opened. Manual search returned Deploy. The published plan showed no pending edits. No draft revision was visible. The offline STAPLER tile came first, formulas appeared before definitions and ten cart labels lacked device types. Recheck these three findings on the replacement build. No writes occurred.

Dot 341C ran on 31 December from 21:51 to 21:53 SGT. Calendar year, audience and week navigation passed. The Venues grid and Contacts search passed. Layout opened in 2D with working zoom and Fit. Cloud graphics prevented the 3D route check.

Record the revision seen on each page. Check the nine modules, staff guide, selected Deploy plan and pending edits, Roster tile order and symbol definitions, and LORD cart labels. Keep this check read only. Do not publish, change access, send messages or retain personal data. A check on an earlier version cannot establish acceptance for a new release.

## Overnight review

[SRC 205](https://docs.google.com/document/d/1tV-hF1FAj9gJGPrboX6KpushcqHJIXO8TNtnTnhcsFo/edit#heading=h.1caua299t6di) sets the review target at 07:00 Singapore time on 1 January 2027. These earlier items need explicit checks against the current build.

1. [Roster scope](https://docs.google.com/document/d/1DDimc_aneQSxV0GEtR3nVwc0Ef0U2cTPBcXNDVFLDhI/edit#heading=h.36jujpsoxot4). Test simultaneous room and class conflicts alongside valid joint lessons. Check duty exclusions, the original daily report and actual versus planned activity. Verify native STAPLER 4.3 exchange separately from downloading the legacy tool.
2. [Duty identity](https://docs.google.com/document/d/1DDimc_aneQSxV0GEtR3nVwc0Ef0U2cTPBcXNDVFLDhI/edit#heading=h.cm6oasphc4yi). Confirm the unresolved school account before any new privileges are assigned. Never infer an address from a person's name.
3. [Calendar reconciliation](https://docs.google.com/document/d/1DDimc_aneQSxV0GEtR3nVwc0Ef0U2cTPBcXNDVFLDhI/edit#heading=h.w4tz865mdpg4). Review matching event pairs against source identity and prior backups. Do not remove or resynchronise them based on title and time alone.
4. [Equipment history](https://docs.google.com/document/d/1DDimc_aneQSxV0GEtR3nVwc0Ef0U2cTPBcXNDVFLDhI/edit#heading=h.44264amml9wx). Keep older unknown and expired jobs intact without replay. Check that a scheduled loan closure remains distinct from physical return.

## Results after the first release

[341B evidence](https://docs.google.com/document/d/1-vMmPAqdcwmeysV1H__smol_Ls0vHcDWXdn2i0uQGl8/edit#heading=h.l3h2sb6sjk6m) confirms the Roster tile order, symbol key, example layout, LORD period controls, all ten device labels, inventory types and one STARLORD image. Dot left a private booking closed. See [the acceptance log](RECOVERY-UAT.md) for the specific limits.

[341D checks](https://docs.google.com/document/d/1QOeyBGlvErxnDrM9PsfTYCAcH3jMjH-66r5hDXtK_wc/edit#heading=h.6xvje6arqv0w) passed for Roster navigation and guide chapters. [SRC 204 revision 2](https://docs.google.com/document/d/1-vMmPAqdcwmeysV1H__smol_Ls0vHcDWXdn2i0uQGl8/edit#heading=h.3p0grxtadkqs) includes all nine modules in Dot's read only scope. The [independent workload review](https://docs.google.com/document/d/1-vMmPAqdcwmeysV1H__smol_Ls0vHcDWXdn2i0uQGl8/edit#heading=h.uphbewn2w1g) used synthetic plans.
