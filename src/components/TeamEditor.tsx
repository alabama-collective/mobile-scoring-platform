import React, { useEffect, useState } from 'react';
import { Competition, Team } from '../types';
import { storageService } from '../services/storageService';
import { boothList, NO_BOOTH } from '../services/booths';
import { REGION_NAMES, regionForSchool } from '../services/regions';
import { REGIONS } from '../config/regions';
import { Building2, Plus, Trash2, Pencil, Check, X } from 'lucide-react';
import type { EhEntry } from '../services/pitchVideo';
import { EH_CHALLENGES, entryTooBig, videoLinkProblem, type Round1Section } from '../services/ehUpload';

// MSP-43: staff add and fix teams themselves, also after the freeze:
// rename, set the team lead and school, move to another booth, remove a no-show.
// The region is never typed: it comes from the school (MSP-41).

interface TeamEditorProps {
  competition: Competition;
  onUpdateCompetition: (comp: Competition) => void;
  // EH Round 1 (a PIN round): one group, no booths. No booth picker, and a
  // new team joins the one group so every judge scores it.
  hideBooths?: boolean;
  // EH Round 1: the pencil also fills in or fixes a team's video link,
  // challenge and written sections (entries/{teamId}), during judging too.
  // Read-only once Round 1's results are confirmed, so they match what the
  // judges saw.
  entryEdit?: TeamEntryEdit;
  // EH Round 1 hand entry (no upload): "Set up Round 1 for hand entry", shown
  // while the team group or the section headings are missing. run returns
  // the message to show.
  handEntrySetup?: { needed: boolean; run: () => Promise<string> };
}

export interface TeamEntryEdit {
  sections: Round1Section[];
  entries: Record<string, EhEntry | null>;
  watch: (teamIds: string[]) => () => void;
  save: (teamId: string, entry: EntryDraft) => Promise<string | null>;
  locked: boolean;
}

export const ENTRY_LOCKED_NOTE = "Round 1 results are confirmed, so the video and written sections can't change.";
export const NO_ENTRY_NOTE = 'No video, challenge or written sections yet. Fill them in and press Save.';
export const SET_UP_BUTTON = 'Set up Round 1 for hand entry';

interface EntryDraft {
  challenge: string;
  youtubeUrl: string;
  sections: Record<string, string>;
}

const EMPTY_ENTRY: EntryDraft = { challenge: '', youtubeUrl: '', sections: {} };

const inputClass =
  'w-full bg-tac-ink-950 border border-tac-ink-700 text-xs text-white rounded-xs px-2.5 py-1.5 focus:outline-none focus:border-tac-gold-700';

interface Draft {
  name: string;
  founderNames: string;
  school: string;
  boothCategory: string;
}

const emptyDraft: Draft = { name: '', founderNames: '', school: '', boothCategory: NO_BOOTH };

const SchoolSelect: React.FC<{ value: string; onChange: (v: string) => void; label: string }> = ({ value, onChange, label }) => (
  <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className={inputClass}>
    <option value="">School needed</option>
    {REGION_NAMES.map((region) => (
      <optgroup key={region} label={region}>
        {REGIONS[region].map((school) => (
          <option key={school} value={school}>
            {school}
          </option>
        ))}
      </optgroup>
    ))}
  </select>
);

const BoothSelect: React.FC<{ value: string; booths: string[]; onChange: (v: string) => void; label: string }> = ({
  value,
  booths,
  onChange,
  label,
}) => (
  <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className={inputClass}>
    <option value={NO_BOOTH}>No booth</option>
    {booths.map((b) => (
      <option key={b} value={b}>
        {b}
      </option>
    ))}
    {value && !booths.includes(value) && <option value={value}>{value}</option>}
  </select>
);

const RegionTag: React.FC<{ school?: string }> = ({ school }) => {
  const region = regionForSchool(school);
  return region ? (
    <span className="text-[11px] text-tac-stone-300">{region}</span>
  ) : (
    <span className="text-[11px] font-semibold text-amber-400">School needed</span>
  );
};

