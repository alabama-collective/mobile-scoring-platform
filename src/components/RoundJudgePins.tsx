import React, { useEffect, useState } from 'react';
import { AlertTriangle, CalendarClock, Eye, EyeOff, KeyRound, Lock, LogOut, Unlock, UserPlus } from 'lucide-react';
import type { Judge, Round } from '../types';
import { cleanPinInput, isValidPin, PIN_HELP, sameName } from '../services/judgePins';
import { pinRoundSetupWarnings, rubricLimitsFor, type RubricLimits } from '../services/judgeScores';
import { centralToUtc, formatCentral, utcToCentral } from '../services/closeTime';

// EH Round 1 judge PINs (docs/eh-round1-data-design.md, "Sign-in"). Staff add
// a judge by name, set or change their PIN, and mark the round as a PIN
// round. Each PIN is saved to rounds/{roundId}/judges/{judgeId}, a staff-only
// record. PINs show only here, and stay hidden until staff press Show PINs,
// so nothing shows in demos or recordings.

// Five wrong tries lock a name (docs/eh-round1-data-design.md, "Unlocking").
export const MAX_PIN_TRIES = 5;

const inputClass =
  'bg-tac-ink-950 border border-tac-ink-700 rounded-xs px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-tac-gold-700';

const PinInput: React.FC<{ value: string; onChange: (v: string) => void; label: string }> = ({ value, onChange, label }) => (
  <input
    type="text"
    inputMode="numeric"
    autoComplete="off"
    maxLength={4}
    placeholder="4 digits"
    aria-label={label}
    value={value}
    onChange={(e) => onChange(cleanPinInput(e.target.value))}
    className={`${inputClass} w-24 font-mono tracking-widest`}
  />
);

const JudgePinRow: React.FC<{
  judge: Judge;
  pin: string | undefined;
  showPins: boolean;
  finale?: boolean;
  tries: number;
  onSave: (pin: string) => Promise<void>;
  onUnlock: () => Promise<void>;
  // Staff "Sign out everywhere": devices this judge is signed in on.
  devices?: number;
  onSignOutEverywhere?: () => Promise<void>;
}> = ({ judge, pin, showPins, finale = false, tries, onSave, onUnlock, devices, onSignOutEverywhere }) => {
  const locked = tries >= MAX_PIN_TRIES;
  const [typed, setTyped] = useState('');
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    await onSave(typed);
    if (isValidPin(typed)) setTyped('');
  };
  return (
    <li className="bg-tac-ink-900 border border-tac-ink-700 rounded-xs px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
      <span className="flex items-center gap-3 min-w-0">
        <span className="font-bold text-white">{judge.name}</span>
        {pin === undefined ? (
          <span className="text-amber-300">{finale ? "No PIN yet: not on this round's list" : 'No PIN yet: not on the Round 1 list'}</span>
        ) : (
          <span className="font-mono tracking-widest text-tac-stone-200" aria-label={`PIN for ${judge.name}`}>
            {showPins ? pin : '••••'}
          </span>
        )}
        {locked ? (
          <span
            aria-label={`${judge.name} is locked`}
            className="flex items-center gap-1 px-1.5 py-0.5 rounded-xs bg-red-950/80 text-red-300 border border-red-800 font-bold"
          >
            <Lock className="w-3 h-3" /> Locked
          </span>
        ) : (
          tries > 0 && <span className="text-amber-300">{tries === 1 ? '1 wrong try' : `${tries} wrong tries`}</span>
        )}
      </span>
      <form onSubmit={save} className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => void onUnlock()}
          disabled={tries === 0}
          aria-label={`Unlock ${judge.name}`}
          className="flex items-center gap-1 px-2.5 py-1.5 bg-tac-ink-800 hover:bg-tac-ink-700 text-tac-stone-200 font-semibold rounded-xs disabled:opacity-40 disabled:hover:bg-tac-ink-800"
        >
          <Unlock className="w-3.5 h-3.5" /> Unlock
        </button>
        {onSignOutEverywhere && (
          <>
            <span aria-label={`Devices ${judge.name} is signed in on`} className="text-tac-stone-400">
              {!devices ? 'Not signed in' : devices === 1 ? 'Signed in on 1 device' : `Signed in on ${devices} devices`}
            </span>
            <button
              type="button"
              onClick={() => void onSignOutEverywhere()}
              disabled={!devices}
              aria-label={`Sign out ${judge.name} everywhere`}
              className="flex items-center gap-1 px-2.5 py-1.5 bg-tac-ink-800 hover:bg-tac-ink-700 text-tac-stone-200 font-semibold rounded-xs disabled:opacity-40 disabled:hover:bg-tac-ink-800"
            >
              <LogOut className="w-3.5 h-3.5" /> Sign out everywhere
            </button>
          </>
        )}
        <PinInput value={typed} onChange={setTyped} label={`New PIN for ${judge.name}`} />
        <button
          type="submit"
          aria-label={`Save PIN for ${judge.name}`}
          className="px-2.5 py-1.5 bg-tac-ink-800 hover:bg-tac-ink-700 text-tac-gold-400 font-semibold rounded-xs"
        >
          Save PIN
        </button>
      </form>
    </li>
  );
};

