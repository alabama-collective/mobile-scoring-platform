import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { storageService } from '../services/storageService';
import type { Competition, Round } from '../types';
import type { CloudState, PinSignInResult } from '../services/cloud';

// EH Round 1 judge PIN sign-in screen (docs/eh-round1-data-design.md).
// In a PIN round the judge taps their name, then enters their 4-digit PIN.
// Every other round keeps the tap-your-name sign-in. Practice data only:
// Judge A, Judge B, PIN 0000.

const ROUND = 'round-1';
const PIN = '0000';
const WRONG_MESSAGE = "That PIN doesn't match. Contact the TAC team at TAC-PM@tidalits.com.";
const LOCKED_MESSAGE = 'This name is locked after 5 wrong tries. Contact the TAC team at TAC-PM@tidalits.com.';

let cloudState: CloudState;
const judgePinSignIn = vi.fn<(judgeId: string, roundId: string, pin: string) => Promise<PinSignInResult>>();
const judgePinSignOut = vi.fn().mockResolvedValue(true);

vi.mock('../services/cloud', () => ({
  useCloudState: () => cloudState,
  staffSignOut: vi.fn(),
  saveViewer: vi.fn(),
  removeViewer: vi.fn(),
  staffWatchStatus: vi.fn(),
  viewerSignIn: vi.fn(),
  viewerSignOut: vi.fn(),
  staffSignIn: vi.fn(),
  watchRoundPins: () => () => {},
  saveJudgePin: vi.fn(),
  setPinRound: vi.fn(),
  judgePinSignIn: (judgeId: string, roundId: string, pin: string) => judgePinSignIn(judgeId, roundId, pin),
  judgePinSignOut: () => judgePinSignOut(),
  watchPinTries: () => () => {},
  unlockJudgePin: vi.fn(),
}));

import App from '../App';

const baseCloud = (patch: Partial<CloudState> = {}): CloudState => ({
  enabled: true,
  signedIn: true,
  isStaff: false,
  connected: true,
  sends: {},
  statusMarks: [],
  viewers: [],
  pinRounds: { [ROUND]: true },
  roundPins: {},
  pinTries: {},
  judgeSession: null,
  ...patch,
});

// Round 1 live, finale not started, with Judge A and Judge B on the Round 1 list.
const setUpRound1 = () => {
  const c: Competition = storageService.getCompetition();
  storageService.saveCompetition({
    ...c,
    judges: [
      ...c.judges,
      { id: 'judge-a', name: 'Judge A', boothAssigned: 'Booth 1' },
      { id: 'judge-b', name: 'Judge B', boothAssigned: 'Booth 2' },
    ],
    rounds: c.rounds.map((r) => ({ ...r, status: (r.roundType === 'finale' ? 'draft' : 'live') as Round['status'] })),
  });
};

const pinInput = () => screen.getByLabelText('PIN') as HTMLInputElement;
const signInButton = () => screen.getByRole('button', { name: /Sign in|Checking/ });
const typePin = (v: string) => fireEvent.change(pinInput(), { target: { value: v } });

const tapJudgeA = () => fireEvent.click(screen.getByRole('button', { name: 'Judge A' }));

