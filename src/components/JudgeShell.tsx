import React, { useRef, useState } from 'react';
import { Clock, Lock, UserCheck } from 'lucide-react';
import type { Competition, Judge, Round } from '../types';
import { isFinaleJudge } from '../services/booths';
import { cleanPinInput, isValidPin, type PinSignInResult } from '../services/judgePins';

const BRAND = `${import.meta.env.BASE_URL}brand/`;

// MSP-46: the judge's own header. No staff tabs. Same height as the staff
// header (4px gold bar + h-16 / sm:h-20 + 1px border), because the judge
// screen's sticky team banner sits directly under it.
export const JudgeHeader: React.FC<{ judge?: Judge; onNotYou?: () => void }> = ({ judge, onNotYou }) => (
  <header className="bg-tac-ink-900 border-b border-tac-ink-700 sticky top-0 z-50 shadow-tac-md">
    <div className="h-1 bg-gradient-to-r from-tac-gold-500 via-tac-gold-800 to-tac-gold-600 w-full" />
    <div className="max-w-xl mx-auto px-3 sm:px-6 h-16 sm:h-20 flex items-center justify-between gap-3">
      <img src={`${BRAND}tac-submark.png`} alt="The Alabama Collective" className="h-9 w-9 shrink-0" />
      {judge ? (
        <div className="flex items-center gap-2 min-w-0">
          <UserCheck className="w-4 h-4 text-tac-gold-500 shrink-0" />
          <span className="text-sm font-semibold text-white truncate">{judge.name}</span>
          {onNotYou && (
            <button onClick={onNotYou} className="text-xs text-tac-gold-400 underline underline-offset-2 shrink-0">
              Not you?
            </button>
          )}
        </div>
      ) : (
        <span className="text-sm font-semibold text-tac-stone-300">Judge scoring</span>
      )}
    </div>
  </header>
);

// Shown when no round is live: judges never see a draft or closed form.
export const JudgingNotStarted: React.FC<{ competition: Competition }> = ({ competition }) => {
  const anyClosed = competition.rounds.some((r) => r.status === 'completed');
  return (
    <div className="max-w-xl mx-auto bg-tac-ink-800 border border-tac-ink-700 rounded-sm p-6 text-center space-y-3">
      <Clock className="w-8 h-8 text-tac-gold-500 mx-auto" />
      <h2 className="font-display font-bold text-lg text-white">
        {anyClosed ? 'No round is open for scoring right now' : 'Judging has not started yet'}
      </h2>
      <p className="text-sm text-tac-stone-300">
        This screen changes by itself as soon as staff open the next round. You can leave it open.
      </p>
      <p className="text-xs text-tac-stone-500">{competition.name}</p>
    </div>
  );
};

// More than one round live at once: the judge picks which one.
export const RoundPicker: React.FC<{ rounds: Round[]; onPick: (id: string) => void }> = ({ rounds, onPick }) => (
  <div className="max-w-xl mx-auto bg-tac-ink-800 border border-tac-ink-700 rounded-sm p-5 space-y-3">
    <h2 className="font-display font-bold text-lg text-white">Which round are you judging?</h2>
    {rounds.map((r) => (
      <button
        key={r.id}
        onClick={() => onPick(r.id)}
        className="w-full text-left px-4 py-3 bg-tac-ink-900 hover:bg-tac-ink-700 border border-tac-ink-600 rounded-sm text-sm font-semibold text-white"
      >
        {r.name}
      </button>
    ))}
  </div>
);

// The judge picks their own name once. The phone remembers it.
export const JudgeNamePicker: React.FC<{
  judges: Judge[];
  onPick: (id: string) => void;
  labelFor?: (booth: string) => string;
  // PIN rounds: judges may be remote, so "ask staff" becomes the TAC address.
  contactTac?: boolean;
}> = ({ judges, onPick, labelFor, contactTac }) => {
  const groups = new Map<string, Judge[]>();
  // Round 1 judges grouped by booth, then the finale judges.
  [...judges.filter((j) => !isFinaleJudge(j)), ...judges.filter(isFinaleJudge)].forEach((j) => {
    const key = isFinaleJudge(j) ? 'Finale judges' : j.boothAssigned || '';
    groups.set(key, [...(groups.get(key) || []), j]);
  });
  return (
    <div className="max-w-xl mx-auto bg-tac-ink-800 border border-tac-ink-700 rounded-sm p-5 space-y-4">
      <div>
        <h2 className="font-display font-bold text-lg text-white">Who are you?</h2>
        <p className="text-sm text-tac-stone-300">Tap your name. Your scores are saved under it.</p>
      </div>
      {[...groups.entries()].map(([booth, list]) => (
        <div key={booth} className="space-y-2">
          {booth && (
            <p className="text-[11px] uppercase tracking-widest text-tac-gold-500 font-bold">
              {booth === 'Finale judges' || !labelFor ? booth : labelFor(booth)}
            </p>
          )}
          {list.map((j) => (
            <button
              key={j.id}
              onClick={() => onPick(j.id)}
              className="w-full text-left px-4 py-3 bg-tac-ink-900 hover:bg-tac-ink-700 border border-tac-ink-600 rounded-sm text-base font-semibold text-white"
            >
              {j.name}
            </button>
          ))}
        </div>
      ))}
      {judges.length === 0 && (
        <p className="text-sm text-tac-stone-400">
          {contactTac ? <ContactLine lead="No judges have been added yet." /> : 'No judges have been added yet. Please ask staff.'}
        </p>
      )}
    </div>
  );
};