export interface RoundJudgePinsProps {
  enabled: boolean;
  round: Round;
  judges: Judge[];
  pins: Record<string, string>;
  isPinRound: boolean;
  // Each judge's PIN try count (judge id -> count). Missing means 0.
  tries: Record<string, number>;
  onAddJudge: (name: string, pin: string) => Promise<boolean> | boolean;
  onSavePin: (judgeId: string, name: string, pin: string) => Promise<boolean> | boolean;
  onTogglePinRound: (on: boolean) => Promise<boolean> | boolean;
  onUnlock: (judgeId: string) => Promise<boolean> | boolean;
  // Staff "Sign out everywhere" (PIN rounds): devices per judge, and the
  // action, which returns how many sign-ins it removed (null if refused).
  devices?: Record<string, number>;
  onSignOutEverywhere?: (judgeId: string) => Promise<number | null> | number | null;
  // EH Round 1 score rules: the rubric copy the database holds for this round,
  // and the round's close time (UTC; null when none is set).
  storedLimits?: RubricLimits | null;
  closeAt?: string | null;
  onWriteRubricCopy?: () => Promise<boolean> | boolean;
  onSaveCloseAt?: (iso: string) => Promise<boolean> | boolean;
  // EH finale (Rounds 2 and 3): judges join the round's panel on the Judge
  // Roster, so no "add judge" here, and there is no close time.
  finale?: boolean;
}

export const CLOSE_TIME_HELP = 'Enter a date and a time in Central time, for example Jan 5, 2027 and 5:00 PM.';

