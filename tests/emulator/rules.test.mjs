// Firestore and Storage rules tests against the Firebase emulator.
// Actors: stranger, unverified student, two students, representative.
// Run with: npm run test:emulator
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import {
  doc, collection, query, where, setDoc, getDoc, getDocs, updateDoc, writeBatch, increment
} from 'firebase/firestore';
import { ref, getMetadata, uploadBytes } from 'firebase/storage';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const FIRESTORE_RULES = readFileSync(join(root, 'firestore.rules'), 'utf8');
const STORAGE_RULES = readFileSync(join(root, 'storage.rules'), 'utf8');

let env;

const A = { uid: 'uidA', email: 'pkd24ec023@gecskp.ac.in' };   // student
const B = { uid: 'uidB', email: 'pkd24ec024@gecskp.ac.in' };   // student
const REP = { uid: 'uidRep', email: 'pkd25ec001@gecskp.ac.in' }; // student with rep claim
const UNVERIFIED = { uid: 'uidNew', email: 'pkd24ec025@gecskp.ac.in' };
const STRANGER = { uid: 'uidStranger', email: 'someone@gmail.com' };

const NOW = '2026-12-27T10:00:00.000Z';

const asStudent = (who) =>
  env.authenticatedContext(who.uid, { email: who.email, email_verified: true }).firestore();
const asRep = () =>
  env.authenticatedContext(REP.uid, { email: REP.email, email_verified: true, role: 'representative' }).firestore();
const asUnverified = () =>
  env.authenticatedContext(UNVERIFIED.uid, { email: UNVERIFIED.email, email_verified: false }).firestore();
const asStranger = () =>
  env.authenticatedContext(STRANGER.uid, { email: STRANGER.email, email_verified: true }).firestore();
const anon = () => env.unauthenticatedContext().firestore();

async function seed() {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    // Open public issue by A (with A's owner record and A's vote).
    await setDoc(doc(db, 'public_issues', 'I1'), {
      title: 'Oscilloscope fault', description: 'Probe reads wrong.', category: 'lab',
      lab: 'Lab 2', equipmentCode: 'SCOPE-1', urgency: 'normal', hideIdentity: false,
      stage: 'reported', isClosed: false, upvotesCount: 1, commentsCount: 0,
      createdAt: NOW, updatedAt: NOW, resolutionNotes: null, targetFixDate: null,
      statusHistory: [{ stage: 'reported', note: 'submitted', updatedBy: 'ECE Student', updatedAt: NOW }]
    });
    await setDoc(doc(db, 'public_issue_owners', 'I1'), { ownerUid: A.uid, createdAt: NOW });
    await setDoc(doc(db, 'public_issues', 'I1', 'votes', A.uid), { uid: A.uid, votedAt: NOW });

    // Closed public issue.
    await setDoc(doc(db, 'public_issues', 'I3'), {
      title: 'Old', description: 'Done.', category: 'lab', lab: 'Lab 1', equipmentCode: 'X',
      urgency: 'normal', hideIdentity: false, stage: 'closed', isClosed: true, upvotesCount: 1,
      commentsCount: 0, createdAt: NOW, updatedAt: NOW, closedAt: NOW, resolutionNotes: 'fixed',
      statusHistory: [{ stage: 'closed', note: 'closed', updatedBy: 'ECE Representative', updatedAt: NOW }]
    });

    // Non-anonymous case G1 owned by A, anonymous case G2 owned by A.
    for (const [gid, anonymous, roll] of [['G1', false, 'PKD24EC023'], ['G2', true, null]]) {
      await setDoc(doc(db, 'private_grievance_owners', gid), {
        ownerUid: A.uid, isAnonymous: anonymous, roll, semester: anonymous ? null : 'S5', createdAt: NOW
      });
      await setDoc(doc(db, 'private_grievances', gid), {
        title: 'Lab fees', category: 'academics', urgency: 'normal', isAnonymous: anonymous,
        status: 'active', stage: 'reported', isClosed: false, subjectLabel: anonymous ? 'Anonymous Student' : 'Student',
        createdAt: NOW, updatedAt: NOW, resolutionNotes: null, messagesCount: 1, lastMessageId: 'm1',
        statusHistory: [{ stage: 'reported', note: 'submitted', updatedBy: 'Student', updatedAt: NOW }]
      });
      await setDoc(doc(db, 'private_grievances', gid, 'messages', 'm1'), {
        senderRole: 'student', senderLabel: anonymous ? 'Anonymous Student (Vault Owner)' : 'Student',
        content: 'Details', attachments: [], createdAt: NOW
      });
    }

    await setDoc(doc(db, 'users', A.uid), { email: A.email });
  });
}

