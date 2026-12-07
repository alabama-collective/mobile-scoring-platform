import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { storageService } from '../services/storageService';
import { pickList } from '../services/finalePicks';
import type { Competition, Round } from '../types';

// EH Pitch Finale: staff pick the Top 10 (Round 2) from the ranked Round 1
// results, and the Top 5 (Round 3) from the ranked Round 2 results. By
// hand: nothing advances on its own, and there's no tie vote.
// Practice data only: the seed data's made-up teams and judges.

import { FinaleTeamPicker } from '../components/FinaleTeamPicker';

const comp = () => storageService.getCompetition();
const crit = () => comp().rounds[0].rubric.criteria[0].id;

// Round 1 (booth), Round 2 (round-2) and Round 3 (round-3), hand-picked.
const setUp = () => {
  const c = comp();
  const r2 = c.rounds.find((r) => r.id === 'round-2')!;
  const r3: Round = { ...JSON.parse(JSON.stringify(r2)), id: 'round-3', name: 'Round 3' };
  storageService.saveCompetition({
    ...c,
    rounds: [...c.rounds.map((r) => (r.id === 'round-2' ? { ...r, teamIds: [] } : r)), { ...r3, teamIds: [] }],
  });
};
const round = (id: string) => comp().rounds.find((r) => r.id === id)!;
const score = (roundId: string, judgeId: string, teamName: string, pts: number) => {
  const c: Competition = comp();
  const team = c.teams.find((t) => t.name === teamName)!;
  const judge = c.judges.find((j) => j.id === judgeId)!;
  const r = round(roundId);
  storageService.submitJudgeScore({
    judgeId,
    judgeName: judge.name,
    teamId: team.id,
    roundId,
    scores: { [r.rubric.criteria[0].id]: pts },
    state: 'submitted',
  });
};
const names = (list: { team: { name: string } }[]) => list.map((x) => x.team.name);

beforeEach(() => {
  localStorage.clear();
  storageService.resetToDefaults();
  setUp();
});

describe('The pick list: the round before, ranked by its totals', () => {
  it('Round 2 lists every Round 1 team, highest Round 1 total first, with its score', () => {
    void crit;
    score('round-1', 'judge-2', 'HealthConnect Mobile', 9);
    score('round-1', 'judge-3', 'EduPath Pathways', 4);
    score('round-1', 'judge-4', 'Gulf Coast Cold Chain', 7);
    const list = pickList(comp(), round('round-2'), storageService.getAllSubmissions());
    expect(list).toHaveLength(comp().teams.length);
    expect(names(list).slice(0, 3)).toEqual(['HealthConnect Mobile', 'Gulf Coast Cold Chain', 'EduPath Pathways']);
    expect(list[0].score).toBe(9);
    expect(list.every((x) => !x.picked)).toBe(true);
  });

  it('Round 3 lists only the teams in Round 2, ranked by Round 2 scores (not Round 1)', () => {
    const c = comp();
    const [a, b, d] = c.teams;
    storageService.setRoundTeams('round-2', [a.id, b.id, d.id]);
    score('round-1', 'judge-1', a.name, 10); // Round 1 order must not matter
    score('round-2', 'judge-6', b.name, 8);
    score('round-2', 'judge-6', a.name, 3);
    const list = pickList(comp(), round('round-3'), storageService.getAllSubmissions());
    expect(names(list)).toEqual([b.name, a.name, d.name]);
  });

  it('equal totals show as equal scores, side by side (staff decide; no tie vote)', () => {
    score('round-1', 'judge-2', 'HealthConnect Mobile', 6);
    score('round-1', 'judge-3', 'EduPath Pathways', 6);
    const list = pickList(comp(), round('round-2'), storageService.getAllSubmissions());
    expect(list[0].score).toBe(6);
    expect(list[1].score).toBe(6);
  });
});

describe('Saving the picks', () => {
  it('picks are saved on the round, and drive its teams', () => {
    const [a, b] = comp().teams;
    expect(storageService.setRoundTeams('round-2', [a.id, b.id])).toEqual({ ok: true });
    expect(round('round-2').teamIds).toEqual([a.id, b.id]);
  });

  it('a team that already has scores in this round cannot be taken out', () => {
    const [a, b] = comp().teams;
    storageService.setRoundTeams('round-2', [a.id, b.id]);
    score('round-2', 'judge-6', a.name, 5);
    expect(storageService.setRoundTeams('round-2', [b.id])).toEqual({ ok: false, error: 'has-scores', teamId: a.id });
    expect(round('round-2').teamIds).toEqual([a.id, b.id]);
  });

  it('only a hand-picked finale round takes picks (Round 1 and the Magic City Classic finale never do)', () => {
    expect(storageService.setRoundTeams('round-1', [comp().teams[0].id])).toEqual({ ok: false, error: 'not-picked-round' });
    const c = comp();
    storageService.saveCompetition({ ...c, rounds: c.rounds.map((r) => (r.id === 'round-2' ? { ...r, teamIds: undefined } : r)) });
    expect(storageService.setRoundTeams('round-2', [comp().teams[0].id])).toEqual({ ok: false, error: 'not-picked-round' });
  });

  it('a completed round cannot change', () => {
    const c = comp();
    storageService.saveCompetition({ ...c, rounds: c.rounds.map((r) => (r.id === 'round-2' ? { ...r, status: 'completed' as const } : r)) });
    expect(storageService.setRoundTeams('round-2', [comp().teams[0].id])).toEqual({ ok: false, error: 'completed' });
  });
});

describe('"Teams in this round" panel', () => {
  it('ticking teams picks them, with the count shown', () => {
    const onChange = vi.fn(() => null as string | null);
    const c = comp();
    const r2 = round('round-2');
    const { rerender } = render(<FinaleTeamPicker competition={c} round={r2} submissions={[]} onChange={onChange} />);
    expect(screen.getByText('0 teams chosen')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: new RegExp(c.teams[1].name) }));
    expect(onChange).toHaveBeenCalledWith([c.teams[1].id]);
    rerender(<FinaleTeamPicker competition={c} round={{ ...r2, teamIds: [c.teams[1].id] }} submissions={[]} onChange={onChange} />);
    expect(screen.getByText('1 team chosen')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: new RegExp(c.teams[1].name) })).toBeChecked();
  });

  it('a refusal is shown in plain words', () => {
    const c = comp();
    render(
      <FinaleTeamPicker
        competition={c}
        round={{ ...round('round-2'), teamIds: [c.teams[0].id] }}
        submissions={[]}
        onChange={() => `${c.teams[0].name} already has scores in this round, so it stays.`}
      />
    );
    fireEvent.click(screen.getByRole('checkbox', { name: new RegExp(c.teams[0].name) }));
    expect(screen.getByText(`${c.teams[0].name} already has scores in this round, so it stays.`)).toBeInTheDocument();
  });

  it('a completed round shows the picks but cannot change them', () => {
    const c = comp();
    render(<FinaleTeamPicker competition={c} round={{ ...round('round-2'), status: 'completed', teamIds: [] }} submissions={[]} onChange={vi.fn()} />);
    screen.getAllByRole('checkbox').forEach((b) => expect(b).toBeDisabled());
  });
});
