// Two devices, one judge (PIN rounds): every save names the saved version it
// started from (basedOn = that version's saveId, '' for none), and the
// database refuses a save from an out-of-date version. Covers the three cases
// found on Dec 2: both devices typing, one submitting while the other has a
// draft, and one going offline then reconnecting. Rounds that aren't PIN
// rounds, and old scores with no version, keep working. Practice database
// only (npm run test:rules). Practice data only: Judge A, PIN 0000.
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc } from 'firebase/firestore';

const COMP = 'competitions/main';
const PIN_ROUND = 'round-1';
const OTHER_ROUND = 'round-2';
const STAFF = { email: 'staff@example.com', firebase: { sign_in_provider: 'password' } };
const LAPTOP = 'laptop-a'; // Judge A's laptop
const PHONE = 'phone-a'; // Judge A's phone

let env: RulesTestEnvironment;
const judgeDb = (uid: string) =>
  env.authenticatedContext(uid, { firebase: { sign_in_provider: 'anonymous' } }).firestore();
const staffDb = () => env.authenticatedContext('staff-uid', STAFF).firestore();
type Db = ReturnType<typeof judgeDb>;

const score = (over: Record<string, unknown> = {}) => {
  const s = {
    judgeId: 'judge-a',
    judgeName: 'Judge A',
    teamId: 'team-example-1',
    roundId: PIN_ROUND,
    scores: { c1: 5, c2: 5 },
    rawTotal: 10,
    submittedAt: '2026-12-18T15:00:00.000Z',
    state: 'draft',
    ...over,
  } as Record<string, unknown>;
  s.id = `${s.roundId}__${s.teamId}__${s.judgeId}`;
  return s;
};
const path = (s: Record<string, unknown>) => `${COMP}/submissions/${s.id}`;
// A device saves, saying which version it started from.
const save = (db: Db, uid: string, s: Record<string, unknown>, v: { version: number; saveId: string; basedOn: string }) =>
  setDoc(doc(db, path(s)), { ...s, uid, ...v });
const stored = async (s: Record<string, unknown>) => {
  let data: Record<string, unknown> | undefined;
  await env.withSecurityRulesDisabled(async (ctx) => {
    data = (await getDoc(doc(ctx.firestore(), path(s)))).data();
  });
  return data!;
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
      liveRounds: { [PIN_ROUND]: true, [OTHER_ROUND]: true },
      pinRounds: { [PIN_ROUND]: true },
      rubricLimits: {
        [PIN_ROUND]: {
          ids: ['c1', 'c2', '_unused3', '_unused4', '_unused5', '_unused6', '_unused7', '_unused8'],
          max: [10, 10, 0, 0, 0, 0, 0, 0],
        },
      },
    });
    await setDoc(doc(db, `rounds/${PIN_ROUND}/judges/judge-a`), { pin: '0000' });
    // Judge A is signed in on both devices.
    const session = { judgeId: 'judge-a', roundId: PIN_ROUND, startedAt: new Date() };
    await setDoc(doc(db, `judgeSessions/${LAPTOP}`), session);
    await setDoc(doc(db, `judgeSessions/${PHONE}`), session);
  });
});