before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-ece-connect',
    firestore: { rules: FIRESTORE_RULES, host: '127.0.0.1', port: 8080 },
    storage: { rules: STORAGE_RULES, host: '127.0.0.1', port: 9199 }
  });
});

after(async () => {
  if (env) await env.cleanup();
});

beforeEach(async () => {
  await env.clearFirestore();
  await env.clearStorage();
  await seed();
});

// ------------------------------------------------------------------
// Public wall: no identity
// ------------------------------------------------------------------

test('a stranger can read the public wall, and it carries no identity fields', async () => {
  const snap = await assertSucceeds(getDoc(doc(anon(), 'public_issues', 'I1')));
  const data = snap.data();
  for (const key of ['authorUid', 'authorEmail', 'studentName', 'assignedRep', 'closedBy']) {
    assert.equal(key in data, false, `${key} must not be on a public issue`);
  }
});

test('a stranger cannot read a public issue owner record', async () => {
  await assertFails(getDoc(doc(anon(), 'public_issue_owners', 'I1')));
});

test('a stranger cannot read a private grievance or its owner record', async () => {
  await assertFails(getDoc(doc(anon(), 'private_grievances', 'G1')));
  await assertFails(getDoc(doc(anon(), 'private_grievance_owners', 'G1')));
});

test('the representative cannot read who owns an anonymous public issue', async () => {
  await assertFails(getDoc(doc(asRep(), 'public_issue_owners', 'I1')));
});

test('a student can read only their own public owner record', async () => {
  await assertSucceeds(getDoc(doc(asStudent(A), 'public_issue_owners', 'I1')));
  await assertFails(getDoc(doc(asStudent(B), 'public_issue_owners', 'I1')));
});

test('a student can list their own reported issues, but not someone else\'s', async () => {
  const mine = query(collection(asStudent(A), 'public_issue_owners'), where('ownerUid', '==', A.uid));
  await assertSucceeds(getDocs(mine));
  const theirs = query(collection(asStudent(B), 'public_issue_owners'), where('ownerUid', '==', A.uid));
  await assertFails(getDocs(theirs));
  await assertFails(getDocs(collection(asStudent(B), 'public_issue_owners')));
});

// ------------------------------------------------------------------
// Access: stranger, unverified user, non-student email
// ------------------------------------------------------------------

test('an unverified account cannot submit a complaint', async () => {
  const db = asUnverified();
  const batch = writeBatch(db);
  batch.set(doc(db, 'public_issues', 'IX'), validIssue());
  batch.set(doc(db, 'public_issue_owners', 'IX'), { ownerUid: UNVERIFIED.uid, createdAt: NOW });
  batch.set(doc(db, 'public_issues', 'IX', 'votes', UNVERIFIED.uid), { uid: UNVERIFIED.uid, votedAt: NOW });
  await assertFails(batch.commit());
});

test('a verified non-student address cannot submit a complaint', async () => {
  const db = asStranger();
  const batch = writeBatch(db);
  batch.set(doc(db, 'public_issues', 'IX'), validIssue());
  batch.set(doc(db, 'public_issue_owners', 'IX'), { ownerUid: STRANGER.uid, createdAt: NOW });
  batch.set(doc(db, 'public_issues', 'IX', 'votes', STRANGER.uid), { uid: STRANGER.uid, votedAt: NOW });
  await assertFails(batch.commit());
});

test('an address outside the batch pattern (pkd27ec001) is refused', async () => {
  const who = { uid: 'uidX', email: 'pkd27ec001@gecskp.ac.in' };
  const db = env.authenticatedContext(who.uid, { email: who.email, email_verified: true }).firestore();
  const batch = writeBatch(db);
  batch.set(doc(db, 'public_issues', 'IX'), validIssue());
  batch.set(doc(db, 'public_issue_owners', 'IX'), { ownerUid: who.uid, createdAt: NOW });
  batch.set(doc(db, 'public_issues', 'IX', 'votes', who.uid), { uid: who.uid, votedAt: NOW });
  await assertFails(batch.commit());
});

test('an address rejected by the app batch allowlist (pkd2xec001) is refused by Firestore', async () => {
  const who = { uid: 'uidX', email: 'pkd2xec001@gecskp.ac.in' };
  const db = env.authenticatedContext(who.uid, { email: who.email, email_verified: true }).firestore();
  const batch = writeBatch(db);
  batch.set(doc(db, 'public_issues', 'IX'), validIssue());
  batch.set(doc(db, 'public_issue_owners', 'IX'), { ownerUid: who.uid, createdAt: NOW });
  batch.set(doc(db, 'public_issues', 'IX', 'votes', who.uid), { uid: who.uid, votedAt: NOW });
  await assertFails(batch.commit());
});

