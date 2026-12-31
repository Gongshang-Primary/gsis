# SRC 209 · LORD, OVERLORD and STARLORD

## Local review on 1 January 2027

The review used Chromium, a local Worker and synthetic equipment. No school records, messages or Drive photos were used. The [task register](TASKS.md) tracks the separate live checks.

| Task | Local acceptance result | Live check remaining |
| --- | --- | --- |
| 197 | An Admin saved all four types in Inventory and reloaded. LORD displayed the type under each cart. STARLORD showed the correct image for iPad, Samsung Tablet, HP Acad Laptop and MacBook Neo. The public response excluded borrower details and notes. | Confirm the three images beyond iPad when suitable approved bookings exist. |
| 198 | The keyboard skipped blocked periods before and after a booking for User and Power User. Admin needed a reason to shorten a buffer. No role could override a direct clash. | Use an approved test cart for any live override. |
| 199 | An Admin could inspect and cycle two synthetic previews. Invalid file identifiers were excluded. A Power User could not open the viewer. | Confirm real Drive access with an authorised test photo. |
| 200 | An Admin opened a blue booking, edited its subject and saved period values. Escape restored keyboard focus. An open draft retained its original date and subject at midnight. | Use a disposable reservation for any live edit. |
| 201 | Both green lines moved at simulated school times. In a browser set to New York, the standard grid showed the line from 07:00 until 18:00 Singapore time. STARLORD cleared yesterday’s bookings at midnight during a simulated feed failure and recovered on retry. | Observe both lines during school hours. |

## Defects reproduced and corrected

1. An idle LORD tab started a fresh booking on yesterday’s date. New forms now use the current Singapore date. Existing drafts keep their dates and warn when the date rolls over.
2. OVERLORD kept yesterday’s counts and static loan lengths. The dashboard now advances Today, retains an explicitly selected date and updates movement lengths, grace periods, overdue alerts and totals.
3. The Bookings table marked loans overdue during the one period grace period. It now uses the same status as the dashboard.
4. A loan returned exactly at midnight appeared again on the new day. Its movement now ends on the preceding day.

Clock updates use the records already loaded. Refresh to see changes made by another user. These local checks cannot confirm real phone behaviour, live Drive permissions or delivery of notifications.

## Regression evidence

All 36 browser checks passed across the LORD, equipment and STARLORD suites. The 20 [overnight checks](tests/equipment-overnight.spec.js) include a staged booking retained across midnight, keyboard photo navigation, protected edit exclusions and line alignment at 320, 1280 and 1920 pixels. All 98 equipment and LORD Node checks passed. No check was skipped.
