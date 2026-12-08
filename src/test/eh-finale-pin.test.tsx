import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';
import { storageService, DATA_CHANGED_EVENT } from '../services/storageService';
import type { CloudState, PinSignInResult } from '../services/cloud';
import type { Competition, Round, RoundStatus } from '../types';
import { judgePinRound, pinSignInJudges } from '../services/judgePins';

// EH Pitch Finale: PIN sign-in for Rounds 2 and 3, like Round 1. Each finale
// judge signs in with their own PIN, for the round on their panel. The
// database rules already work per round (pinRounds, the round's PIN list,
// sessions); this is the app side. Round 1's sign-in must not change.
// Practice data only: made-up Judge C, D and E, PIN 0000.

const judgePinSignIn = vi.fn<(judgeId: string, roundId: string, pin: string) => Promise<PinSignInResult>>();
const saveJudgePin = vi.fn().mockResolvedValue(true);
const unlockJudgePin = vi.fn().mockResolvedValue(true);
const watchRoundPins = vi.fn((_roundId: string) => () => {});
const watchSignedInDevices = vi.fn((_roundId: string) => () => {});
let cloudState: CloudState;

vi.mock('../services/cloud', () => ({
  useCloudState: () => cloudState,
  staffSignOut: vi.fn(),
  saveViewer: vi.fn(),
  removeViewer: vi.fn(),
  staffWatchStatus: vi.fn(),
  viewerSignIn: vi.fn(),
  viewerSignOut: vi.fn(),
  staffSignIn: vi.fn(),
  watchRoundPins: (roundId: string) => watchRoundPins(roundId),
  saveJudgePin: (...a: unknown[]) => saveJudgePin(...a),
  setPinRound: vi.fn().mockResolvedValue(true),
  judgePinSignIn: (judgeId: string, roundId: string, pin: string) => judgePinSignIn(judgeId, roundId, pin),
  judgePinSignOut: vi.fn().mockResolvedValue(true),
  watchPinTries: () => () => {},
  unlockJudgePin: (...a: unknown[]) => unlockJudgePin(...a),
  watchRoundRecord: () => () => {},
  watchEntries: () => () => {},
  saveEntry: vi.fn().mockResolvedValue(null),
  watchSignedInDevices: (roundId: string) => watchSignedInDevices(roundId),
  signOutJudgeEverywhere: vi.fn().mockResolvedValue(1),
  writeRubricLimits: vi.fn().mockResolvedValue(true),
  setRoundCloseAt: vi.fn().mockResolvedValue(true),
}));

import App from '../App';

const R2 = 'round-2';
const R3 = 'round-3';

const baseCloud = (patch: Partial<CloudState> = {}): CloudState => ({
  enabled: true,
  signedIn: true,
  isStaff: false,
  connected: true,
  sends: {},
  statusMarks: [],
  viewers: [],
  pinRounds: { 'round-1': true, [R2]: true, [R3]: true },
  roundPins: {},
  pinTries: {},
  judgeSession: null,
  pinScoresReady: true,
  rubricLimits: {},
  roundCloseAt: {},
  roundGrace: {},
  pinDeadline: null,
  round1Sections: [],
  conflicts: {},
  signedInDevices: {},
  signedOutByStaff: false,
  entries: {},
  clockOffsetMs: 0,
  ...patch,
});