test('an unverified account cannot read its own profile', async () => {
  const db = asUnverified();
  await assertFails(setDoc(doc(db, 'users', UNVERIFIED.uid), { email: UNVERIFIED.email }));
});

// ------------------------------------------------------------------
// Submitting complaints and the author's automatic vote
// ------------------------------------------------------------------

test('a verified student can submit a complaint with the author vote in one batch', async () => {
  const db = asStudent(B);
  const batch = writeBatch(db);
  batch.set(doc(db, 'public_issues', 'I2'), validIssue());
  batch.set(doc(db, 'public_issue_owners', 'I2'), { ownerUid: B.uid, createdAt: NOW });
  batch.set(doc(db, 'public_issues', 'I2', 'votes', B.uid), { uid: B.uid, votedAt: NOW });
  await assertSucceeds(batch.commit());
});

test('a verified student can submit an Other category with a short category note', async () => {
  const db = asStudent(B);
  const batch = writeBatch(db);
  batch.set(doc(db, 'public_issues', 'I2'), {
    ...validIssue(),
    category: 'other',
    categoryNote: 'Campus network'
  });
  batch.set(doc(db, 'public_issue_owners', 'I2'), { ownerUid: B.uid, createdAt: NOW });
  batch.set(doc(db, 'public_issues', 'I2', 'votes', B.uid), { uid: B.uid, votedAt: NOW });
  await assertSucceeds(batch.commit());
});

test('an Other category requires a non-empty note of at most 60 characters', async () => {
  for (const note of [undefined, '', 'x'.repeat(61)]) {
    const db = asStudent(B);
    const batch = writeBatch(db);
    batch.set(doc(db, 'public_issues', 'I2'), {
      ...validIssue(),
      category: 'other',
      ...(note !== undefined ? { categoryNote: note } : {})
    });
    batch.set(doc(db, 'public_issue_owners', 'I2'), { ownerUid: B.uid, createdAt: NOW });
    batch.set(doc(db, 'public_issues', 'I2', 'votes', B.uid), { uid: B.uid, votedAt: NOW });
    await assertFails(batch.commit());
  }
});

test('a standard category cannot include an Other category note', async () => {
  const db = asStudent(B);
  const batch = writeBatch(db);
  batch.set(doc(db, 'public_issues', 'I2'), {
    ...validIssue(),
    categoryNote: 'Campus network'
  });
  batch.set(doc(db, 'public_issue_owners', 'I2'), { ownerUid: B.uid, createdAt: NOW });
  batch.set(doc(db, 'public_issues', 'I2', 'votes', B.uid), { uid: B.uid, votedAt: NOW });
  await assertFails(batch.commit());
});

test('a complaint with an identity field (authorUid) is refused', async () => {
  const db = asStudent(B);
  const batch = writeBatch(db);
  batch.set(doc(db, 'public_issues', 'I2'), { ...validIssue(), authorUid: B.uid });
  batch.set(doc(db, 'public_issue_owners', 'I2'), { ownerUid: B.uid, createdAt: NOW });
  batch.set(doc(db, 'public_issues', 'I2', 'votes', B.uid), { uid: B.uid, votedAt: NOW });
  await assertFails(batch.commit());
});

test('a complaint cannot start with a stage other than "reported" or a count other than 1', async () => {
  const db = asStudent(B);
  const batch = writeBatch(db);
  batch.set(doc(db, 'public_issues', 'I2'), { ...validIssue(), stage: 'closed', isClosed: true });
  batch.set(doc(db, 'public_issue_owners', 'I2'), { ownerUid: B.uid, createdAt: NOW });
  batch.set(doc(db, 'public_issues', 'I2', 'votes', B.uid), { uid: B.uid, votedAt: NOW });
  await assertFails(batch.commit());
});

// ------------------------------------------------------------------
// Students cannot change lifecycle fields
// ------------------------------------------------------------------

test('the owner can edit details of an open issue', async () => {
  await assertSucceeds(updateDoc(doc(asStudent(A), 'public_issues', 'I1'), { title: 'Scope probe fault', updatedAt: NOW }));
});

