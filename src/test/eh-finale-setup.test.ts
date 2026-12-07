import { describe, it, expect, beforeEach } from 'vitest';
import { storageService } from '../services/storageService';
import { EH_DATE, EH_FINALE_RUBRIC_NAME, EH_ROUND1_RUBRIC, EH_ROUND2_NAME, EH_ROUND3_NAME } from '../services/ehUpload';
import type { Competition } from '../types';

// "Set up EH Rounds 2 and 3" (staff, Round 2's tab): Round 2 and a new
// Round 3 get the same 100-point rubric as Round 1, their names, and
// hand-picked teams (none yet). It also fixes the header's date line on a
// competition the upload already wrote. Practice data only: the seed data.

const comp = () => storageService.getCompetition();
const finales = () => comp().rounds.filter((r) => r.roundType === 'finale');
const rubricShape = (r: { rubric: { criteria: { title: string; maxPoints: number; description: string }[] } }) =>
  r.rubric.criteria.map((c) => [c.title, c.maxPoints, c.description]);

// An EH competition as the upload leaves it: Round 1 with the EH rubric.
const asUploaded = () => {
  const c = comp();
  const next: Competition = {
    ...c,
    date: 'Round 1 judging: Wednesday, December 16, 2026 to Tuesday, January 5, 2027',
    rounds: c.rounds.map((r) => (r.roundType === 'booth' ? { ...r, rubric: EH_ROUND1_RUBRIC } : r)),
  };
  storageService.saveCompetition(next);
};

beforeEach(() => {
  localStorage.clear();
  storageService.resetToDefaults();
  asUploaded();
});

describe('Set up EH Rounds 2 and 3', () => {
  it('Round 2 (same id) and a new Round 3 get Round 1\'s 100-point rubric, their names, and no teams yet', () => {
    const round2Id = finales()[0].id;
    expect(storageService.setUpEhFinale()).toEqual({ ok: true });
    const [r2, r3] = finales();
    expect(finales()).toHaveLength(2);
    expect(r2.id).toBe(round2Id);
    expect([r2.name, r3.name]).toEqual([EH_ROUND2_NAME, EH_ROUND3_NAME]);
    for (const r of [r2, r3]) {
      expect(rubricShape(r)).toEqual(rubricShape({ rubric: EH_ROUND1_RUBRIC }));
      expect(r.rubric.criteria.reduce((a, c) => a + c.maxPoints, 0)).toBe(100);
      expect(r.rubric.name).toBe(EH_FINALE_RUBRIC_NAME);
      expect(r.teamIds).toEqual([]);
      expect(r.status).toBe('draft');
    }
    // Each round's rubric is its own copy: editing one never changes another.
    const allIds = [r2, r3, comp().rounds[0]].flatMap((r) => r.rubric.criteria.map((c) => c.id));
    expect(new Set(allIds).size).toBe(allIds.length);
  });

  it('fixes the date line: no "Round 1 judging:" label', () => {
    storageService.setUpEhFinale();
    expect(comp().date).toBe('Wednesday, December 16, 2026 to Tuesday, January 5, 2027');
    expect(EH_DATE).toBe('Wednesday, December 16, 2026 to Tuesday, January 5, 2027');
  });

  it('leaves Round 1, the teams and the judges exactly as they were', () => {
    const before = comp();
    storageService.setUpEhFinale();
    const after = comp();
    expect(after.rounds[0]).toEqual(before.rounds[0]);
    expect(after.teams).toEqual(before.teams);
    expect(after.judges).toEqual(before.judges);
  });

  it('pressed twice: still Rounds 2 and 3 only, and teams already picked are kept', () => {
    storageService.setUpEhFinale();
    const c = comp();
    const r3 = c.rounds.find((r) => r.name === EH_ROUND3_NAME)!;
    storageService.saveCompetition({ ...c, rounds: c.rounds.map((r) => (r.id === r3.id ? { ...r, teamIds: [c.teams[0].id] } : r)) });
    expect(storageService.setUpEhFinale()).toEqual({ ok: true });
    expect(finales()).toHaveLength(2);
    expect(finales()[1].id).toBe(r3.id);
    expect(finales()[1].teamIds).toEqual([c.teams[0].id]);
  });

  it('refused once Round 2 or 3 is open, or has scores; nothing changes', () => {
    storageService.setUpEhFinale();
    const live = comp();
    storageService.saveCompetition({ ...live, rounds: live.rounds.map((r, i) => (i === 2 ? { ...r, status: 'live' as const } : r)) });
    const before = comp();
    expect(storageService.setUpEhFinale()).toEqual({ ok: false, error: 'not-draft' });
    expect(comp()).toEqual(before);

    storageService.resetToDefaults();
    asUploaded();
    storageService.setUpEhFinale();
    const c = comp();
    const r2 = finales()[0];
    storageService.submitJudgeScore({ judgeId: 'judge-6', judgeName: 'Jamie Cole', teamId: c.teams[0].id, roundId: r2.id, scores: {} });
    expect(storageService.setUpEhFinale()).toEqual({ ok: false, error: 'has-scores' });
  });
});
