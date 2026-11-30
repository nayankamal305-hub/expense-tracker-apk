# Improvement roadmap

1. Show a message when saving fails and move receipts out of localStorage (B2). Largest data-loss risk left.
2. Ship a release build type signed with the same key (S1).
3. Check the Firestore rules for the invites and payments collections, and add attempt limits for group codes (S3).
4. Make settlement writes idempotent (use a fixed payment id per split) and match friends by phone (B7, B8).
5. Make the SMS queue lossless: confirm-then-clear on drain and no 200 item cap (B5, B6).
6. Add `npm test` to the GitHub workflow so every push runs the calculation tests.
7. Decide on integer paise for money.
