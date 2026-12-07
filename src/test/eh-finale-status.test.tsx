import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { storageService } from '../services/storageService';
import { boardRound, roundStatus, type StatusMark } from '../services/floorStatus';
import { FloorStatusBoard } from '../components/FloorStatusBoard';
import type { Competition, Round, RoundStatus } from '../types';

// Floor support status page for the EH finale: Round 2 and Round 3 each have
// hand-picked teams and their own judge panel. The page shows only that
// round's teams and panel, and never a score. Practice data only: made-up
// Judge C (Round 2), Judge D (both) and Judge E (Round 3).

const R2 = 'round-2';
const R3 = 'round-3';

const setUp = (status: Record<string, RoundStatus>): Competition => {
  const c = storageService.getCompetition();
  const r2 = c.rounds.find((r) => r.id === R2)!;
  const r3: Round = { ...JSON.parse(JSON.stringify(r2)), id: R3, name: 'Round 3 - Top 5 Pitch Finale' };
  const comp: Competition = {
    ...c,
    rounds: [...c.rounds.map((r) => (r.id === R2 ? { ...r, name: 'Round 2 - Top 10 Pitch and Demo' } : r)), r3].map((r) => ({
      ...r,
      status: status[r.id] ?? 'draft',
      ...(r.roundType === 'finale' ? { teamIds: r.id === R2 ? [c.teams[0].id, c.teams[1].id] : [c.teams[1].id] } : {}),
    })),
    judges: [
      ...c.judges.filter((j) => j.roster !== 'finale'),
      { id: 'judge-c', name: 'Judge C', roster: 'finale', roundIds: [R2] },
      { id: 'judge-d', name: 'Judge D', roster: 'finale', roundIds: [R2, R3] },
      { id: 'judge-e', name: 'Judge E', roster: 'finale', roundIds: [R3] },
    ],
  };
  storageService.saveCompetition(comp);
  return comp;
};
const round = (c: Competition, id: string) => c.rounds.find((r) => r.id === id)!;
const mark = (c: Competition, roundId: string, judgeId: string, teamIndex: number): StatusMark => ({
  roundId,
  judgeId,
  teamId: c.teams[teamIndex].id,
});
const judgeNames = (s: ReturnType<typeof roundStatus>) => s.booths.flatMap((b) => b.judges.map((j) => j.judge.name)).sort();
const teamNames = (s: ReturnType<typeof roundStatus>) => s.booths.flatMap((b) => b.teams.map((t) => t.name));

beforeEach(() => {
  localStorage.clear();
  window.location.hash = '';
  storageService.resetToDefaults();
});

describe('Floor support status for the EH finale rounds', () => {
  it("Round 2: only its 2 picked teams and its panel (Judge C, Judge D)", () => {
    const c = setUp({ 'round-1': 'completed', [R2]: 'live' });
    const s = roundStatus(c, round(c, R2), [mark(c, R2, 'judge-c', 0)]);
    expect(teamNames(s)).toEqual([c.teams[0].name, c.teams[1].name]);
    expect(judgeNames(s)).toEqual(['Judge C', 'Judge D']);
    expect(s.expected).toBe(4);
    expect(s.done).toBe(1);
    const judgeC = s.booths[0].judges.find((j) => j.judge.id === 'judge-c')!;
    expect(judgeC.missingTeams.map((t) => t.name)).toEqual([c.teams[1].name]);
  });

  it("Round 3: its own picked team and panel (Judge D, Judge E); Round 2's marks don't count", () => {
    const c = setUp({ 'round-1': 'completed', [R2]: 'completed', [R3]: 'live' });
    const s = roundStatus(c, round(c, R3), [mark(c, R2, 'judge-d', 1), mark(c, R3, 'judge-e', 1)]);
    expect(teamNames(s)).toEqual([c.teams[1].name]);
    expect(judgeNames(s)).toEqual(['Judge D', 'Judge E']);
    expect(s.expected).toBe(2);
    expect(s.done).toBe(1);
  });

  it('a "Round 1 and finale" helper gets the open finale round; a "Round 1 only" helper gets none', () => {
    const c2 = setUp({ 'round-1': 'completed', [R2]: 'live' });
    expect(boardRound(c2, 'all').round?.id).toBe(R2);
    expect(boardRound(c2, 'round1')).toEqual({ finaleHidden: true });
    const c3 = setUp({ 'round-1': 'completed', [R2]: 'completed', [R3]: 'live' });
    expect(boardRound(c3, 'all').round?.id).toBe(R3);
    expect(boardRound(c3, 'round1')).toEqual({ finaleHidden: true });
  });

  it('the page during Round 2: who still owes a score, only picked teams and panel judges, never a score', () => {
    const c = setUp({ 'round-1': 'completed', [R2]: 'live' });
    render(<FloorStatusBoard competition={c} scope="all" marks={[mark(c, R2, 'judge-c', 0)]} />);
    expect(screen.getAllByText(/1 of 4/).length).toBeGreaterThan(0);
    const text = document.body.textContent ?? '';
    expect(text).toMatch(new RegExp(`Judge C still to score: ${c.teams[1].name}`));
    expect(text).toMatch(new RegExp(`Judge D still to score: ${c.teams[0].name}, ${c.teams[1].name}`));
    expect(text).not.toMatch(/Judge E/);
    for (const t of c.teams.slice(2)) expect(text).not.toContain(t.name);
    expect(text).not.toMatch(/\bpts\b|points/i);
  });
});

describe('Floor support page wording for EH (no booths)', () => {
  it('Round 2: the group is headed with the round name, and the summary counts teams, never booths', () => {
    const c = setUp({ 'round-1': 'completed', [R2]: 'live' });
    render(<FloorStatusBoard competition={c} scope="all" marks={[mark(c, R2, 'judge-c', 0)]} hideBooths />);
    const group = screen.getByRole('listitem', { name: 'Round 2 - Top 10 Pitch and Demo' });
    expect(group.querySelector('h3')).toHaveTextContent('Round 2 - Top 10 Pitch and Demo');
    expect(screen.getByText(/2 teams are still waiting\./)).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Teams' })).toBeInTheDocument();
    const text = document.body.textContent ?? '';
    expect(text).not.toMatch(/booth/i);
    expect(text).not.toMatch(/\bFinale\b(?! )/);
  });

  it('Round 3: its own name; one team waiting; every team done once all marks are in', () => {
    const c = setUp({ 'round-1': 'completed', [R2]: 'completed', [R3]: 'live' });
    const { unmount } = render(<FloorStatusBoard competition={c} scope="all" marks={[mark(c, R3, 'judge-d', 1)]} hideBooths />);
    expect(screen.getByRole('listitem', { name: 'Round 3 - Top 5 Pitch Finale' })).toBeInTheDocument();
    expect(screen.getByText(/1 team is still waiting\./)).toBeInTheDocument();
    unmount();
    render(<FloorStatusBoard competition={c} scope="all" marks={[mark(c, R3, 'judge-d', 1), mark(c, R3, 'judge-e', 1)]} hideBooths />);
    expect(screen.getByText(/Every team is done\./)).toBeInTheDocument();
  });

  it('Magic City Classic (booths shown) keeps "Finale" and the booth wording', () => {
    const c = setUp({ 'round-1': 'completed', [R2]: 'live' });
    render(<FloorStatusBoard competition={c} scope="all" marks={[]} />);
    expect(screen.getByRole('listitem', { name: 'Finale' })).toBeInTheDocument();
    expect(screen.getByText(/1 booth is still waiting\./)).toBeInTheDocument();
  });
});
