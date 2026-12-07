import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { LiveSubmissionBoard } from '../components/LiveSubmissionBoard';
import { storageService } from '../services/storageService';
import { EH_ROUND1_RUBRIC } from '../services/ehUpload';
import type { Competition, Round } from '../types';

// EH Pitch Finale on Live Results: placements come from Round 3 only, so
// Round 2 shows ranks without place badges; no prize amounts for EH; and
// Round 1's "Finalists" panel (one booth winner) is hidden once the finale
// rounds are hand-picked. Practice data only: the seed data.

const comp = () => storageService.getCompetition();
const round = (id: string) => comp().rounds.find((r) => r.id === id)!;
const finaleJudge = () => comp().judges.find((j) => j.roster === 'finale')!;

const score = (r: Round, teamId: string, pts: number) => {
  const j = finaleJudge();
  storageService.submitJudgeScore({
    judgeId: j.id,
    judgeName: j.name,
    teamId,
    roundId: r.id,
    scores: { [r.rubric.criteria[0].id]: pts },
    state: 'submitted',
  });
};

// EH with Rounds 2 and 3 set up, two teams in each, one scored higher.
const ehFinale = () => {
  const c = comp();
  storageService.saveCompetition({
    ...c,
    rounds: c.rounds.map((r) => (r.roundType === 'booth' ? { ...r, rubric: EH_ROUND1_RUBRIC } : r)),
  });
  expect(storageService.setUpEhFinale()).toEqual({ ok: true });
  const [r2, r3] = comp().rounds.filter((r) => r.roundType === 'finale');
  const [a, b] = comp().teams;
  storageService.setRoundTeams(r2.id, [a.id, b.id]);
  storageService.setRoundTeams(r3.id, [a.id, b.id]);
  score(round(r2.id), a.id, 9);
  score(round(r2.id), b.id, 4);
  score(round(r3.id), a.id, 9);
  score(round(r3.id), b.id, 4);
  return { r2: round(r2.id), r3: round(r3.id), a };
};

const board = (c: Competition, r: Round, hideBooths = true) =>
  render(<LiveSubmissionBoard competition={c} activeRound={r} hideBooths={hideBooths} />);

beforeEach(() => {
  localStorage.clear();
  storageService.resetToDefaults();
});

describe('Place badges come from the last round only', () => {
  it('Round 2: ranks, but no "1st Place" badge', () => {
    const { r2 } = ehFinale();
    board(comp(), r2);
    expect(screen.queryByText(/1st Place/)).not.toBeInTheDocument();
  });

  it('Round 3: "1st Place", with no prize amount for EH', () => {
    const { r3 } = ehFinale();
    board(comp(), r3);
    expect(screen.getByText('1st Place')).toBeInTheDocument();
    expect(screen.queryByText(/\$4k/)).not.toBeInTheDocument();
  });

  it('Magic City Classic (one finale round, booths shown): "1st Place ($4k)" as before', () => {
    const c = comp();
    const r2 = c.rounds.find((r) => r.roundType === 'finale')!;
    const booth = c.teams[0].boothCategory;
    storageService.saveCompetition({ ...c, rounds: c.rounds.map((r) => (r.id === r2.id ? { ...r, finalists: { [booth]: c.teams[0].id } } : r)) });
    score(round(r2.id), c.teams[0].id, 8);
    board(comp(), round(r2.id), false);
    expect(screen.getByText('1st Place ($4k)')).toBeInTheDocument();
  });
});

describe("Round 1's Finalists panel", () => {
  const confirmedRound1 = (c: Competition, withPicks: boolean): Competition => ({
    ...c,
    rounds: c.rounds.map((r) =>
      r.roundType === 'booth'
        ? { ...r, isResultsFinalized: true, status: 'completed' as const }
        : r.roundType === 'finale'
        ? { ...r, finalists: { [c.teams[0].boothCategory]: c.teams[0].id }, ...(withPicks ? { teamIds: [] } : {}) }
        : r
    ),
  });

  it('hidden when the finale rounds are hand-picked (EH): no single "booth winner" goes through', () => {
    const c = confirmedRound1(comp(), true);
    board(c, c.rounds[0]);
    expect(screen.queryByRole('heading', { name: 'Finalists' })).not.toBeInTheDocument();
  });

  it('shown as before when they are not (Magic City Classic)', () => {
    const c = confirmedRound1(comp(), false);
    board(c, c.rounds[0], false);
    expect(screen.getByRole('heading', { name: 'Finalists' })).toBeInTheDocument();
  });
});

describe('A hand-picked round with no teams yet', () => {
  it('says to pick them, not to confirm Round 1', () => {
    ehFinale();
    const c = comp();
    const r3 = c.rounds.filter((r) => r.roundType === 'finale')[1];
    const empty = { ...r3, teamIds: [] };
    board({ ...c, rounds: c.rounds.map((r) => (r.id === r3.id ? empty : r)) }, empty);
    expect(screen.getByText(/No teams picked yet/)).toBeInTheDocument();
    expect(screen.queryByText(/No finalists yet/)).not.toBeInTheDocument();
  });
});
