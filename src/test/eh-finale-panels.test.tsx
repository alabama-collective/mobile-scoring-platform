import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { storageService } from '../services/storageService';
import { JudgeRosterManager } from '../components/JudgeRosterManager';
import type { Round } from '../types';

// EH Pitch Finale: each finale round has its own judge panel (3 to 5
// judges). On the Judge Roster, with more than one finale round, each finale
// judge has a tick box per finale round. Practice data only.

const comp = () => storageService.getCompetition();
const judge = (name: string) => comp().judges.find((j) => j.name === name)!;

const withRound3 = () => {
  const c = comp();
  const r2 = c.rounds.find((r) => r.id === 'round-2')!;
  const r3: Round = { ...JSON.parse(JSON.stringify(r2)), id: 'round-3', name: 'Round 3 - Top 5' };
  storageService.saveCompetition({
    ...c,
    rounds: [...c.rounds.map((r) => (r.id === 'round-2' ? { ...r, name: 'Round 2 - Top 10' } : r)), r3],
  });
};

// The roster reads the saved competition each render (the page refreshes it).
const Roster = () => (
  <JudgeRosterManager competition={comp()} onUpdateCompetition={() => {}} onSwitchToJudgeView={() => {}} hideBooths />
);
const show = () => render(<Roster />);
const rerender = (r: ReturnType<typeof render>) => r.rerender(<Roster />);

beforeEach(() => {
  localStorage.clear();
  storageService.resetToDefaults();
});

describe('Finale judge panels on the Judge Roster', () => {
  it('with Rounds 2 and 3: a tick box per round for each finale judge (no panel set yet = both ticked)', () => {
    withRound3();
    show();
    expect(screen.getByRole('checkbox', { name: 'Jamie Cole judges Round 2 - Top 10' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Jamie Cole judges Round 3 - Top 5' })).toBeChecked();
  });

  it('unticking a round takes the judge off that panel only', () => {
    withRound3();
    const r = show();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Jamie Cole judges Round 3 - Top 5' }));
    expect(judge('Jamie Cole').roundIds).toEqual(['round-2']);
    rerender(r);
    expect(screen.getByRole('checkbox', { name: 'Jamie Cole judges Round 3 - Top 5' })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Jamie Cole judges Round 2 - Top 10' })).toBeChecked();
  });

  it('a judge always keeps at least one round', () => {
    withRound3();
    const r = show();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Jamie Cole judges Round 3 - Top 5' }));
    rerender(r);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Jamie Cole judges Round 2 - Top 10' }));
    expect(judge('Jamie Cole').roundIds).toEqual(['round-2']);
    expect(screen.getByText('Jamie Cole needs at least one round.')).toBeInTheDocument();
  });

  it('adding a finale judge: pick their round(s); none ticked is refused', () => {
    withRound3();
    const r = show();
    fireEvent.change(screen.getByLabelText('Finale judge name'), { target: { value: 'Alex Rivera' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Add' })[1]);
    expect(screen.getByText('Tick the round(s) this judge scores.')).toBeInTheDocument();
    expect(comp().judges.some((j) => j.name === 'Alex Rivera')).toBe(false);
    fireEvent.click(screen.getByRole('checkbox', { name: 'New judge judges Round 3 - Top 5' }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Add' })[1]);
    expect(judge('Alex Rivera')).toMatchObject({ roster: 'finale', roundIds: ['round-3'] });
    rerender(r);
  });

  it('one finale round only (Magic City Classic): no tick boxes, and adding works as before', () => {
    show();
    expect(screen.queryByRole('checkbox', { name: /judges Round/ })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Finale judge name'), { target: { value: 'Alex Rivera' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Add' })[1]);
    expect(judge('Alex Rivera').roster).toBe('finale');
    expect(judge('Alex Rivera').roundIds).toBeUndefined();
  });

  it('Round 1 judges never get round tick boxes', () => {
    withRound3();
    show();
    expect(screen.queryByRole('checkbox', { name: /Jordan Lake judges/ })).not.toBeInTheDocument();
  });
});
