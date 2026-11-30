# Security audit

Reviewed: AndroidManifest, the Java sources, CI workflow, cloud.ts, auth.ts, storage code. Firestore security rules are not in the repository and were not reviewed.

| # | Severity | Finding | Status |
|---|---|---|---|
| S1 | High | The released APK is a debug build (`assembleDebug`, debuggable). On a phone, a debuggable app's private data can be read over adb. It is signed with the stable key, so it installs over older versions. Fixed in v1.9.28: CI now builds the release type (not debuggable), signed with the same stable key. | FIXED |
| S2 | Medium | `allowBackup` was true, so the full ledger (localStorage) could be copied by Android cloud backup or adb backup. Set to false. The app has its own backup and restore. | FIXED |
| S3 | Medium | Joining a shared group needs only a 10 digit phone number and a 4 digit code (10,000 combinations). Whether guessing is limited depends on the Firestore rules, which are not in the repo. Check that rules limit reads of `invites` and add rate limiting or a longer code. | OPEN |
| S4 | Medium | Firebase session tokens (id and refresh token) are stored in Capacitor Preferences, which is plain private app storage. Fine on a normal phone, readable on a rooted phone or through S1. | OPEN |
| S5 | Low | `allowMixedContent` is true in the Capacitor config. All endpoints used are https, so it can be turned off. Not changed because it was not tested on a device. | OPEN |
| S6 | Low | The Firebase API key and Google web client id are in the source. They are public client identifiers by design; access must be enforced by Firestore rules and OAuth settings. | NOTE |
| S7 | Low | SMS text and notification text are kept in the app's private SharedPreferences queue until read. Private to the app. | NOTE |
| S8 | Info | CI keeps the signing key and password in GitHub secrets, and the keystore is not in the repository. No secrets were found in the tracked files. | OK |
| S9 | Info | The SMS receiver is exported but protected by the BROADCAST_SMS permission. The notification service is protected by BIND_NOTIFICATION_LISTENER_SERVICE. The file provider is not exported. | OK |
| S10 | Info | CSV formula injection fixed (see BUG_LIST B4). | FIXED |
