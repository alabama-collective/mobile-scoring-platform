// EH Round 1 grace period (docs/eh-round1-data-design.md, "Database rules for
// scores"): the yellow staff button sets graceUntil for each judge who has not
// finished, on the round's own record (rounds/{roundId}.graceUntil.{judgeId}),
// beside closeAt, so the judge's phone can read it for the countdown. A judge with graceUntil can still save until that time; everyone
// else stays closed. Only staff turn grace on or off. Rounds that aren't PIN
// rounds keep today's rules. Runs against the practice database only
// (npm run test:rules). Practice data only: Judge A, Judge B, PIN 0000.
//
// The rules compare with the database's own clock, which a test cannot move,
// so times here are relative to now: the close time was an hour ago and grace
// runs to an hour from now. The real Jan 6, 11:59 PM CT value is checked in
// src/test/close-time.test.ts.
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { Timestamp, deleteField, doc, getDoc, setDoc, updateDoc } from 'firebase/firestore';
import { withVersion } from './versionedSave';

const COMP = 'competitions/main';
const PIN_ROUND = 'round-1';
const OTHER_ROUND = 'round-2';
const STAFF = { email: 'staff@example.com', firebase: { sign_in_provider: 'password' } };
const VIEWER = { email: 'viewer@example.com', firebase: { sign_in_provider: 'google.com' } };
const HOUR_MS = 60 * 60 * 1000;

const RUBRIC_COPY = {
  ids: ['c1', 'c2', '_unused3', '_unused4', '_unused5', '_unused6', '_unused7', '_unused8'],
  max: [10, 5, 0, 0, 0, 0, 0, 0],
};

let env: RulesTestEnvironment;
const judgeDb = (uid: string) =>
  env.authenticatedContext(uid, { firebase: { sign_in_provider: 'anonymous' } }).firestore();
const staffDb = () => env.authenticatedContext('staff-uid', STAFF).firestore();
const viewerDb = () => env.authenticatedContext('viewer-uid', VIEWER).firestore();
type Db = ReturnType<typeof judgeDb>;

const score = (over: Record<string, unknown> = {}) => {
  const s = {
    judgeId: 'judge-a',
    judgeName: 'Judge A',
    teamId: 'team-example-1',
    roundId: PIN_ROUND,
    scores: { c1: 8, c2: 5 },
    rawTotal: 13,
    submittedAt: '2027-01-06T15:00:00.000Z',
    uid: 'phone-a',
    state: 'submitted',
    ...over,
  } as Record<string, unknown>;
  s.id = `${s.roundId}__${s.teamId}__${s.judgeId}`;
  return s;
};
const judgeB = (over: Record<string, unknown> = {}) =>
  score({ judgeId: 'judge-b', judgeName: 'Judge B', uid: 'phone-b', ...over });
// Setup only: each save carries the version fields the app adds (versionedSave.ts).
const save = async (db: Db, s: Record<string, unknown>) => {
  const path = `${COMP}/submissions/${s.id}`;
  return setDoc(doc(db, path), await withVersion(env, path, s));
};
const phoneA = () => judgeDb('phone-a');
const phoneB = () => judgeDb('phone-b');
const judgeRecord = (db: Db, judgeId: string) => doc(db, `rounds/${PIN_ROUND}/judges/${judgeId}`);
const roundRecord = (db: Db) => doc(db, `rounds/${PIN_ROUND}`);

// Set up with the rules off: the close time an hour ago, and Judge A given
// grace (unless the test says otherwise). Judge B has none.
const seed = (setup: { closeAtMs?: number; graceAMs?: number | null; live?: boolean } = {}) =>
  env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, COMP), {
      competition: { name: 'Practice competition' },
      liveRounds: { [PIN_ROUND]: setup.live ?? true, [OTHER_ROUND]: true },
      pinRounds: { [PIN_ROUND]: true },
      rubricLimits: { [PIN_ROUND]: RUBRIC_COPY },
    });
    const graceA = setup.graceAMs === undefined ? Date.now() + HOUR_MS : setup.graceAMs;
    await setDoc(doc(db, `rounds/${PIN_ROUND}`), {
      closeAt: Timestamp.fromMillis(setup.closeAtMs ?? Date.now() - HOUR_MS),
      ...(graceA === null ? {} : { graceUntil: { 'judge-a': Timestamp.fromMillis(graceA) } }),
    });
    await setDoc(doc(db, `rounds/${PIN_ROUND}/judges/judge-a`), { pin: '0000', name: 'Judge A' });
    await setDoc(doc(db, `rounds/${PIN_ROUND}/judges/judge-b`), { pin: '0000', name: 'Judge B' });
    const session = (judgeId: string) => ({ judgeId, roundId: PIN_ROUND, startedAt: new Date() });
    await setDoc(doc(db, 'judgeSessions/phone-a'), session('judge-a'));
    await setDoc(doc(db, 'judgeSessions/phone-b'), session('judge-b'));
  });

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
  await seed();
});

