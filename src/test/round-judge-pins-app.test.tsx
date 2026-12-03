import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { storageService } from '../services/storageService';

// EH Round 1 judge PINs on the admin page (docs/eh-round1-data-design.md).
// A judge added in the PIN section joins the Round 1 roster under the same id
// as their PIN record, and the PIN never goes into the competition record or
// the laptop's local storage. Practice data only: Judge A.

const saveJudgePin = vi.fn().mockResolvedValue(true);
const setPinRound = vi.fn().mockResolvedValue(true);
const watchRoundPins = vi.fn((_roundId: string) => () => {});
const watchPinTries = vi.fn(() => () => {});
const unlockJudgePin = vi.fn().mockResolvedValue(true);
let pinTries: Record<string, number> = {};

vi.mock('../services/cloud', () => ({
  useCloudState: () => ({
    enabled: true,
    signedIn: true,
    isStaff: true,
    connected: true,
    sends: {},
    statusMarks: [],
    viewers: [],
    pinRounds: {},
    roundPins: {},
    pinTries,
  }),
  staffSignOut: vi.fn(),
  saveViewer: vi.fn(),
  removeViewer: vi.fn(),
  staffWatchStatus: vi.fn(),
  viewerSignIn: vi.fn(),
  viewerSignOut: vi.fn(),
  staffSignIn: vi.fn(),
  watchRoundPins: (roundId: string) => watchRoundPins(roundId),
  saveJudgePin: (...a: unknown[]) => saveJudgePin(...a),
  setPinRound: (...a: unknown[]) => setPinRound(...a),
  watchPinTries: () => watchPinTries(),
  unlockJudgePin: (...a: unknown[]) => unlockJudgePin(...a),
}));

import App from '../App';

const PIN = '9731';

describe('Judge PINs on the admin page', () => {
  beforeEach(() => {
    localStorage.clear();
    window.location.hash = '#/staff';
    storageService.resetToDefaults();
    vi.spyOn(Date, 'now').mockReturnValue(1000);
    saveJudgePin.mockClear();
    setPinRound.mockClear();
    watchRoundPins.mockClear();
    watchPinTries.mockClear();
    // Set here, not only above: restoreAllMocks in afterEach clears it.
    unlockJudgePin.mockReset().mockResolvedValue(true);
    pinTries = {};
  });
  afterEach(() => {
    vi.restoreAllMocks();
    window.location.hash = '';
  });

  it('adds Judge A to the Round 1 roster and saves the PIN under the same judge id, only in the PIN record', async () => {
    // Record everything written to the laptop's storage
    const written: string[] = [];
    const setItem = localStorage.setItem.bind(localStorage);
    vi.spyOn(localStorage, 'setItem').mockImplementation((k: string, v: string) => {
      written.push(`${k}=${v}`);
      setItem(k, v);
    });
    render(<App />);
    const section = screen.getByRole('region', { name: 'Judge PINs' });
    const round1 = storageService.getCompetition().rounds.find((r) => r.roundType !== 'finale')!;
    expect(watchRoundPins).toHaveBeenCalledWith(round1.id);

    fireEvent.change(within(section).getByLabelText('Judge name'), { target: { value: 'Judge A' } });
    fireEvent.change(within(section).getByLabelText('PIN'), { target: { value: PIN } });
    fireEvent.click(within(section).getByRole('button', { name: /Add/ }));

    await waitFor(() => expect(saveJudgePin).toHaveBeenCalled());
    const judge = storageService.getCompetition().judges.find((j) => j.name === 'Judge A')!;
    expect(judge).toBeDefined();
    expect(judge.roster).toBeUndefined(); // a Round 1 judge, not a finale judge
    expect(saveJudgePin).toHaveBeenCalledWith(round1.id, judge.id, 'Judge A', PIN);

    // The PIN is nowhere in the competition record or the laptop's storage
    expect(JSON.stringify(storageService.getCompetition())).not.toContain(PIN);
    expect(written.length).toBeGreaterThan(0); // the new judge was saved locally...
    expect(written.join('\n')).not.toContain(PIN); // ...without the PIN
  });

  it('the switch marks the selected round as a PIN round', async () => {
    render(<App />);
    const round1 = storageService.getCompetition().rounds.find((r) => r.roundType !== 'finale')!;
    fireEvent.click(screen.getByRole('switch', { name: 'PIN sign-in for this round' }));
    await waitFor(() => expect(setPinRound).toHaveBeenCalledWith(round1.id, true));
  });

  it('shows a locked Round 1 judge, and Unlock resets them', async () => {
    // Judge A (judge-2, Morgan Hill in the practice data) has used all 5 tries.
    pinTries = { 'judge-2': 5 };
    render(<App />);
    expect(watchPinTries).toHaveBeenCalled();
    const section = screen.getByRole('region', { name: 'Judge PINs' });
    expect(within(section).getByLabelText('Morgan Hill is locked')).toBeInTheDocument();
    fireEvent.click(within(section).getByRole('button', { name: 'Unlock Morgan Hill' }));
    await waitFor(() => expect(unlockJudgePin).toHaveBeenCalledWith('judge-2'));
    expect(await within(section).findByText('Morgan Hill is unlocked. They can enter their PIN again.')).toBeInTheDocument();
  });
});