test('the owner cannot change stage, status history or close the issue', async () => {
  const db = asStudent(A);
  await assertFails(updateDoc(doc(db, 'public_issues', 'I1'), { stage: 'closed' }));
  await assertFails(updateDoc(doc(db, 'public_issues', 'I1'), { isClosed: true, closedAt: NOW }));
  await assertFails(updateDoc(doc(db, 'public_issues', 'I1'), {
    statusHistory: [{ stage: 'resolved', note: 'fake', updatedBy: 'ECE Representative', updatedAt: NOW }]
  }));
  await assertFails(updateDoc(doc(db, 'public_issues', 'I1'), { resolutionNotes: 'fake' }));
});

test('a non-owner student cannot edit someone else\'s issue', async () => {
  await assertFails(updateDoc(doc(asStudent(B), 'public_issues', 'I1'), { title: 'hijack', updatedAt: NOW }));
});

// ------------------------------------------------------------------
// Votes: one per student, counter tied to the vote
// ------------------------------------------------------------------

test('a student can vote once, with the counter updated in the same batch', async () => {
  const db = asStudent(B);
  const batch = writeBatch(db);
  batch.set(doc(db, 'public_issues', 'I1', 'votes', B.uid), { uid: B.uid, votedAt: NOW });
  batch.update(doc(db, 'public_issues', 'I1'), { upvotesCount: increment(1), updatedAt: NOW });
  await assertSucceeds(batch.commit());
});

test('a vote without the matching counter change is refused', async () => {
  const db = asStudent(B);
  await assertFails(setDoc(doc(db, 'public_issues', 'I1', 'votes', B.uid), { uid: B.uid, votedAt: NOW }));
});

test('a counter change without a vote is refused', async () => {
  await assertFails(updateDoc(doc(asStudent(B), 'public_issues', 'I1'), { upvotesCount: 5, updatedAt: NOW }));
});

test('a second vote by the same student is refused', async () => {
  const db = asStudent(A);
  const batch = writeBatch(db);
  batch.set(doc(db, 'public_issues', 'I1', 'votes', A.uid), { uid: A.uid, votedAt: NOW });
  batch.update(doc(db, 'public_issues', 'I1'), { upvotesCount: increment(1), updatedAt: NOW });
  await assertFails(batch.commit());
});

test('a student can read only their own vote', async () => {
  await assertSucceeds(getDoc(doc(asStudent(A), 'public_issues', 'I1', 'votes', A.uid)));
  await assertFails(getDoc(doc(asStudent(B), 'public_issues', 'I1', 'votes', A.uid)));
  await assertFails(getDocs(collection(asStudent(B), 'public_issues', 'I1', 'votes')));
});

test('a vote cannot be added on a closed issue', async () => {
  const db = asStudent(B);
  const batch = writeBatch(db);
  batch.set(doc(db, 'public_issues', 'I3', 'votes', B.uid), { uid: B.uid, votedAt: NOW });
  batch.update(doc(db, 'public_issues', 'I3'), { upvotesCount: increment(1), updatedAt: NOW });
  await assertFails(batch.commit());
});

// ------------------------------------------------------------------
// Comments: no author fields, counter tied to the comment
// ------------------------------------------------------------------

test('a comment with its count change succeeds, and a comment with an author field is refused', async () => {
  const db = asStudent(B);
  const good = writeBatch(db);
  const cid = 'c1';
  good.set(doc(db, 'public_issues', 'I1', 'comments', cid), { text: 'Same here.', createdAt: NOW });
  good.update(doc(db, 'public_issues', 'I1'), { commentsCount: increment(1), lastCommentId: cid, updatedAt: NOW });
  await assertSucceeds(good.commit());

  const bad = writeBatch(db);
  bad.set(doc(db, 'public_issues', 'I1', 'comments', 'c2'), { text: 'Me too', createdAt: NOW, authorUid: B.uid });
  bad.update(doc(db, 'public_issues', 'I1'), { commentsCount: increment(1), lastCommentId: 'c2', updatedAt: NOW });
  await assertFails(bad.commit());
});

test('a comment cannot be posted on a closed issue', async () => {
  const db = asStudent(B);
  const batch = writeBatch(db);
  batch.set(doc(db, 'public_issues', 'I3', 'comments', 'c9'), { text: 'late', createdAt: NOW });
  batch.update(doc(db, 'public_issues', 'I3'), { commentsCount: increment(1), lastCommentId: 'c9', updatedAt: NOW });
  await assertFails(batch.commit());
});

// ------------------------------------------------------------------
// Representative: triage on public issues
// ------------------------------------------------------------------

test('the representative can update stage and history on a public issue', async () => {
  await assertSucceeds(updateDoc(doc(asRep(), 'public_issues', 'I1'), {
    stage: 'in_progress',
    statusHistory: [
      { stage: 'reported', note: 'submitted', updatedBy: 'ECE Student', updatedAt: NOW },
      { stage: 'in_progress', note: 'Team assigned', updatedBy: 'ECE Representative', updatedAt: NOW }
    ],
    updatedAt: NOW
  }));
});

