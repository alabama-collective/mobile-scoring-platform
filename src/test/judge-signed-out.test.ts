import { describe, it, expect, beforeEach } from 'vitest';
import { devicesByJudge, dropAfterStaffSignOut } from '../services/judgeScores';
import { clearAfterStaffSignOut, removedByStaff } from '../services/staffSignOut';
import { CONFLICTS_KEY, writeConflicts } from '../services/scoreConflicts';
import { storageService } from '../services/storageService';
import type { JudgeScoreSubmission } from '../types';

// Staff "Sign out everywhere" (PIN rounds), the plain parts: the admin page's
// device count, and which saves a signed-out device drops. Practice data only.

describe('devicesByJudge', () => {
  it('counts the devices each judge is signed in on', () => {
    expect(devicesByJudge(['judge-a', 'judge-b', 'judge-a'])).toEqual({ 'judge-a': 2, 'judge-b': 1 });
    expect(devicesByJudge([])).toEqual({});
  });
});

describe('dropAfterStaffSignOut', () => {
  const pinRounds = { 'round-1': true };
  it('a device staff signed out drops its PIN-round save (typing left on the screen)', () => {
    expect(dropAfterStaffSignOut({ signedOutByStaff: true, isStaff: false, pinRounds }, { roundId: 'round-1' })).toBe(true);
  });
  it('a device that signed itself out, or is still signed in, saves as normal', () => {
    expect(dropAfterStaffSignOut({ signedOutByStaff: false, isStaff: false, pinRounds }, { roundId: 'round-1' })).toBe(false);
  });
  it("rounds that aren't PIN rounds, and staff, are unaffected", () => {
    expect(dropAfterStaffSignOut({ signedOutByStaff: true, isStaff: false, pinRounds }, { roundId: 'round-2' })).toBe(false);
    expect(dropAfterStaffSignOut({ signedOutByStaff: true, isStaff: true, pinRounds }, { roundId: 'round-1' })).toBe(false);
  });
});

describe('removedByStaff', () => {
  const base = { hadSession: true, hasSession: false, selfSignOut: false, pendingWrite: false };
  it('a session that disappears without the device signing out was removed by staff', () => {
    expect(removedByStaff(base)).toBe(true);
  });
  it('not when the device signed itself out, or is still signed in, or never was', () => {
    expect(removedByStaff({ ...base, selfSignOut: true })).toBe(false);
    expect(removedByStaff({ ...base, pendingWrite: true })).toBe(false);
    expect(removedByStaff({ ...base, hasSession: true })).toBe(false);
    expect(removedByStaff({ ...base, hadSession: false })).toBe(false);
  });
});

describe('clearAfterStaffSignOut', () => {
  beforeEach(() => {
    localStorage.clear();
    storageService.resetToDefaults();
  });
  const sub = (roundId: string): JudgeScoreSubmission => ({
    id: `${roundId}__team-example__judge-a`,
    judgeId: 'judge-a',
    judgeName: 'Judge A',
    teamId: 'team-example',
    roundId,
    scores: { c1: 5 },
    rawTotal: 5,
    submittedAt: '2026-12-18T15:00:00.000Z',
  });

  it("removes the judge's PIN-round scores and kept typing from the device; other rounds stay", () => {
    storageService.applyRemoteSubmissions([sub('round-1'), sub('round-2')]);
    writeConflicts({ [sub('round-1').id]: { mine: sub('round-1'), newer: null } });
    clearAfterStaffSignOut({ 'round-1': true });
    expect(storageService.getAllSubmissions().map((s) => s.roundId)).toEqual(['round-2']);
    expect(localStorage.getItem(CONFLICTS_KEY)).toBeNull();
  });
});
