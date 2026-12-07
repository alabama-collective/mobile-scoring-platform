// EH Pitch Finale: Rounds 2 and 3 as PIN rounds, with today's firestore.rules
// (no change). Staff mark the round in pinRounds and give each panel judge a
// PIN under rounds/{round}/judges; the same rules as Round 1 then apply: only
// a phone signed in with that judge's PIN, for that round, can save, and the
// tap-your-name sign-in (a phone with no PIN session) can't. Runs against the
// test database only (npm run test:rules). Practice data only: made-up Judge
// C, D and E, PIN 0000.
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, doc, getDocs, serverTimestamp, setDoc, writeBatch } from 'firebase/firestore';
import { withVersion } from './versionedSave';
import { EH_ROUND1_RUBRIC } from '../src/services/ehUpload';
import { rubricLimitsFor } from '../src/services/judgeScores';
import type { Round } from '../src/types';

const COMP = 'competitions/main';
const R2 = 'round-2';
const R3 = 'round-3';
const LIMITS = rubricLimitsFor({ rubric: EH_ROUND1_RUBRIC } as Round)!;

let env: RulesTestEnvironment;
const judgeDb = (uid: string) => env.authenticatedContext(uid, { firebase: { sign_in_provider: 'anonymous' } }).firestore();
type Db = ReturnType<typeof judgeDb>;

const tryPin = (db: Db, judgeId: string, guess: string, uid: string) =>
  setDoc(doc(db, `pinAttempts/${judgeId}`), { count: 1, guess, uid, at: serverTimestamp() });
const signIn = (db: Db, uid: string, judgeId: string, roundId: string) => {
  const b = writeBatch(db);
  b.set(doc(db, `judgeSessions/${uid}`), { judgeId, roundId, startedAt: serverTimestamp() });
  b.update(doc(db, `pinAttempts/${judgeId}`), { count: 0, guess: '' });
  return b.commit();
};

// A full 100-point EH score (every category 10, or its maximum if lower).
const score = (judgeId: string, roundId: string, uid: string) => {
  const scores = Object.fromEntries(LIMITS.ids.filter((_, i) => LIMITS.max[i] > 0).map((id, i) => [id, Math.min(10, LIMITS.max[i])]));
  return {
    id: `${roundId}__team-example-1__${judgeId}`,
    judgeId,
    judgeName: judgeId,
    teamId: 'team-example-1',
    roundId,
    scores,
    rawTotal: Object.values(scores).reduce((a, b) => a + b, 0),
    submittedAt: '2027-01-27T15:00:00.000Z',
    uid,
    state: 'submitted',
  };
};
const save = async (db: Db, s: Record<string, unknown>) => {
  const path = `${COMP}/submissions/${s.id}`;
  return setDoc(doc(db, path), await withVersion(env, path, s));
};
// As the judge's phone does: the score and its status mark in one write.
const saveWithStatus = async (db: Db, s: Record<string, unknown>) => {
  const path = `${COMP}/submissions/${s.id}`;
  const b = writeBatch(db);
  b.set(doc(db, path), await withVersion(env, path, s));
  b.set(doc(db, `${COMP}/rounds/${s.roundId}/status/${s.id}`), { roundId: s.roundId, teamId: s.teamId, judgeId: s.judgeId, uid: s.uid });
  return b.commit();
};
const staffDb = () =>
  env.authenticatedContext('staff-uid', { email: 'staff@example.com', firebase: { sign_in_provider: 'password' } }).firestore();
const viewerDb = (email: string) =>
  env.authenticatedContext(`g-${email}`, { email, email_verified: true, firebase: { sign_in_provider: 'google.com' } }).firestore();

const seed = (live: string[]) =>
  env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, COMP), {
      competition: { name: 'Practice competition' },
      liveRounds: Object.fromEntries(['round-1', R2, R3].map((r) => [r, live.includes(r)])),
      pinRounds: { 'round-1': true, [R2]: true, [R3]: true },
      roundTypes: { 'round-1': 'booth', [R2]: 'finale', [R3]: 'finale' },
      rubricLimits: { [R2]: LIMITS, [R3]: LIMITS },
    });
    // Round 2's panel: Judge C and Judge D. Round 3's: Judge D and Judge E.
    // No close time for the finale rounds.
    for (const [r, j] of [[R2, 'judge-c'], [R2, 'judge-d'], [R3, 'judge-d'], [R3, 'judge-e']]) {
      await setDoc(doc(db, `rounds/${r}/judges/${j}`), { pin: '0000', name: j });
    }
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
});

