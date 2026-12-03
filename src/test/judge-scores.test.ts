import { describe, it, expect, beforeEach } from 'vitest';
import {
  judgeScoreQueries,
  judgesNeedingGrace,
  nextScoreState,
  pinRoundSetupWarnings,
  rubricLimitsFor,
  scoreWrite,
  scoresForRubric,
  scoresLoaded,
  statusChanges,
} from '../services/judgeScores';
import { computeTeamSummaries, exportScoreRows, isSubmittedScore, savedAtById, SCORE_ROWS_HEADER } from '../services/scoring';
import { Timestamp } from 'firebase/firestore';
import { missingScores } from '../services/finalists';
import { storageService } from '../services/storageService';
import type { Competition, JudgeScoreSubmission, Round } from '../types';

// EH Round 1 (docs/eh-round1-data-design.md, "Scores follow the judge, not the
// device"): which scores a phone saves and reads, and that only submitted
// scores count. Practice data only.

const sub = (over: Partial<JudgeScoreSubmission> = {}): JudgeScoreSubmission => {
  const s: JudgeScoreSubmission = {
    id: '',
    judgeId: 'judge-a',
    judgeName: 'Judge A',
    teamId: 'team-example-1',
    roundId: 'round-1',
    scores: { c1: 8 },
    rawTotal: 8,
    submittedAt: '2026-12-18T15:00:00.000Z',
    uid: 'phone-a',
    ...over,
  };
  s.id = `${s.roundId}__${s.teamId}__${s.judgeId}`;
  return s;
};

describe('isSubmittedScore', () => {
  it('a draft does not count; submitted and older scores with no state do', () => {
    expect(isSubmittedScore(sub({ state: 'draft' }))).toBe(false);
    expect(isSubmittedScore(sub({ state: 'submitted' }))).toBe(true);
    expect(isSubmittedScore(sub())).toBe(true);
  });
});

describe('scoreWrite: what one save writes', () => {
  it('a draft gets no floor-board mark, so the rules do not refuse the save', () => {
    expect(scoreWrite(sub({ state: 'draft' }), { isStaff: false, uid: 'phone-a' }).status).toBeNull();
  });

  it('a submitted score gets its floor-board mark, never the score', () => {
    const { status } = scoreWrite(sub({ state: 'submitted' }), { isStaff: false, uid: 'phone-a' });
    expect(status).toEqual({ roundId: 'round-1', teamId: 'team-example-1', judgeId: 'judge-a', uid: 'phone-a' });
  });

  it("a judge's second device saves under its own uid, not the first device's", () => {
    const { score, status } = scoreWrite(sub({ uid: 'phone-a', state: 'submitted' }), { isStaff: false, uid: 'phone-c' });
    expect(score.uid).toBe('phone-c');
    expect(status?.uid).toBe('phone-c');
  });

  it("staff correcting a score keep the judge's uid", () => {
    expect(scoreWrite(sub({ uid: 'phone-a' }), { isStaff: true, uid: 'staff-uid' }).score.uid).toBe('phone-a');
    expect(scoreWrite(sub({ uid: undefined }), { isStaff: true, uid: 'staff-uid' }).score.uid).toBe('staff-uid');
  });
});

describe("judgeScoreQueries: which scores a judge's phone reads", () => {
  const session = { judgeId: 'judge-a', roundId: 'round-1' };

  it('a PIN round with a session reads that judge, from any device', () => {
    expect(judgeScoreQueries({ liveRounds: ['round-1'], pinRounds: { 'round-1': true }, session, uid: 'phone-c' })).toEqual([
      { roundId: 'round-1', field: 'judgeId', value: 'judge-a' },
    ]);
  });

  it('a PIN round with no session, or a session for another round, reads nothing', () => {
    expect(judgeScoreQueries({ liveRounds: ['round-1'], pinRounds: { 'round-1': true }, session: null, uid: 'phone-a' })).toEqual([]);
    expect(
      judgeScoreQueries({
        liveRounds: ['round-1'],
        pinRounds: { 'round-1': true },
        session: { judgeId: 'judge-a', roundId: 'round-0' },
        uid: 'phone-a',
      })
    ).toEqual([]);
  });

  it('another round reads the scores this phone saved, as before', () => {
    expect(judgeScoreQueries({ liveRounds: ['round-2'], pinRounds: {}, session, uid: 'phone-a' })).toEqual([
      { roundId: 'round-2', field: 'uid', value: 'phone-a' },
    ]);
  });

  it('every query names its round, as the rules need', () => {
    const qs = judgeScoreQueries({ liveRounds: ['round-1', 'round-2'], pinRounds: { 'round-1': true }, session, uid: 'phone-a' });
    expect(qs).toHaveLength(2);
    qs.forEach((q) => expect(q.roundId).toBeTruthy());
  });
});

