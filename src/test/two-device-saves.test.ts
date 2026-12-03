import { describe, it, expect, beforeEach } from 'vitest';
import { nextVersion, refusalKind } from '../services/judgeScores';
import { storageService } from '../services/storageService';
import type { Competition, JudgeScoreSubmission, Round } from '../types';
import { CONFLICTS_KEY, readConflicts, withConflict, withoutConflict, writeConflicts } from '../services/scoreConflicts';

// Two devices, one judge (PIN rounds): every save names the saved version it
// started from, so the database can refuse a save from an out-of-date version.
// Practice data only: the made-up judges and teams in the seed data.

describe('nextVersion', () => {
  it('a first save is version 1, started from nothing', () => {
    const v = nextVersion(null);
    expect(v).toMatchObject({ version: 1, basedOn: '' });
    expect(v.saveId).not.toBe('');
  });

  it('a save after version 3 is version 4, started from its saveId', () => {
    expect(nextVersion({ saveId: 'abc', version: 3 })).toMatchObject({ version: 4, basedOn: 'abc' });
  });

  it('an older score with no version counts as nothing saved', () => {
    expect(nextVersion({})).toMatchObject({ version: 1, basedOn: '' });
  });

  it('every save gets a new saveId', () => {
    expect(nextVersion(null).saveId).not.toBe(nextVersion(null).saveId);
  });
});

describe('refusalKind', () => {
  it('the database holds a different version: conflict', () => {
    expect(refusalKind({ saveId: 'L2' }, { basedOn: 'L1' })).toBe('conflict');
    expect(refusalKind({ saveId: 'L1' }, { basedOn: '' })).toBe('conflict');
  });

  it('the score was deleted after this save started from it: conflict', () => {
    expect(refusalKind(null, { basedOn: 'L1' })).toBe('conflict');
  });

  it('the database holds the version this save started from: refused for another reason (for example after the close time)', () => {
    expect(refusalKind({ saveId: 'L1' }, { basedOn: 'L1' })).toBe('failed');
    expect(refusalKind(null, { basedOn: '' })).toBe('failed');
    expect(refusalKind({}, { basedOn: '' })).toBe('failed');
  });

  it('a save with no version (rounds that are not PIN rounds) is never a conflict', () => {
    expect(refusalKind({ saveId: 'L2' }, {})).toBe('failed');
  });
});

describe('submitJudgeScore', () => {
  let round: Round;
  beforeEach(() => {
    localStorage.clear();
    storageService.resetToDefaults();
    const c: Competition = storageService.getCompetition();
    round = c.rounds.find((r) => r.roundType === 'booth')!;
  });
  const payload = (over: Record<string, unknown> = {}) => ({
    judgeId: 'judge-1',
    judgeName: 'Jordan Lake',
    teamId: 'team-example',
    roundId: round.id,
    scores: { [round.rubric.criteria[0].id]: 5 },
    feedbackWorkedWell: '',
    feedbackCouldImprove: '',
    ...over,
  });

  it('a PIN-round save starts from the version on the form, not a newer local copy', () => {
    const first = storageService.submitJudgeScore(payload({ state: 'draft' }), { base: null });
    expect(first).toMatchObject({ version: 1, basedOn: '' });
    // The other device's newer save arrives in this device's local copy.
    storageService.applyRemoteSubmissions([{ ...first, version: 2, saveId: 'other-2', basedOn: first.saveId }]);
    // The form still shows the first version.
    const mine = storageService.submitJudgeScore(payload({ state: 'draft' }), { base: { saveId: first.saveId, version: 1 } });
    expect(mine).toMatchObject({ version: 2, basedOn: first.saveId });
  });

  it('a later save to a versioned score (a staff correction) is a new version', () => {
    const first = storageService.submitJudgeScore(payload({ state: 'submitted' }), { base: null });
    const corrected = storageService.submitJudgeScore(payload({ scores: { [round.rubric.criteria[0].id]: 2 } }));
    expect(corrected).toMatchObject({ version: 2, basedOn: first.saveId });
    expect(corrected.saveId).not.toBe(first.saveId);
    const again = storageService.updateJudgeScore(corrected.id, { scores: { [round.rubric.criteria[0].id]: 3 } })!;
    expect(again).toMatchObject({ version: 3, basedOn: corrected.saveId });
  });

  it("rounds that aren't PIN rounds save exactly as before, with no version", () => {
    const s = storageService.submitJudgeScore(payload());
    const again = storageService.submitJudgeScore(payload({ scores: { [round.rubric.criteria[0].id]: 6 } }));
    for (const x of [s, again]) {
      expect(x).not.toHaveProperty('version');
      expect(x).not.toHaveProperty('saveId');
      expect(x).not.toHaveProperty('basedOn');
    }
  });
});

describe('Typing kept from a refused save (this device only)', () => {
  const sub = (version: number, v: number): JudgeScoreSubmission => ({
    id: 'round-1__team-example__judge-1',
    judgeId: 'judge-1',
    judgeName: 'Jordan Lake',
    teamId: 'team-example',
    roundId: 'round-1',
    scores: { c1: v },
    rawTotal: v,
    submittedAt: '2026-12-18T15:00:00.000Z',
    state: 'draft',
    version,
    saveId: `phone-${version}`,
    basedOn: version > 1 ? `phone-${version - 1}` : '',
  });
  const newer = { ...sub(2, 9), saveId: 'laptop-2', state: 'submitted' as const };
  beforeEach(() => localStorage.clear());

  it('survives a page refresh', () => {
    writeConflicts(withConflict({}, sub(2, 6), newer));
    expect(readConflicts()[sub(2, 6).id].mine.scores).toEqual({ c1: 6 });
  });

  it('an offline chain refused save by save keeps the latest typing, in any order', () => {
    let c = withConflict({}, sub(3, 7), newer);
    c = withConflict(c, sub(2, 6), newer);
    expect(c[sub(2, 6).id].mine.version).toBe(3);
  });

  it('closing the box, or signing out, removes it', () => {
    writeConflicts(withConflict({}, sub(2, 6), newer));
    writeConflicts(withoutConflict(readConflicts(), sub(2, 6).id));
    expect(localStorage.getItem(CONFLICTS_KEY)).toBeNull();
    writeConflicts(withConflict({}, sub(2, 6), newer));
    writeConflicts({}); // what sign out does
    expect(readConflicts()).toEqual({});
  });
});
