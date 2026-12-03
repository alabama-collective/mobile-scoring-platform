import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import App from '../App';
import { storageService } from '../services/storageService';

// The judge's "Score saved" receipt shows the date and time in Central, the
// deadline's time zone, labelled CT, even on a phone set to another zone.
describe("Judge's submitted receipt", () => {
  const realTZ = process.env.TZ;
  beforeEach(() => {
    localStorage.clear();
    storageService.resetToDefaults();
    // A judge in California, saving at 4:30 PM CT (2:30 PM on their phone).
    process.env.TZ = 'America/Los_Angeles';
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-01-05T22:30:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
    process.env.TZ = realTZ;
  });

  it('shows "Tue, Jan 5, 2027, 4:30 PM CT", not the phone\'s 2:30 PM', async () => {
    // The phone really is on Pacific time.
    expect(new Date().getHours()).toBe(14);

    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: /^Staff$/ }));
    window.confirm = () => true;
    fireEvent.click(screen.getByText('Open Round (LIVE)'));
    fireEvent.click(screen.getByRole('button', { name: /Judge Scoring/i }));
    screen.getAllByRole('textbox', { name: /^Score for / }).forEach((box) => fireEvent.change(box, { target: { value: '8' } }));
    fireEvent.click(screen.getByRole('button', { name: /Submit Score/i }));

    await waitFor(() => expect(screen.getByText(/^Score saved$/i)).toBeInTheDocument());
    expect(screen.getByText('Tue, Jan 5, 2027, 4:30 PM CT')).toBeInTheDocument();
    expect(screen.queryByText(/2:30/)).not.toBeInTheDocument();
  });
});
