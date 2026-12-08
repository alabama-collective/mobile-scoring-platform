// EH Round 1 teams and written sections (docs/eh-round1-data-design.md):
// entries/{teamId} (challenge, YouTube link, sections) can be read by staff
// and by a device signed in with a PIN for a judge on a PIN round's list,
// never by any other anonymous sign-in; entriesPrivate/{teamId}
// (college, team size) is staff only. Only staff write either. Runs the
// upload's own writes for the practice sheet against the practice database
// (npm run test:rules). Made-up data only.
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { deleteDoc, doc, getDoc, serverTimestamp, setDoc, updateDoc, writeBatch } from 'firebase/firestore';
import { readXlsx } from '../scripts/xlsx';
import { PRACTICE_SHEET_PATH } from '../scripts/ehPracticeSheet';
import { ehUploadWrites, planEhUpload } from '../src/services/ehUpload';
import { INITIAL_COMPETITION } from '../src/data/seedData';

const COMP = 'competitions/main';
const STAFF = { email: 'staff@example.com', firebase: { sign_in_provider: 'password' } };
const VIEWER = { email: 'viewer@example.com', firebase: { sign_in_provider: 'google.com' } };

let env: RulesTestEnvironment;
const staffDb = () => env.authenticatedContext('staff-uid', STAFF).firestore();
const phoneA = () => env.authenticatedContext('phone-a', { firebase: { sign_in_provider: 'anonymous' } }).firestore();
const viewerDb = () => env.authenticatedContext('viewer-uid', VIEWER).firestore();
const strangerDb = () => env.unauthenticatedContext().firestore();

// The database keeps no empty (undefined) fields.
const clean = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
const writes = ehUploadWrites(INITIAL_COMPETITION, planEhUpload(readXlsx(readFileSync(PRACTICE_SHEET_PATH)), 1));
const teamId = writes.entries[0].id;
const judgeId = writes.judgeRecords[0].id;

// A PIN session on phone A for the first judge (Judge A) in Round 1, as the
// PIN sign-in leaves it. Saved with the rules off: the sign-in itself is
// tested in judge-pin.rules.test.ts.
const signInPhoneA = (roundId = writes.round1Id) =>
  env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'judgeSessions/phone-a'), { judgeId, roundId, startedAt: serverTimestamp() });
  });

// Everything the upload saves, as staff, in one save.
const upload = async () => {
  const db = staffDb();
  const batch = writeBatch(db);
  batch.update(doc(db, COMP), {
    'competition.rounds': clean(writes.competition.rounds),
    'competition.teams': clean(writes.competition.teams),
    'competition.judges': clean(writes.competition.judges),
    round1Sections: writes.round1Sections,
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, `${COMP}/private/contacts`), { judgeEmails: writes.emails, updatedAt: serverTimestamp() });
  for (const e of writes.entries) batch.set(doc(db, `entries/${e.id}`), { ...e.data, updatedAt: serverTimestamp() });
  for (const e of writes.entriesPrivate) batch.set(doc(db, `entriesPrivate/${e.id}`), { ...e.data, updatedAt: serverTimestamp() });
  for (const j of writes.judgeRecords)
    batch.set(doc(db, `rounds/${writes.round1Id}/judges/${j.id}`), { ...j.data, updatedAt: serverTimestamp() });
  await batch.commit();
};

beforeAll(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8180').split(':');
  env = await initializeTestEnvironment({
    projectId: 'demo-tac-rules',
    firestore: { rules: readFileSync('firestore.rules', 'utf8'), host, port: Number(port) },
  });
});
afterAll(async () => env?.cleanup());
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), COMP), { competition: clean(INITIAL_COMPETITION), liveRounds: {} });
  });
});

describe('The EH upload on the practice database', () => {
  it("staff can save everything the upload writes for the practice sheet", async () => {
    await assertSucceeds(upload());
  });
});

