// ECE Connect — Set or revoke the representative custom claim (run locally, by an admin).
//
// Sets Firebase Auth custom claim { role: "representative" } on the official
// representative account. The app and the Firestore/Storage rules read this claim.
//
// SECURITY
// - The service account key must stay OUTSIDE this repository (for example C:\secure\).
// - Never commit the key, and never paste it into chat or an issue.
// - Revoke the key in Google Cloud if it is ever exposed.
//
// SETUP (one time)
//   npm ci                       (firebase-admin is a devDependency)
//   $env:GOOGLE_APPLICATION_CREDENTIALS = "C:\secure\ece-connect-admin.json"
//
// LOCAL TESTING: if FIREBASE_AUTH_EMULATOR_HOST is set (e.g. localhost:9099), the script
// talks to the Auth emulator and needs no key. Used by npm run test:emulator.
//
// USAGE
//   node scripts/set-representative-role.mjs pkd25ec0NN@gecskp.ac.in
//   node scripts/set-representative-role.mjs pkd25ec0NN@gecskp.ac.in --mark-verified
//   node scripts/set-representative-role.mjs pkd25ec0NN@gecskp.ac.in --revoke
//
// --mark-verified  Sets emailVerified=true (use only if the account owner has confirmed
//                  the mailbox). Without it, the owner must click the verification link.
// --revoke         Removes all custom claims from the account.
//
// After a change, the user must sign out and sign in again (or wait up to one hour for
// the ID token to refresh) before the new role takes effect.

import { initializeApp, applicationDefault } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

// The representative is a student, so the account must use a student institutional email.
// Staff and HoD accounts are not eligible (decision: no access for them).
const STUDENT_EMAIL = /^pkd(2[3-6])ec0(0[1-9]|[1-6][0-9]|7[0-5])@gecskp\.ac\.in$/;

const args = process.argv.slice(2);
const email = (args.find((a) => !a.startsWith('--')) || '').trim().toLowerCase();
const markVerified = args.includes('--mark-verified');
const revoke = args.includes('--revoke');

if (!STUDENT_EMAIL.test(email)) {
  console.error('Refusing to run: the email must be a student institutional address, e.g. pkd25ec001@gecskp.ac.in.');
  console.error('Usage: node scripts/set-representative-role.mjs <student-email> [--mark-verified | --revoke]');
  process.exit(1);
}

const usingEmulator = Boolean(process.env.FIREBASE_AUTH_EMULATOR_HOST);

if (usingEmulator) {
  initializeApp({ projectId: process.env.GCLOUD_PROJECT || 'demo-ece-connect' });
} else {
  if (!process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    console.error('GOOGLE_APPLICATION_CREDENTIALS is not set.');
    console.error('Point it at your service account JSON file, which must live outside the repository.');
    process.exit(1);
  }
  initializeApp({ credential: applicationDefault() });
}
const auth = getAuth();

let user;
try {
  user = await auth.getUserByEmail(email);
} catch (err) {
  console.error(`No Firebase Auth user found for ${email}. Create it in the Firebase console first, then run this again.`);
  console.error(`Details: ${err.code || err.message}`);
  process.exit(1);
}

if (revoke) {
  await auth.setCustomUserClaims(user.uid, {});
  console.log(`Revoked: custom claims removed from ${email}.`);
} else {
  await auth.setCustomUserClaims(user.uid, { role: 'representative' });
  console.log(`Set: role "representative" granted to ${email}.`);
}

if (markVerified && !revoke) {
  if (user.emailVerified) {
    console.log('Email is already verified.');
  } else {
    await auth.updateUser(user.uid, { emailVerified: true });
    console.log('Marked the email as verified.');
  }
}

console.log('The user must sign out and sign in again for the change to apply.');
