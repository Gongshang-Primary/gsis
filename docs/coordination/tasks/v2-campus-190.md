# Keep the campus viewer responsive across repeated visits

* Owner: Codex · SRC 190 · 31 December 2026 SGT
* Base: cdd215e5751f662e3b9d738a6b8c2d040b6eb97e in PR 336.
* Branch: codex/v2-campus-190.
* State: implementing and validating. Review and release checks remain separate.

The suite review reproduced a second 3D mount on an already active tab and retained rendering resources when leaving the viewer. Check the active view before switching, release its own renderer on exit and verify the map, fallback, route and camera controls. Record remaining performance limits alongside the suite benchmark. Preserve the current 2D map, model and school data.

Retain audit history, bindings and private assets. The owner authorised software releases. Keep operational data, routes, school mail activation and change of writer outside this task. See the pull request for exact checks, omissions, release and rollback.
