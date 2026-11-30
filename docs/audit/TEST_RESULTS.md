# Test results, v1.9.27

## Automated calculation tests (`npm test`, tests/calc.test.ts)
Run with node after bundling with esbuild. 32 checks, 32 passed, 0 failed.
Before the fixes in this version, 3 checks failed (monthly item on the 31st, CSV formula text, and a test written too strictly for OTP wording). The first two were real bugs and are fixed.

Covers: SMS amount and debit/credit reading, OTP, scheduled-debit and completed-debit filtering, group balances (sum to zero, settlement, overpayment, pairwise netting), INR formatting, period ranges (month, quarter, year, leap February), monthly recurring month-end rule, CSV export safety, duplicate detection across SMS and email, backup merge applied twice, one account per bank.

```
PASS sms debit amount
PASS sms credit amount is not the balance
PASS otp message is filtered
PASS otp for upi txn is filtered
PASS scheduled debit is filtered
PASS completed debit passes the filter
PASS detectKind debit
PASS detectKind credit
PASS balances: owner net +66.66
PASS balances: two pairs owe owner
PASS balances: nets sum to zero
PASS settlement clears the pair
PASS overpayment flips direction
PASS pairwise netting
PASS INR grouping lakh
PASS INR small
PASS INR negative
PASS INR drops paise (display rounds to rupee)
PASS rounded sum of ten 0.10 is 1.00
PASS month range Feb 2028
PASS quarter range
PASS year range
PASS periodMonths quarter
PASS monthly on the 31st posts in February (clamped to month end)
PASS monthly on the 31st never posts twice in one month
PASS csv: merchant starting with = is neutralised
PASS same ref + amount from SMS and email is one payment
PASS different ref on a different day is a new payment
PASS dedupe keeps one of two
PASS restoring the same backup twice adds nothing
PASS restore adds the missing txn only
PASS same bank account is one entry
32 passed, 0 failed
```

## Browser harness tests (headless Chrome, 385x854 phone size, simulated safe areas, real touch events)
All run on the v1.9.27 build: 0 failures.
- Core flows and QA: 10, 7, 7, 17 and 17 checks passing across five test files.
- Layout and overflow at phone size: 17 passing.
- Touch scrolling on Home, Analyse, History, More, Email sync, Accounts, Currency, Add sheet and detail sheet: 10 passing.
- Bottom nav fit at 320, 360, 385 and 412 px, no focus ring, transparent tap highlight: 32 passing.

## Not tested
A physical phone, real SMS and notifications, live Gmail and Drive sync, Firebase rules and the shared group network calls, background workers, Android versions other than the headless browser. The Java code was read, not run.

## v1.9.28 additions
- npm test: 43 checks pass, including paise storage round trip, migration from the old rupee copy (old copy kept unchanged), and fallback when the new copy is unreadable.
- Browser tests 16, 17, 20, 23, 24, 25, 26, 27 pass with no failures. New test for app lock and migration: 10 checks pass (lock shows after reopen, wrong PIN stays locked, correct PIN unlocks, forgot PIN with the account email removes the lock, data count unchanged throughout).
- Not tested: fingerprint (needs a real phone with a fingerprint set up), the release build on a device.

## v1.9.29 additions
- npm test: 66 checks pass (account rename, merge, hide, merge loop, export filters by type, category, date and account, exact totals in paise, CSV formula quoting, JSON, PDF and Excel file output, paise display).
- Generated PDF checked with pdfinfo and pdftotext (3 pages for 120 rows) and rendered to an image. Excel file opened with a spreadsheet library: two sheets, numeric amounts.
- Browser test for settings, export in all four formats, and account edit and hide: 32 checks pass. Older tests 16, 17, 20, 23 to 28 pass with no failures.
- Not tested: sharing a file through the Android share sheet, the 15 to 180 minute background Gmail interval on a real phone (the phone decides the exact run time).

## v1.9.30 (build 43)
- Unit checks: 88 pass (22 new for ledger interest, payments, settle, posting, paise round trip, backup merge, custom month start).
- Browser run on a phone-size screen: new ledger entry, month-by-month interest, add to income, payment, mark settled, month start day 25 all pass.
- Earlier browser tests (settings, export, accounts, lock, migration) still pass.
- Not tested on a real phone.

## v1.9.31 (build 44)
- Receipts: photos are shrunk (longest side 1600 px, JPEG) and kept in the phone's own store with a small preview for lists. Old receipts are moved there on first start. Gallery with search, date, category and account filters, open, zoom, share, replace, delete. Browser test passes: 2 old receipts moved, main data stays small, previews about 3 KB, full photo about 120 KB.
- Ledger: payments always clear interest first, then principal. Each payment is its own entry in the payment history. 90 unit checks pass.
- Not tested on a real phone. Share sheet and camera need a real phone.

## v1.9.32 (build 45)
- Ledger WhatsApp: message template you can edit, per-entry button, "interest due now" list with one Send per entry, reminder notification on each due date. WhatsApp always needs one tap on Send inside WhatsApp. 94 unit checks pass. Browser test checks the link and message text. Notifications and WhatsApp not tested on a real phone.
