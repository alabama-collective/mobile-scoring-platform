import React, { useState } from 'react';
import { ListChecks } from 'lucide-react';
import type { Competition, JudgeScoreSubmission, Round } from '../types';
import { pickList, previousRound } from '../services/finalePicks';

// EH Pitch Finale: "Teams in this round". Staff tick the Top 10 (Round 2)
// or Top 5 (Round 3) from the round before, ranked by its totals. By hand:
// nothing advances on its own, and equal totals show as equal scores.
interface FinaleTeamPickerProps {
  competition: Competition;
  round: Round;
  submissions: JudgeScoreSubmission[];
  // Saves the new picks. Returns a message when refused.
  onChange: (teamIds: string[]) => string | null;
}

export const FinaleTeamPicker: React.FC<FinaleTeamPickerProps> = ({ competition, round, submissions, onChange }) => {
  const [message, setMessage] = useState('');
  const rows = pickList(competition, round, submissions);
  const before = previousRound(competition, round);
  const chosen = round.teamIds?.length ?? 0;
  const locked = round.status === 'completed';

  const toggle = (teamId: string, on: boolean) => {
    const current = round.teamIds ?? [];
    const next = on ? [...current, teamId] : current.filter((id) => id !== teamId);
    setMessage(onChange(next) ?? '');
  };

  return (
    <section aria-label="Teams in this round" className="bg-tac-ink-800 rounded-sm border border-tac-ink-700 p-5 space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="flex items-center gap-2 font-display font-bold text-sm text-tac-stone-100 uppercase tracking-wide">
          <ListChecks className="w-4 h-4 text-tac-gold-500" />
          Teams in {round.name}
        </h3>
        <span className="text-sm font-semibold text-tac-gold-300">
          {chosen} {chosen === 1 ? 'team' : 'teams'} chosen
        </span>
      </div>
      <p className="text-xs text-tac-stone-400">
        {before
          ? `Tick the teams that go through, from ${before.name}'s results (highest total first). Nothing goes through on its own.`
          : 'There is no round before this one to pick from.'}
        {locked && ' This round is completed, so its teams can no longer change.'}
      </p>
      {message && (
        <p role="alert" className="text-xs font-semibold text-tac-gold-200 bg-tac-gold-950 border border-tac-gold-800 rounded-xs px-3 py-2">
          {message}
        </p>
      )}
      <ol className="divide-y divide-tac-ink-700 border border-tac-ink-700 rounded-xs">
        {rows.map((row, i) => (
          <li key={row.team.id}>
            <label className="flex items-center gap-3 px-3 py-1.5 text-sm cursor-pointer hover:bg-tac-ink-900">
              <input
                type="checkbox"
                checked={row.picked}
                disabled={locked}
                onChange={(e) => toggle(row.team.id, e.target.checked)}
                className="accent-tac-gold-600"
              />
              <span className="w-6 text-right text-xs font-mono text-tac-stone-500">{i + 1}</span>
              <span className="flex-1 min-w-0 truncate text-tac-stone-100">{row.team.name}</span>
              <span className="text-xs font-mono text-tac-stone-300">{row.score}</span>
            </label>
          </li>
        ))}
      </ol>
    </section>
  );
};
