import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { RoundJudgePins, type RoundJudgePinsProps } from '../components/RoundJudgePins';
import type { Judge, Round } from '../types';

// Staff "Sign out everywhere" (PIN rounds): next to each judge's Unlock, how
// many devices they are signed in on, and a button that removes every one of
// their sign-ins after a confirm. Practice data only: Judge A, Judge B.

const JUDGE_A: Judge = { id: 'judge-a', name: 'Judge A' };
const JUDGE_B: Judge = { id: 'judge-b', name: 'Judge B' };
const round: Round = {
  id: 'round-1',
  name: 'Round 1',
  roundType: 'booth',
  status: 'live',
  rubric: { criteria: [] } as unknown as Round['rubric'],
  isLocked: false,
};

const setup = (props: Partial<RoundJudgePinsProps> = {}) => {
  const all: RoundJudgePinsProps = {
    enabled: true,
    round,
    judges: [JUDGE_A, JUDGE_B],
    pins: { 'judge-a': '0000', 'judge-b': '0001' },
    isPinRound: true,
    tries: {},
    onAddJudge: vi.fn().mockResolvedValue(true),
    onSavePin: vi.fn().mockResolvedValue(true),
    onTogglePinRound: vi.fn().mockResolvedValue(true),
    onUnlock: vi.fn().mockResolvedValue(true),
    onWriteRubricCopy: vi.fn().mockResolvedValue(true),
    onSaveCloseAt: vi.fn().mockResolvedValue(true),
    devices: { 'judge-a': 2 },
    onSignOutEverywhere: vi.fn().mockResolvedValue(2),
    ...props,
  };
  render(<RoundJudgePins {...all} />);
  return all;
};
const button = (name: string) => screen.getByRole('button', { name: `Sign out ${name} everywhere` });

afterEach(() => vi.restoreAllMocks());

describe('Sign out everywhere', () => {
  it("shows how many devices each judge is signed in on, next to Unlock", () => {
    setup({ devices: { 'judge-a': 2, 'judge-b': 1 } });
    expect(screen.getByLabelText('Devices Judge A is signed in on')).toHaveTextContent('Signed in on 2 devices');
    expect(screen.getByLabelText('Devices Judge B is signed in on')).toHaveTextContent('Signed in on 1 device');
    const row = screen.getByRole('button', { name: 'Unlock Judge A' }).parentElement!;
    expect(row).toContainElement(button('Judge A'));
  });

  it('a judge on no device shows "Not signed in", and the button is off', () => {
    setup();
    expect(screen.getByLabelText('Devices Judge B is signed in on')).toHaveTextContent('Not signed in');
    expect(button('Judge B')).toBeDisabled();
    expect(button('Judge A')).toBeEnabled();
  });

  it('cancelling the confirm signs no one out', () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const p = setup();
    fireEvent.click(button('Judge A'));
    expect(confirm).toHaveBeenCalledWith("Sign Judge A out on every device? Anything they haven't saved on those devices is lost.");
    expect(p.onSignOutEverywhere).not.toHaveBeenCalled();
  });

  it('confirming signs the judge out on every device and says how many', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const p = setup();
    fireEvent.click(button('Judge A'));
    expect(p.onSignOutEverywhere).toHaveBeenCalledWith('judge-a');
    await waitFor(() => expect(screen.getByText('Judge A is signed out on 2 devices.')).toBeInTheDocument());
  });

  it('a refusal from the database says so', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    setup({ onSignOutEverywhere: vi.fn().mockResolvedValue(null) });
    fireEvent.click(button('Judge A'));
    await waitFor(() =>
      expect(screen.getByText('The database did not save that. Check the connection and try again.')).toBeInTheDocument()
    );
  });

  it("rounds that aren't PIN rounds show no count and no button", () => {
    setup({ isPinRound: false });
    expect(screen.queryByText(/Signed in on|Not signed in/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /everywhere/ })).not.toBeInTheDocument();
  });
});
