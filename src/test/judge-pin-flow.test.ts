import { describe, it, expect, vi } from 'vitest';
import { runPinSignIn } from '../services/judgePins';

// EH Round 1 PIN sign-in (docs/eh-round1-data-design.md, "Wrong PIN and the
// 5-try lock"): when the screen may say a name is locked. The database calls
// are stand-ins here; rules-tests/judge-pin.rules.test.ts checks the real rules.

const refused = () => Object.assign(new Error('refused'), { code: 'permission-denied' });
const offline = () => Object.assign(new Error('offline'), { code: 'unavailable' });

// The database accepts only `next` as the try count; anything else is refused.
// next = 6 means the name is already locked: every count is refused.
const database = (next: number, pinMatches: boolean) => {
  const saveTry = vi.fn(async (n: number) => {
    if (n !== next) throw refused();
  });
  const openSession = vi.fn(async () => {
    if (!pinMatches) throw refused();
  });
  return { saveTry, openSession };
};

describe('runPinSignIn: when the screen says "locked"', () => {
  it('1. on a judge’s device, all 5 counts refused → locked', async () => {
    const db = database(6, true);
    expect(await runPinSignIn({ isJudgeDevice: true, ...db })).toBe('locked');
    expect(db.saveTry.mock.calls.map((c) => c[0])).toEqual([1, 2, 3, 4, 5]);
    expect(db.openSession).not.toHaveBeenCalled();
  });

  it('2. counts 1 and 2 refused, 3 saved, the session opens → ok, after exactly 3 tries', async () => {
    const db = database(3, true);
    expect(await runPinSignIn({ isJudgeDevice: true, ...db })).toBe('ok');
    expect(db.saveTry).toHaveBeenCalledTimes(3);
    expect(db.openSession).toHaveBeenCalledTimes(1);
  });

  it('3. the 5th wrong try (saved as count 5, session refused) → locked', async () => {
    expect(await runPinSignIn({ isJudgeDevice: true, ...database(5, false) })).toBe('locked');
  });

  it('4. a wrong PIN before the 5th try (saved as count 2, session refused) → wrong, not locked', async () => {
    expect(await runPinSignIn({ isJudgeDevice: true, ...database(2, false) })).toBe('wrong');
    expect(await runPinSignIn({ isJudgeDevice: true, ...database(4, false) })).toBe('wrong');
  });

  it('5. a browser signed in as staff → not-judge-device, and no try is sent', async () => {
    const db = database(1, true);
    expect(await runPinSignIn({ isJudgeDevice: false, ...db })).toBe('not-judge-device');
    expect(db.saveTry).not.toHaveBeenCalled();
    expect(db.openSession).not.toHaveBeenCalled();
  });

  it('6. no connection → offline, never locked', async () => {
    const onError = vi.fn();
    const saveTry = vi.fn(async () => {
      throw offline();
    });
    expect(await runPinSignIn({ isJudgeDevice: true, saveTry, openSession: vi.fn(), onError })).toBe('offline');
    expect(saveTry).toHaveBeenCalledTimes(1);
    const openSession = vi.fn(async () => {
      throw offline();
    });
    expect(await runPinSignIn({ isJudgeDevice: true, saveTry: vi.fn(async () => {}), openSession, onError })).toBe('offline');
    expect(onError).not.toHaveBeenCalled();
  });

  it('any other failure → error, never locked', async () => {
    const onError = vi.fn();
    const saveTry = vi.fn(async () => {
      throw Object.assign(new Error('boom'), { code: 'internal' });
    });
    expect(await runPinSignIn({ isJudgeDevice: true, saveTry, openSession: vi.fn(), onError })).toBe('error');
    expect(onError).toHaveBeenCalledTimes(1);
  });
});