export const TeamEditor: React.FC<TeamEditorProps> = ({ competition, onUpdateCompetition, hideBooths = false, entryEdit, handEntrySetup }) => {
  const booths = boothList(competition);
  // With booths hidden, every team is in the one group.
  const group = (picked: string) => (hideBooths ? booths[0] ?? picked : picked);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [edit, setEdit] = useState<Draft>(emptyDraft);
  const [message, setMessage] = useState('');
  const [entryDraft, setEntryDraft] = useState<EntryDraft | null>(null);
  const [entryFor, setEntryFor] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [settingUp, setSettingUp] = useState(false);
  const refresh = () => onUpdateCompetition(storageService.getCompetition());

  // EH only: the team being edited has its entry loaded (staff may read it).
  const entryOn = hideBooths && !!entryEdit;
  const watchEntry = entryEdit?.watch;
  useEffect(() => (entryOn && editingId && watchEntry ? watchEntry([editingId]) : undefined), [entryOn, editingId, watchEntry]);
  const loaded = editingId ? entryEdit?.entries[editingId] : undefined;
  // Filled once per opening, so a later update never wipes what staff typed.
  useEffect(() => {
    if (!entryOn || !editingId || entryFor === editingId || loaded === undefined) return;
    setEntryFor(editingId);
    // No entry yet (a team entered by hand): empty fields, and Save creates it.
    setEntryDraft(
      loaded
        ? { challenge: loaded.challenge ?? '', youtubeUrl: loaded.youtubeUrl ?? '', sections: { ...(loaded.sections ?? {}) } }
        : { ...EMPTY_ENTRY, sections: {} }
    );
  }, [entryOn, editingId, entryFor, loaded]);

  // Wednesday test, step 1.5: a team needs a booth, or no judge will ever score it.
  const boothMissing = (name: string, booth: string): string | null => {
    if (booth) return null;
    if (hideBooths) return `Round 1 has no team group yet, so ${name} can't be added. Press "${SET_UP_BUTTON}" first.`;
    return booths.length
      ? `Pick a booth for ${name}. A team needs a booth so its judges can score it.`
      : `Add a booth first (Booths, in Competition Rounds), then add ${name}.`;
  };

  const nameTaken = (name: string, exceptId?: string) =>
    competition.teams.some((t) => t.id !== exceptId && t.name.trim().toLowerCase() === name.trim().toLowerCase());

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const name = draft.name.trim();
    if (!name) return;
    if (nameTaken(name)) {
      setMessage(`There is already a team called ${name}.`);
      return;
    }
    const noBooth = boothMissing(name, group(draft.boothCategory));
    if (noBooth) {
      setMessage(noBooth);
      return;
    }
    const added = storageService.addTeam({
      name,
      founderNames: draft.founderNames.trim() || undefined,
      school: draft.school || undefined,
      boothCategory: group(draft.boothCategory),
    });
    setDraft(emptyDraft);
    refresh();
    // EH hand entry: the new team's pencil opens straight away, so its video,
    // challenge and sections go in at once.
    if (entryOn) {
      startEdit(added);
      setMessage(`${name} added. Add its video link, challenge and written sections, then press Save.`);
    } else setMessage(`${name} added.`);
  };

  const runSetup = async () => {
    if (!handEntrySetup) return;
    setSettingUp(true);
    setMessage(await handEntrySetup.run());
    setSettingUp(false);
  };

  const startEdit = (team: Team) => {
    setEditingId(team.id);
    setEdit({
      name: team.name,
      founderNames: team.founderNames || '',
      school: team.school || '',
      boothCategory: team.boothCategory || NO_BOOTH,
    });
    setMessage('');
    setEntryFor(null);
    setEntryDraft(null);
  };

  // The entry to save: null when nothing in it changed (or it can't change).
  // A team with no entry yet and every field left empty saves no entry.
  const entryChange = (): EntryDraft | null => {
    if (!entryOn || !editingId || entryFor !== editingId || !entryDraft || loaded === undefined || entryEdit!.locked) return null;
    const base = loaded ?? EMPTY_ENTRY;
    const challenge = entryDraft.challenge.trim();
    const youtubeUrl = entryDraft.youtubeUrl.trim();
    const sections = Object.fromEntries(Object.entries({ ...base.sections, ...entryDraft.sections }).map(([k, v]) => [k, (v ?? '').trim()]));
    const same =
      challenge === (base.challenge ?? '') &&
      youtubeUrl === (base.youtubeUrl ?? '') &&
      Object.keys({ ...base.sections, ...sections }).every((k) => (base.sections?.[k] ?? '').trim() === (sections[k] ?? ''));
    return same ? null : { challenge, youtubeUrl, sections };
  };

  const saveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingId) return;
    const name = edit.name.trim();
    if (!name) return;
    if (nameTaken(name, editingId)) {
      setMessage(`There is already a team called ${name}.`);
      return;
    }
    const noBooth = boothMissing(name, group(edit.boothCategory));
    if (noBooth) {
      setMessage(noBooth);
      return;
    }
    const change = entryChange();
    if (change) {
      if (!change.challenge) {
        setMessage(`Pick a challenge for ${name}.`);
        return;
      }
      if (!change.youtubeUrl) {
        setMessage(`Add a video link for ${name}.`);
        return;
      }
      const linkProblem = videoLinkProblem(change.youtubeUrl);
      if (linkProblem) {
        setMessage(`Not saved: the video link ${linkProblem}`);
        return;
      }
      if (entryTooBig(change)) {
        setMessage(`Not saved: ${name} has too much text (over 900 KB). Shorten the sections.`);
        return;
      }
      setSaving(true);
      const problem = await entryEdit!.save(editingId, change);
      setSaving(false);
      if (problem) {
        setMessage(`Not saved: ${problem}`);
        return;
      }
    }
    // The competition record is written only if the team's own details
    // changed. A video, challenge or section change writes only the entry, so
    // it can never undo another staff member's change to the teams list.
    const team = competition.teams.find((t) => t.id === editingId);
    const details = {
      name,
      founderNames: edit.founderNames.trim() || undefined,
      school: edit.school || undefined,
      boothCategory: group(edit.boothCategory),
    };
    if (
      !team ||
      team.name !== details.name ||
      (team.founderNames || undefined) !== details.founderNames ||
      (team.school || undefined) !== details.school ||
      (team.boothCategory || '') !== (details.boothCategory || '')
    )
      storageService.updateTeam(editingId, details);
    setEditingId(null);
    setEntryFor(null);
    setEntryDraft(null);
    setMessage(`${name} saved.`);
    refresh();
  };

  const entryFields = (team: Team) => {
    if (!entryOn) return null;
    if (entryFor !== team.id)
      return <p className="text-[11px] text-tac-stone-400">Loading the video and written sections...</p>;
    if (!entryDraft) return null;
    const locked = entryEdit!.locked;
    const sections = [...entryEdit!.sections].sort((a, b) => a.order - b.order);
    const current = entryDraft.challenge;
    return (
      <>
        {locked ? (
          <p role="note" className="text-[11px] font-semibold text-amber-400">
            {ENTRY_LOCKED_NOTE}
          </p>
        ) : (
          loaded === null && <p className="text-[11px] text-tac-stone-400">{NO_ENTRY_NOTE}</p>
        )}
        <label className="block text-[11px] text-tac-stone-300 font-semibold">
          Challenge
          <select
            aria-label={`Challenge for ${team.name}`}
            value={current}
            disabled={locked}
            onChange={(e) => setEntryDraft({ ...entryDraft, challenge: e.target.value })}
            className={`${inputClass} mt-1 font-normal ${locked ? 'opacity-60' : ''}`}
          >
            <option value="">Pick a challenge</option>
            {EH_CHALLENGES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
            {current && !EH_CHALLENGES.includes(current) && <option value={current}>{current}</option>}
          </select>
        </label>
        <label className="block text-[11px] text-tac-stone-300 font-semibold">
          Video link
          <input
            aria-label={`Video link for ${team.name}`}
            value={entryDraft.youtubeUrl}
            readOnly={locked}
            onChange={(e) => setEntryDraft({ ...entryDraft, youtubeUrl: e.target.value })}
            className={`${inputClass} mt-1 font-normal ${locked ? 'opacity-60' : ''}`}
          />
        </label>
        {sections.map((s) => (
          <label key={s.key} className="block text-[11px] text-tac-stone-300 font-semibold">
            {s.heading}
            <textarea
              aria-label={`${s.heading} for ${team.name}`}
              rows={4}
              value={entryDraft.sections[s.key] ?? ''}
              readOnly={locked}
              onChange={(e) => setEntryDraft({ ...entryDraft, sections: { ...entryDraft.sections, [s.key]: e.target.value } })}
              className={`${inputClass} mt-1 font-normal ${locked ? 'opacity-60' : ''}`}
            />
          </label>
        ))}
      </>
    );
  };

  // Moving booth straight from the list, without opening the edit form.
  const moveBooth = (team: Team, booth: string) => {
    storageService.updateTeam(team.id, { boothCategory: booth });
    setMessage(`${team.name} moved to ${booth || 'No booth'}.`);
    refresh();
  };

  const remove = (team: Team) => {
    if (!storageService.removeTeam(team.id)) {
      setMessage(`${team.name} already has scores, so it can't be removed.`);
      return;
    }
    setMessage(`${team.name} removed.`);
    refresh();
  };

  const needSchool = competition.teams.filter((t) => !regionForSchool(t.school)).length;

  return (
    <div className="bg-tac-ink-800 rounded-sm border border-tac-ink-700 p-6 space-y-5">
      <div className="pb-4 border-b border-tac-ink-700">
        <div className="flex items-center space-x-2">
          <Building2 className="w-5 h-5 text-tac-gold-500" />
          <h2 className="font-display font-bold text-base sm:text-lg text-white uppercase tracking-wide">
            Teams ({competition.teams.length})
          </h2>
        </div>
        <p className="text-xs text-tac-stone-400 mt-1">
          {hideBooths
            ? entryOn
              ? "Add a team and its video link, challenge and written sections, fix any of them, or remove a no-show. Every judge scores every team."
              : 'Add a team, fix a name, or remove a no-show. Every judge scores every team.'
            : 'Add a team, fix a name, move a team to another booth, or remove a no-show.'}
          {/* Schools and regions are for the Give Classic bonus: Magic City
              Classic only. EH (booths hidden) shows neither. */}
          {!hideBooths && " The region comes from the team lead's school."}
          {!hideBooths && needSchool > 0 && (
            <span className="text-amber-400 font-semibold">
              {' '}
              {needSchool} {needSchool === 1 ? 'team needs' : 'teams need'} a school before the Give Classic bonus can apply.
            </span>
          )}
        </p>
      </div>

      {hideBooths && handEntrySetup?.needed && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-amber-200 bg-amber-950/60 border border-amber-800 rounded-xs px-3 py-2">
          <span className="flex-1 min-w-[12rem]">
            Round 1 isn't set up for teams entered by hand yet: it needs its team group and the written section headings.
          </span>
          <button
            type="button"
            onClick={runSetup}
            disabled={settingUp}
            className="px-2.5 py-1 bg-tac-gold-500 hover:bg-tac-gold-400 text-tac-ink-950 font-bold rounded-xs"
          >
            {settingUp ? 'Setting up...' : SET_UP_BUTTON}
          </button>
        </div>
      )}

      <form
        onSubmit={handleAdd}
        className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-[1.2fr_1fr_1.4fr_1fr_auto] gap-2 bg-tac-ink-900 p-3 rounded-xs border border-tac-ink-700"
      >
        <input
          required
          aria-label="Team name"
          placeholder="Team name"
          value={draft.name}
          onChange={(e) => setDraft({ ...draft, name: e.target.value })}
          className={inputClass}
        />
        <input
          aria-label="Team lead"
          placeholder="Team lead (optional)"
          value={draft.founderNames}
          onChange={(e) => setDraft({ ...draft, founderNames: e.target.value })}
          className={inputClass}
        />
        {!hideBooths && (
          <SchoolSelect value={draft.school} onChange={(v) => setDraft({ ...draft, school: v })} label="Team lead's school" />
        )}
        {!hideBooths && (
          <BoothSelect value={draft.boothCategory} booths={booths} onChange={(v) => setDraft({ ...draft, boothCategory: v })} label="Team booth" />
        )}
        <button
          type="submit"
          className="px-3 py-1.5 bg-tac-gold-700 hover:bg-tac-gold-600 text-tac-ink-900 font-bold text-xs rounded-xs flex items-center justify-center space-x-1"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Add team</span>
        </button>
      </form>

      {message && (
        <p role="status" className="text-xs text-tac-gold-300">
          {message}
        </p>
      )}

      <div className="space-y-2">
        {competition.teams.map((team) =>
          editingId === team.id ? (
            <form
              key={team.id}
              onSubmit={saveEdit}
              className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-[1.2fr_1fr_1.4fr_1fr_auto] gap-2 bg-tac-ink-900 p-3 rounded-xs border border-tac-gold-700"
            >
              <input
                required
                aria-label={`New name for ${team.name}`}
                value={edit.name}
                onChange={(e) => setEdit({ ...edit, name: e.target.value })}
                className={inputClass}
              />
              <input
                aria-label={`Team lead for ${team.name}`}
                placeholder="Team lead (optional)"
                value={edit.founderNames}
                onChange={(e) => setEdit({ ...edit, founderNames: e.target.value })}
                className={inputClass}
              />
              {!hideBooths && (
                <SchoolSelect value={edit.school} onChange={(v) => setEdit({ ...edit, school: v })} label={`School for ${team.name}`} />
              )}
              {!hideBooths && (
                <BoothSelect value={edit.boothCategory} booths={booths} onChange={(v) => setEdit({ ...edit, boothCategory: v })} label={`Booth for ${team.name}`} />
              )}
              {entryOn && <div className="sm:col-span-2 xl:col-span-5 space-y-2 order-last">{entryFields(team)}</div>}
              <div className="flex gap-1">
                <button
                  type="submit"
                  disabled={saving}
                  className="flex-1 px-3 py-1.5 bg-tac-gold-700 hover:bg-tac-gold-600 text-tac-ink-900 font-bold text-xs rounded-xs flex items-center justify-center space-x-1"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>{saving ? 'Saving...' : 'Save'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditingId(null);
                    setEntryFor(null);
                    setEntryDraft(null);
                  }}
                  className="px-2 py-1.5 text-tac-stone-400 hover:text-white text-xs rounded-xs border border-tac-ink-700"
                  aria-label="Cancel"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </form>
          ) : (
            <div
              key={team.id}
              className="bg-tac-ink-900 p-2.5 rounded-xs border border-tac-ink-700 flex flex-wrap items-center justify-between gap-2"
            >
              <div className="min-w-0">
                <span className="font-bold text-xs text-white block">{team.name}</span>
                {hideBooths ? (
                  team.founderNames && <span className="text-[11px] text-tac-stone-400">{team.founderNames}</span>
                ) : (
                  <>
                    <span className="text-[11px] text-tac-stone-400">
                      {team.founderNames ? `${team.founderNames} • ` : ''}
                      {team.school ? `${team.school} • ` : ''}
                    </span>
                    <RegionTag school={team.school} />
                  </>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                {!hideBooths && (
                  <div className="w-44">
                    <BoothSelect
                      value={team.boothCategory || NO_BOOTH}
                      booths={booths}
                      onChange={(v) => moveBooth(team, v)}
                      label={`Move ${team.name} to booth`}
                    />
                  </div>
                )}
                <button
                  onClick={() => startEdit(team)}
                  className="text-tac-stone-500 hover:text-tac-gold-400 p-1"
                  title={`Edit ${team.name}`}
                  aria-label={`Edit ${team.name}`}
                >
                  <Pencil className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={() => remove(team)}
                  className="text-tac-stone-500 hover:text-red-400 p-1"
                  title={`Remove ${team.name}`}
                  aria-label={`Remove ${team.name}`}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )
        )}
        {competition.teams.length === 0 && <p className="text-xs text-tac-stone-500">No teams yet.</p>}
      </div>
    </div>
  );
};