describe('Judge PIN sign-in screen', () => {
  beforeEach(() => {
    localStorage.clear();
    window.location.hash = '#/judge';
    storageService.resetToDefaults();
    setUpRound1();
    cloudState = baseCloud();
    judgePinSignIn.mockReset();
    judgePinSignOut.mockClear();
  });
  afterEach(() => {
    window.location.hash = '';
  });

  it('1. tapping a name shows the PIN screen, opens no scoring, and is not remembered', () => {
    render(<App />);
    tapJudgeA();
    expect(screen.getByText('Hi, Judge A')).toBeInTheDocument();
    expect(screen.getByText('Enter your 4-digit PIN.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Submit Score/ })).not.toBeInTheDocument();
    expect(localStorage.getItem('tac_current_judge_id')).toBeNull();
  });

  it('2. Sign in stays off until 4 digits are typed, and letters are dropped', () => {
    render(<App />);
    tapJudgeA();
    expect(signInButton()).toBeDisabled();
    typePin('0a0');
    expect(pinInput().value).toBe('00');
    expect(signInButton()).toBeDisabled();
    typePin('00b00');
    expect(pinInput().value).toBe('0000');
    expect(signInButton()).toBeEnabled();
  });

  it('3. the correct PIN signs in, and scoring opens once the session arrives', async () => {
    judgePinSignIn.mockResolvedValue('ok');
    const view = render(<App />);
    tapJudgeA();
    typePin(PIN);
    fireEvent.click(signInButton());
    await waitFor(() => expect(judgePinSignIn).toHaveBeenCalledWith('judge-a', ROUND, PIN));

    // The phone's session record comes back from the database.
    cloudState = baseCloud({ judgeSession: { judgeId: 'judge-a', roundId: ROUND } });
    view.rerender(<App />);
    expect(screen.getByRole('button', { name: /Submit Score/ })).toBeInTheDocument();
    expect(screen.getByText('Judge A')).toBeInTheDocument();
    expect(screen.queryByLabelText('PIN')).not.toBeInTheDocument();
  });

  it('4. a wrong PIN shows the message with the TAC inbox, and clears the field', async () => {
    judgePinSignIn.mockResolvedValue('wrong');
    render(<App />);
    tapJudgeA();
    typePin('1234');
    fireEvent.click(signInButton());
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(WRONG_MESSAGE);
    expect(screen.getByRole('link', { name: 'TAC-PM@tidalits.com' })).toHaveAttribute('href', 'mailto:TAC-PM@tidalits.com');
    expect(pinInput().value).toBe('');
    // The judge can try again.
    expect(pinInput()).toBeEnabled();
  });

  it('5. after 5 wrong tries the name shows as locked, and the PIN box and button turn off', async () => {
    judgePinSignIn.mockResolvedValue('locked');
    render(<App />);
    tapJudgeA();
    typePin('1234');
    fireEvent.click(signInButton());
    expect(await screen.findByRole('alert')).toHaveTextContent(LOCKED_MESSAGE);
    expect(pinInput()).toBeDisabled();
    expect(signInButton()).toBeDisabled();
  });

  it('6. with no signal, the screen says so', async () => {
    judgePinSignIn.mockResolvedValue('offline');
    render(<App />);
    tapJudgeA();
    typePin(PIN);
    fireEvent.click(signInButton());
    expect(await screen.findByRole('alert')).toHaveTextContent('No connection. Try again when the phone has signal.');
  });

  it('7. a double tap while checking sends only one try', async () => {
    let finish: (r: PinSignInResult) => void = () => {};
    judgePinSignIn.mockImplementation(() => new Promise((res) => (finish = res)));
    render(<App />);
    tapJudgeA();
    typePin(PIN);
    const form = pinInput().closest('form')!;
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(judgePinSignIn).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Checking…' })).toBeDisabled();
    await act(async () => finish('wrong'));
    expect(screen.getByRole('alert')).toHaveTextContent(WRONG_MESSAGE);
  });

  it('8. "Not you?" signs this phone out and returns to the name list', async () => {
    cloudState = baseCloud({ judgeSession: { judgeId: 'judge-a', roundId: ROUND } });
    const view = render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Not you?' }));
    expect(judgePinSignOut).toHaveBeenCalledTimes(1);
    // The session record is deleted.
    cloudState = baseCloud({ judgeSession: null });
    view.rerender(<App />);
    expect(screen.getByText('Who are you?')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Judge B' })).toBeInTheDocument();
  });

  it('8b. Sign out on the scoring screen does the same as "Not you?"', async () => {
    cloudState = baseCloud({ judgeSession: { judgeId: 'judge-a', roundId: ROUND } });
    const view = render(<App />);
    expect(screen.getByRole('button', { name: /Submit Score/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(judgePinSignOut).toHaveBeenCalledTimes(1);
    // The session record is deleted: back to the name list, not the PIN screen.
    cloudState = baseCloud({ judgeSession: null });
    view.rerender(<App />);
    expect(screen.getByText('Who are you?')).toBeInTheDocument();
    expect(screen.queryByLabelText('PIN')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Submit Score/ })).not.toBeInTheDocument();
  });

  it('8c. after Sign out, the judge can tap their name and enter the PIN again', async () => {
    cloudState = baseCloud({ judgeSession: { judgeId: 'judge-a', roundId: ROUND } });
    const view = render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    cloudState = baseCloud({ judgeSession: null });
    view.rerender(<App />);
    tapJudgeA();
    expect(screen.getByText('Hi, Judge A')).toBeInTheDocument();
  });

  it('8d. Sign out saves a score still waiting for the timer before the session is deleted', () => {
    const order: string[] = [];
    storageService.setCloudHooks({ onCompetitionSaved: () => {}, onSubmissionSaved: () => order.push('score saved') });
    judgePinSignOut.mockImplementationOnce(() => {
      order.push('signed out');
      return Promise.resolve(true);
    });
    cloudState = baseCloud({ judgeSession: { judgeId: 'judge-a', roundId: ROUND } });
    render(<App />);
    fireEvent.change(screen.getAllByLabelText(/^Score for /)[0], { target: { value: '7' } });
    // Signed out well before the 2-second timer.
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    storageService.setCloudHooks(null);
    expect(order).toEqual(['score saved', 'signed out']);
  });

  it('9. a round that is not a PIN round keeps the tap-your-name sign-in', () => {
    cloudState = baseCloud({ pinRounds: {} });
    render(<App />);
    tapJudgeA();
    expect(screen.queryByLabelText('PIN')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Submit Score/ })).toBeInTheDocument();
    expect(localStorage.getItem('tac_current_judge_id')).toBe('judge-a');
    expect(judgePinSignIn).not.toHaveBeenCalled();
    // No session to delete, so no Sign out button.
    expect(screen.queryByRole('button', { name: 'Sign out' })).not.toBeInTheDocument();
  });

  it('10. after a refresh, a phone with a session for this round goes straight to scoring', () => {
    cloudState = baseCloud({ judgeSession: { judgeId: 'judge-a', roundId: ROUND } });
    render(<App />);
    expect(screen.getByRole('button', { name: /Submit Score/ })).toBeInTheDocument();
    expect(screen.queryByText('Who are you?')).not.toBeInTheDocument();
  });

  it('a remembered name from the old sign-in gives no access in a PIN round', () => {
    localStorage.setItem('tac_current_judge_id', 'judge-a');
    render(<App />);
    expect(screen.getByText('Who are you?')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Submit Score/ })).not.toBeInTheDocument();
  });

  it('while the phone checks its session, it shows "Checking sign-in…", not the PIN screen', () => {
    cloudState = baseCloud({ judgeSession: undefined });
    render(<App />);
    expect(screen.getByText('Checking sign-in…')).toBeInTheDocument();
    expect(screen.queryByText('Who are you?')).not.toBeInTheDocument();
  });

  // ---- Staff unlock, then sign in (the "still locked after unlock" bug) ----

  const tapJudgeB = () => fireEvent.click(screen.getByRole('button', { name: 'Judge B' }));
  const STAFF_NOTICE = 'This browser is signed in as staff. Open the judge link in a private window.';

  it('7. after staff unlock, picking Judge B again gives a fresh PIN box, and 0000 signs in', async () => {
    judgePinSignIn.mockResolvedValueOnce('locked');
    const view = render(<App />);
    tapJudgeB();
    typePin('1234');
    fireEvent.click(signInButton());
    expect(await screen.findByRole('alert')).toHaveTextContent(LOCKED_MESSAGE);
    expect(pinInput()).toBeDisabled();

    // Staff press Unlock on the admin page: the next try works.
    judgePinSignIn.mockResolvedValueOnce('ok');
    fireEvent.click(screen.getByRole('button', { name: 'Not you? Pick another name' }));
    tapJudgeB();
    expect(screen.getByText('Hi, Judge B')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(pinInput()).toBeEnabled();
    expect(pinInput().value).toBe('');

    typePin(PIN);
    fireEvent.click(signInButton());
    await waitFor(() => expect(judgePinSignIn).toHaveBeenLastCalledWith('judge-b', ROUND, PIN));
    cloudState = baseCloud({ judgeSession: { judgeId: 'judge-b', roundId: ROUND } });
    view.rerender(<App />);
    expect(screen.getByRole('button', { name: /Submit Score/ })).toBeInTheDocument();
  });

  it('8. after staff unlock, a refreshed page has no locked message before typing, and 0000 signs in', async () => {
    judgePinSignIn.mockResolvedValueOnce('locked');
    const first = render(<App />);
    tapJudgeB();
    typePin('1234');
    fireEvent.click(signInButton());
    expect(await screen.findByRole('alert')).toHaveTextContent(LOCKED_MESSAGE);
    first.unmount();

    // A refresh: a fresh page. Nothing about the lock was kept on the device.
    judgePinSignIn.mockResolvedValueOnce('ok');
    const view = render(<App />);
    tapJudgeB();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(pinInput()).toBeEnabled();
    typePin(PIN);
    fireEvent.click(signInButton());
    await waitFor(() => expect(judgePinSignIn).toHaveBeenLastCalledWith('judge-b', ROUND, PIN));
    cloudState = baseCloud({ judgeSession: { judgeId: 'judge-b', roundId: ROUND } });
    view.rerender(<App />);
    expect(screen.getByRole('button', { name: /Submit Score/ })).toBeInTheDocument();
  });

  it('9b. a browser signed in as staff shows the staff notice, no name list, and sends no PIN try', () => {
    cloudState = baseCloud({ isStaff: true, judgeSession: null });
    render(<App />);
    expect(screen.getByRole('alert')).toHaveTextContent(STAFF_NOTICE);
    expect(screen.queryByText('Who are you?')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Judge B' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('PIN')).not.toBeInTheDocument();
    expect(screen.queryByText(/locked/)).not.toBeInTheDocument();
    expect(judgePinSignIn).not.toHaveBeenCalled();
  });

  it('10. if a PIN try finds a staff sign-in, the screen shows the staff notice, never "locked", and the box stays on', async () => {
    judgePinSignIn.mockResolvedValueOnce('not-judge-device');
    render(<App />);
    tapJudgeB();
    typePin(PIN);
    fireEvent.click(signInButton());
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(STAFF_NOTICE);
    expect(alert).not.toHaveTextContent(/locked/);
    expect(pinInput()).toBeEnabled();
  });
});
