# Check original STAPLER exits while an editing lock renews

Model: Codex. Claimed 2 January 2027 at 16:08 Singapore on codex/v2-stapler-exit-460.

After PR 460. SRC 280 and 282. Test Escape and Plan management during a delayed renewal in the original V2 editor. Verify the latest local edit survives a return to management, or that the user receives a visible reason to wait. Use synthetic data. Keep saved plans, access controls and the legacy site unchanged.

## Evidence on 2 January 2027 Singapore

The comparison build from PR 460 retained the selection after Escape when a lesson move had replaced the focused element. The next key could miss the planner entirely. Use the frame document for fallback handling. Keep Escape inside dialogs, the existing selection handler, typing and drag operations. Reuse the checked route to Plan management for the parent dialog and frame.

Hold the renewal reply while a teacher moves Math from P0 to P2. Verify Escape first closes the card editor or clears the selection, then shows the same wait message as the management button. After renewal, replace only that message. Return and reopen. The moved lesson stays in the draft and no online writes are recorded.

Both focused browser cases and 401 Classic and STAPLER service checks passed, including the offline rehearsal. The broader browser run is in progress. No changes to the legacy editor source, APIs, permissions, bindings, notifications or data. Revert the V2 bridge and containing dialog together, preserving drafts and all saved plans.
