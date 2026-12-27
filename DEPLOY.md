# Deployment runbook

Use this only when the department has approved the launch. Nothing here deploys automatically.

## 1. Checklist before any deploy

Technical (run locally):

- [ ] `npm audit` reports no high or critical issues.
- [ ] `npm test` passes.
- [ ] `npm run test:emulator` passes (needs Java 25).
- [ ] `npm run build` succeeds.
- [ ] `firebase.json` has no changes to the rules paths (`firestore.rules`, `storage.rules`).

Manual (people, not code):

- [ ] **Two-device test:** a student on one device and the representative on another. Post an issue, post a confidential case, reply, close, and check the archive.
- [ ] **Identity leak check:** sign in as a student, post an anonymous public issue, and open the browser network tab. Confirm no response contains the student's name, roll number, or email for that issue. Repeat as a second student and as the representative.
- [ ] **Test data removal:** delete all test issues, cases, and accounts from the live project, after backing them up. Confirm the wall and archive are empty.
- [ ] **Backup:** export Firestore before the first real use (see section 4).
- [ ] **HoD approval:** written approval of the privacy notice in README.md and of the launch.
- [ ] **DPDP Act review:** the department's review of the privacy notice (Digital Personal Data Protection Act, 2023).
- [ ] **One-class pilot:** run with one class for a set period before opening to all students. Record problems and fix them before expanding.
- [ ] **Representative role** set on the live project, after the mailbox owner has confirmed it.
- [ ] **Old representative passkey** rotated (see SECURITY.md).

## 2. One-time setup

```bash
npm install -g firebase-tools   # or use the local install
firebase login                  # opens a browser; sign in with the department's Google account
firebase use --add              # choose the live project; this creates .firebaserc
```

The project's web configuration goes into `.env.local` (never committed). Copy the values from the Firebase console under Project settings.

## 3. Deploy (hosting only)

This command uploads the built website. It does not change the database or storage rules.

```bash
npm run build
firebase deploy --only hosting
```

Confirm the printed Hosting URL loads, and sign in once to check.

Do not run `firebase deploy` without `--only`. That would also deploy the rules. Deploy rules separately, and only after reviewing the diff:

```bash
git diff HEAD -- firestore.rules storage.rules
firebase deploy --only firestore:rules,storage:rules
```

## 4. Backups

Firestore export to a Cloud Storage bucket (requires the Blaze plan and a bucket in the same project):

```bash
gcloud firestore export gs://<bucket-name>/backup-YYYY-MM-DD
```

Store exported data under the department's control. It contains personal data.

## 5. Rollback

**Website (hosting):** in the Firebase console, open Hosting, then the release history, and roll back to the previous release. That is the fastest option.

To redeploy an older build instead, export that commit to a separate folder. This leaves your working tree untouched:

```bash
mkdir -p ../ece-rollback && git archive <previous-good-commit> | tar -x -C ../ece-rollback
cd ../ece-rollback && npm ci && npm run build
firebase deploy --only hosting   # run from ../ece-rollback, where firebase.json is also exported
```

**Rules:** export the previous rules files and deploy them. Review the diff first.

```bash
git show <previous-good-commit>:firestore.rules > ../ece-rollback/firestore.rules
git show <previous-good-commit>:storage.rules > ../ece-rollback/storage.rules
cd ../ece-rollback && firebase deploy --only firestore:rules,storage:rules
```

**Data:** restore from the export with `gcloud firestore import gs://<bucket-name>/backup-YYYY-MM-DD`. This overwrites existing documents with the same IDs, so check first.

**If there is a security problem:** take the site down by deploying the previous hosting release, change the representative and administrator passwords, revoke the service account key, and follow SECURITY.md.
