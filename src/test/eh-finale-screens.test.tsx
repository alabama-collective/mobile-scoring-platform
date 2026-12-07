import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { storageService } from '../services/storageService';
import type { CloudState } from '../services/cloud';
import type { Competition, Round } from '../types';

// EH Pitch Finale screens: Round 2 (Top 10) and Round 3 (Top 5), each with
// its own judge panel and its own hand-picked teams. Practice data only.

let cloudState: Partial<CloudState>;
vi.mock('../services/cloud', () => ({ useCloudState: () => cloudState }));

import { JudgeScoringPortal } from '../components/JudgeScoringPortal';

// Round 2 (round-2) and Round 3 (round-3), both live for the test; judge-6 on
// Round 2 only, judge-7 on Round 3 only.
const setUp = (): Competition => {
  const c = storageService.getCompetition();
  const r2 = c.rounds.find((r) => r.id === 'round-2')!;
  const r3: Round = { ...JSON.parse(JSON.stringify(r2)), id: 'round-3', name: 'Round 3' };
  r2.teamIds = [c.teams[0].id, c.teams[1].id];
  r3.teamIds = [c.teams[0].id];
  const comp: Competition = {
    ...c,
    rounds: [...c.rounds, r3].map((r) => ({ ...r, status: (r.roundType === 'finale' ? 'live' : 'completed') as Round['status'] })),
    judges: c.judges.map((j) =>
      j.id === 'judge-6' ? { ...j, roundIds: ['round-2'] } : j.id === 'judge-7' ? { ...j, roundIds: ['round-3'] } : j
    ),
  };
  storageService.saveCompetition(comp);
  return comp;
};
const portal = (comp: Competition, roundId: string, judgeId: string) =>
  render(
    <JudgeScoringPortal competition={comp} activeRound={comp.rounds.find((r) => r.id === roundId)!} lockedJudgeId={judgeId} />
  );

beforeEach(() => {
  localStorage.clear();
  storageService.resetToDefaults();
  cloudState = { enabled: true, connected: true, sends: {} };
});

describe("A judge can only score their own panel's round", () => {
  it('a Round 3 judge put on the Round 2 screen sees a clear message, never another judge\'s scoring form', () => {
    const comp = setUp();
    portal(comp, 'round-2', 'judge-7');
    expect(screen.getByText("You aren't on this round's judge panel")).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Scoring form' })).not.toBeInTheDocument();
    // Not quietly signed in as the first judge on the Round 2 panel.
    expect(screen.queryByText(/Jamie Cole/)).not.toBeInTheDocument();
  });

  it("a judge on the round's panel scores its picked teams only", () => {
    const comp = setUp();
    portal(comp, 'round-3', 'judge-7');
    expect(screen.getByRole('group', { name: 'Scoring form' })).toBeInTheDocument();
    expect(screen.getByText(comp.teams[0].name)).toBeInTheDocument();
    expect(screen.queryByText(comp.teams[1].name)).not.toBeInTheDocument();
  });

  it('a hand-picked round with no teams yet says so', () => {
    const comp = setUp();
    comp.rounds.find((r) => r.id === 'round-3')!.teamIds = [];
    portal(comp, 'round-3', 'judge-7');
    expect(screen.getByText('No teams are in this round yet')).toBeInTheDocument();
  });
});

import { fireEvent } from '@testing-library/react';
import { RoundManager } from '../components/RoundManager';
import { finaleOpenBlocked } from '../services/booths';

