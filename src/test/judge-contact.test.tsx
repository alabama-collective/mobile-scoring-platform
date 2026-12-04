import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { JudgeNamePicker, TAC_INBOX } from '../components/JudgeShell';

// Every judge-facing message in a PIN round that sends the judge for help
// names the same TAC address, as a link that writes an email. Practice data only.
describe('The TAC address in judge messages', () => {
  it('is TAC-PM@tidalits.com', () => {
    expect(TAC_INBOX).toBe('TAC-PM@tidalits.com');
  });

  it('a PIN round with no judges yet: the name list gives the TAC address', () => {
    render(<JudgeNamePicker judges={[]} onPick={vi.fn()} contactTac />);
    const note = screen.getByText(/^No judges have been added yet\./);
    expect(note).toHaveTextContent('No judges have been added yet. Contact the TAC team at TAC-PM@tidalits.com.');
    expect(within(note).getByRole('link', { name: TAC_INBOX })).toHaveAttribute('href', `mailto:${TAC_INBOX}`);
  });

  it("rounds that aren't PIN rounds keep asking staff on the floor", () => {
    render(<JudgeNamePicker judges={[]} onPick={vi.fn()} />);
    expect(screen.getByText('No judges have been added yet. Please ask staff.')).toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });
});