export const RoundJudgePins: React.FC<RoundJudgePinsProps> = ({
  enabled,
  round,
  judges,
  pins,
  isPinRound,
  tries,
  onAddJudge,
  onSavePin,
  onTogglePinRound,
  onUnlock,
  devices,
  onSignOutEverywhere,
  storedLimits,
  closeAt,
  onWriteRubricCopy,
  onSaveCloseAt,
  finale = false,
}) => {
  const [name, setName] = useState('');
  // The close time, typed and shown in Central time.
  const [dueDate, setDueDate] = useState('');
  const [dueTime, setDueTime] = useState('');
  useEffect(() => {
    if (!closeAt) return;
    const c = utcToCentral(closeAt);
    setDueDate(c.date);
    setDueTime(c.time);
  }, [closeAt]);
  const [pin, setPin] = useState('');
  const [message, setMessage] = useState('');
  const [showPins, setShowPins] = useState(false);

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = name.trim().replace(/\s+/g, ' ');
    if (!clean) return;
    const same = judges.find((j) => sameName(j.name, clean));
    if (same) {
      setMessage(`${same.name} is already on this list. Use a different name, or remove the first one.`);
      return;
    }
    if (!isValidPin(pin)) {
      setMessage(PIN_HELP);
      return;
    }
    if (await onAddJudge(clean, pin)) {
      setMessage(`${clean} added with a PIN.`);
      setName('');
      setPin('');
    } else {
      setMessage('The database did not save that. Check the connection and try again.');
    }
  };

  const savePin = async (judge: Judge, next: string) => {
    if (!isValidPin(next)) {
      setMessage(PIN_HELP);
      return;
    }
    setMessage((await onSavePin(judge.id, judge.name, next)) ? `PIN saved for ${judge.name}.` : 'The database did not save that.');
  };

  const unlock = async (judge: Judge) => {
    setMessage(
      (await onUnlock(judge.id)) ? `${judge.name} is unlocked. They can enter their PIN again.` : 'The database did not save that.'
    );
  };

  const signOutEverywhere = async (judge: Judge) => {
    if (!onSignOutEverywhere) return;
    if (!window.confirm(`Sign ${judge.name} out on every device? Anything they haven't saved on those devices is lost.`)) return;
    const n = await onSignOutEverywhere(judge.id);
    setMessage(
      n === null
        ? 'The database did not save that. Check the connection and try again.'
        : `${judge.name} is signed out on ${n === 1 ? '1 device' : `${n} devices`}.`
    );
  };

  const writeRubricCopy = async () => {
    setMessage(
      onWriteRubricCopy && (await onWriteRubricCopy())
        ? `Rubric copy saved for ${round.name}. Judges can save scores.`
        : 'The database did not save that.'
    );
  };

  const saveCloseAt = async (e: React.FormEvent) => {
    e.preventDefault();
    const iso = centralToUtc(dueDate, dueTime);
    if (!iso) {
      setMessage(CLOSE_TIME_HELP);
      return;
    }
    setMessage(
      onSaveCloseAt && (await onSaveCloseAt(iso)) ? `Close time saved: ${formatCentral(iso)}.` : 'The database did not save that.'
    );
  };

  const toggle = async () => {
    const next = !isPinRound;
    // The database checks at most 8 rubric categories.
    if (next && !rubricLimitsFor(round)) {
      setMessage(`${round.name} has more than 8 rubric categories, so it cannot be a PIN round.`);
      return;
    }
    // Turning PIN sign-in on or off changes who a score belongs to.
    if (
      round.status === 'live' &&
      !window.confirm(
        next
          ? `${round.name} is open. Turn on PIN sign-in now? Judges will need their PIN to save scores.`
          : `${round.name} is open. Turn off PIN sign-in now? Scores will follow the phone, not the judge.`
      )
    )
      return;
    setMessage(
      (await onTogglePinRound(next))
        ? next
          ? `PIN sign-in is on for ${round.name}.`
          : `PIN sign-in is off for ${round.name}.`
        : 'The database did not save that.'
    );
  };

  const withPin = judges.filter((j) => pins[j.id] !== undefined).length;
  // A finale round has no close time, so no warning about one.
  const warnings = pinRoundSetupWarnings({ round, storedLimits, closeAt }).filter((w) => !finale || !w.startsWith('No close time'));
  const lockedCount = judges.filter((j) => (tries[j.id] ?? 0) >= MAX_PIN_TRIES).length;

  return (
    <section className="bg-tac-ink-800 rounded-sm border border-tac-ink-700 p-5 space-y-4" aria-label="Judge PINs">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-display font-bold text-sm text-tac-stone-100 uppercase tracking-wider flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-tac-gold-500" /> Judge PINs ({round.name})
          </h3>
          <p className="text-xs text-tac-stone-400 mt-1">
            Each judge signs in with their own 4-digit PIN. Only staff can see PINs, on this page. A judge needs a PIN here to
            save scores in a PIN round.
          </p>
        </div>
        {enabled && (
          <button
            type="button"
            role="switch"
            aria-checked={isPinRound}
            onClick={toggle}
            className="flex items-center gap-2 text-xs font-semibold text-tac-stone-200"
          >
            <span
              className={`relative inline-block w-9 h-5 rounded-full border transition-colors ${
                isPinRound ? 'bg-green-700 border-green-500' : 'bg-tac-ink-900 border-tac-ink-600'
              }`}
            >
              <span
                className={`absolute top-0.5 w-3.5 h-3.5 rounded-full bg-white transition-all ${isPinRound ? 'left-[1.1rem]' : 'left-0.5'}`}
              />
            </span>
            PIN sign-in for this round
          </button>
        )}
      </div>

      {!enabled ? (
        <p className="text-xs text-amber-200">This needs the shared database. It works on the live site, not on a single device.</p>
      ) : (
        <>
          {isPinRound && warnings.length > 0 && (
            <ul aria-label="PIN round setup warnings" className="space-y-1.5">
              {warnings.map((w) => (
                <li
                  key={w}
                  className="flex flex-wrap items-center gap-2 text-xs text-amber-200 bg-amber-950/60 border border-amber-800 rounded-xs px-3 py-2"
                >
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span className="flex-1 min-w-0">{w}</span>
                  {w.startsWith("Judges can't save") && onWriteRubricCopy && (
                    <button
                      type="button"
                      onClick={writeRubricCopy}
                      className="px-2.5 py-1 bg-tac-gold-500 hover:bg-tac-gold-400 text-tac-ink-950 font-bold rounded-xs"
                    >
                      Write rubric copy now
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}

          {!finale && (
          <form onSubmit={saveCloseAt} className="flex flex-wrap gap-2 items-end" aria-label="Scores due">
            <div className="text-xs text-tac-stone-300 w-full flex items-center gap-1.5 font-semibold">
              <CalendarClock className="w-3.5 h-3.5 text-tac-gold-500" /> Scores due (Central time)
            </div>
            <input
              type="date"
              aria-label="Scores due date (Central time)"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
              className={inputClass}
            />
            <input
              type="time"
              aria-label="Scores due time (Central time)"
              value={dueTime}
              onChange={(e) => setDueTime(e.target.value)}
              className={inputClass}
            />
            <button type="submit" className="px-2.5 py-1.5 bg-tac-ink-900 hover:bg-tac-ink-700 text-tac-gold-400 font-semibold text-xs rounded-xs">
              Save close time
            </button>
            <span className="text-[11px] text-tac-stone-400 w-full">
              {closeAt ? `Scores due ${formatCentral(closeAt)}` : 'No close time set'}
            </span>
          </form>
          )}

          {finale ? (
            <p className="text-xs text-tac-stone-400">
              This round's judges are the ones ticked for it under Judge Roster. Give each of them a PIN here.
            </p>
          ) : (
          <form onSubmit={add} className="flex flex-wrap gap-2 items-end">
            <label className="flex-1 min-w-[12rem] text-xs text-tac-stone-300">
              Judge name
              <input
                type="text"
                autoComplete="off"
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  setMessage('');
                }}
                placeholder="Judge full name"
                aria-label="Judge name"
                className={`${inputClass} mt-1 w-full`}
              />
            </label>
            <label className="text-xs text-tac-stone-300">
              PIN
              <div className="mt-1">
                <PinInput value={pin} onChange={setPin} label="PIN" />
              </div>
            </label>
            <button
              type="submit"
              className="flex items-center gap-1 px-3 py-2 bg-tac-gold-500 hover:bg-tac-gold-400 text-tac-ink-950 font-bold text-xs rounded-xs"
            >
              <UserPlus className="w-3.5 h-3.5" /> Add
            </button>
          </form>
          )}
          {message && (
            <p role="status" className="text-xs text-tac-gold-300">
              {message}
            </p>
          )}

          {judges.length === 0 ? (
            <p className="text-xs text-tac-stone-400">{finale ? 'No judges on this round yet. Tick them under Judge Roster.' : 'No Round 1 judges yet.'}</p>
          ) : (
            <>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-tac-stone-400">
                  {withPin} of {judges.length} {judges.length === 1 ? 'judge has' : 'judges have'} a PIN.
                  {lockedCount > 0 && <span className="text-red-300 font-semibold"> · {lockedCount} locked</span>}
                </span>
                <button
                  type="button"
                  onClick={() => setShowPins((s) => !s)}
                  aria-pressed={showPins}
                  className="flex items-center gap-1 text-xs font-semibold text-tac-gold-300 hover:text-tac-gold-200"
                >
                  {showPins ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  {showPins ? 'Hide PINs' : 'Show PINs'}
                </button>
              </div>
              <ul className="space-y-1.5">
                {judges.map((j) => (
                  <JudgePinRow
                    key={j.id}
                    judge={j}
                    pin={pins[j.id]}
                    showPins={showPins}
                    finale={finale}
                    tries={tries[j.id] ?? 0}
                    onSave={(p) => savePin(j, p)}
                    onUnlock={() => unlock(j)}
                    devices={devices?.[j.id] ?? 0}
                    onSignOutEverywhere={isPinRound && onSignOutEverywhere ? () => signOutEverywhere(j) : undefined}
                  />
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </section>
  );
};
