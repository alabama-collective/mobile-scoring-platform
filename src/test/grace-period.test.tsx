import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { RoundManager, GRACE_CLOSE_WARNING, type GraceControls } from '../components/RoundManager';
import { storageService } from '../services/storageService';
import type { Round } from '../types';

// EH Round 1 grace period (docs/eh-round1-data-design.md): the yellow staff
// button beside Open Round and Close Round. Practice data only: Judge A,
// Judge B.
const CLOSE_AT = '2027-01-05T23:00:00.000Z';
const GRACE_END = '2027-01-07T05:59:00.000Z';

const liveRound = (): Round => {
  const r = storageService.getCompetition().rounds.find((x) => x.roundType !== 'finale')!;
  return { ...r, status: 'live', isLocked: true };
};

const setup = (opts: { grace?: Partial<GraceControls> | null; round?: Round } = {}) => {
  const round = opts.round ?? liveRound();
  const controls: GraceControls = {
    closeAt: CLOSE_AT,
    graces: {},
    judgeNames: { 'judge-a': 'Judge A', 'judge-b': 'Judge B' },
    needing: vi.fn(() => [
      { id: 'judge-a', name: 'Judge A' },
      { id: 'judge-b', name: 'Judge B' },
    ]),
    onStart: vi.fn().mockResolvedValue(true),
    onEnd: vi.fn().mockResolvedValue(true),
    ...opts.grace,
  };
  const onUpdateRoundStatus = vi.fn();
  render(
    <RoundManager
      rounds={[round]}
      activeRoundId={round.id}
      onSelectRound={() => {}}
      onUpdateRoundStatus={onUpdateRoundStatus}
      onCloneRound1ToRound2={() => {}}
      grace={opts.grace === null ? undefined : controls}
    />
  );
  return { controls, onUpdateRoundStatus };
};
const graceButton = () => screen.getByRole('button', { name: /grace period/i });

beforeEach(() => {
  localStorage.clear();
  storageService.resetToDefaults();
  // After the close time, during the grace day.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2027-01-06T15:00:00Z'));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('Grace period button', () => {
  it('shows beside Open Round and Close Round only when the app gives it (PIN round with a close time)', () => {
    setup({ grace: null });
    expect(screen.queryByRole('button', { name: /grace period/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Close Round/ })).toBeInTheDocument();
  });

  it('is turned off until the close time has passed', () => {
    vi.setSystemTime(new Date('2027-01-05T22:59:00Z'));
    setup();
    expect(graceButton()).toBeDisabled();
    expect(screen.getByText('Grace period is available after the close time, Tue, Jan 5, 2027, 5:00 PM CT.')).toBeInTheDocument();
  });

  it('is turned off while the round is not open', () => {
    setup({ round: { ...liveRound(), status: 'completed' } });
    expect(graceButton()).toBeDisabled();
    expect(screen.getByText('Open the round to give a grace period.')).toBeInTheDocument();
  });

  it('gives only the unfinished judges until Wed, Jan 6, 2027, 11:59 PM CT', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const { controls } = setup();
    expect(graceButton()).toHaveTextContent('Grace period');
    expect(graceButton()).toBeEnabled();
    fireEvent.click(graceButton());
    expect(confirm).toHaveBeenCalledWith('Give 2 judges until Wed, Jan 6, 2027, 11:59 PM CT to finish? Judge A, Judge B.');
    await waitFor(() => expect(controls.onStart).toHaveBeenCalledWith(['judge-a', 'judge-b'], GRACE_END));
    expect(
      await screen.findByText('Grace period on for Judge A, Judge B until Wed, Jan 6, 2027, 11:59 PM CT.')
    ).toBeInTheDocument();
  });

  it('writes nothing when every judge has finished', async () => {
    const confirm = vi.spyOn(window, 'confirm');
    const { controls } = setup({ grace: { needing: () => [] } });
    fireEvent.click(graceButton());
    expect(await screen.findByText('Every judge has submitted every team. No grace period needed.')).toBeInTheDocument();
    expect(confirm).not.toHaveBeenCalled();
    expect(controls.onStart).not.toHaveBeenCalled();
  });

  it('writes nothing when staff cancel', () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    const { controls } = setup();
    fireEvent.click(graceButton());
    expect(controls.onStart).not.toHaveBeenCalled();
  });
});

describe('While grace is on', () => {
  const on = { graces: { 'judge-b': GRACE_END } };

  it('shows who has grace and until when, and pressing again ends it early for everyone', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const { controls } = setup({ grace: on });
    expect(screen.getByLabelText('Grace period status')).toHaveTextContent(
      'Grace period on for Judge B until Wed, Jan 6, 2027, 11:59 PM CT.'
    );
    expect(graceButton()).toHaveTextContent('End grace period');
    fireEvent.click(graceButton());
    await waitFor(() => expect(controls.onEnd).toHaveBeenCalledWith(['judge-b']));
    expect(await screen.findByText('Grace period ended.')).toBeInTheDocument();
  });

  it('ending can be cancelled', () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    const { controls } = setup({ grace: on });
    fireEvent.click(graceButton());
    expect(controls.onEnd).not.toHaveBeenCalled();
  });

  it('counts as off once the grace time has passed', () => {
    vi.setSystemTime(new Date('2027-01-07T06:00:00Z'));
    setup({ grace: on });
    expect(graceButton()).toHaveTextContent('Grace period');
    expect(graceButton()).not.toHaveTextContent('End');
  });

  it('Close Round warns first, and cancelling keeps the round open', () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const { onUpdateRoundStatus } = setup({ grace: on });
    fireEvent.click(screen.getByRole('button', { name: /Close Round/ }));
    expect(confirm).toHaveBeenCalledWith(GRACE_CLOSE_WARNING);
    expect(onUpdateRoundStatus).not.toHaveBeenCalled();
  });

  it('Close Round goes ahead when staff confirm', () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const { onUpdateRoundStatus } = setup({ grace: on });
    fireEvent.click(screen.getByRole('button', { name: /Close Round/ }));
    expect(onUpdateRoundStatus).toHaveBeenCalledWith(expect.any(String), 'completed');
  });

  it('Close Round does not warn when no grace is on', () => {
    const confirm = vi.spyOn(window, 'confirm');
    const { onUpdateRoundStatus } = setup();
    fireEvent.click(screen.getByRole('button', { name: /Close Round/ }));
    expect(confirm).not.toHaveBeenCalled();
    expect(onUpdateRoundStatus).toHaveBeenCalled();
  });
});
