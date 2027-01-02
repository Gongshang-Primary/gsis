# Identify the open date on the original STAPLER grids

Model: Codex. Claimed 2 January 2027 at 13:29 Singapore on codex/v2-stapler-context-436.

After PR 436. SRC 280, 282. Verify the open date in both saved and preview plans independent of browser date formatting. Keep the date, permissions and unsaved work stable when typing. No change to legacy, data or school bookings.

The school scale fixture for Monday 5 January 2099 displayed 01/05/2099 in Chromium. The original heading had no date to distinguish that from 1 May. In the V2 frame a time element now identifies the open plan independently of the native input and describes it to screen readers.

The new phone check failed before the change. Eight focused browser checks passed after the change. These include preview, refresh, partial input without navigation, a standalone plan, revision recovery, phone navigation and both grids with 100 teachers and 40 classes. Revert the bridge and its style together if needed. This has no effect on records.
