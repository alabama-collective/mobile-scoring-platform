import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import App from '../App';
import { storageService } from '../services/storageService';
import { FloorNotApproved, FloorSignIn } from '../components/FloorStatusBoard';

// Who does what on screen is "TAC PM"; where someone needs to get in touch, the
// TAC address. Both events. Team and judge names are the made-up demo ones.
const comp = () => storageService.getCompetition();
const r1 = () => comp().rounds[0];
const score = (judge: string, team: string, pts: number) => {
  const j = comp().judges.find((x) => x.name === judge)!;
  storageService.submitJudgeScore({
    judgeId: j.id,
    judgeName: j.name,
    teamId: comp().teams.find((t) => t.name === team)!.id,
    roundId: r1().id,
    scores: { 'crit-clarity': pts },
  });
};

describe('Floor support: TAC PM, and the TAC address to get added', () => {
  it('the sign-in page says TAC PM approved the account', () => {
    render(<FloorSignIn onSignIn={() => {}} />);
    expect(screen.getByText(/Sign in with the Google account TAC PM approved\./)).toBeInTheDocument();
  });

  it('an account not on the list is told to email TAC-PM@tidalits.com, as a link', () => {
    render(<FloorNotApproved email="someone@example.com" onSignOut={() => {}} />);
    const link = screen.getByRole('link', { name: 'TAC-PM@tidalits.com' });
    expect(link).toHaveAttribute('href', 'mailto:TAC-PM@tidalits.com');
    expect(link.closest('p')).toHaveTextContent('Email TAC-PM@tidalits.com to add this address, then this page opens by itself.');
  });
});

describe('Confirm results: signed off as TAC PM', () => {
  beforeEach(() => {
    localStorage.clear();
    window.location.hash = '';
    storageService.resetToDefaults();
  });

  it('asks for "TAC PM", gives TAC PM as the reason example, and the results read "Confirmed Final by TAC PM"', () => {
    storageService.setRoundStatus(r1().id, 'live');
    score('Morgan Hill', 'HealthConnect Mobile', 6);
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: /^Staff$/ }));
    fireEvent.click(screen.getByRole('button', { name: /Live Results/ }));
    fireEvent.click(screen.getByRole('button', { name: /Review & Confirm Results/ }));
    const name = screen.getByLabelText('Sign-off staff name');
    expect(name).toHaveAttribute('placeholder', 'Type TAC PM');
    const reason = screen.getByLabelText('Reason for confirming with scores missing');
    expect(reason).toHaveAttribute('placeholder', 'For example: a judge left early, and TAC PM approved.');
    fireEvent.change(reason, { target: { value: 'Practice' } });
    fireEvent.click(screen.getByLabelText('AgroPulse Sensors'));
    fireEvent.change(name, { target: { value: 'TAC PM' } });
    fireEvent.click(screen.getByRole('button', { name: /Confirm anyway, with this reason/ }));
    const signed = screen.getByText(/Confirmed Final by/);
    expect(signed).toHaveTextContent('Confirmed Final by TAC PM');
    expect(within(signed).getByText('TAC PM')).toBeInTheDocument();
    expect(r1().finalizedBy).toBe('TAC PM');
  });
});
