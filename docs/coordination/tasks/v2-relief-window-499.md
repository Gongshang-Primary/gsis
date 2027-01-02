# Set the general relief window separately from timetable columns

Model: Codex. Claimed 2 January 2027 at 23:33 Singapore on codex/v2-relief-window-499.

After PR 499. SRC 315 to 317. Respect configured wildcards and employment restrictions. Default to P0 through P12 relief on managed dates. Keep imported or bell periods separate, preserve hidden rules and prior decisions. No live settings changes.

SRC 315 to 317. Regular relief defaults to P0 through P12. System rules lets administrators choose relief periods separately from employment restrictions, preserving existing out of range values. The selector follows the imported maximum, bells and actual lessons. The meeting timetable keeps all periods. An existing duty outside a changed selection remains visible and protected for review. Old releases retain their recorded times. No live settings or school data changed.

Five new service cases failed before the change. Seven service checks now pass. The Chromium settings test passed a P16 to P18 to P16 round trip with both policies intact. The 1559 case local service group had 1556 passes and three older extended timing fixtures that needed to select their later periods explicitly. The corresponding 240 cases passed after updating those fixtures. Two additional hosted failures in PR 499 were reproduced and corrected with verified synthetic provider membership in the recovery and browser fixtures. Both passed locally. Hosted and authenticated verification are separate. Classic remains official until approved cutover.

Hosted run 53319186269 passed 2434 service cases. The separate employment scenario expected a P13 demand under the new P12 default. The fixture now opts into P13 before testing that FAJT cannot take the lesson while a free daily teacher can. All 19 standalone scenarios passed locally. Runtime unchanged. Dot confirmed that the serving version still creates late relief demands, so the authorised full day report transfer remains paused.