describe('EH finale rounds as PIN rounds (rules unchanged)', () => {
  it("a panel judge signs in to Round 2 with their PIN and saves, with no close time set", async () => {
    await seed([R2]);
    const db = judgeDb('phone-c');
    await assertSucceeds(tryPin(db, 'judge-c', '0000', 'phone-c'));
    await assertSucceeds(signIn(db, 'phone-c', 'judge-c', R2));
    await assertSucceeds(save(db, score('judge-c', R2, 'phone-c')));
  });

  it('a wrong PIN does not sign in', async () => {
    await seed([R2]);
    const db = judgeDb('phone-c');
    await assertSucceeds(tryPin(db, 'judge-c', '1234', 'phone-c'));
    await assertFails(signIn(db, 'phone-c', 'judge-c', R2));
  });

  it("a judge not on Round 2's list (Judge E, Round 3 only) can't sign in to Round 2", async () => {
    await seed([R2]);
    const db = judgeDb('phone-e');
    await assertSucceeds(tryPin(db, 'judge-e', '0000', 'phone-e'));
    await assertFails(signIn(db, 'phone-e', 'judge-e', R2));
  });

  it('the table QR code: a phone with no PIN sign-in cannot save a score, as any judge', async () => {
    await seed([R2]);
    const db = judgeDb('phone-x');
    await assertFails(save(db, score('judge-c', R2, 'phone-x')));
    await assertFails(save(db, score('judge-d', R2, 'phone-x')));
  });

  it("a signed-in phone can't save as another judge", async () => {
    await seed([R2]);
    const db = judgeDb('phone-c');
    await tryPin(db, 'judge-c', '0000', 'phone-c');
    await signIn(db, 'phone-c', 'judge-c', R2);
    await assertFails(save(db, score('judge-d', R2, 'phone-c')));
  });

  it("a Round 2 sign-in can't save Round 3 scores; Judge D signs in again for Round 3", async () => {
    await seed([R3]);
    const db = judgeDb('phone-d');
    await tryPin(db, 'judge-d', '0000', 'phone-d');
    await assertSucceeds(signIn(db, 'phone-d', 'judge-d', R2));
    await assertFails(save(db, score('judge-d', R3, 'phone-d')));
  });

  // Floor support status page: the "score is in" mark saves with the score.
  it('a PIN-signed-in Round 3 judge saves the score and its status mark together; staff see the mark', async () => {
    await seed([R3]);
    const db = judgeDb('phone-e');
    await tryPin(db, 'judge-e', '0000', 'phone-e');
    await signIn(db, 'phone-e', 'judge-e', R3);
    await assertSucceeds(saveWithStatus(db, score('judge-e', R3, 'phone-e')));
    await assertSucceeds(getDocs(collection(staffDb(), `${COMP}/rounds/${R3}/status`)));
  });

  it('a phone with no PIN sign-in cannot save a status mark either', async () => {
    await seed([R3]);
    await assertFails(saveWithStatus(judgeDb('phone-x'), score('judge-e', R3, 'phone-x')));
  });

  it('a "Round 1 and finale" helper reads Round 2 and Round 3 marks; a "Round 1 only" helper reads neither', async () => {
    await seed([R2]);
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, `${COMP}/viewers/finale.helper@example.com`), { scope: 'all' });
      await setDoc(doc(db, `${COMP}/viewers/round1.helper@example.com`), { scope: 'round1' });
    });
    const all = viewerDb('finale.helper@example.com');
    const r1Only = viewerDb('round1.helper@example.com');
    for (const r of [R2, R3]) {
      await assertSucceeds(getDocs(collection(all, `${COMP}/rounds/${r}/status`)));
      await assertFails(getDocs(collection(r1Only, `${COMP}/rounds/${r}/status`)));
    }
    await assertSucceeds(getDocs(collection(r1Only, `${COMP}/rounds/round-1/status`)));
    // Never the scores.
    await assertFails(getDocs(collection(all, `${COMP}/submissions`)));
  });

  it('a closed round takes no scores, even from a signed-in panel judge', async () => {
    await seed([]);
    const db = judgeDb('phone-c');
    await tryPin(db, 'judge-c', '0000', 'phone-c');
    await signIn(db, 'phone-c', 'judge-c', R2);
    await assertFails(save(db, score('judge-c', R2, 'phone-c')));
  });
});
