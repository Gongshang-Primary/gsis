# Campus and Venues review

31 December 2026, Singapore. Local Wrangler on port 8893, Chromium and SwiftShader. Synthetic accounts, disposable data, no production access or notifications. Shared CPU load affects all timings.

## Venues

A 23:55 finish with ten minutes of turnaround now blocks the same room and linked rooms until 00:05. The form, repeats, dashboard and server agree. Older overlaps allow cancellation. Clearing a required date restores its value. A date change retains keyboard focus and filtering, clears the selected room and refreshes availability.

* Of 30 staff accounts, one booked the room and 29 received a stale revision response (409). A second staff account saw occupancy without the owner's details. Retrying the occupied slot at the latest revision returned 400.
* With 143 rooms and 500 earlier bookings, 30 concurrent HTTP requests under one account also yielded a single reservation. The burst took 3.94 s and the 95th percentile was 3.34 s.
* Nine date changes over 3,146 slots and 501 bookings took a median 189 ms from change event through layout, down from 874 ms with a grid rebuild. A separate full browser run took 5.83 s to load the grid and 3.77 s for the first date fill and cell check.
* Excel checks read back 144 rows for room settings, 504 for all bookings, 84 for one day of personal bookings and 144 for the selected day's dashboard. Counts include headers. Chromium crashed during an earlier attempt. Both subsequent runs passed.
* Eight Node and 14 Chromium checks passed on the amended Venues code. The Chromium total includes two local benchmark cases.

One revision covers the register. Concurrent saves to unrelated rooms may still require a reload.

## Layout

The model connected all 160 stops to Arrival, 137 with stairs excluded. The browser calculated 480 paths in 751 ms. Software rendering took 35.2 s to open 3D on Lighter, 4.2 s to display a route and 5.5 s to switch to 2D.

The plan mapped 130 rooms in 2D. Fit, PDF generation, Excel labels and door openings passed. The walking model covers 131 of 143 rooms. See [Campus walking routes](CAMPUS_PATHS.md) for missing entrances and physical checks.

The initial browser run passed 26 of 30 checks. Phone routing passed unchanged on rerun. The cinematic and embedded 3D tests passed in 53.9 s and 1.9 min with extended local timeouts. Chromium crashed in the toolbar test, once at first load and again returning from 2D to 3D. No repository timeouts changed.