test('the representative cannot change counts or add identity fields to a public issue', async () => {
  await assertFails(updateDoc(doc(asRep(), 'public_issues', 'I1'), { upvotesCount: 50, updatedAt: NOW }));
  await assertFails(updateDoc(doc(asRep(), 'public_issues', 'I1'), { authorEmail: REP.email }));
});

// ------------------------------------------------------------------
// Confidential vault: ownership, roll visibility, messages
// ------------------------------------------------------------------

test('the owner can read their own case; another student cannot', async () => {
  await assertSucceeds(getDoc(doc(asStudent(A), 'private_grievances', 'G1')));
  await assertFails(getDoc(doc(asStudent(B), 'private_grievances', 'G1')));
});

test('a student cannot list all cases', async () => {
  await assertFails(getDocs(collection(asStudent(A), 'private_grievances')));
});

test('the representative can read any case', async () => {
  await assertSucceeds(getDoc(doc(asRep(), 'private_grievances', 'G2')));
  await assertSucceeds(getDocs(collection(asRep(), 'private_grievances')));
});

test('the representative can read the owner record of a non-anonymous case only', async () => {
  await assertSucceeds(getDoc(doc(asRep(), 'private_grievance_owners', 'G1')));
  await assertFails(getDoc(doc(asRep(), 'private_grievance_owners', 'G2')));
  await assertFails(getDocs(collection(asRep(), 'private_grievance_owners')));
  await assertSucceeds(getDocs(query(
    collection(asRep(), 'private_grievance_owners'), where('isAnonymous', '==', false)
  )));
});

test('a student cannot read another student\'s owner record', async () => {
  await assertFails(getDoc(doc(asStudent(B), 'private_grievance_owners', 'G1')));
});

test('a new case with the owner record and first message succeeds in one batch', async () => {
  const db = asStudent(B);
  const batch = writeBatch(db);
  batch.set(doc(db, 'private_grievance_owners', 'G9'), {
    ownerUid: B.uid, isAnonymous: true, roll: null, semester: null, createdAt: NOW
  });
  batch.set(doc(db, 'private_grievances', 'G9'), {
    title: 'Hostel', category: 'welfare', urgency: 'normal', isAnonymous: true, status: 'active',
    stage: 'reported', isClosed: false, subjectLabel: 'Anonymous Student', createdAt: NOW,
    updatedAt: NOW, resolutionNotes: null, messagesCount: 1, lastMessageId: 'm9',
    statusHistory: [{ stage: 'reported', note: 'submitted', updatedBy: 'Anonymous Student', updatedAt: NOW }]
  });
  batch.set(doc(db, 'private_grievances', 'G9', 'messages', 'm9'), {
    senderRole: 'student', senderLabel: 'Anonymous Student (Vault Owner)', content: 'Help',
    attachments: [], createdAt: NOW
  });
  await assertSucceeds(batch.commit());
});

test('a case with an identity field (authorEmail) is refused', async () => {
  const db = asStudent(B);
  const batch = writeBatch(db);
  batch.set(doc(db, 'private_grievance_owners', 'G8'), { ownerUid: B.uid, isAnonymous: false, roll: 'PKD24EC024', semester: 'S5', createdAt: NOW });
  batch.set(doc(db, 'private_grievances', 'G8'), {
    title: 'Hostel', category: 'welfare', urgency: 'normal', isAnonymous: false, status: 'active',
    stage: 'reported', isClosed: false, subjectLabel: 'Student', createdAt: NOW, updatedAt: NOW,
    resolutionNotes: null, messagesCount: 1, lastMessageId: 'm8', authorEmail: B.email,
    statusHistory: [{ stage: 'reported', note: 'x', updatedBy: 'Student', updatedAt: NOW }]
  });
  batch.set(doc(db, 'private_grievances', 'G8', 'messages', 'm8'), {
    senderRole: 'student', senderLabel: 'Student', content: 'Help', attachments: [], createdAt: NOW
  });
  await assertFails(batch.commit());
});

test('a message carrying a sender UID is refused', async () => {
  const db = asStudent(A);
  const batch = writeBatch(db);
  batch.set(doc(db, 'private_grievances', 'G1', 'messages', 'm2'), {
    senderRole: 'student', senderLabel: 'Student', content: 'More', attachments: [],
    createdAt: NOW, senderUid: A.uid
  });
  batch.update(doc(db, 'private_grievances', 'G1'), { messagesCount: increment(1), lastMessageId: 'm2', updatedAt: NOW });
  await assertFails(batch.commit());
});

