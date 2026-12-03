// Staff "Sign out everywhere" (PIN rounds): a judge's sign-in never expires,
// so staff can remove every judgeSessions record for a judge, for example for
// a lost or borrowed device. Judges' devices still only read or remove their
// own sign-in, and never see PINs. Runs against the test database only
// (npm run test:rules). Practice data only: Judge A, Judge B, PIN 0000.
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { withVersion } from './versionedSave';

const COMP = 'competitions/main';
const STAFF = { email: 'staff@example.com', firebase: { sign_in_provider: 'password' } };
const ROUND = 'round-1';
const OTHER_ROUND = 'round-2';
const PIN = '0000';
const LAPTOP_A = 'laptop-a'; // Judge A
const PHONE_A = 'phone-a'; // Judge A's second device
const PHONE_B = 'phone-b'; // Judge B

let env: RulesTestEnvironment;
const staffDb = () => env.authenticatedContext('staff-uid', STAFF).firestore();
const judgeDb = (uid: string) =>
  env.authenticatedContext(uid, { firebase: { sign_in_provider: 'anonymous' } }).firestore();
type Db = ReturnType<typeof judgeDb>;

const score = (uid: string, over: Record<string, unknown> = {}) => {
  const s = {
    judgeId: 'judge-a',
    judgeName: 'Judge A',
    teamId: 'team-example-1',
    roundId: ROUND,
    scores: { c1: 5 },
    rawTotal: 5,
    submittedAt: '2026-12-18T15:00:00.000Z',
    uid,
    state: 'draft',
    ...over,
  } as Record<string, unknown>;
  s.id = `${s.roundId}__${s.teamId}__${s.judgeId}`;
  return s;
};
const save = async (db: Db, s: Record<string, unknown>) => {
  const path = `${COMP}/submissions/${s.id}`;
  return setDoc(doc(db, path), await withVersion(env, path, s));
};
const sessionsOf = (db: Db, judgeId: string) => getDocs(query(collection(db, 'judgeSessions'), where('judgeId', '==', judgeId)));
// What "Sign out everywhere" does: find the judge's sessions, delete them in one batch.
const signOutEverywhere = async (judgeId: string) => {
  const db = staffDb();
  const snap = await sessionsOf(db, judgeId);
  const b = writeBatch(db);
  snap.docs.forEach((d) => b.delete(d.ref));
  await b.commit();
  return snap.size;
};
// The normal PIN sign-in: a counted try, then the session and the reset together.
const tryPin = (db: Db, uid: string, judgeId: string, guess: string, count: number) =>
  setDoc(doc(db, `pinAttempts/${judgeId}`), { count, guess, uid, at: serverTimestamp() });
const openSession = (db: Db, uid: string, judgeId: string) => {
  const b = writeBatch(db);
  b.set(doc(db, `judgeSessions/${uid}`), { judgeId, roundId: ROUND, startedAt: serverTimestamp() });
  b.update(doc(db, `pinAttempts/${judgeId}`), { count: 0, guess: '' });
  return b.commit();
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
    const db = ctx.firestore();
    await setDoc(doc(db, COMP), {
      competition: { name: 'Practice competition' },
      liveRounds: { [ROUND]: true, [OTHER_ROUND]: true },
      pinRounds: { [ROUND]: true },
      rubricLimits: {
        [ROUND]: { ids: ['c1', '_2', '_3', '_4', '_5', '_6', '_7', '_8'], max: [10, 0, 0, 0, 0, 0, 0, 0] },
      },
    });
    await setDoc(doc(db, `rounds/${ROUND}/judges/judge-a`), { pin: PIN });
    await setDoc(doc(db, `rounds/${ROUND}/judges/judge-b`), { pin: PIN });
    await setDoc(doc(db, 'pinAttempts/judge-a'), { count: 0, guess: '', uid: LAPTOP_A, at: new Date() });
    // Judge A is signed in on two devices, Judge B on one.
    const session = (judgeId: string) => ({ judgeId, roundId: ROUND, startedAt: new Date() });
    await setDoc(doc(db, `judgeSessions/${LAPTOP_A}`), session('judge-a'));
    await setDoc(doc(db, `judgeSessions/${PHONE_A}`), session('judge-a'));
    await setDoc(doc(db, `judgeSessions/${PHONE_B}`), session('judge-b'));
  });
});