// Round 1 (booth), Round 2 and Round 3 hand-picked; Judge C on Round 2,
// Judge D on both, Judge E on Round 3. The seed's other finale judges go.
const setUp = (status: Record<string, RoundStatus>) => {
  const c = storageService.getCompetition();
  const r2 = c.rounds.find((r) => r.id === R2)!;
  const r3: Round = { ...JSON.parse(JSON.stringify(r2)), id: R3, name: 'Round 3 - Top 5' };
  const comp: Competition = {
    ...c,
    rounds: [...c.rounds.map((r) => (r.id === R2 ? { ...r, name: 'Round 2 - Top 10' } : r)), r3].map((r) => ({
      ...r,
      status: status[r.id] ?? 'draft',
      ...(r.roundType === 'finale' ? { teamIds: r.id === R2 ? [c.teams[0].id, c.teams[1].id] : [c.teams[0].id] } : {}),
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
const round1Name = () => storageService.getCompetition().judges.find((j) => j.roster !== 'finale')!.name;
const nameButtons = () => screen.queryAllByRole('button').map((b) => b.textContent?.trim() ?? '');

beforeEach(() => {
  localStorage.clear();
  storageService.resetToDefaults();
  judgePinSignIn.mockReset();
  saveJudgePin.mockClear();
  unlockJudgePin.mockClear();
  watchRoundPins.mockClear();
  watchSignedInDevices.mockClear();
});
afterEach(() => {
  window.location.hash = '';
});

describe('Which round the PIN screen is for', () => {
  // Today's choice, copied from App.tsx before this change: Round 1 only.
  const today = (comp: Competition, pinRounds: Record<string, boolean>) => {
    if (comp.rounds.some((r) => r.roundType === 'finale' && r.status === 'live')) return undefined;
    const isPin = (r: Round) => r.roundType !== 'finale' && !!pinRounds[r.id];
    return (
      comp.rounds.find((r) => r.status === 'live' && isPin(r)) ??
      (comp.rounds.some((r) => r.status === 'live' && r.roundType !== 'finale')
        ? undefined
        : comp.rounds.find((r) => r.status === 'draft' && isPin(r)))
    );
  };
  const statuses: RoundStatus[] = ['draft', 'live', 'completed'];
  const every = function* () {
    for (const s1 of statuses) for (const s2 of statuses) for (const s3 of statuses) for (const p1 of [true, false]) {
      yield { status: { 'round-1': s1, [R2]: s2, [R3]: s3 }, p1 };
    }
  };

  it('with the finale rounds not PIN rounds, every case is exactly as today (Round 1 unchanged)', () => {
    let n = 0;
    for (const { status, p1 } of every()) {
      const comp = setUp(status);
      const pins = { 'round-1': p1 };
      expect(judgePinRound(comp, pins)?.id, JSON.stringify({ status, p1 })).toBe(today(comp, pins)?.id);
      n++;
    }
    expect(n).toBe(54);
  });

  it('with the finale rounds PIN rounds too, whenever today shows Round 1 it still shows Round 1', () => {
    for (const { status, p1 } of every()) {
      const comp = setUp(status);
      const old = today(comp, { 'round-1': p1 });
      if (old) expect(judgePinRound(comp, { 'round-1': p1, [R2]: true, [R3]: true })?.id).toBe(old.id);
    }
  });

  it('the open finale PIN round; before it opens, the next Draft one; never while Round 1 is open', () => {
    const pins = { 'round-1': true, [R2]: true, [R3]: true };
    expect(judgePinRound(setUp({ 'round-1': 'completed', [R2]: 'live' }), pins)?.id).toBe(R2);
    expect(judgePinRound(setUp({ 'round-1': 'completed' }), pins)?.id).toBe(R2);
    expect(judgePinRound(setUp({ 'round-1': 'completed', [R2]: 'completed' }), pins)?.id).toBe(R3);
    expect(judgePinRound(setUp({ 'round-1': 'completed', [R2]: 'completed', [R3]: 'live' }), pins)?.id).toBe(R3);
    expect(judgePinRound(setUp({ 'round-1': 'live' }), pins)?.id).toBe('round-1');
    // A finale round that isn't a PIN round keeps the tap-your-name sign-in.
    expect(judgePinRound(setUp({ 'round-1': 'completed', [R2]: 'live' }), { 'round-1': true })).toBeUndefined();
  });

  it("a finale PIN round lists its own panel; Round 1 lists the Round 1 judges, as today", () => {
    const comp = setUp({ 'round-1': 'completed', [R2]: 'live' });
    expect(pinSignInJudges(comp, comp.rounds.find((r) => r.id === R2)!).map((j) => j.name)).toEqual(['Judge C', 'Judge D']);
    expect(pinSignInJudges(comp, comp.rounds.find((r) => r.id === R3)!).map((j) => j.name)).toEqual(['Judge D', 'Judge E']);
    expect(pinSignInJudges(comp, comp.rounds[0]).every((j) => j.roster !== 'finale')).toBe(true);
  });
});

describe('A finale judge signs in with their PIN', () => {
  beforeEach(() => {
    window.location.hash = '#/judge';
  });

  it('Round 2 open: only the Round 2 panel is listed, and a name asks for the PIN', async () => {
    setUp({ 'round-1': 'completed', [R2]: 'live' });
    cloudState = baseCloud();
    render(<App />);
    const names = nameButtons();
    expect(names).toContain('Judge C');
    expect(names).toContain('Judge D');
    expect(names).not.toContain('Judge E');
    expect(names).not.toContain(round1Name());
    fireEvent.click(screen.getByRole('button', { name: 'Judge C' }));
    expect(screen.getByText('Enter your 4-digit PIN.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Submit Score/ })).not.toBeInTheDocument();
    judgePinSignIn.mockResolvedValue('ok');
    fireEvent.change(screen.getByLabelText('PIN'), { target: { value: '0000' } });
    fireEvent.click(screen.getByRole('button', { name: /Sign in/ }));
    await waitFor(() => expect(judgePinSignIn).toHaveBeenCalledWith('judge-c', R2, '0000'));
  });

  it('signed in: scores the picked teams, with no Round 1 video or written sections', () => {
    const comp = setUp({ 'round-1': 'completed', [R2]: 'live' });
    cloudState = baseCloud({ judgeSession: { judgeId: 'judge-c', roundId: R2 } });
    render(<App />);
    expect(screen.getByRole('button', { name: /Submit Score/ })).toBeInTheDocument();
    expect(within(screen.getByRole('group', { name: 'Teams' })).getAllByRole('button')).toHaveLength(2);
    expect(screen.queryByRole('region', { name: 'Pitch video' })).not.toBeInTheDocument();
    expect(screen.getAllByText(comp.teams[0].name).length).toBeGreaterThan(0);
  });

  it('before Round 2 opens, judges can sign in; they see "not open" until staff open it', () => {
    setUp({ 'round-1': 'completed' });
    cloudState = baseCloud();
    const view = render(<App />);
    expect(nameButtons()).toContain('Judge C');
    expect(screen.queryByRole('button', { name: 'Judge E' })).not.toBeInTheDocument();
    cloudState = baseCloud({ judgeSession: { judgeId: 'judge-c', roundId: R2 } });
    view.rerender(<App />);
    expect(screen.getByText('No round is open for scoring right now')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Submit Score/ })).not.toBeInTheDocument();
  });

  it("a Round 2 sign-in doesn't carry into Round 3: Round 3's panel is listed, and the PIN is asked again", () => {
    setUp({ 'round-1': 'completed', [R2]: 'completed', [R3]: 'live' });
    cloudState = baseCloud({ judgeSession: { judgeId: 'judge-d', roundId: R2 } });
    render(<App />);
    expect(screen.queryByRole('button', { name: /Submit Score/ })).not.toBeInTheDocument();
    expect(nameButtons()).toContain('Judge D');
    expect(nameButtons()).toContain('Judge E');
    expect(nameButtons()).not.toContain('Judge C');
  });

  it("a name picked for Round 2 isn't kept for Round 3 unless that judge is on Round 3's panel", () => {
    setUp({ 'round-1': 'completed', [R2]: 'live' });
    cloudState = baseCloud();
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Judge C' }));
    expect(screen.getByText('Enter your 4-digit PIN.')).toBeInTheDocument();
    // Staff close Round 2 and open Round 3 (Judge C is on Round 2 only).
    act(() => {
      setUp({ 'round-1': 'completed', [R2]: 'completed', [R3]: 'live' });
      window.dispatchEvent(new Event(DATA_CHANGED_EVENT));
    });
    expect(screen.queryByText('Enter your 4-digit PIN.')).not.toBeInTheDocument();
    expect(nameButtons()).toContain('Judge E');
    expect(nameButtons()).not.toContain('Judge C');
  });

  it('a finale round that is not a PIN round keeps the tap-your-name sign-in', () => {
    setUp({ 'round-1': 'completed', [R2]: 'live' });
    cloudState = baseCloud({ pinRounds: { 'round-1': true } });
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Judge C' }));
    expect(screen.queryByText('Enter your 4-digit PIN.')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Submit Score/ })).toBeInTheDocument();
  });
});

describe('Finale PINs on the admin page', () => {
  beforeEach(() => {
    window.location.hash = '#/staff';
  });
  const openTab = (name: RegExp) => fireEvent.click(screen.getAllByRole('button', { name }).find((b) => b.closest('div.flex-wrap'))!);

  it("Round 2's tab: its panel's PINs, Show PINs, Save PIN, Unlock and Sign out everywhere", async () => {
    setUp({ 'round-1': 'completed', [R2]: 'live' });
    cloudState = baseCloud({
      isStaff: true,
      roundPins: { 'judge-c': '1357' },
      pinTries: { 'judge-c': 5 },
      signedInDevices: { 'judge-c': 1 },
    });
    render(<App />);
    openTab(/^Round 2 - Top 10/);
    const section = screen.getByRole('region', { name: 'Judge PINs' });
    expect(within(section).getByText(/Judge PINs \(Round 2 - Top 10\)/)).toBeInTheDocument();
    expect(watchRoundPins).toHaveBeenCalledWith(R2);
    expect(watchSignedInDevices).toHaveBeenCalledWith(R2);
    expect(within(section).getByText('Judge C')).toBeInTheDocument();
    expect(within(section).getByText('Judge D')).toBeInTheDocument();
    expect(within(section).queryByText('Judge E')).not.toBeInTheDocument();
    expect(within(section).queryByText(round1Name())).not.toBeInTheDocument();
    // Judges join a finale panel on the Judge Roster; no close time.
    expect(within(section).queryByLabelText('Judge name')).not.toBeInTheDocument();
    expect(within(section).queryByRole('form', { name: 'Scores due' })).not.toBeInTheDocument();
    expect(within(section).queryByText(/No close time is set/)).not.toBeInTheDocument();
    // A judge ticked for the round but with no PIN yet: say what to do.
    expect(within(section).getByText('No PIN yet: save one here')).toBeInTheDocument();
    expect(within(section).queryByText(/not on this round's list/)).not.toBeInTheDocument();

    fireEvent.click(within(section).getByRole('button', { name: 'Show PINs' }));
    expect(within(section).getByLabelText('PIN for Judge C')).toHaveTextContent('1357');

    fireEvent.change(within(section).getByLabelText('New PIN for Judge D'), { target: { value: '2468' } });
    fireEvent.click(within(section).getByRole('button', { name: 'Save PIN for Judge D' }));
    await waitFor(() => expect(saveJudgePin).toHaveBeenCalledWith(R2, 'judge-d', 'Judge D', '2468'));

    fireEvent.click(within(section).getByRole('button', { name: 'Unlock Judge C' }));
    await waitFor(() => expect(unlockJudgePin).toHaveBeenCalledWith('judge-c'));
    expect(within(section).getByRole('button', { name: 'Sign out Judge C everywhere' })).toBeEnabled();
  });

  it("Round 1's tab keeps its own PIN panel exactly as before: add a judge, close time", () => {
    setUp({ 'round-1': 'live' });
    cloudState = baseCloud({ isStaff: true });
    render(<App />);
    const section = screen.getByRole('region', { name: 'Judge PINs' });
    expect(within(section).getByLabelText('Judge name')).toBeInTheDocument();
    expect(within(section).getByRole('form', { name: 'Scores due' })).toBeInTheDocument();
    expect(within(section).queryByText('Judge C')).not.toBeInTheDocument();
  });
});
