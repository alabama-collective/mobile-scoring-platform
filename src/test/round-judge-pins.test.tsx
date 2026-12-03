import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { RoundJudgePins, type RoundJudgePinsProps } from '../components/RoundJudgePins';
import { isValidPin, PIN_HELP } from '../services/judgePins';
import { rubricLimitsFor } from '../services/judgeScores';
import { CLOSE_TIME_HELP } from '../components/RoundJudgePins';
import type { Judge, Round } from '../types';

// EH Round 1 judge PINs on the staff page (docs/eh-round1-data-design.md).
// Practice data only: Judge A, Judge B, PIN 0000.

const JUDGE_A: Judge = { id: 'judge-a', name: 'Judge A' };
const JUDGE_B: Judge = { id: 'judge-b', name: 'Judge B' };
const round = (status: Round['status'] = 'draft'): Round => ({
  id: 'round-1',
  name: 'Round 1',
  roundType: 'booth',
  status,
  rubric: { criteria: [] } as unknown as Round['rubric'],
  isLocked: false,
});

const setup = (props: Partial<RoundJudgePinsProps> = {}) => {
  const all: RoundJudgePinsProps = {
    enabled: true,
    round: round(),
    judges: [JUDGE_A, JUDGE_B],
    pins: { 'judge-a': '0000' },
    isPinRound: false,
    tries: {},
    onAddJudge: vi.fn().mockResolvedValue(true),
    onSavePin: vi.fn().mockResolvedValue(true),
    onTogglePinRound: vi.fn().mockResolvedValue(true),
    onUnlock: vi.fn().mockResolvedValue(true),
    onWriteRubricCopy: vi.fn().mockResolvedValue(true),
    onSaveCloseAt: vi.fn().mockResolvedValue(true),
    ...props,
  };
  render(<RoundJudgePins {...all} />);
  return all;
};

const add = (name: string, pin: string) => {
  fireEvent.change(screen.getByLabelText('Judge name'), { target: { value: name } });
  fireEvent.change(screen.getByLabelText('PIN'), { target: { value: pin } });
  fireEvent.click(screen.getByRole('button', { name: /Add/ }));
};

describe('Judge PINs: adding a judge', () => {
  it('adds a judge with a PIN that starts with 0, kept as text', async () => {
    const p = setup({ judges: [JUDGE_B], pins: {} });
    add('Judge A', '0000');
    await waitFor(() => expect(p.onAddJudge).toHaveBeenCalledWith('Judge A', '0000'));
    const pin = (p.onAddJudge as ReturnType<typeof vi.fn>).mock.calls[0][1];
    expect(typeof pin).toBe('string');
    expect(await screen.findByText('Judge A added with a PIN.')).toBeInTheDocument();
  });

  it('refuses a PIN that is not exactly 4 digits', async () => {
    const p = setup({ judges: [], pins: {} });
    for (const bad of ['123', '']) {
      add('Judge A', bad);
      expect(await screen.findByText(PIN_HELP)).toBeInTheDocument();
    }
    expect(p.onAddJudge).not.toHaveBeenCalled();
    // Letters are dropped as staff type, and the box stops at 4 digits
    fireEvent.change(screen.getByLabelText('PIN'), { target: { value: '12a4' } });
    expect(screen.getByLabelText('PIN')).toHaveValue('124');
    fireEvent.change(screen.getByLabelText('PIN'), { target: { value: '12345' } });
    expect(screen.getByLabelText('PIN')).toHaveValue('1234');
    expect(isValidPin('12a4')).toBe(false);
    expect(isValidPin('0000')).toBe(true);
  });

  it('refuses the same name twice, ignoring spacing and capitals', async () => {
    const p = setup();
    add('  judge   a ', '1234');
    expect(await screen.findByText(/Judge A is already on this list/)).toBeInTheDocument();
    expect(p.onAddJudge).not.toHaveBeenCalled();
  });
});

