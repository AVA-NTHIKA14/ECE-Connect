// ECE Connect — Firebase SDK Initialization
import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';
import { getStorage } from 'firebase/storage';

const env = typeof import.meta !== 'undefined' && import.meta.env ? import.meta.env : {};

const cleanVal = (val) => {
  if (typeof val !== 'string') return val;
  return val.trim().replace(/^["']|["']$/g, '');
};

const firebaseConfig = {
  apiKey: cleanVal(env.VITE_FIREBASE_API_KEY) || '',
  authDomain: cleanVal(env.VITE_FIREBASE_AUTH_DOMAIN) || '',
  projectId: cleanVal(env.VITE_FIREBASE_PROJECT_ID) || '',
  storageBucket: cleanVal(env.VITE_FIREBASE_STORAGE_BUCKET) || '',
  messagingSenderId: cleanVal(env.VITE_FIREBASE_MESSAGING_SENDER_ID) || '',
  appId: cleanVal(env.VITE_FIREBASE_APP_ID) || ''
};

const requiredConfigKeys = [
  'apiKey',
  'authDomain',
  'projectId',
  'storageBucket',
  'messagingSenderId',
  'appId'
];
const missingConfigKeys = requiredConfigKeys.filter((key) => {
  const value = firebaseConfig[key];
  return !value || value.startsWith('your-');
});

export const isFirebaseConfigured = missingConfigKeys.length === 0;
export let firebaseConfigError = isFirebaseConfigured
  ? null
  : `Firebase configuration is incomplete. Set ${missingConfigKeys
    .map((key) => `VITE_FIREBASE_${key.replace(/[A-Z]/g, (letter) => `_${letter}`).toUpperCase()}`)
    .join(', ')} before enabling Firebase authentication.`;

let app = null;
let auth = null;
let db = null;
let storage = null;

if (isFirebaseConfigured) {
  try {
    app = !getApps().length ? initializeApp(firebaseConfig) : getApp();
    auth = getAuth(app);
    db = getFirestore(app);
    storage = getStorage(app);
  } catch (error) {
    firebaseConfigError = `Firebase could not initialize. Check the Firebase configuration: ${error.message}`;
    console.error(firebaseConfigError, error);
    app = null;
    auth = null;
    db = null;
    storage = null;
  }
}

export { app, auth, db, storage };
