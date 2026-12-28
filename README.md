# ECE Connect: Student Grievance and Facility Portal

ECE Connect is a web app for the Department of Electronics & Communication Engineering (ECE) at Government Engineering College Sreekrishnapuram Palakkad (GECP). Students can report lab and classroom facility problems in public, or raise a personal concern in a confidential channel that only the department's student representative can read.

Status: pre-launch. It is not yet in live use. See the launch checklist in [SECURITY.md](SECURITY.md).

## Features

**Public complaint wall**
- Students report facility problems (classrooms and labs). A report can be posted with the reporter's identity hidden.
- Students can "+1" an issue to show it affects them too.
- Each issue moves through stages: Reported, Acknowledged, In Progress, Resolved, and then Closed, which moves it to the archive.
- Comments are open on open issues and blocked once an issue is closed.

**Confidential channel**
- A private case between one student and the representative, with a chat thread.
- Students cannot send messages on a closed case, and the representative cannot either.

**Representative desk**
- A triage queue for the representative: update stages, write resolution notes, and close cases.
- Replies to confidential cases open the correct case.

**Accounts**
- Students sign in with their institutional email only. The address must match the batch pattern `pkdYYec0NN@gecskp.ac.in`, where YY is 23 to 26 and NN is 001 to 075. Other email domains are rejected.
- The email must be verified before a student can post anything.
- The representative is a student account with a role set by the project owner. Email alone never grants representative access.
- An administrator role exists for managing roles only. It grants no access to any case data.

## Privacy: who can see what

This section describes what the current code enforces. It is not legal advice. The department should review it before launch (see [SECURITY.md](SECURITY.md)).

| Data | Student (author) | Other students | Representative | Administrator role | Firebase project admins (Google Cloud / Firebase console) |
|---|---|---|---|---|---|
| Public issue text, stage, vote and comment counts | Yes | Yes | Yes | No | Yes |
| Identity of the author of a **non-anonymous** public issue | Yes | No | Yes | No | Yes |
| Identity of the author of an **anonymous** public issue | Yes | No | **No** | No | Yes |
| Confidential case and its messages | Yes (own cases only) | No | Yes | **No** | Yes |
| Who owns a confidential case | Yes (own only) | No | Yes | **No** | Yes |
| Uploaded files | Not supported (storage is closed) | No | No | No | Yes |

Points to note:

- **Firebase project admins can read all stored data** through the Firebase or Google Cloud console, whatever the app rules say. Only people with console access to the project can do this. Access to the console should be limited to the minimum number of people, and it should be logged.
- The anonymity of public issues is enforced by the database rules and by keeping owner records in separate collections. It is not end-to-end encryption. The data is encrypted at rest and in transit by Google, but it is not hidden from anyone who can read the database.
- Logs on Google's side may record requests. These are outside the app's control.
- The app does not use analytics or advertising trackers.

## Tech stack

- React 18, Vite 6, Tailwind CSS 3, lucide-react icons
- Firebase: Authentication (email and password), Cloud Firestore. Cloud Storage is configured to deny all access.
- Security rules are in `firestore.rules` and `storage.rules`.
- Tests: Node's built-in test runner, plus Firestore rules tests against the Firebase emulator.

## Getting started

Requirements: Node.js 20 or later, and Java 25 for the emulator tests (firebase-tools requires it).

```bash
git clone https://github.com/AVA-NTHIKA14/ECE-Connect.git
cd ECE-Connect
npm ci

# Development server
npm run dev

# Production build
npm run build

# Unit tests (no emulator needed)
npm test

# Firestore and Storage rules tests (starts the Firebase emulators)
npm run test:emulator
```

Create a `.env.local` file from `.env.example` and fill in the Firebase web configuration. Do not commit `.env.local`.


## Managing roles

Role changes run locally with a Firebase service account key. The key must be stored outside the repository and never committed.

```powershell
$env:GOOGLE_APPLICATION_CREDENTIALS = "C:\secure\ece-connect-admin.json"

# Representative (a student account)
node scripts/set-representative-role.mjs pkd25ec0NN@gecskp.ac.in
node scripts/set-representative-role.mjs pkd25ec0NN@gecskp.ac.in --revoke

# Administrator (role management only)
node scripts/set-admin-role.mjs <email>
node scripts/set-admin-role.mjs <email> --revoke
```

Each change takes effect after the user signs out and signs in again.

## Project layout

```
src/
  App.jsx                 Main layout, tabs, and modals (lazy-loaded where possible)
  components/             Screens and dialogs
  services/auth.js        Sign-in, sign-up, and role checks
  services/db.js          Firestore reads and writes
  config/academic.js      Batch and term configuration
  utils/security.js       Input sanitizers
firestore.rules           Database access rules
storage.rules             Storage rules (deny all)
scripts/                  Role management (needs a service account key)
tests/                    Unit tests and emulator rules tests
```

## Institutional information

- Institution: Government Engineering College Sreekrishnapuram Palakkad (GECP)
- Department: Electronics & Communication Engineering
- Affiliation: APJ Abdul Kalam Technological University (KTU)
- Location: Palakkad, Kerala 679513