describe('entries: staff and PIN-signed-in judges can read, only staff write', () => {
  beforeEach(upload);

  it("staff can read a team's entry", async () => {
    await assertSucceeds(getDoc(doc(staffDb(), `entries/${teamId}`)));
  });

  it('a device signed in with a PIN for a judge on the Round 1 list can read it', async () => {
    await signInPhoneA();
    await assertSucceeds(getDoc(doc(phoneA(), `entries/${teamId}`)));
  });

  it('an anonymous device with no PIN session cannot read it', async () => {
    await assertFails(getDoc(doc(phoneA(), `entries/${teamId}`)));
  });

  it("another device cannot use phone A's session", async () => {
    await signInPhoneA();
    const phoneB = env.authenticatedContext('phone-b', { firebase: { sign_in_provider: 'anonymous' } }).firestore();
    await assertFails(getDoc(doc(phoneB, `entries/${teamId}`)));
  });

  it('once the judge is removed from the list (or the database is reset), the session no longer reads it', async () => {
    await signInPhoneA();
    await env.withSecurityRulesDisabled(async (ctx) => {
      await deleteDoc(doc(ctx.firestore(), `rounds/${writes.round1Id}/judges/${judgeId}`));
    });
    await assertFails(getDoc(doc(phoneA(), `entries/${teamId}`)));
  });

  it('a session for a round with no PIN list cannot read it', async () => {
    await signInPhoneA('some-other-round');
    await assertFails(getDoc(doc(phoneA(), `entries/${teamId}`)));
  });

  it('after the judge signs out, the device cannot read it', async () => {
    await signInPhoneA();
    await assertSucceeds(deleteDoc(doc(phoneA(), 'judgeSessions/phone-a')));
    await assertFails(getDoc(doc(phoneA(), `entries/${teamId}`)));
  });

  it('floor support cannot read it', async () => {
    await assertFails(getDoc(doc(viewerDb(), `entries/${teamId}`)));
  });

  it('someone not signed in cannot read it', async () => {
    await assertFails(getDoc(doc(strangerDb(), `entries/${teamId}`)));
  });

  it("a judge's phone cannot change or add an entry", async () => {
    await assertFails(updateDoc(doc(phoneA(), `entries/${teamId}`), { youtubeUrl: 'https://youtu.be/changed1' }));
    await assertFails(setDoc(doc(phoneA(), 'entries/team-new'), writes.entries[0].data));
  });

  it('an entry may hold only challenge, YouTube link, sections and updatedAt', async () => {
    await assertFails(setDoc(doc(staffDb(), `entries/${teamId}`), { ...writes.entries[0].data, college: 'Example College' }));
    await assertFails(setDoc(doc(staffDb(), `entries/${teamId}`), { ...writes.entries[0].data, sections: 'not a map' }));
  });
});

// The Teams pencil (EH): TAC PM fixes a team's video link and written
// sections during judging. The app saves only youtubeUrl, sections and
// updatedAt to the existing entry. No rules change: the rules above already
// allow exactly this for staff, and nobody else.
describe('Teams pencil: staff fix a video link or written section', () => {
  beforeEach(upload);
  const helperDb = (email: string) =>
    env.authenticatedContext(`g-${email}`, { email, email_verified: true, firebase: { sign_in_provider: 'google.com' } }).firestore();
  const fix = () => ({
    youtubeUrl: 'https://youtu.be/dQw4w9WgXcQ',
    sections: { ...writes.entries[0].data.sections, [writes.round1Sections[0].key]: 'Fixed practice text.' },
    updatedAt: serverTimestamp(),
  });

  it('staff can update just the link and sections; the challenge stays', async () => {
    await assertSucceeds(updateDoc(doc(staffDb(), `entries/${teamId}`), fix()));
    const after = (await getDoc(doc(staffDb(), `entries/${teamId}`))).data()!;
    if (after.challenge !== writes.entries[0].data.challenge) throw new Error('the challenge changed');
    if (after.youtubeUrl !== 'https://youtu.be/dQw4w9WgXcQ') throw new Error('the link was not saved');
  });

  it('a PIN-signed-in judge, floor helpers at both access levels, an anonymous phone and someone not signed in cannot', async () => {
    await signInPhoneA();
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `${COMP}/viewers/round1.helper@example.com`), { scope: 'round1' });
      await setDoc(doc(ctx.firestore(), `${COMP}/viewers/finale.helper@example.com`), { scope: 'all' });
    });
    await assertFails(updateDoc(doc(phoneA(), `entries/${teamId}`), fix()));
    await assertFails(updateDoc(doc(helperDb('round1.helper@example.com'), `entries/${teamId}`), fix()));
    await assertFails(updateDoc(doc(helperDb('finale.helper@example.com'), `entries/${teamId}`), fix()));
    await assertFails(updateDoc(doc(env.authenticatedContext('phone-b', { firebase: { sign_in_provider: 'anonymous' } }).firestore(), `entries/${teamId}`), fix()));
    await assertFails(updateDoc(doc(strangerDb(), `entries/${teamId}`), fix()));
  });

  it('an update that adds any other field is refused, even for staff', async () => {
    await assertFails(updateDoc(doc(staffDb(), `entries/${teamId}`), { ...fix(), college: 'Example College' }));
    await assertFails(updateDoc(doc(staffDb(), `entries/${teamId}`), { ...fix(), sections: 'not a map' }));
  });
});

describe('entriesPrivate: staff only', () => {
  beforeEach(upload);

  it('staff can read college and team size', async () => {
    await assertSucceeds(getDoc(doc(staffDb(), `entriesPrivate/${teamId}`)));
  });

  it("a judge's phone and floor support cannot read or write it", async () => {
    await assertFails(getDoc(doc(phoneA(), `entriesPrivate/${teamId}`)));
    await assertFails(getDoc(doc(viewerDb(), `entriesPrivate/${teamId}`)));
    await assertFails(setDoc(doc(phoneA(), `entriesPrivate/${teamId}`), { college: 'x', teamSize: 1 }));
  });
});