describe('Two devices, one judge, the same team (PIN round)', () => {
  it('1. both typing: the save from the out-of-date version is refused, and works once based on the newer one', async () => {
    await assertSucceeds(save(judgeDb(LAPTOP), LAPTOP, score({ scores: { c1: 8, c2: 5 }, rawTotal: 13 }), { version: 1, saveId: 'L1', basedOn: '' }));
    // The phone also started from "nothing saved yet".
    await assertFails(save(judgeDb(PHONE), PHONE, score({ scores: { c1: 5, c2: 6 }, rawTotal: 11 }), { version: 1, saveId: 'P1', basedOn: '' }));
    expect((await stored(score())).scores).toEqual({ c1: 8, c2: 5 });
    // After loading the laptop's save, the phone's re-applied change is accepted.
    await assertSucceeds(save(judgeDb(PHONE), PHONE, score({ scores: { c1: 8, c2: 6 }, rawTotal: 14 }), { version: 2, saveId: 'P2', basedOn: 'L1' }));
    expect(await stored(score())).toMatchObject({ scores: { c1: 8, c2: 6 }, version: 2, saveId: 'P2' });
  });

  it('2. one submits while the other has a draft: the draft is refused, and the score stays Submitted', async () => {
    await assertSucceeds(save(judgeDb(LAPTOP), LAPTOP, score(), { version: 1, saveId: 'L1', basedOn: '' }));
    await assertSucceeds(
      save(judgeDb(LAPTOP), LAPTOP, score({ state: 'submitted', scores: { c1: 9, c2: 8 }, rawTotal: 17 }), { version: 2, saveId: 'L2', basedOn: 'L1' })
    );
    // The phone's draft started from version 1.
    await assertFails(save(judgeDb(PHONE), PHONE, score({ state: 'draft', scores: { c1: 5, c2: 6 }, rawTotal: 11 }), { version: 2, saveId: 'P2', basedOn: 'L1' }));
    expect(await stored(score())).toMatchObject({ state: 'submitted', scores: { c1: 9, c2: 8 }, saveId: 'L2' });
  });

  it('3. offline then reconnecting: every save queued from the old version is refused', async () => {
    await assertSucceeds(save(judgeDb(LAPTOP), LAPTOP, score(), { version: 1, saveId: 'L1', basedOn: '' }));
    // The phone goes offline holding version 1 and queues two saves; the laptop saves meanwhile.
    await assertSucceeds(
      save(judgeDb(LAPTOP), LAPTOP, score({ state: 'submitted', scores: { c1: 9, c2: 8 }, rawTotal: 17 }), { version: 2, saveId: 'L2', basedOn: 'L1' })
    );
    // On reconnecting, the queued saves arrive in order.
    await assertFails(save(judgeDb(PHONE), PHONE, score({ scores: { c1: 6, c2: 5 }, rawTotal: 11 }), { version: 2, saveId: 'P2', basedOn: 'L1' }));
    // The second is based on the first (refused), and has the number the
    // database would accept next: still refused.
    await assertFails(save(judgeDb(PHONE), PHONE, score({ scores: { c1: 7, c2: 5 }, rawTotal: 12 }), { version: 3, saveId: 'P3', basedOn: 'P2' }));
    expect(await stored(score())).toMatchObject({ state: 'submitted', saveId: 'L2', version: 2 });
  });

  it('4. an old score with no version: the first versioned save is accepted, a second from the same old version is refused', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), path(score())), { ...score(), uid: LAPTOP });
    });
    await assertSucceeds(save(judgeDb(PHONE), PHONE, score({ scores: { c1: 6, c2: 5 }, rawTotal: 11 }), { version: 1, saveId: 'P1', basedOn: '' }));
    await assertFails(save(judgeDb(LAPTOP), LAPTOP, score({ scores: { c1: 7, c2: 5 }, rawTotal: 12 }), { version: 1, saveId: 'L1', basedOn: '' }));
  });

  it('5. a missing, skipped or reused version is refused', async () => {
    await assertFails(setDoc(doc(judgeDb(LAPTOP), path(score())), { ...score(), uid: LAPTOP }));
    await assertFails(save(judgeDb(LAPTOP), LAPTOP, score(), { version: 2, saveId: 'L1', basedOn: '' }));
    await assertFails(save(judgeDb(LAPTOP), LAPTOP, score(), { version: 1, saveId: '', basedOn: '' }));
    await assertSucceeds(save(judgeDb(LAPTOP), LAPTOP, score(), { version: 1, saveId: 'L1', basedOn: '' }));
    await assertFails(save(judgeDb(LAPTOP), LAPTOP, score(), { version: 3, saveId: 'L3', basedOn: 'L1' }));
    await assertFails(save(judgeDb(LAPTOP), LAPTOP, score(), { version: 2, saveId: 'L1', basedOn: 'L1' }));
  });

  it("6. staff can still correct a score, and a judge's save from before the correction is refused", async () => {
    await assertSucceeds(save(judgeDb(LAPTOP), LAPTOP, score(), { version: 1, saveId: 'L1', basedOn: '' }));
    await assertSucceeds(save(staffDb(), LAPTOP, score({ scores: { c1: 4, c2: 4 }, rawTotal: 8 }), { version: 2, saveId: 'S2', basedOn: 'L1' }));
    await assertFails(save(judgeDb(PHONE), PHONE, score({ scores: { c1: 9, c2: 9 }, rawTotal: 18 }), { version: 2, saveId: 'P2', basedOn: 'L1' }));
    expect((await stored(score())).scores).toEqual({ c1: 4, c2: 4 });
  });
});

describe("Rounds that aren't PIN rounds keep today's rules", () => {
  it('saves with no version fields, or out-of-date ones, are accepted as before', async () => {
    const other = (over: Record<string, unknown> = {}) => score({ roundId: OTHER_ROUND, state: undefined, ...over });
    const plain = (s: Record<string, unknown>) => {
      const { state: _s, ...rest } = s;
      return rest;
    };
    await assertSucceeds(setDoc(doc(judgeDb(PHONE), path(other())), { ...plain(other()), uid: PHONE }));
    await assertSucceeds(setDoc(doc(judgeDb(PHONE), path(other())), { ...plain(other({ rawTotal: 9 })), uid: PHONE }));
    await assertSucceeds(save(judgeDb(PHONE), PHONE, plain(other()), { version: 1, saveId: 'X1', basedOn: '' }));
    await assertSucceeds(save(judgeDb(PHONE), PHONE, plain(other()), { version: 1, saveId: 'X2', basedOn: '' }));
  });
});