test('the owner can add a message with its counter; a message without the counter is refused', async () => {
  const db = asStudent(A);
  const good = writeBatch(db);
  good.set(doc(db, 'private_grievances', 'G1', 'messages', 'm2'), {
    senderRole: 'student', senderLabel: 'Student', content: 'More', attachments: [], createdAt: NOW
  });
  good.update(doc(db, 'private_grievances', 'G1'), { messagesCount: increment(1), lastMessageId: 'm2', updatedAt: NOW });
  await assertSucceeds(good.commit());

  await assertFails(setDoc(doc(db, 'private_grievances', 'G1', 'messages', 'm3'), {
    senderRole: 'student', senderLabel: 'Student', content: 'Sneaky', attachments: [], createdAt: NOW
  }));
});

test('a student cannot post as the representative', async () => {
  const db = asStudent(A);
  await assertFails(setDoc(doc(db, 'private_grievances', 'G1', 'messages', 'fake'), {
    senderRole: 'rep', senderLabel: 'ECE Representative', content: 'Official', attachments: [], createdAt: NOW
  }));
});

test('the representative can reply with the fixed label, and cannot use a student label', async () => {
  const db = asRep();
  const good = writeBatch(db);
  good.set(doc(db, 'private_grievances', 'G1', 'messages', 'r1'), {
    senderRole: 'rep', senderLabel: 'ECE Representative', content: 'We are on it.', attachments: [], createdAt: NOW
  });
  good.update(doc(db, 'private_grievances', 'G1'), { messagesCount: increment(1), lastMessageId: 'r1', updatedAt: NOW });
  await assertSucceeds(good.commit());

  const bad = writeBatch(db);
  bad.set(doc(db, 'private_grievances', 'G1', 'messages', 'r2'), {
    senderRole: 'rep', senderLabel: 'Student', content: 'x', attachments: [], createdAt: NOW
  });
  bad.update(doc(db, 'private_grievances', 'G1'), { messagesCount: increment(1), lastMessageId: 'r2', updatedAt: NOW });
  await assertFails(bad.commit());
});

test('neither the owner nor the representative can post a message on a closed case', async () => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'private_grievance_owners', 'G3'), {
      ownerUid: A.uid, isAnonymous: false, roll: 'PKD24EC023', semester: 'S5', createdAt: NOW
    });
    await setDoc(doc(db, 'private_grievances', 'G3'), {
      title: 'Closed case', category: 'academics', urgency: 'normal', isAnonymous: false,
      status: 'closed', stage: 'closed', isClosed: true, subjectLabel: 'Student',
      createdAt: NOW, updatedAt: NOW, closedAt: NOW, resolutionNotes: 'done', messagesCount: 1, lastMessageId: 'm1',
      statusHistory: [{ stage: 'closed', note: 'closed', updatedBy: 'ECE Representative', updatedAt: NOW }]
    });
  });

  const studentDb = asStudent(A);
  const studentBatch = writeBatch(studentDb);
  studentBatch.set(doc(studentDb, 'private_grievances', 'G3', 'messages', 's9'), {
    senderRole: 'student', senderLabel: 'Student', content: 'Still open?', attachments: [], createdAt: NOW
  });
  studentBatch.update(doc(studentDb, 'private_grievances', 'G3'), { messagesCount: increment(1), lastMessageId: 's9', updatedAt: NOW });
  await assertFails(studentBatch.commit());

  const repDb = asRep();
  const repBatch = writeBatch(repDb);
  repBatch.set(doc(repDb, 'private_grievances', 'G3', 'messages', 'r9'), {
    senderRole: 'rep', senderLabel: 'ECE Representative', content: 'Reopening?', attachments: [], createdAt: NOW
  });
  repBatch.update(doc(repDb, 'private_grievances', 'G3'), { messagesCount: increment(1), lastMessageId: 'r9', updatedAt: NOW });
  await assertFails(repBatch.commit());
});

test('a student cannot change the stage of a case', async () => {
  await assertFails(updateDoc(doc(asStudent(A), 'private_grievances', 'G1'), { stage: 'closed', isClosed: true }));
});

test('the representative can update stage of a case', async () => {
  await assertSucceeds(updateDoc(doc(asRep(), 'private_grievances', 'G1'), {
    stage: 'in_progress',
    statusHistory: [
      { stage: 'reported', note: 'submitted', updatedBy: 'Student', updatedAt: NOW },
      { stage: 'in_progress', note: 'Checking', updatedBy: 'ECE Representative', updatedAt: NOW }
    ],
    updatedAt: NOW
  }));
});