describe('statusChanges: keeping the floor board in step (staff laptop)', () => {
  it('adds marks for submitted scores only, and removes the mark of a score back in draft', () => {
    const submitted = sub({ teamId: 't1', state: 'submitted' });
    const old = sub({ teamId: 't2' }); // no state: counts as submitted
    const draft = sub({ teamId: 't3', state: 'draft' });
    const backToDraft = sub({ teamId: 't4', state: 'draft' });
    const { add, remove } = statusChanges([submitted, old, draft, backToDraft], new Set([backToDraft.id]));
    expect(add.map((s) => s.teamId)).toEqual(['t1', 't2']);
    expect(remove).toEqual([backToDraft.id]);
  });
});

describe('nextScoreState', () => {
  it('stays a draft until Submit, then stays submitted while every category is filled in', () => {
    expect(nextScoreState({ submitting: false, wasSubmitted: false, complete: true })).toBe('draft');
    expect(nextScoreState({ submitting: true, wasSubmitted: false, complete: true })).toBe('submitted');
    expect(nextScoreState({ submitting: false, wasSubmitted: true, complete: true })).toBe('submitted');
    expect(nextScoreState({ submitting: false, wasSubmitted: true, complete: false })).toBe('draft');
  });
});

describe('Only submitted scores count in totals and the export', () => {
  beforeEach(() => {
    localStorage.clear();
    storageService.resetToDefaults();
  });

  it('a draft adds nothing to the total, the count or the missing-scores number', () => {
    const comp = storageService.getCompetition();
    const round = comp.rounds.find((r) => r.roundType === 'booth')!;
    // Booth 1: one team, one judge (Morgan Hill).
    const team = comp.teams.find((t) => t.boothCategory === 'Booth 1')!;
    const draft = sub({ roundId: round.id, teamId: team.id, judgeId: 'judge-2', rawTotal: 30, state: 'draft' });
    const before = computeTeamSummaries(comp, round, []);
    const withDraft = computeTeamSummaries(comp, round, [draft]);
    const row = withDraft.find((s) => s.team.id === team.id)!;
    expect(row.judgesTotal).toBe(0);
    expect(row.submissionCount).toBe(0);
    expect(missingScores(withDraft)).toBe(missingScores(before));

    const submitted = computeTeamSummaries(comp, round, [{ ...draft, state: 'submitted' }]).find((s) => s.team.id === team.id)!;
    expect(submitted.judgesTotal).toBe(30);
    expect(submitted.submissionCount).toBe(1);
  });

  it('an older score with no state still counts', () => {
    const comp = storageService.getCompetition();
    const round = comp.rounds.find((r) => r.roundType === 'booth')!;
    const team = comp.teams.find((t) => t.boothCategory === 'Booth 1')!;
    const old = sub({ roundId: round.id, teamId: team.id, judgeId: 'judge-2', rawTotal: 25 });
    expect(computeTeamSummaries(comp, round, [old]).find((s) => s.team.id === team.id)!.judgesTotal).toBe(25);
  });

  it('the scores-by-judge export leaves drafts out and keeps older scores', () => {
    const comp = storageService.getCompetition();
    const round = comp.rounds.find((r) => r.roundType === 'booth')!;
    const perScore = round.rubric.criteria.length;
    const subs = [
      sub({ roundId: round.id, teamId: 'team-1', judgeName: 'Judge Draft', state: 'draft' }),
      sub({ roundId: round.id, teamId: 'team-2', judgeName: 'Judge Sent', state: 'submitted' }),
      sub({ roundId: round.id, teamId: 'team-3', judgeName: 'Judge Old' }),
    ];
    const rows = exportScoreRows(comp, subs);
    expect(rows).toHaveLength(2 * perScore);
    const judges = new Set(rows.map((r) => r[2]));
    expect(judges).toEqual(new Set(['Judge Sent', 'Judge Old']));
  });
});

