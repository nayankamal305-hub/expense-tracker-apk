# Missing features and gaps

These are suggestions only. None were built, they need a decision first.

1. A visible warning when saving fails (storage full), and moving receipt images out of localStorage into files.
2. Integer-paise storage for money (a data migration, touches every screen).
3. A release (non-debug) build and an automatic version check.
4. Settlement history per friend, and one-tap "settle all" with an undo.
5. Unique friend identity (phone) instead of name matching.
6. Currency per transaction, so an expense in USD is stored as USD with its rate.
7. Encrypted local storage or an app lock (PIN or fingerprint).
8. Budget alerts as notifications when a category passes 80 and 100 percent.
9. Export to PDF and a yearly summary.
10. A real test suite in CI (`npm test` now exists locally and can be added to the workflow).

## Done in v1.9.28
Integer-paise storage (item 2), app lock with PIN and fingerprint (item 7), release build (item 3). The lock only hides the screen; it does not encrypt data.

## Done in v1.9.29
Export with filters (CSV, Excel, PDF, JSON), Gmail check interval setting (default 30 minutes), edit, merge and delete for accounts and cards, a Settings screen (theme, accent colour, compact lists, paise display, start screen).
