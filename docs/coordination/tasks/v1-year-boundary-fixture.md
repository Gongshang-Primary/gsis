# V1 calendar coverage for Roster integration tests

Claimed by Codex on 28 December 2026 (Singapore) on codex/v1-year-boundary-fixture from 07b4ead5. Independent review requested before release.

The owner requested the V1 hostname move. The release checks use a synthetic seven day baseline that can cross New Year. In run 52211842960 fourteen integration tests failed with CALENDAR_UNAVAILABLE. Scope is the shared test fixture and its regression check only. No school data, product code, permissions, workflow or production changes. Verify both years are covered, run affected tests and retain the normal deployment gate.
