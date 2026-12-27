# Security Policy

## Supported versions

ECE Connect is pre-launch. Only the `main` branch receives security fixes.

| Version         | Supported |
| --------------- | --------- |
| `main` (latest) | Yes       |
| Older commits   | No        |

## Reporting a vulnerability

Please do not open a public issue for a security problem, and do not include student data in any report.

Report it privately to the project maintainer in the ECE department. Contact details: **[to be added by the department before launch]**.

Include:

- What you found and where (page, rule, or file).
- Steps to reproduce, with a test account if possible. Use only accounts you are authorized to use.
- The impact you expect.

We aim to acknowledge a report within 5 working days and to tell you what we plan to do. Please keep the details private until a fix is released.

## Security design

**Accounts**
- Sign-in uses Firebase Authentication with email and password.
- Students must use an institutional address that matches `pkdYYec0NN@gecskp.ac.in` (YY 23 to 26, NN 001 to 075). Other domains are rejected in the app and in the database rules.
- Email must be verified before a student can post or read their own data.
- The representative role is a Firebase custom claim. It is set only by a project owner with a service account key, through `scripts/set-representative-role.mjs`. The app never grants it, and email alone never grants it.
- The administrator role (`scripts/set-admin-role.mjs`) grants no data access. The rules do not check for it.

**Data access**
- Access is enforced by `firestore.rules`. The app's own checks are for user experience, not security.
- Public issues and their owner records are stored separately, so the author of an anonymous issue is not visible to the representative.
- Confidential cases can be read only by their owner and by the representative. Messages on closed cases cannot be created by either side.
- Counters (votes, comments, message counts) change only together with the item they count, in one batch or transaction.
- Cloud Storage is set to deny all access. Uploads are not supported.
- Public and confidential text is sanitized in `src/utils/security.js` (control characters removed, length capped). This is defense in depth. It is not a substitute for the rules.

**Browser**
- Legacy copies of data in `localStorage` from earlier builds are removed at start-up (`src/services/legacyCache.js`).
- No analytics, advertising, or third-party scripts are loaded.

**Testing**
- `npm test` runs unit tests, including checks on sanitizers and removed features.
- `npm run test:emulator` runs the Firestore and Storage rules against the Firebase emulator, including cross-user and closed-case cases.

## Known limitations

- **Firebase project admins can read all data** in the console, regardless of the rules. Limit console access to the fewest people, enable audit logging, and use two-factor authentication on every account with access.
- Data is encrypted at rest and in transit by Google. This is not end-to-end encryption, and the confidential channel is not end-to-end encrypted either.
- Message contents are visible to the representative. The representative is a student, so access to the representative account must be protected, and the department should decide how long cases are kept.
- Rules are the main control, and they are tested against the emulator. They have not yet been tested against a live project with real accounts.

## Launch checklist (security)

These items are open before real student data is entered:

1. **Rotate the old representative passkey.** The old passkey value appears in earlier commits in git history (commits eea30b0, 361587e, dff5492). Treat it as exposed. Rewriting history is a separate decision for the maintainers.
2. **Check `.env` files** from earlier builds for `VITE_REP_PASSKEY` and remove it from any copy that was shared.
3. **Set the representative role** on the live project using a key stored outside the repository, after the owner has confirmed the mailbox.
4. **Remove mock data** that contains a placeholder representative address (`src/data/mockData.js`, `src/services/db.js`).
5. **Review the privacy notice** in [README.md](README.md) with the Head of Department and check it against the Digital Personal Data Protection Act, 2023. This is a legal review, not a code task.
6. **Restrict Firebase console access** and turn on audit logging for the project.
7. Run `npm test`, `npm run test:emulator`, and `npm run build` before every deployment.
8. Keep the service account key out of the repository. Rotate it if it is ever shared.

## Dependencies

Run `npm audit` before each release. At the time of the last review it reported no known vulnerabilities. Major-version upgrades (React 19, Tailwind 4, Vite 8) are not yet applied and need their own review.
