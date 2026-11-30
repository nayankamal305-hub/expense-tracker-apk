# Open Source Expense Tracker for Android

[![Build](https://github.com/nayankamal305-hub/expense-tracker-apk/actions/workflows/android.yml/badge.svg)](https://github.com/nayankamal305-hub/expense-tracker-apk/actions/workflows/android.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![Platform: Android](https://img.shields.io/badge/platform-Android-3ddc84.svg)](../../releases)
[![Latest release](https://img.shields.io/github/v/release/nayankamal305-hub/expense-tracker-apk?include_prereleases&label=release)](../../releases)

A free, **open source expense tracker** and personal finance manager for Android. It reads your bank SMS and bank emails on your phone, adds the transactions by itself, splits bills, tracks due dates and converts currencies. No ads, no account, no subscription. Your data stays on your device (with optional backup to your own Google Drive).

Built with React, TypeScript and Capacitor. Made for UPI and bank SMS users in India, and works with any currency.

![Currency converter](docs/screenshot-converter.png)

## Why this expense tracker

- **Open source and free.** MIT licensed. No ads, no paid tier, no API keys to set up.
- **Private by design.** Parsing happens on the phone. Nothing is sent to a server of ours. See [PRIVACY.md](PRIVACY.md).
- **Automatic.** Bank SMS, bank emails (Gmail) and UPI app alerts become transactions without typing.
- **Offline first.** Works without internet. Exchange rates are cached for offline use.

## Features

- **Auto-add from bank SMS and email.** Reads debit and credit messages from bank, card and UPI senders only. Skips OTPs, offers and failed payments. Duplicates across SMS, email and notifications are merged into one.
- **Pending bills.** Credit card and utility bills found in SMS or email show as "Rs X due on date", and are marked paid when the matching payment arrives.
- **Multi-currency.** Choose your app currency (INR, USD, EUR, GBP and 30 more) and use the built-in **currency converter** (USD to INR, INR to EUR, INR to CNY and more) with live free rates and an offline fallback.
- **Dashboard and analysis.** Balance, spending by category, month, quarter and year views, comparison with the previous period.
- **Custom categories, icons and budgets.** Rename a payee once and it applies to all past and future payments from them.
- **Split bills.** Share any expense between people with per-person status.
- **Recurring payments and subscriptions.** Salary, rent and subscriptions that post themselves, plus a "coming up" list.
- **Statement import.** PDF (including password protected), CSV and Excel, with duplicate detection.
- **Receipts and location** on any transaction.
- **Backup and restore** to your own Google Drive.
- **Dark theme** with a lime accent.

## Install (Android APK)

1. Open [Releases](../../releases) and download the latest `app-debug.apk` (or `ExpenseTracker.apk`).
2. Allow **Install unknown apps** for your browser or file manager when asked.
3. Open the APK to install. Updates install over the old version.
4. On first open, allow **SMS access** and **Notification access** so automatic reading works. On Android 13+ a sideloaded app may need "Allow restricted settings" in App info.

## Build from source

```bash
npm ci --legacy-peer-deps
npm run build
npx cap sync android
cd android && ./gradlew assembleDebug
```

The APK is written to `android/app/build/outputs/apk/debug/app-debug.apk`. Every push to `main` also builds an APK in GitHub Actions and attaches it to a release.

## Tech stack

React, TypeScript, Vite, Capacitor (Android), on-device storage, Google Drive REST API for optional backup. Exchange rates from open.er-api.com with a jsDelivr currency-api fallback (both free, no key).

## Project structure

```
src/        React app (screens, parsing, sync, currency, bills)
android/    Capacitor Android project (SMS receiver, notification listener)
scripts/    Build helpers
docs/       Screenshots and social preview image
```

## Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md). Good first areas: bank SMS formats for more banks, more biller and bill formats, translations, and tests.

## Known limits

- The APK is a debug build signed with a fixed key; it is not on the Play Store.
- Exchange rates are market mid-rates, not what your bank or card will charge. Changing the app currency changes the symbol and format only; saved amounts are not converted.
- SMS and notification reading depend on Android permissions and on how your phone maker limits background apps (Samsung, Xiaomi and others).

## Keywords

open source expense tracker, expense manager, money manager, budget tracker, personal finance app, Android, UPI, bank SMS parser, split bills, currency converter, offline, privacy.

## License

MIT, see [LICENSE](LICENSE).
