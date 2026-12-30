# Replace teaching groups in an IP draft

In Deploy, load the intended plan. Save or discard outstanding TG edits. As an administrator, open IP and choose **Import TGs**. The existing IP Excel import still edits existing rows by name.

Prepare a separate .xlsx workbook of up to 2 MB with one worksheet, up to 1,000 data rows and these exact headers in order. Use plain text. Include every group you intend to keep. Do not include form class rows, ability labels, totals or a title row.

| TG | Classes | Whole levels | Subject | Venue | Teachers | Reference level |
| --- | --- | --- | --- | --- | --- | --- |
| Reading | 1A, 1B | | EL | Room 1 | Alex | |
| Art extension | | P1, P2 | Art | | | P2 |
| Combined | 2A, 2B | | Art | | Bo | |
| Combined | 2A, 2B | | EL | | Alex | |

Use names from the target plan. The examples are fictional.

* **TG** matches an existing group by its unique name ignoring case and repeated spaces. Renaming creates a new ID and removes the old name. Never reuse a class name.
* Fill exactly one of **Classes** and **Whole levels**. Use comma separated formed class labels or levels P1 through P6. A whole level includes all its classes. Preserve that distinction when converting another export.
* **Subject** requires the subject short code or its name when there is no short code. The subject must allow groups and be offered at each selected level. Explicitly map any subject splits before importing.
* **Venue** takes the exact unit. Blank means unassigned. **Teachers** takes unique Deploy TTb Names, one per line in a single cell. Blank removes assignments. Do not guess missing matches from abbreviations.
* **Reference level** is optional unless subject loads differ across the selected levels. Use one selected level. The import inherits Subject Load and replaces old manual period overrides.
* For multiple subjects, repeat the identical group name, membership and venue once per subject. Each subject needs teachers and a common load across levels. Leave the reference blank. If a staffed group needs both a scope change and removal of all teachers, remove and save those assignments separately first.

Review every Add, Update, Keep and Remove entry. A blank assignment clears that field. Every omitted group is removed. An empty workbook cannot clear the plan. Fix errors in the workbook and select it again.

Check the replacement acknowledgement, then choose **Replace TGs in draft**. Form class assignments and venue selections are preserved. **Discard changes** undoes the entire unsaved IP draft. **Save changes** uses the normal IP revision, lock, assignment, room and audit checks. This action does not publish the plan. Verify saved groups before any separate publication.
