import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { FinaleTimerPanel } from '../components/FinaleTimer';
import { applyFinaleTimer, getFinaleTimer, remainingAt, startFinaleTimerFor } from '../services/finaleTimer';

// EH Pitch Finale: in Rounds 2 and 3 each team gets 5 minutes to pitch, then
// 3 minutes of Q&A. Staff start either from the timer panel; Stop, Resume and
// Reset work as before.

beforeEach(() => {
  localStorage.clear();
  applyFinaleTimer(null);
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
});
afterEach(() => vi.useRealTimers());

describe('Timer presets 5:00 and 3:00', () => {
  it('startFinaleTimerFor runs for the time given; pressing it again while running changes nothing', () => {
    startFinaleTimerFor(5 * 60 * 1000);
    expect(getFinaleTimer()).toMatchObject({ status: 'running', remainingMs: 300000 });
    vi.advanceTimersByTime(10000);
    startFinaleTimerFor(3 * 60 * 1000);
    expect(remainingAt(getFinaleTimer(), Date.now())).toBe(290000);
  });

  it('the panel offers "Start 5:00" and "Start 3:00"; after Stop, "Resume" carries on', () => {
    render(<FinaleTimerPanel />);
    expect(screen.getByText('Finale timer')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Start 5:00/ }));
    expect(getFinaleTimer().remainingMs).toBe(300000);
    fireEvent.click(screen.getByRole('button', { name: /Stop/ }));
    expect(screen.queryByRole('button', { name: /Start 5:00/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Resume/ }));
    expect(getFinaleTimer().status).toBe('running');
    fireEvent.click(screen.getByRole('button', { name: /Stop/ }));
    fireEvent.click(screen.getByRole('button', { name: /Reset/ }));
    fireEvent.click(screen.getByRole('button', { name: /Start 3:00/ }));
    expect(getFinaleTimer()).toMatchObject({ status: 'running', remainingMs: 180000 });
  });

  it('at zero both start buttons wait for Reset, as Start did before', () => {
    render(<FinaleTimerPanel />);
    fireEvent.click(screen.getByRole('button', { name: /Start 3:00/ }));
    fireEvent.click(screen.getByRole('button', { name: /Stop/ }));
    act(() => applyFinaleTimer({ status: 'stopped', remainingMs: 0 }));
    expect(screen.getByRole('button', { name: /Start 5:00/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Start 3:00/ })).toBeDisabled();
  });
});
