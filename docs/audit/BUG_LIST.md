# Bug list

Status: FIXED means fixed in v1.9.27 and covered by a test or a code check. OPEN means not changed.

| # | Severity | Area | Bug | Status |
|---|---|---|---|---|
| B1 | High | Storage | If the saved data could not be parsed, the app started empty and the next save overwrote the unreadable data. Now the unreadable text is kept under `et_data_v1_unreadable` first. | FIXED |
| B2 | High | Storage | localStorage is limited to a few MB. Receipt images are stored inside the data. When the limit is hit, a save throws and recent changes are silently lost. Saving no longer throws (an `et-save-failed` event is raised), but no message is shown to the user yet and receipts still live in localStorage. | OPEN |
| B3 | Medium | Recurring | A monthly item on the 29th to 31st skipped months (31 Jan went to 3 Mar, then 1 May). Now clamped to the last day of each month. | FIXED |
| B4 | Medium | Export | CSV export did not protect text that starts with = + - @, which spreadsheets run as formulas. Now prefixed with a quote. | FIXED |
| B5 | Medium | Intake | Native SMS queue keeps only the latest 200 items. After a long time with the app closed, older messages are dropped from the queue (the inbox rescan can still recover SMS). Notification items cannot be recovered. | OPEN |
| B6 | Medium | Intake | The queue is cleared when the web layer reads it. If the app is killed before the transactions are saved, those items are lost from the queue. | OPEN |
| B7 | Medium | Friends | Settling a friend pushes one payment record per share with a new id each time. Settling twice in a bad network case can double-record a payment in the shared group. | OPEN |
| B8 | Medium | Friends | People are matched by name. Two friends with the same name are merged in the owed list and settled together. | OPEN |
| B9 | Medium | Splits | A custom share can be negative or larger than the amount. The screen shows a warning but saving is allowed. | OPEN |
| B10 | Low | Export | The CSV header says "Amount (INR)" even when the app currency is changed. Amounts are not converted. | OPEN |
| B11 | Low | Display | INR amounts round to whole rupees, paise are not shown. | OPEN |
| B15 | Medium | Money | Money was stored as floating point rupees. From v1.9.28 it is stored on disk as integer paise (key et_data_v2); the old rupee copy is kept as a backup. In-memory arithmetic still uses rupee numbers and is rounded to paise at every save. | FIXED (storage) |
| B12 | Low | IDs | `uid()` uses Math.random plus the time. A collision is very unlikely but not impossible. | OPEN |
| B13 | Low | Layout | (fixed earlier in v1.9.26) page scroll was dead because of overflow-x hidden on html and body; bottom tabs overflowed on narrow screens; tap highlight showed a square. | FIXED |
| B14 | Low | Test | The browser test file test18 had an old expected toast text. Harness only, no app effect. | OPEN |