// EH Round 1 (docs/eh-round1-data-design.md, "Wrong PIN and the 5-try lock").
export const TAC_INBOX = 'TAC-PM@tidalits.com';

// The TAC address as a link that writes an email. Every judge message in a PIN
// round that sends the judge for help uses it, so they all match.
export const TacEmail: React.FC = () => (
  <a href={`mailto:${TAC_INBOX}`} className="underline underline-offset-2 font-semibold">
    {TAC_INBOX}
  </a>
);

const ContactLine: React.FC<{ lead: string }> = ({ lead }) => (
  <>
    {lead} Contact the TAC team at <TacEmail />.
  </>
);

// A browser signed in as staff shares that sign-in with every tab, so it can
// never sign in as a judge. Shown instead of the name list, and if a PIN try
// finds it. Never shown as a locked name.
export const STAFF_BROWSER_NOTICE = 'This browser is signed in as staff. Open the judge link in a private window.';

export const StaffBrowserNotice: React.FC = () => (
  <div role="alert" className="max-w-xl mx-auto bg-tac-ink-800 border border-tac-gold-800 rounded-sm p-6 text-center space-y-2">
    <UserCheck className="w-8 h-8 text-tac-gold-500 mx-auto" />
    <p className="text-sm font-semibold text-white">{STAFF_BROWSER_NOTICE}</p>
  </div>
);

// PIN rounds: after sign-in, until the judge's saved scores have arrived. A
// blank form here could be typed over and replace a saved score.
export const LoadingSavedScores: React.FC = () => (
  <div role="status" className="max-w-xl mx-auto bg-tac-ink-800 border border-tac-ink-700 rounded-sm p-6 text-center">
    <p className="text-sm text-tac-stone-300">Loading your saved scores…</p>
  </div>
);

// While the phone checks whether it is already signed in, so the PIN screen
// does not flash up for a judge who is.
export const CheckingSignIn: React.FC = () => (
  <div className="max-w-xl mx-auto bg-tac-ink-800 border border-tac-ink-700 rounded-sm p-6 text-center">
    <p className="text-sm text-tac-stone-300">Checking sign-in…</p>
  </div>
);

// In a PIN round, after the judge taps their name: their 4-digit PIN.
export const JudgePinEntry: React.FC<{
  judge: Judge;
  onSubmit: (pin: string) => Promise<PinSignInResult>;
  onBack: () => void;
}> = ({ judge, onSubmit, onBack }) => {
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<PinSignInResult | null>(null);
  // A ref, not state, so a fast double tap cannot send two tries.
  const sending = useRef(false);
  const locked = result === 'locked';

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (sending.current || locked || !isValidPin(pin)) return;
    sending.current = true;
    setBusy(true);
    setResult(null);
    try {
      const r = await onSubmit(pin);
      if (r !== 'ok') {
        setResult(r);
        setPin('');
      }
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="max-w-xl mx-auto bg-tac-ink-800 border border-tac-ink-700 rounded-sm p-5 space-y-4">
      <div>
        <h2 className="font-display font-bold text-lg text-white">Hi, {judge.name}</h2>
        <p className="text-sm text-tac-stone-300">Enter your 4-digit PIN.</p>
      </div>
      <label className="block space-y-1">
        <span className="text-xs uppercase tracking-widest text-tac-gold-500 font-bold">PIN</span>
        <input
          type="password"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={4}
          value={pin}
          disabled={locked || busy}
          onChange={(e) => setPin(cleanPinInput(e.target.value))}
          className="w-full px-4 py-3 bg-tac-ink-900 border border-tac-ink-600 rounded-sm text-2xl tracking-[0.5em] text-white disabled:opacity-50"
        />
      </label>
      {result && result !== 'ok' && (
        <p
          role="alert"
          className={`text-sm rounded-sm border px-3 py-2 ${
            locked ? 'bg-red-950/80 text-red-200 border-red-800' : 'bg-tac-gold-950/80 text-tac-gold-200 border-tac-gold-800'
          }`}
        >
          {locked && <Lock className="inline w-4 h-4 mr-1 -mt-0.5" />}
          {result === 'wrong' && <ContactLine lead="That PIN doesn't match." />}
          {locked && <ContactLine lead="This name is locked after 5 wrong tries." />}
          {result === 'offline' && 'No connection. Try again when the phone has signal.'}
          {result === 'not-judge-device' && STAFF_BROWSER_NOTICE}
          {result === 'error' && 'Something went wrong. Try again.'}
        </p>
      )}
      <button
        type="submit"
        disabled={locked || busy || !isValidPin(pin)}
        className="w-full px-4 py-3 bg-tac-gold-500 hover:bg-tac-gold-400 text-tac-ink-900 font-bold rounded-sm disabled:opacity-40"
      >
        {busy ? 'Checking…' : 'Sign in'}
      </button>
      <button type="button" onClick={onBack} className="text-xs text-tac-gold-400 underline underline-offset-2">
        Not you? Pick another name
      </button>
    </form>
  );
};
