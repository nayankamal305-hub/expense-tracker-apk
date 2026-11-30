# Audit report, v1.9.27

Scope: the whole repository (src/, android/, CI). About 5,650 lines of TypeScript and 600 lines of Java.
Method: read the code, ran an automated test file for the core calculations (`npm test`, 32 checks), and ran browser-harness tests (headless Chrome, simulated phone size, touch drags). Nothing was run on a physical phone and the Android Java code was read but not executed.

## Architecture
- Capacitor 8 app: React + TypeScript UI in a WebView, Vite build, Java plugins for SMS and notifications.
- All data lives in one JSON object in WebView localStorage (`et_data_v1`): transactions, budgets, bills, accounts, rules, groups, ignored items, fingerprints of everything already read (`seen`).
- Intake: SMS inbox plugin and broadcast receiver, notification listener (Gmail, UPI apps, SMS apps), Gmail REST sync, CSV/Excel/PDF import, manual entry. All intake goes through the same parse, filter, dedupe and `seen` fingerprint steps.
- Shared groups: Firebase (Auth + Firestore REST). Backup: Google Drive file plus a local backup file.
- Amounts are JavaScript numbers in rupees (two decimals), not integer paise.

## Summary of findings
| Severity | Found | Fixed in v1.9.27 | Open |
|---|---|---|---|
| High | 3 | 1 | 2 |
| Medium | 10 | 3 | 7 |
| Low | 6 | 1 | 5 |

Details are in BUG_LIST.md, SECURITY_AUDIT.md and MISSING_FEATURES.md. Test output is in TEST_RESULTS.md. Order of work is in IMPROVEMENT_ROADMAP.md.

## Financial calculations
- Split shares are rounded to 2 places; the owner share is the remainder, so shares always add up to the total. Tested.
- Group balances net pairwise and apply settlements. Tested: balances sum to zero, a settlement clears a pair, an overpayment flips direction.
- Equal splits of an amount that does not divide evenly are off by at most a few paise between people; the remainder goes to the owner.
- Float: sums of many amounts can differ from the exact value by about 1e-15. Every display rounds, so users do not see it. Switching to integer paise is a large change (see roadmap).
- INR display rounds to whole rupees, so a total can look 1 rupee off from the sum of its displayed rows.
- Duplicate handling (same reference number and amount from SMS and email) is one payment. Restoring the same backup twice adds nothing. Tested.

## Not tested
Real SMS and notification delivery, Gmail sync against live accounts, Firebase rules, Drive backup, background workers, any behaviour on a real device or Android version.
