import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { storageService } from '../services/storageService';
import type { Competition, Round } from '../types';
import type { CloudState } from '../services/cloud';

// EH Round 1 testing, step 4.7: on a laptop-width screen the team strip under
// the team name could not scroll to the first teams in Chrome and Firefox.
// The strip was a centred row inside its own scroll area, which pushes the
// first teams past the left edge, where no scroll reaches them.
// jsdom has no layout, so this checks the classes that cause it and that the
// open team is scrolled into view; the real browsers are checked separately.
// Practice data only: Test Team 1 to 28.

let cloudState: Partial<CloudState>;
vi.mock('../services/cloud', () => ({ useCloudState: () => cloudState }));

import { JudgeScoringPortal } from '../components/JudgeScoringPortal';

const JUDGE = 'judge-1';

const setUp = (count: number): { comp: Competition; round: Round } => {
  const c = storageService.getCompetition();
  const judge = c.judges.find((j) => j.id === JUDGE)!;
  const comp: Competition = {
    ...c,
    teams: Array.from({ length: count }, (_, i) => ({
      ...c.teams[0],
      id: `strip-team-${i + 1}`,
      name: `Test Team ${i + 1}`,
      boothCategory: judge.boothAssigned!,
    })),
    rounds: c.rounds.map((r) => ({ ...r, status: (r.roundType === 'finale' ? 'draft' : 'live') as Round['status'] })),
  };
  storageService.saveCompetition(comp);
  return { comp, round: comp.rounds.find((r) => r.roundType === 'booth')! };
};

const renderStrip = (count = 28) => {
  const { comp, round } = setUp(count);
  render(<JudgeScoringPortal competition={comp} activeRound={round} lockedJudgeId={JUDGE} pinRound />);
};

const teamButton = (n: number) => screen.getByRole('button', { name: new RegExp(`^#${n} Test\\b`) });
const strip = () => screen.getByRole('group', { name: 'Teams' });

beforeEach(() => {
  localStorage.clear();
  storageService.resetToDefaults();
  cloudState = { enabled: true, connected: true, sends: {} };
});
afterEach(() => vi.restoreAllMocks());

describe('The team strip reaches every team at any width', () => {
  it('the scroll area never centres its row (that hides the first teams); the row inside centres itself only when it fits', () => {
    renderStrip();
    expect(strip().className).toMatch(/\boverflow-x-auto\b/);
    expect(strip().className).not.toMatch(/justify-center/);
    const row = teamButton(1).parentElement!;
    expect(row).not.toBe(strip());
    expect(row.className).toMatch(/\bw-max\b/);
    expect(row.className).toMatch(/\bmx-auto\b/);
  });

  it('all 28 teams are in the strip, and the open one is marked', () => {
    renderStrip();
    for (let n = 1; n <= 28; n++) expect(teamButton(n)).toBeInTheDocument();
    expect(teamButton(1)).toHaveAttribute('aria-current', 'true');
    fireEvent.click(teamButton(28));
    expect(teamButton(28)).toHaveAttribute('aria-current', 'true');
    expect(teamButton(1)).not.toHaveAttribute('aria-current');
  });
});

describe('The open team scrolls into view in the strip, never the page', () => {
  // A 1,000-pixel strip showing 300 to 1,300 of a 3,000-pixel row: each
  // button is 100 pixels wide, team n starts at (n - 1) * 100.
  const layOut = () => {
    const s = strip();
    let scrollLeft = 300;
    Object.defineProperty(s, 'scrollLeft', { configurable: true, get: () => scrollLeft, set: (v) => (scrollLeft = v) });
    Object.defineProperty(s, 'clientWidth', { configurable: true, value: 1000 });
    s.getBoundingClientRect = () => ({ left: 0, right: 1000, width: 1000, top: 0, bottom: 30, height: 30, x: 0, y: 0, toJSON: () => ({}) });
    for (let n = 1; n <= 28; n++) {
      teamButton(n).getBoundingClientRect = () => {
        const l = (n - 1) * 100 - scrollLeft;
        return { left: l, right: l + 100, width: 100, top: 0, bottom: 30, height: 30, x: l, y: 0, toJSON: () => ({}) };
      };
    }
    const stripScroll = vi.fn((opts: ScrollToOptions) => (scrollLeft = opts.left ?? scrollLeft));
    s.scrollTo = stripScroll as unknown as typeof s.scrollTo;
    return { stripScroll, scrollLeft: () => scrollLeft };
  };

  it('opening Test Team 28, then Test Team 1, scrolls the strip to each, centred where it can be', () => {
    const pageScroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    renderStrip();
    const { stripScroll, scrollLeft } = layOut();

    fireEvent.click(teamButton(28));
    // Team 28 is at 2,700 to 2,800: centred means 2,750 - 500.
    expect(stripScroll).toHaveBeenLastCalledWith(expect.objectContaining({ left: 2250 }));
    expect(scrollLeft()).toBe(2250);

    fireEvent.click(teamButton(1));
    // Team 1 can't be centred: the strip goes back to its start.
    expect(stripScroll).toHaveBeenLastCalledWith(expect.objectContaining({ left: 0 }));
    expect(scrollLeft()).toBe(0);

    expect(pageScroll).not.toHaveBeenCalled();
  });
});
