import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { LiveSubmissionBoard } from '../components/LiveSubmissionBoard';
import { TeamEditor } from '../components/TeamEditor';
import { JudgeRosterManager } from '../components/JudgeRosterManager';
import { RoundManager } from '../components/RoundManager';
import { RegionalBonusPanel } from '../components/RegionalBonusPanel';
import { storageService } from '../services/storageService';
import { boothsHidden } from '../services/booths';
import { resultsHeader } from '../services/scoring';
import { EH_GROUP } from '../services/ehUpload';
import type { Competition } from '../types';

// EH Round 1 has no booths: every judge scores every team, in one group named
// "Round 1". When Round 1 is a PIN round, no staff screen and no export says
// "Booth". Rounds that aren't PIN rounds (Magic City Classic) are unchanged.
// Practice data only: Team Example 1 to 3, Judge A and Judge B.

const ehCompetition = (): Competition => {
  const base = storageService.getCompetition();
  return {
    ...base,
    rounds: base.rounds.map((r) =>
      r.roundType === 'booth' ? { ...r, name: 'Round 1', boothCategories: [EH_GROUP], boothDetails: {} } : r
    ),
    teams: [1, 2, 3].map((n) => ({ id: `team-example-${n}`, name: `Team Example ${n}`, boothCategory: EH_GROUP, bonusPoints: 0 })),
    judges: [
      { id: 'judge-a', name: 'Judge A', boothAssigned: EH_GROUP },
      { id: 'judge-b', name: 'Judge B', boothAssigned: EH_GROUP },
    ],
  };
};
const round1 = (c: Competition) => c.rounds.find((r) => r.roundType === 'booth')!;
const noBoothWords = (el: HTMLElement) => expect((el.textContent ?? '').match(/.{0,40}booth.{0,40}/i)?.[0] ?? '').toBe('');

beforeEach(() => {
  localStorage.clear();
  storageService.resetToDefaults();
});

describe('boothsHidden', () => {
  it('is true only when Round 1 is a PIN round', () => {
    const c = ehCompetition();
    expect(boothsHidden(c, { [round1(c).id]: true })).toBe(true);
    expect(boothsHidden(c, { [round1(c).id]: false })).toBe(false);
    expect(boothsHidden(c, {})).toBe(false);
    expect(boothsHidden(c, undefined)).toBe(false);
    // Only the finale a PIN round: booths still show.
    const finale = c.rounds.find((r) => r.roundType === 'finale')!;
    expect(boothsHidden(c, { [finale.id]: true })).toBe(false);
  });
});

describe('Live Results with booths hidden', () => {
  it('no "Booth" column, heading, total or winner label', () => {
    const c = ehCompetition();
    const { container } = render(<LiveSubmissionBoard competition={c} activeRound={round1(c)} hideBooths />);
    noBoothWords(container);
    expect(screen.getAllByText('Total').length).toBeGreaterThan(0);
  });

  it('booths still show when Round 1 is not a PIN round', () => {
    const c = storageService.getCompetition();
    render(<LiveSubmissionBoard competition={c} activeRound={round1(c)} />);
    expect(screen.getByText('Booth Total')).toBeInTheDocument();
    expect(screen.getByText('Booth / Track')).toBeInTheDocument();
  });
});

describe('Teams with booths hidden', () => {
  it('no booth picker, and a new team joins the one group so every judge scores it', () => {
    storageService.saveCompetition(ehCompetition());
    let comp = storageService.getCompetition();
    const { container } = render(<TeamEditor competition={comp} onUpdateCompetition={(c) => (comp = c)} hideBooths />);
    noBoothWords(container);
    fireEvent.change(screen.getByLabelText(/team name/i), { target: { value: 'Team Example 4' } });
    fireEvent.submit(screen.getByLabelText(/team name/i).closest('form')!);
    expect(comp.teams.find((t) => t.name === 'Team Example 4')?.boothCategory).toBe(EH_GROUP);
  });

  it('the booth picker still shows when Round 1 is not a PIN round', () => {
    const comp = storageService.getCompetition();
    render(<TeamEditor competition={comp} onUpdateCompetition={() => {}} />);
    expect(screen.getByLabelText('Team booth')).toBeInTheDocument();
  });
});

describe('Judges with booths hidden', () => {
  it('no booth picker for Round 1 judges, and a new judge joins the one group', () => {
    storageService.saveCompetition(ehCompetition());
    let comp = storageService.getCompetition();
    render(<JudgeRosterManager competition={comp} onUpdateCompetition={(c) => (comp = c)} onSwitchToJudgeView={() => {}} hideBooths />);
    const round1List = screen.getByText(/Round 1 judges \(/).closest('div')!.parentElement!;
    noBoothWords(round1List);
    fireEvent.change(screen.getByLabelText('Round 1 judge name'), { target: { value: 'Judge C' } });
    fireEvent.submit(screen.getByLabelText('Round 1 judge name').closest('form')!);
    expect(comp.judges.find((j) => j.name === 'Judge C')?.boothAssigned).toBe(EH_GROUP);
  });

  it('the booth picker still shows when Round 1 is not a PIN round', () => {
    const comp = storageService.getCompetition();
    render(<JudgeRosterManager competition={comp} onUpdateCompetition={() => {}} onSwitchToJudgeView={() => {}} />);
    expect(screen.getByLabelText('Assigned booth')).toBeInTheDocument();
  });
});

describe('Competition Rounds with booths hidden', () => {
  const show = (c: Competition, hideBooths?: boolean) =>
    render(
      <RoundManager
        rounds={c.rounds}
        activeRoundId={round1(c).id}
        onSelectRound={() => {}}
        onUpdateRoundStatus={() => {}}
        onCloneRound1ToRound2={() => {}}
        onUpdateBoothCategories={() => {}}
        competition={c}
        hideBooths={hideBooths}
      />
    );

  it('no Booths list to edit for Round 1', () => {
    const { container } = show(ehCompetition(), true);
    expect(screen.queryByText('Booths (Round 1):')).not.toBeInTheDocument();
    noBoothWords(container);
  });

  it('the Booths list still shows when Round 1 is not a PIN round', () => {
    show(storageService.getCompetition());
    expect(screen.getByText('Booths (Round 1):')).toBeInTheDocument();
  });
});

describe('Give Classic bonus with booths hidden', () => {
  it('no "Booth" column', () => {
    const c = ehCompetition();
    render(<RegionalBonusPanel competition={c} onSelectWinningRegion={() => {}} hideBooths />);
    const table = screen.getByRole('table');
    noBoothWords(table);
    expect(within(table).getByText('Team Name')).toBeInTheDocument();
  });
});

describe('The results export with booths hidden', () => {
  it('says "Group" and "Total", not "Booth"', () => {
    const header = resultsHeader(true);
    expect(header.join(',')).not.toMatch(/booth/i);
    expect(header).toContain('Group');
    expect(header).toContain('Total');
    expect(header).toHaveLength(resultsHeader(false).length);
  });

  it("is unchanged when Round 1 isn't a PIN round", () => {
    expect(resultsHeader(false)).toEqual([
      'Round', 'Round status', 'Rank', 'Team', 'School', 'Region', 'Booth', 'Scores in', 'Judges',
      'Judges total', 'Give Classic bonus', 'Total (booth total in Round 1)', 'Results confirmed by', 'Confirmed at',
    ]);
  });
});
