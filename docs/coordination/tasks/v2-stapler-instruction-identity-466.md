# Retain original planning instructions when a duty or identity changes

Model: Codex. Claimed 2 January 2027 at 18:54 Singapore on codex/v2-stapler-instruction-identity-466.

After PR 466. SRC 291, 292 and the owner identity correction. Keep distinct staff separate, retain only the original instructions as historical notes after linking, support review of stale guidance, explicit blank days and untouched omitted duties. Check synthetic day imports, server validation, recovery and editing. No real entries or Classic edits.

## Findings

SRC 293 requires separate identities. The Classic importer allowed two nonoverlapping source duties to reach the same teacher. Dot received the finding and a request to verify every distinct target before saving. V2 dated rows reserve all exact labels, including blank days, and require unique choices. No school names or source content are stored here.

Three local failures were reproduced before the correction. Linking a guest retained an alias and made old instructions appear current. A stale duty blocked unrelated overlays. A selected list of blank days could not be reviewed alone. Linking now preserves the old names and text as planning notes. A partial review separates changed prior duties and shows the count. An editor can make the same change explicitly with Undo. New instructions must still match the duty exactly. Empty selected days require an explicit, nonempty list. Full replacement remains protected.

Two Chromium cases passed. An independent SQLite fixture covering 4 to 7 January reopened each draft with 90 teachers, 338 teacher periods and 87 instructions. Both the original upload and the working roster stayed byte identical. The changed duty no longer blocked an unrelated import. Roll back only to a build that reads worksheet notes. A rollback does not reassign detached instructions. Check the previous revision for original bindings.
