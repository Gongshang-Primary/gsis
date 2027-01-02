# Carry effective staff eligibility into offline planning

Model: Codex. Claimed 2 January 2027 at 14:41 Singapore on codex/v2-offline-eligibility-446.

After PR 446. SRC 275, 280 and 282. Synthetic reproduction shows that a Contacts exclusion and an inactive row both become active after download. Preserve dated daily exceptions and local aliases through Roster offline. No live data or cutover.

## Local verification on 2 January 2027 at 14:44 Singapore

Three synthetic teachers. One absent, one excluded by Contacts and one inactive. Previously online Auto left P1 open. The downloaded copy and reopened day both proposed the excluded colleague. The correction resolves the dated daily exception with the same policy as online, maps only this day's restrictions to local identifiers and keeps inactive status. A fresh download, saved HTML and JSON retain the restrictions. Auto now leaves P1 open. The permitted daily teacher still covers the available period. No account information, reasons or unrelated staff travel in the restriction list.

88 focused tests passed, including the real offline Chromium download, edit, allocate, Excel, HTML and JSON flows. No change to online allocation, existing files, school data, configuration or authority. Older files lack the original eligibility. Download again before relying on those proposals. Revert the download and offline reader together and suspend use of affected files if reverting. Keep V2 version 204 or later. Hosted CI and live release remain separate.
