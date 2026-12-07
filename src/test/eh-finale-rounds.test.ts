import { describe, it, expect } from 'vitest';
import { INITIAL_COMPETITION } from '../data/seedData';
import { judgesForRound, judgesForTeam, liveRoundsForJudge, teamsForJudge } from '../services/booths';
import { teamsInRound } from '../services/finalists';
import type { Competition, Round } from '../types';

// EH Pitch Finale (Jan 27): Round 2 (Top 10) and Round 3 (Top 5), each with
// its own judge panel and its own teams, picked by hand by staff. Two
// optional fields carry it: round.teamIds and judge.roundIds. Without them,
// everything works as before. Practice data only: the app's seed data.

const base = (): Competition => JSON.parse(JSON.stringify(INITIAL_COMPETITION));
const ids = (xs: { id: string }[]) => xs.map((x) => x.id).sort();

// Round 1 (booth), Round 2 (finale, round-2) and a Round 3 (finale, round-3).
// Finale judges: judge-6 on Round 2 only, judge-7 on Round 3 only, and a
// judge-8 on both panels.
const finale = (): Competition => {
  const c = base();
  const r2 = c.rounds.find((r) => r.id === 'round-2')!;
  const r3: Round = { ...JSON.parse(JSON.stringify(r2)), id: 'round-3', name: 'Round 3' };
  const [t1, t2, t3, t4] = c.teams;
  r2.teamIds = [t1.id, t2.id, t3.id];
  r3.teamIds = [t1.id, t4.id];
  c.rounds.push(r3);
  c.judges = c.judges.map((j) =>
    j.id === 'judge-6' ? { ...j, roundIds: ['round-2'] } : j.id === 'judge-7' ? { ...j, roundIds: ['round-3'] } : j
  );
  c.judges.push({ id: 'judge-8', name: 'Pat Both', roster: 'finale', roundIds: ['round-2', 'round-3'] });
  return c;
};
const round = (c: Competition, id: string) => c.rounds.find((r) => r.id === id)!;
const judge = (c: Competition, id: string) => c.judges.find((j) => j.id === id)!;

describe('Each finale round has its own teams, picked by hand', () => {
  it('a round with picked teams shows exactly those teams', () => {
    const c = finale();
    expect(ids(teamsInRound(c, round(c, 'round-2')))).toEqual([...round(c, 'round-2').teamIds!].sort());
    expect(ids(teamsInRound(c, round(c, 'round-3')))).toEqual([...round(c, 'round-3').teamIds!].sort());
  });

  it('none picked yet: no teams (never every team)', () => {
    const c = finale();
    round(c, 'round-3').teamIds = [];
    expect(teamsInRound(c, round(c, 'round-3'))).toEqual([]);
  });

  it('without picked teams, the finale still uses the confirmed finalists (Magic City Classic, as before)', () => {
    const c = base();
    const r2 = round(c, 'round-2');
    r2.finalists = { 'Booth 1': c.teams[0].id };
    expect(ids(teamsInRound(c, r2))).toEqual([c.teams[0].id]);
  });
});

describe('Each finale round has its own judge panel', () => {
  it("a judge scores only their own rounds' teams", () => {
    const c = finale();
    expect(teamsForJudge(c, round(c, 'round-2'), judge(c, 'judge-6')).length).toBe(3);
    expect(teamsForJudge(c, round(c, 'round-3'), judge(c, 'judge-6'))).toEqual([]);
    expect(teamsForJudge(c, round(c, 'round-2'), judge(c, 'judge-7'))).toEqual([]);
    expect(teamsForJudge(c, round(c, 'round-3'), judge(c, 'judge-7')).length).toBe(2);
    // On both panels: both rounds.
    expect(teamsForJudge(c, round(c, 'round-2'), judge(c, 'judge-8')).length).toBe(3);
    expect(teamsForJudge(c, round(c, 'round-3'), judge(c, 'judge-8')).length).toBe(2);
  });

  it("each round's judges, and the judges expected per team, are its own panel", () => {
    const c = finale();
    expect(ids(judgesForRound(c, round(c, 'round-2')))).toEqual(['judge-6', 'judge-8']);
    expect(ids(judgesForRound(c, round(c, 'round-3')))).toEqual(['judge-7', 'judge-8']);
    expect(ids(judgesForTeam(c, round(c, 'round-3'), c.teams[0]))).toEqual(['judge-7', 'judge-8']);
  });

  it('a finale judge with no panel set judges every finale round, as before', () => {
    const c = finale();
    c.judges.push({ id: 'judge-9', name: 'Old Style', roster: 'finale' });
    expect(ids(judgesForRound(c, round(c, 'round-2')))).toContain('judge-9');
    expect(ids(judgesForRound(c, round(c, 'round-3')))).toContain('judge-9');
  });

  it("the judge's screen offers only live rounds on their panel: a Round 3 judge never sees Round 2", () => {
    const c = finale();
    round(c, 'round-2').status = 'live';
    expect(ids(liveRoundsForJudge(c, judge(c, 'judge-7')))).toEqual([]);
    expect(ids(liveRoundsForJudge(c, judge(c, 'judge-6')))).toEqual(['round-2']);
    round(c, 'round-2').status = 'completed';
    round(c, 'round-3').status = 'live';
    expect(ids(liveRoundsForJudge(c, judge(c, 'judge-7')))).toEqual(['round-3']);
    expect(ids(liveRoundsForJudge(c, judge(c, 'judge-6')))).toEqual([]);
  });
});

describe('Round 1 stays exactly as it was', () => {
  it('Round 1 judges, teams and expected judges are the same with or without the finale panels', () => {
    const before = base();
    const after = finale();
    const r1b = round(before, 'round-1');
    const r1a = round(after, 'round-1');
    expect(ids(judgesForRound(after, r1a))).toEqual(ids(judgesForRound(before, r1b)));
    for (const j of before.judges) {
      expect(ids(teamsForJudge(after, r1a, judge(after, j.id)))).toEqual(ids(teamsForJudge(before, r1b, j)));
    }
    for (const t of before.teams) {
      expect(ids(judgesForTeam(after, r1a, t))).toEqual(ids(judgesForTeam(before, r1b, t)));
    }
    expect(ids(teamsInRound(after, r1a))).toEqual(ids(teamsInRound(before, r1b)));
  });

  it('a live Round 1 is still offered to Round 1 judges only', () => {
    const c = finale();
    round(c, 'round-1').status = 'live';
    expect(ids(liveRoundsForJudge(c, judge(c, 'judge-1')))).toEqual(['round-1']);
    expect(ids(liveRoundsForJudge(c, judge(c, 'judge-6')))).toEqual([]);
    expect(ids(liveRoundsForJudge(c, undefined))).toEqual(['round-1']);
  });
});
