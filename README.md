# Expense Tracker — Android (test build)

Test Android build of Kamal's Expense Tracker app (Axio-style, black + lime),
built with Capacitor 8.6.0 from the React web app in this repo.

- App ID: `com.aryavarta.expensetracker`
- Test APKs are built by GitHub Actions (`.github/workflows/android.yml`) and
  attached to a `test-build-N` release on every push to `main`.
- This is a TEST build for checking on a device — not the final APK. The final
  APK comes after Kamal's add/remove list on the web preview.
- Google Sign-In needs a Google Cloud project + OAuth client (see the build
  report); until that is set up the app still opens and works with local data,
  and sync/backup show a clear setup message.

## Build locally

```bash
npm ci
npm run build
npx cap sync android
cd android && ./gradlew assembleDebug
```

APK: `android/app/build/outputs/apk/debug/app-debug.apk`
