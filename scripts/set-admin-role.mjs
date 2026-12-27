// ECE Connect — Grant or revoke the administrator custom claim (run locally, by the project owner).
//
// Sets Firebase Auth custom claim { role: "admin" }. The admin role is for role management only.
// It gives NO access to grievances, messages, or the representative desk: the Firestore and
// Storage rules check only role == "representative", so an admin token reads nothing extra.
//
// SECURITY
// - The service account key must stay OUTSIDE this repository (for example C:\secure\).
// - Never commit the key, and never paste it into chat or an issue.
//
// USAGE
//   node scripts/set-admin-role.mjs <verified-google-email>
//   node scripts/set-admin-role.mjs <verified-google-email> --revoke
//
// The account must already exist in Firebase Auth (sign in once with it, or create it in the
// console). An account can hold only one role: granting admin removes any representative claim,
// and a representative must be a student account, so do not use the same account for both.
//
// After a change, the user must sign out and sign in again (or wait up to one hour for
// the ID token to refresh) before the new role takes effect.

import { initializeApp, applicationDefault } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

const args = process.argv.slice(2);
const email = (args.find((a) => !a.startsWith('--')) || '').trim().toLowerCase();
const revoke = args.includes('--revoke');

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
if (!EMAIL_SHAPE.test(email)) {
  console.error('Refusing to run: give one email address.');
  console.error('Usage: node scripts/set-admin-role.mjs <email> [--revoke]');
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
  console.error(`No Firebase Auth user found for ${email}. Sign in once with that account, then run this again.`);
  console.error(`Details: ${err.code || err.message}`);
  process.exit(1);
}

if (revoke) {
  await auth.setCustomUserClaims(user.uid, {});
  console.log('Revoked: custom claims removed from the account.');
} else {
  await auth.setCustomUserClaims(user.uid, { role: 'admin' });
  console.log('Set: role "admin" granted to the account (role management only).');
}

console.log('The user must sign out and sign in again for the change to apply.');