describe('"Set up EH Rounds 2 and 3" on the Competition Rounds panel', () => {
  const manager = (hideBooths: boolean, onSetUpEhFinale = vi.fn(() => null as string | null)) => {
    const c = storageService.getCompetition();
    render(
      <RoundManager
        rounds={c.rounds}
        activeRoundId={c.rounds[1].id}
        onSelectRound={() => {}}
        onUpdateRoundStatus={() => {}}
        onCloneRound1ToRound2={() => {}}
        competition={c}
        hideBooths={hideBooths}
        onSetUpEhFinale={onSetUpEhFinale}
      />
    );
    return onSetUpEhFinale;
  };

  it('EH (booths hidden): the button replaces "Replace Round 2", asks first, then runs', () => {
    const run = manager(true);
    expect(screen.queryByRole('button', { name: /Replace Round 2/ })).not.toBeInTheDocument();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: 'Set up EH Rounds 2 and 3' }));
    expect(confirm).toHaveBeenCalled();
    expect(run).toHaveBeenCalledTimes(1);
    confirm.mockRestore();
  });

  it('a refusal is shown in plain words', () => {
    manager(true, vi.fn(() => 'Round 2 or 3 already has scores, so it can\'t be set up again.'));
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: 'Set up EH Rounds 2 and 3' }));
    expect(screen.getByText("Round 2 or 3 already has scores, so it can't be set up again.")).toBeInTheDocument();
    vi.restoreAllMocks();
  });

  it('Magic City Classic (booths shown): as before, no EH button', () => {
    manager(false);
    expect(screen.getByRole('button', { name: /Replace Round 2 with a copy of Round 1/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Set up EH Rounds 2 and 3' })).not.toBeInTheDocument();
  });
});

describe('A finale round cannot open while a PIN round is open (it would turn PIN sign-in off)', () => {
  it('refused while Round 1 (a PIN round) is live; allowed once it is closed, and outside PIN rounds', () => {
    const c = storageService.getCompetition();
    const live = { ...c, rounds: c.rounds.map((r) => (r.roundType === 'booth' ? { ...r, status: 'live' as const } : r)) };
    expect(finaleOpenBlocked(live, { 'round-1': true }, 'round-2')).toBe(true);
    expect(finaleOpenBlocked(live, {}, 'round-2')).toBe(false); // not a PIN round: as before
    const closed = { ...c, rounds: c.rounds.map((r) => (r.roundType === 'booth' ? { ...r, status: 'completed' as const } : r)) };
    expect(finaleOpenBlocked(closed, { 'round-1': true }, 'round-2')).toBe(false);
    expect(finaleOpenBlocked(live, { 'round-1': true }, 'round-1')).toBe(false); // Round 1 itself
  });
});

describe('Finale phones: no Round 1 group name under the team', () => {
  it('a hand-picked finale round shows the team without its Round 1 group', () => {
    const comp = setUp();
    const group = comp.teams[0].boothCategory;
    portal(comp, 'round-3', 'judge-7');
    expect(screen.queryByText(group)).not.toBeInTheDocument();
    expect(screen.queryByText(new RegExp(`^${group} ·`))).not.toBeInTheDocument();
  });

  it('Magic City Classic finale (not hand-picked): the booth still shows, as before', () => {
    const c = storageService.getCompetition();
    const booth = c.teams[0].boothCategory;
    const comp: Competition = {
      ...c,
      rounds: c.rounds.map((r) => (r.roundType === 'finale' ? { ...r, status: 'live' as const, finalists: { [booth]: c.teams[0].id } } : r)),
    };
    storageService.saveCompetition(comp);
    portal(comp, 'round-2', 'judge-6');
    expect(screen.getAllByText(new RegExp(booth)).length).toBeGreaterThan(0);
  });
});

import { otherFinaleOpen, otherFinaleOpenMessage } from '../services/booths';

describe('Only one finale round open at a time', () => {
  it('Round 3 cannot open while Round 2 is open; once Round 2 is closed it can', () => {
    const comp = setUp(); // both finale rounds live in the helper
    const r2open = { ...comp, rounds: comp.rounds.map((r) => (r.id === 'round-3' ? { ...r, status: 'draft' as const } : r)) };
    expect(otherFinaleOpen(r2open, 'round-3')?.id).toBe('round-2');
    expect(otherFinaleOpenMessage(otherFinaleOpen(r2open, 'round-3')!)).toMatch(/^Close ".*" first/);
    const r2closed = { ...r2open, rounds: r2open.rounds.map((r) => (r.id === 'round-2' ? { ...r, status: 'completed' as const } : r)) };
    expect(otherFinaleOpen(r2closed, 'round-3')).toBeUndefined();
  });

  it('never blocks Round 1, or a finale round that is already the open one', () => {
    const comp = setUp();
    expect(otherFinaleOpen(comp, 'round-1')).toBeUndefined();
    const only2 = { ...comp, rounds: comp.rounds.map((r) => (r.id === 'round-3' ? { ...r, status: 'draft' as const } : r)) };
    expect(otherFinaleOpen(only2, 'round-2')).toBeUndefined();
  });
});
