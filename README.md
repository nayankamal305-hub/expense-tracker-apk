# Expense Tracker

[![Android Debug APK](https://github.com/nayankamal305-hub/expense-tracker-apk/actions/workflows/android.yml/badge.svg)](https://github.com/nayankamal305-hub/expense-tracker-apk/actions/workflows/android.yml)

An Android expense tracker in the style of Axio Money Manager — black + lime, built with Capacitor from a React web app. Track spending, split bills, import bank statements, and back up to Google Drive. No loans, no Pay Later.

> **Test build.** This repo produces debug APKs for checking on a real device. The final APK comes after review of the web preview.

## Get the APK

1. Open [Releases](../../releases) and download the latest `test-build-N` APK (`app-debug.apk`).
2. On your phone, allow **Install unknown apps** for your browser or files app when asked.
3. Open the APK to install. It is a debug build, not a Play Store app.

## Features

- **Dashboard** — balance, spending vs last month, category donut
- **Expenses & income** — custom categories with colours and monthly budgets
- **Bank SMS tracking** — read SMS from your bank inbox on-device (needs SMS permission), or paste any SMS to parse it
- **Email auto-sync** — bank alert emails go into a review queue; nothing enters the ledger until you confirm it
- **Statement import** — PDF (including password-protected), CSV and Excel, with duplicate flagging
- **Split bills** — split any transaction between people, with per-person share and settled status
- **Merchant rules** — teach it once ("always file Swiggy under Food & Dining") and future payments auto-file
- **Recurring & subscriptions** — salary, rent, Netflix-style entries that post themselves, plus a "Coming up · next 30 days" card
- **Analyse** — Month / Quarter / Year / All time views, Expenses | Income toggle, previous-period comparison, and an on-device summary (real numbers only, no made-up figures)
- **History** — calendar view, period totals, range-wise CSV export
- **Accounts & Deposits** — bank accounts and FDs
- **Receipts & location** — photo receipts and location on any transaction
- **Backup & restore** — daily auto-backup to your own Google Drive, restorable on a new phone or reinstall

## Tech

- React + TypeScript + Vite (web app in `src/`)
- Capacitor 8.6.0 — Android shell in `android/`, app ID `com.aryavarta.expensetracker`
- On-device storage (localStorage + Preferences); Google Drive backup via the Drive REST API

## Build

Every push to `main` builds a debug APK in GitHub Actions and attaches it to a `test-build-N` release. Doc-only changes (`.md`, `LICENSE`) don't trigger a build.

Build locally:

```bash
npm ci --legacy-peer-deps   # the SMS reader plugin targets Capacitor 6
npm run build
npx cap sync android
cd android && ./gradlew assembleDebug
```

APK: `android/app/build/outputs/apk/debug/app-debug.apk`

## Setup on first run

- **Google Sign-In** (for email sync and Drive backup) needs a Google Cloud project with the Gmail and Drive APIs enabled, an Android OAuth client for `com.aryavarta.expensetracker` (with the SHA-1 of the keystore that signed the APK), and a Web OAuth client. Until that is set up, the app still opens and works with local data, and sync/backup show a setup message.
- **SMS permission** — grant it on first launch if you want inbox reading; paste-SMS works without it.

## Known limits of this test build

- Debug APK, not a signed release build; storage is on-device localStorage + Preferences (SQLite is planned for the final build).
- The SMS reader plugin's runtime behaviour on Capacitor 8 is unverified — test it on your phone; paste-SMS always works as a fallback.
- Daily backup runs when the app is opened (or via "Back up now"); there is no background scheduler yet.
- The money summary is computed on-device from your real numbers.

## Project structure

```
src/            React app (screens, store, parsing, sync)
android/        Capacitor Android project
scripts/        Build helpers (placeholder icons/splash)
.github/        GitHub Actions workflow (builds the APK)
```

## License

MIT — see [LICENSE](LICENSE).