describe('scoresLoaded: when a signed-in judge’s saved scores have arrived', () => {
  it('an answer from the database is ready, even with no scores', () => {
    expect(scoresLoaded({ fromCache: false, size: 0 })).toBe(true);
    expect(scoresLoaded({ fromCache: false, size: 3 })).toBe(true);
  });
  it('the offline copy is ready only if it already holds this judge’s scores', () => {
    expect(scoresLoaded({ fromCache: true, size: 3 })).toBe(true);
    expect(scoresLoaded({ fromCache: true, size: 0 })).toBe(false);
  });
});

// ---- The rubric copy the database checks (EH Round 1 score rules) ----------
const roundWith = (n: number): Round => ({
  id: 'round-1',
  name: 'Round 1',
  roundType: 'booth',
  status: 'live',
  isLocked: true,
  rubric: {
    criteria: Array.from({ length: n }, (_, i) => ({ id: `c${i + 1}`, title: `Category ${i + 1}`, maxPoints: i + 5 })),
  } as unknown as Round['rubric'],
});

describe('rubricLimitsFor: the rubric copy', () => {
  it('lists the categories and their points, padded to 8 slots with max 0', () => {
    expect(rubricLimitsFor(roundWith(2))).toEqual({
      ids: ['c1', 'c2', '_unused3', '_unused4', '_unused5', '_unused6', '_unused7', '_unused8'],
      max: [5, 6, 0, 0, 0, 0, 0, 0],
    });
    expect(rubricLimitsFor(roundWith(8))!.ids).toHaveLength(8);
  });

  it('gives none for more than 8 categories, which the database cannot check', () => {
    expect(rubricLimitsFor(roundWith(9))).toBeNull();
  });
});

describe('pinRoundSetupWarnings', () => {
  const round = roundWith(2);
  it('warns when the rubric copy is missing or out of date, and when no close time is set', () => {
    expect(pinRoundSetupWarnings({ round, storedLimits: undefined, closeAt: null })).toEqual([
      "Judges can't save scores yet: this round's rubric copy is missing or out of date.",
      'No close time is set, so judges can save with no deadline. Set "Scores due" below.',
    ]);
    const stale = { ...rubricLimitsFor(round)!, max: [10, 6, 0, 0, 0, 0, 0, 0] };
    expect(pinRoundSetupWarnings({ round, storedLimits: stale, closeAt: '2027-01-05T23:00:00.000Z' })).toHaveLength(1);
  });

  it('is quiet once both are in place', () => {
    expect(
      pinRoundSetupWarnings({ round, storedLimits: rubricLimitsFor(round), closeAt: '2027-01-05T23:00:00.000Z' })
    ).toEqual([]);
  });

  it('says a rubric over 8 categories cannot be a PIN round', () => {
    expect(pinRoundSetupWarnings({ round: roundWith(9), storedLimits: undefined, closeAt: 'x' })[0]).toMatch(
      /more than 8 rubric categories/
    );
  });
});

describe('A PIN-round save keeps only the rubric’s categories', () => {
  beforeEach(() => {
    localStorage.clear();
    storageService.resetToDefaults();
  });

  it('drops a category staff removed, and totals the rest', () => {
    expect(scoresForRubric(roundWith(2), { c1: 4, c2: 6, gone: 9 })).toEqual({ scores: { c1: 4, c2: 6 }, rawTotal: 10 });
  });

  it('storageService saves a PIN-round score that way; other rounds save as before', () => {
    const round = storageService.getCompetition().rounds.find((r) => r.roundType === 'booth')!;
    const [first] = round.rubric.criteria;
    const base = { judgeId: 'judge-a', judgeName: 'Judge A', teamId: 'team-1', roundId: round.id };
    const pin = storageService.submitJudgeScore({ ...base, scores: { [first.id]: 4, gone: 9 }, state: 'draft' });
    expect(pin.scores).toEqual({ [first.id]: 4 });
    expect(pin.rawTotal).toBe(4);
    const other = storageService.submitJudgeScore({ ...base, teamId: 'team-3', scores: { [first.id]: 4, gone: 9 } });
    expect(other.scores).toEqual({ [first.id]: 4, gone: 9 });
  });
});

