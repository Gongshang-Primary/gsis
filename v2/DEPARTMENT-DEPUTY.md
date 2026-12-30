# Department Deputy • 30 December 2026

The Department grid adds a Deputy row after Members. Existing roles and their Excel order stay intact. Deputy and 2IC are independent. Other deployment grids retain their previous roles.

## Entry and review

1. Reload Deploy after release. Open the intended draft and choose Deploy › Department.
2. Assign only named deputies from the approved current workbook. To import a partial workbook, preserve the exported column headers and include just the Deputy row. Separate multiple TTb names with line breaks. Omitted roles remain unchanged. Blank cells in a supplied role clear its assignments.
3. Confirm any department moves deliberately. Moving an officer removes their roles in the previous department. Verify eligibility, save, reopen and compare Export All against the source. Review the audit for the Deputy label.
4. Publishing remains a separate owner action. This change does not infer deputies, migrate historical selections, grant permissions or alter workload rates.

## Review and rollback

The client and server share role definitions. The socket lock validator now accepts roles from all placement grids. Save still checks the specific grid, Deploy status, single department membership, duplicates, locks and plan revision. No new bindings or storage migration are required.

Local Node checks cover the shared role registry and SQLite save, audit and rejection paths. The Playwright scenario covers assignment, reload, Excel export, cancelled moves and import. CI and live UAT must be verified separately. No school records belong in this branch.

Before rollback export affected drafts. Clear newly assigned Deputy rows using the current build before reverting to an older version that cannot edit them. Keep historical editions intact. Restore the compatible build to read those rows again.