describe('Staff "Sign out everywhere"', () => {
  it("1. staff can list a round's sessions and remove every session of one judge", async () => {
    const all = await assertSucceeds(getDocs(query(collection(staffDb(), 'judgeSessions'), where('roundId', '==', ROUND))));
    expect(all.size).toBe(3);
    expect(await signOutEverywhere('judge-a')).toBe(2);
    expect((await sessionsOf(staffDb(), 'judge-a')).size).toBe(0);
    // Judge B is still signed in.
    expect((await sessionsOf(staffDb(), 'judge-b')).size).toBe(1);
  });

  it("2. a judge's device can't list sessions, or read or remove another device's, only its own", async () => {
    const phone = judgeDb(PHONE_A);
    await assertFails(getDocs(collection(phone, 'judgeSessions')));
    await assertFails(sessionsOf(phone, 'judge-a'));
    // Another judge's device, and the same judge's other device.
    await assertFails(getDoc(doc(phone, `judgeSessions/${PHONE_B}`)));
    await assertFails(deleteDoc(doc(phone, `judgeSessions/${PHONE_B}`)));
    await assertFails(getDoc(doc(phone, `judgeSessions/${LAPTOP_A}`)));
    await assertFails(deleteDoc(doc(phone, `judgeSessions/${LAPTOP_A}`)));
    await assertSucceeds(getDoc(doc(phone, `judgeSessions/${PHONE_A}`)));
    await assertSucceeds(deleteDoc(doc(phone, `judgeSessions/${PHONE_A}`)));
  });

  it("3. after staff remove a device's session its saves and score reads are refused; the judge's other device keeps working", async () => {
    await assertSucceeds(save(judgeDb(PHONE_A), score(PHONE_A)));
    // Staff remove only the phone's session (as if it alone were lost).
    await assertSucceeds(deleteDoc(doc(staffDb(), `judgeSessions/${PHONE_A}`)));
    await assertFails(save(judgeDb(PHONE_A), score(PHONE_A, { scores: { c1: 6 }, rawTotal: 6 })));
    await assertFails(getDoc(doc(judgeDb(PHONE_A), `${COMP}/submissions/${score(PHONE_A).id}`)));
    await assertSucceeds(save(judgeDb(LAPTOP_A), score(LAPTOP_A, { scores: { c1: 7 }, rawTotal: 7 })));
  });

  it('4. signing in again with the right PIN works, and a wrong PIN is still counted', async () => {
    await signOutEverywhere('judge-a');
    const phone = judgeDb(PHONE_A);
    await assertFails(save(phone, score(PHONE_A)));
    await assertSucceeds(tryPin(phone, PHONE_A, 'judge-a', '1234', 1));
    await assertFails(openSession(phone, PHONE_A, 'judge-a'));
    await assertSucceeds(tryPin(phone, PHONE_A, 'judge-a', PIN, 2));
    await assertSucceeds(openSession(phone, PHONE_A, 'judge-a'));
    await assertSucceeds(save(phone, score(PHONE_A)));
  });

  it("5. judges' devices still can't read PINs or try counts", async () => {
    const phone = judgeDb(PHONE_A);
    await assertFails(getDoc(doc(phone, `rounds/${ROUND}/judges/judge-a`)));
    await assertFails(getDoc(doc(phone, 'pinAttempts/judge-a')));
  });

  it("6. rounds that aren't PIN rounds: a device with no session saves as before", async () => {
    await signOutEverywhere('judge-a');
    const s = score(PHONE_A, { roundId: OTHER_ROUND });
    const { state: _s, ...plain } = s;
    await assertSucceeds(setDoc(doc(judgeDb(PHONE_A), `${COMP}/submissions/${s.id}`), plain));
  });
});
