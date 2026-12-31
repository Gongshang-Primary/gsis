# Keep long sheets responsive while scrolling

* Owner: Codex · SRC 192 · 31 December 2026 SGT
* Base: a15b70b404506e9fa26ea454dd4f3cca50b9a821 in PR 339.
* Branch: codex/v2-sheet-performance-192.
* State: implementing and validating. Review and release checks remain separate.

The independent measurement on a 185 teacher, 52 column load report found 23 to 26 ms median vertical frame times with the new scrollbar. Reduce work per scroll, check that the same row stays in view and remeasure on phone and desktop. Keep native horizontal scrolling, keyboard, frozen headings, all module integrations and the offline builds.

Retain audit history, bindings and private assets. The owner authorised software releases. Keep operational data, routes, school mail activation and change of writer outside this task. See the pull request for exact checks, omissions, release and rollback.