// ------------------------------------------------------------------
// Profiles and Storage
// ------------------------------------------------------------------

test('profiles are readable by their owner only', async () => {
  await assertSucceeds(getDoc(doc(asStudent(A), 'users', A.uid)));
  await assertFails(getDoc(doc(asStudent(B), 'users', A.uid)));
  await assertFails(getDoc(doc(asRep(), 'users', A.uid)));
});

test('Storage is closed: the representative cannot read a file', async () => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await uploadBytes(ref(ctx.storage(), 'private_attachments/uidA/G1/cert.pdf'), new Uint8Array([1, 2, 3]), {
      contentType: 'application/pdf'
    });
  });
  const storage = env.authenticatedContext(REP.uid, { email: REP.email, email_verified: true, role: 'representative' }).storage();
  await assertFails(getMetadata(ref(storage, 'private_attachments/uidA/G1/cert.pdf')));
});

test('Storage is closed: the owner cannot write a file', async () => {
  const storage = env.authenticatedContext(A.uid, { email: A.email, email_verified: true }).storage();
  await assertFails(uploadBytes(ref(storage, 'public-issues/I1/evidence.txt'), new Uint8Array([1]), {
    contentType: 'image/png'
  }));
});

// ------------------------------------------------------------------

function validIssue() {
  return {
    title: 'Projector flickers', description: 'Flickers after 10 minutes.', category: 'lab',
    lab: 'Lab 3', equipmentCode: 'PROJ-2', urgency: 'normal', hideIdentity: true,
    stage: 'reported', isClosed: false, upvotesCount: 1, commentsCount: 0,
    createdAt: NOW, updatedAt: NOW, resolutionNotes: null, targetFixDate: null,
    statusHistory: [{ stage: 'reported', note: 'submitted', updatedBy: 'ECE Student', updatedAt: NOW }]
  };
}

// ------------------------------------------------------------------
// Phase 3: student consent and representative "View Public"
// ------------------------------------------------------------------

async function giveConsent(who, gid, given = true) {
  await assertSucceeds(updateDoc(doc(asStudent(who), 'private_grievances', gid), {
    publicConsent: { given, recordedAt: NOW }, updatedAt: NOW
  }));
}

function publishBatch(db, gid, issueId, { consentLink = true, hideIdentity = true, sourceCaseId = gid } = {}) {
  const batch = writeBatch(db);
  batch.set(doc(db, 'public_issues', issueId), {
    title: 'Lab fees unclear', description: 'Summary without identity.', category: 'academics',
    lab: 'ECE Department Facility', equipmentCode: 'GENERAL-ASSET', urgency: 'normal',
    hideIdentity, stage: 'reported', isClosed: false, upvotesCount: 0, commentsCount: 0,
    createdAt: NOW, updatedAt: NOW, resolutionNotes: null, targetFixDate: null,
    statusHistory: [{ stage: 'reported', note: 'Published', updatedBy: 'ECE Representative', updatedAt: NOW }],
    sourceCaseId, publishedFromCase: true
  });
  if (consentLink) {
    batch.update(doc(db, 'private_grievances', gid), {
      publicIssueId: issueId, isPubliclyViewable: true, updatedAt: NOW,
      statusHistory: [{ stage: 'reported', note: 'Published', updatedBy: 'ECE Representative', updatedAt: NOW }]
    });
  }
  return batch;
}

test('only the owner can record consent for their own case', async () => {
  // Different timestamps, so the write really changes the consent field.
  const LATER = '2027-01-02T09:00:00.000Z';
  await giveConsent(A, 'G1', true);
  await assertFails(updateDoc(doc(asStudent(B), 'private_grievances', 'G1'), {
    publicConsent: { given: false, recordedAt: LATER }, updatedAt: LATER
  }));
  await assertFails(updateDoc(doc(asRep(), 'private_grievances', 'G1'), {
    publicConsent: { given: false, recordedAt: LATER }, updatedAt: LATER
  }));
});

test('the representative cannot publish without the student\'s consent', async () => {
  await assertFails(publishBatch(asRep(), 'G1', 'P1').commit());
});

test('the representative can publish once, with consent, as one batch', async () => {
  await giveConsent(A, 'G1', true);
  await assertSucceeds(publishBatch(asRep(), 'G1', 'P1').commit());
});

test('a case can be published only once', async () => {
  await giveConsent(A, 'G1', true);
  await assertSucceeds(publishBatch(asRep(), 'G1', 'P1').commit());
  await assertFails(publishBatch(asRep(), 'G1', 'P2').commit());
});

