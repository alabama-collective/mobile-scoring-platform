import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { RoundJudgePins, type RoundJudgePinsProps } from '../components/RoundJudgePins';
import { isValidPin, PIN_HELP } from '../services/judgePins';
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