describe('Judge PINs: setting and changing a PIN', () => {
  it('changes Judge A from 0000 to 0427', async () => {
    const p = setup();
    fireEvent.change(screen.getByLabelText('New PIN for Judge A'), { target: { value: '0427' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save PIN for Judge A' }));
    await waitFor(() => expect(p.onSavePin).toHaveBeenCalledWith('judge-a', 'Judge A', '0427'));
    expect(await screen.findByText('PIN saved for Judge A.')).toBeInTheDocument();
  });

  it('refuses a short PIN on a judge row', async () => {
    const p = setup();
    fireEvent.change(screen.getByLabelText('New PIN for Judge B'), { target: { value: '12' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save PIN for Judge B' }));
    expect(await screen.findByText(PIN_HELP)).toBeInTheDocument();
    expect(p.onSavePin).not.toHaveBeenCalled();
  });

  it('hides PINs until staff press Show PINs', () => {
    setup();
    expect(screen.queryByText('0000')).not.toBeInTheDocument();
    expect(screen.getByLabelText('PIN for Judge A')).toHaveTextContent('••••');
    fireEvent.click(screen.getByRole('button', { name: 'Show PINs' }));
    expect(screen.getByLabelText('PIN for Judge A')).toHaveTextContent('0000');
    fireEvent.click(screen.getByRole('button', { name: 'Hide PINs' }));
    expect(screen.queryByText('0000')).not.toBeInTheDocument();
  });

  it('shows a judge with no PIN as not on the Round 1 list', () => {
    setup();
    expect(screen.getByText('No PIN yet: not on the Round 1 list')).toBeInTheDocument();
    expect(screen.getByText('1 of 2 judges have a PIN.')).toBeInTheDocument();
  });
});

describe('Judge PINs: the PIN round switch', () => {
  afterEach(() => vi.restoreAllMocks());

  it('shows whether the round is a PIN round and turns it on', async () => {
    const p = setup();
    const sw = screen.getByRole('switch', { name: 'PIN sign-in for this round' });
    expect(sw).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(sw);
    await waitFor(() => expect(p.onTogglePinRound).toHaveBeenCalledWith(true));
    expect(await screen.findByText('PIN sign-in is on for Round 1.')).toBeInTheDocument();
  });

  it('turns it off', async () => {
    const p = setup({ isPinRound: true });
    const sw = screen.getByRole('switch', { name: 'PIN sign-in for this round' });
    expect(sw).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(sw);
    await waitFor(() => expect(p.onTogglePinRound).toHaveBeenCalledWith(false));
  });

  it('asks first on an open round, and changes nothing if staff say no', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const p = setup({ round: round('live') });
    fireEvent.click(screen.getByRole('switch', { name: 'PIN sign-in for this round' }));
    expect(confirm).toHaveBeenCalled();
    expect(p.onTogglePinRound).not.toHaveBeenCalled();
  });
});

describe('Judge PINs: locked names and Unlock', () => {
  it('shows Judge A as locked after 5 wrong tries, and only Judge A', () => {
    setup({ tries: { 'judge-a': 5 } });
    expect(screen.getByLabelText('Judge A is locked')).toHaveTextContent('Locked');
    expect(screen.queryByLabelText('Judge B is locked')).not.toBeInTheDocument();
  });

  it('shows wrong tries before the lock, with no Locked badge', () => {
    setup({ tries: { 'judge-a': 2, 'judge-b': 1 } });
    expect(screen.getByText('2 wrong tries')).toBeInTheDocument();
    expect(screen.getByText('1 wrong try')).toBeInTheDocument();
    expect(screen.queryByText('Locked')).not.toBeInTheDocument();
  });

  it('turns Unlock off for a judge with no tries', () => {
    setup({ tries: { 'judge-a': 5 } });
    expect(screen.getByRole('button', { name: 'Unlock Judge A' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Unlock Judge B' })).toBeDisabled();
  });

  it('Unlock resets Judge A and says so', async () => {
    const p = setup({ tries: { 'judge-a': 5 } });
    fireEvent.click(screen.getByRole('button', { name: 'Unlock Judge A' }));
    await waitFor(() => expect(p.onUnlock).toHaveBeenCalledWith('judge-a'));
    expect(await screen.findByText('Judge A is unlocked. They can enter their PIN again.')).toBeInTheDocument();
  });

  it('says so when the database refuses the unlock', async () => {
    setup({ tries: { 'judge-a': 5 }, onUnlock: vi.fn().mockResolvedValue(false) });
    fireEvent.click(screen.getByRole('button', { name: 'Unlock Judge A' }));
    expect(await screen.findByText('The database did not save that.')).toBeInTheDocument();
  });

  it('counts locked judges in the summary line', () => {
    setup({ tries: { 'judge-a': 5, 'judge-b': 3 } });
    expect(screen.getByText(/1 of 2 judges have a PIN\./)).toHaveTextContent('1 of 2 judges have a PIN. · 1 locked');
  });

  it('shows no locked count when nobody is locked', () => {
    setup({ tries: { 'judge-a': 4 } });
    expect(screen.queryByText(/locked/)).not.toBeInTheDocument();
  });
});

describe('Judge PINs without the shared database', () => {
  it('says so and offers no form or switch', () => {
    setup({ enabled: false });
    expect(screen.getByText(/needs the shared database/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Judge name')).not.toBeInTheDocument();
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
  });
});

describe('Judge PINs: close time (Central time)', () => {
  it('shows the saved close time in Central time, in the boxes and in words', () => {
    setup({ closeAt: '2027-01-05T23:00:00.000Z' });
    expect(screen.getByLabelText('Scores due date (Central time)')).toHaveValue('2027-01-05');
    expect(screen.getByLabelText('Scores due time (Central time)')).toHaveValue('17:00');
    expect(screen.getByText('Scores due Tue, Jan 5, 2027, 5:00 PM CT')).toBeInTheDocument();
  });

  it('saves Jan 5, 2027 at 5:00 PM Central as 2027-01-05T23:00:00Z', async () => {
    const p = setup({ closeAt: null });
    expect(screen.getByText('No close time set')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Scores due date (Central time)'), { target: { value: '2027-01-05' } });
    fireEvent.change(screen.getByLabelText('Scores due time (Central time)'), { target: { value: '17:00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save close time' }));
    await waitFor(() => expect(p.onSaveCloseAt).toHaveBeenCalledWith('2027-01-05T23:00:00.000Z'));
    expect(await screen.findByText('Close time saved: Tue, Jan 5, 2027, 5:00 PM CT.')).toBeInTheDocument();
  });

  it('refuses a blank date', async () => {
    const p = setup({ closeAt: null });
    fireEvent.change(screen.getByLabelText('Scores due time (Central time)'), { target: { value: '17:00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save close time' }));
    expect(await screen.findByText(CLOSE_TIME_HELP)).toBeInTheDocument();
    expect(p.onSaveCloseAt).not.toHaveBeenCalled();
  });
});

describe('Judge PINs: setup warnings for a PIN round', () => {
  const r = round();
  it('warns when the rubric copy or the close time is missing, and the button writes the copy', async () => {
    const p = setup({ isPinRound: true, storedLimits: undefined, closeAt: null });
    const list = screen.getByRole('list', { name: 'PIN round setup warnings' });
    expect(list).toHaveTextContent("Judges can't save scores yet: this round's rubric copy is missing or out of date.");
    expect(list).toHaveTextContent('No close time is set');
    fireEvent.click(screen.getByRole('button', { name: 'Write rubric copy now' }));
    await waitFor(() => expect(p.onWriteRubricCopy).toHaveBeenCalled());
    expect(await screen.findByText('Rubric copy saved for Round 1. Judges can save scores.')).toBeInTheDocument();
  });

  it('shows no warnings once both are in place', () => {
    setup({ isPinRound: true, storedLimits: rubricLimitsFor(r), closeAt: '2027-01-05T23:00:00.000Z' });
    expect(screen.queryByRole('list', { name: 'PIN round setup warnings' })).not.toBeInTheDocument();
  });

  it('shows no warnings for a round that is not a PIN round', () => {
    setup({ isPinRound: false, storedLimits: undefined, closeAt: null });
    expect(screen.queryByRole('list', { name: 'PIN round setup warnings' })).not.toBeInTheDocument();
  });

  it('will not turn on PIN sign-in for a rubric over 8 categories', async () => {
    const big: Round = {
      ...r,
      rubric: { criteria: Array.from({ length: 9 }, (_, i) => ({ id: `c${i}`, title: `C${i}`, maxPoints: 5 })) } as unknown as Round['rubric'],
    };
    const p = setup({ round: big });
    fireEvent.click(screen.getByRole('switch', { name: 'PIN sign-in for this round' }));
    expect(await screen.findByText(/more than 8 rubric categories, so it cannot be a PIN round/)).toBeInTheDocument();
    expect(p.onTogglePinRound).not.toHaveBeenCalled();
  });
});