test('a public issue cannot be created without the case link in the same batch', async () => {
  await giveConsent(A, 'G1', true);
  const db = asRep();
  await assertFails(setDoc(doc(db, 'public_issues', 'P3'), {
    title: 'Loose', description: 'No link.', category: 'academics', lab: 'X', equipmentCode: 'Y',
    urgency: 'normal', hideIdentity: true, stage: 'reported', isClosed: false, upvotesCount: 0,
    commentsCount: 0, createdAt: NOW, updatedAt: NOW, resolutionNotes: null, targetFixDate: null,
    statusHistory: [{ stage: 'reported', note: 'x', updatedBy: 'ECE Representative', updatedAt: NOW }],
    sourceCaseId: 'G1', publishedFromCase: true
  }));
});

test('a published issue must hide identity', async () => {
  await giveConsent(A, 'G1', true);
  await assertFails(publishBatch(asRep(), 'G1', 'P4', { hideIdentity: false }).commit());
});

test('a student cannot publish, even with consent', async () => {
  await giveConsent(A, 'G1', true);
  await assertFails(publishBatch(asStudent(A), 'G1', 'P5').commit());
});

test('consent cannot be withdrawn or changed after publication', async () => {
  await giveConsent(A, 'G1', true);
  await assertSucceeds(publishBatch(asRep(), 'G1', 'P1').commit());
  await assertFails(updateDoc(doc(asStudent(A), 'private_grievances', 'G1'), {
    publicConsent: { given: false, recordedAt: NOW }, updatedAt: NOW
  }));
});

test('withdrawn consent blocks publication', async () => {
  await giveConsent(A, 'G1', true);
  await giveConsent(A, 'G1', false);
  await assertFails(publishBatch(asRep(), 'G1', 'P6').commit());
});

test('the representative cannot set consent on the student\'s behalf via the triage path', async () => {
  await assertFails(updateDoc(doc(asRep(), 'private_grievances', 'G1'), {
    publicConsent: { given: true, recordedAt: NOW }, isPubliclyViewable: true, updatedAt: NOW
  }));
});

// Administrator (role management only): the admin claim must not open any case data.
const asAdmin = () =>
  env.authenticatedContext('uidAdmin', { email: 'admin@example.com', email_verified: true, role: 'admin' }).firestore();

test('an administrator token cannot read a private grievance, its owner record, or its messages', async () => {
  await assertFails(getDoc(doc(asAdmin(), 'private_grievances', 'G1')));
  await assertFails(getDoc(doc(asAdmin(), 'private_grievance_owners', 'G1')));
  await assertFails(getDoc(doc(asAdmin(), 'private_grievances', 'G1', 'messages', 'm1')));
});

test('an administrator token cannot change a public issue stage', async () => {
  await assertFails(updateDoc(doc(asAdmin(), 'public_issues', 'I1'), { stage: 'resolved' }));
});


// "Other" category: a short note is required and allowed only with "other".
async function openCase(gid, data) {
  const db = asStudent(B);
  const batch = writeBatch(db);
  batch.set(doc(db, 'private_grievances', gid), {
    title: 'Other request', category: data.category,
    ...(data.note !== undefined ? { categoryNote: data.note } : {}),
    urgency: 'normal', isAnonymous: false, status: 'active', stage: 'reported', isClosed: false,
    subjectLabel: 'Student', createdAt: NOW, updatedAt: NOW, resolutionNotes: null, messagesCount: 1,
    lastMessageId: 'mNew', statusHistory: [{ stage: 'reported', note: 'submitted', updatedBy: 'Student', updatedAt: NOW }]
  });
  batch.set(doc(db, 'private_grievance_owners', gid), {
    ownerUid: B.uid, isAnonymous: false, roll: 'PKD24EC024', semester: 'S5', createdAt: NOW
  });
  batch.set(doc(db, 'private_grievances', gid, 'messages', 'mNew'), {
    senderRole: 'student', senderLabel: 'Student', content: 'Details', attachments: [], createdAt: NOW
  });
  return batch.commit();
}

test('a case in the Other category with a short note can be opened', async () => {
  await assertSucceeds(openCase('GOTH1', { category: 'other', note: 'Hostel room allotment' }));
});

test('an Other case without a note is refused', async () => {
  await assertFails(openCase('GOTH2', { category: 'other' }));
});

test('an Other note longer than 60 characters is refused', async () => {
  await assertFails(openCase('GOTH3', { category: 'other', note: 'x'.repeat(61) }));
});

test('a note on a standard category is refused', async () => {
  await assertFails(openCase('GOTH4', { category: 'academics', note: 'not allowed here' }));
});