describe('Grace period: after the close time', () => {
  it('1. a judge with grace can still save until the grace time', async () => {
    await assertSucceeds(save(phoneA(), score({ state: 'draft', scores: { c1: 8 }, rawTotal: 8 })));
    await assertSucceeds(save(phoneA(), score()));
  });

  it('2. a judge without grace is refused', async () => {
    await assertSucceeds(save(phoneA(), score()));
    await assertFails(save(phoneB(), judgeB()));
    await assertFails(save(phoneB(), judgeB({ state: 'draft', scores: { c1: 8 }, rawTotal: 8 })));
  });

  it('3. after the grace time, everyone is refused', async () => {
    await env.clearFirestore();
    await seed({ graceAMs: Date.now() - 60 * 1000 });
    await assertFails(save(phoneA(), score()));
    await assertFails(save(phoneB(), judgeB()));
  });

  it('grace still checks points and totals', async () => {
    await assertSucceeds(save(phoneA(), score()));
    await assertFails(save(phoneA(), score({ scores: { c1: 11, c2: 5 }, rawTotal: 16 })));
    await assertFails(save(phoneA(), score({ rawTotal: 14 })));
  });

  it('grace never helps a round staff have closed', async () => {
    await env.clearFirestore();
    await seed({ live: false });
    await assertFails(save(phoneA(), score()));
  });

  it('before the close time, a judge without grace is accepted, as today', async () => {
    await env.clearFirestore();
    await seed({ closeAtMs: Date.now() + HOUR_MS, graceAMs: null });
    await assertSucceeds(save(phoneB(), judgeB()));
  });
});

describe('Only staff turn grace on or off', () => {
  it('4. staff set and remove graceUntil; judges and floor support cannot', async () => {
    const until = Timestamp.fromMillis(Date.now() + HOUR_MS);
    // Staff: on for Judge B, then off for Judge A.
    await assertSucceeds(updateDoc(roundRecord(staffDb()), { 'graceUntil.judge-b': until }));
    await assertSucceeds(updateDoc(roundRecord(staffDb()), { 'graceUntil.judge-a': deleteField() }));
    // A judge's phone: not for herself, not for another judge, no removing.
    await assertFails(updateDoc(roundRecord(phoneB()), { 'graceUntil.judge-b': until }));
    await assertFails(updateDoc(roundRecord(phoneA()), { 'graceUntil.judge-b': until }));
    await assertFails(updateDoc(roundRecord(phoneA()), { 'graceUntil.judge-a': deleteField() }));
    // Floor support.
    await assertFails(updateDoc(roundRecord(viewerDb()), { 'graceUntil.judge-b': until }));
  });

  it("a judge's phone can read its close time and grace (for the countdown), but never a PIN", async () => {
    const snap = await assertSucceeds(getDoc(roundRecord(phoneA())));
    expect(snap.data()?.graceUntil?.['judge-a']).toBeInstanceOf(Timestamp);
    await assertFails(getDoc(judgeRecord(phoneA(), 'judge-a')));
  });

  it('a grace entry that is not a time never lets a judge save', async () => {
    await assertSucceeds(updateDoc(roundRecord(staffDb()), { 'graceUntil.judge-b': '2027-01-07T05:59:00Z' }));
    await assertFails(save(phoneB(), judgeB()));
  });

  it('a judge record holds only its PIN and name; grace is not kept there', async () => {
    await assertFails(setDoc(judgeRecord(staffDb(), 'judge-b'), { graceUntil: Timestamp.fromMillis(Date.now() + HOUR_MS) }, { merge: true }));
    await assertFails(setDoc(judgeRecord(staffDb(), 'judge-b'), { score: 10 }, { merge: true }));
    await assertSucceeds(setDoc(judgeRecord(staffDb(), 'judge-b'), { pin: '1234', name: 'Judge B', updatedAt: new Date() }));
  });
});

describe("Rounds that aren't PIN rounds keep today's rules", () => {
  it('a round-2 save is accepted, as today', async () => {
    const s = score({ roundId: OTHER_ROUND, judgeId: 'finale-judge', judgeName: 'Finale Judge', uid: 'phone-x' });
    delete s.state;
    await assertSucceeds(save(judgeDb('phone-x'), s));
  });
});