describe('judgesNeedingGrace: who has not finished when staff press the button', () => {
  const round = roundWith(2);
  const comp = {
    judges: [
      { id: 'judge-a', name: 'Judge A', boothAssigned: 'Booth 1' },
      { id: 'judge-b', name: 'Judge B', boothAssigned: 'Booth 1' },
      { id: 'judge-c', name: 'Judge C', boothAssigned: 'Booth 1' },
      { id: 'judge-d', name: 'Judge D' },
      { id: 'judge-e', name: 'Judge E', boothAssigned: 'Booth 1' },
    ],
    teams: [
      { id: 'team-example-1', name: 'Team Example 1', boothCategory: 'Booth 1' },
      { id: 'team-example-2', name: 'Team Example 2', boothCategory: 'Booth 1' },
    ],
    rounds: [round],
  } as unknown as Competition;
  const sub = (judgeId: string, teamId: string, state: 'draft' | 'submitted') =>
    ({ id: `${round.id}__${teamId}__${judgeId}`, roundId: round.id, judgeId, teamId, state, scores: {}, rawTotal: 0 }) as unknown as JudgeScoreSubmission;
  const subs = [
    sub('judge-a', 'team-example-1', 'submitted'),
    sub('judge-a', 'team-example-2', 'submitted'),
    sub('judge-b', 'team-example-1', 'submitted'),
    sub('judge-b', 'team-example-2', 'draft'),
    sub('judge-c', 'team-example-1', 'submitted'),
    sub('judge-e', 'team-example-1', 'submitted'),
  ];
  const listIds = ['judge-a', 'judge-b', 'judge-c', 'judge-d'];

  it('includes a judge with a draft or an unscored team; leaves out finished judges, judges with no teams, and judges not on the list', () => {
    expect(judgesNeedingGrace({ comp, round, listIds, subs })).toEqual([
      { id: 'judge-b', name: 'Judge B' },
      { id: 'judge-c', name: 'Judge C' },
    ]);
  });

  it('is empty when everyone has finished', () => {
    expect(judgesNeedingGrace({ comp, round, listIds: ['judge-a'], subs })).toEqual([]);
  });
});

describe("The export's database save time, in Central", () => {
  beforeEach(() => {
    localStorage.clear();
    storageService.resetToDefaults();
  });

  it('has its own column, labelled in Central, after the phone times', () => {
    expect(SCORE_ROWS_HEADER.slice(-3)).toEqual(['Submitted at', 'Updated at', 'Saved at (database, CT)']);
  });

  it("shows the database's savedAt in Central time, and blank for a score without one", () => {
    const comp = storageService.getCompetition();
    const round = comp.rounds.find((r) => r.roundType === 'booth')!;
    const onTime = sub({ roundId: round.id, teamId: 'team-2', judgeName: 'Judge A', state: 'submitted' });
    onTime.id = `${round.id}__team-2__judge-a`;
    const noTime = sub({ roundId: round.id, teamId: 'team-3', judgeName: 'Judge B', state: 'submitted' });
    noTime.id = `${round.id}__team-3__judge-b`;
    // A phone clock that says 4:00 PM CT, saved by the database at 5:01 PM CT.
    onTime.submittedAt = '2027-01-05T22:00:00.000Z';
    const rows = exportScoreRows(comp, [onTime, noTime], { [onTime.id]: '2027-01-05T23:01:00.000Z' });
    const col = SCORE_ROWS_HEADER.indexOf('Saved at (database, CT)');
    const byJudge = (name: string) => rows.filter((r) => r[2] === name).map((r) => r[col]);
    expect(new Set(byJudge('Judge A'))).toEqual(new Set(['Tue, Jan 5, 2027, 5:01 PM CT']));
    expect(new Set(byJudge('Judge B'))).toEqual(new Set(['']));
    expect(rows.every((r) => r.length === SCORE_ROWS_HEADER.length)).toBe(true);
  });

  it("savedAtById reads the database's Timestamps and skips records without one", () => {
    expect(
      savedAtById([
        { id: 'a', savedAt: Timestamp.fromDate(new Date('2027-01-07T05:58:00Z')) },
        { id: 'b' },
        { id: 'c', savedAt: null },
      ])
    ).toEqual({ a: '2027-01-07T05:58:00.000Z' });
  });
});
