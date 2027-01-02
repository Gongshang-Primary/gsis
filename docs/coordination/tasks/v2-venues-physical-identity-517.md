# Preserve physical room identity on published inventory changes

Model: Codex. Claimed 3 January 2027 at 01:38 Singapore on codex/v2-venues-physical-identity-517.

After PR 517. Apply Doc relay paragraphs 591 and 592. Stable Deploy room identifiers, identity preserving policies, bookings and links. Separate publication impact and notification changes follow. Synthetic records only.

Deploy supplies room identity by permanent ID. A rename retains settings and booking references. A new ID at an old unit starts closed, with no transfer of bookings, ownership, links or policy. Create starts from the published inventory and Refresh adds missing rooms without replacing draft edits. The landing page manual now covers this workflow, Contacts personal edits and signatures, email receipts and STAPLER review.

Three failing scenarios reproduced. 170 service checks and four Chromium checks passed including manual navigation, two planner edits, room grid recovery, 143 unit export and reordered Excel. No release or real data changes. This is a dependency only. Reviewed publication impact, future booking cancellations, strict inventory controls and notifications remain separate work. Do not release this step independently.
