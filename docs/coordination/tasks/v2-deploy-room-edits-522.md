# Review concurrent edits to the same Deploy room

Model: Codex. Claimed 3 January 2027 at 02:06 Singapore on codex/v2-deploy-room-edits-522.

After PR 522. Preserve independent field edits across concurrent planner saves and reject conflicts on touched fields. Synthetic tests only, no live data, deployment or cutover.

Carry the original value of each touched venue field through restore, merge, undo and save. Planners can keep an edit or adopt the newly saved value, while disjoint fields merge. Reject an addition that reuses an existing or retired physical ID.

Four failing service reproductions before repair. Locally 74 checks and two independent reproductions passed. Two actual browser contexts with a local Worker verified disjoint saves, conflict resolution and reload. Four initial browser passes plus three checks after the identity guard, including Excel. No live access, deployment, cancellation or cutover. Based on PR 522. Publication review and Contacts gate still outstanding.
