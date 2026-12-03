// Tab 4: listening to the teams' entries (pitch video and written summary).
// Plain functions, so they can be tested.
//
// A device may read an entry only while it has a PIN sign-in
// (firestore.rules, entries). After "Not you?" or staff "Sign out
// everywhere" the database refuses the read and the listener stops for
// good. So a refused listener is forgotten, and the team goes back to
// "Loading": the next judge on the device gets a fresh listener, never
// "No pitch video for this team yet".
import type { EhEntry } from './pitchVideo';

// Start listening to one entry. onData gets null when the team has no entry.
export type ListenToEntry = (id: string, onData: (entry: EhEntry | null) => void, onRefused: () => void) => () => void;

// show(id, undefined) means loading.
export const entryWatcher = (listen: ListenToEntry, show: (id: string, entry: EhEntry | null | undefined) => void) => {
  const watchers = new Map<string, { count: number; stop: () => void }>();
  return (teamIds: string[]): (() => void) => {
    const held: { id: string; w: { count: number; stop: () => void } }[] = [];
    for (const id of new Set(teamIds.filter(Boolean))) {
      const w = watchers.get(id);
      if (w) {
        w.count++;
        held.push({ id, w });
        continue;
      }
      const fresh = { count: 1, stop: () => {} };
      watchers.set(id, fresh);
      held.push({ id, w: fresh });
      fresh.stop = listen(
        id,
        (data) => show(id, data),
        () => {
          if (watchers.get(id) === fresh) watchers.delete(id);
          show(id, undefined);
        }
      );
    }
    // Stops only the listeners this call holds: a newer listener for the
    // same team, started after a refusal, is never touched.
    return () => {
      for (const { id, w } of held) {
        if (--w.count === 0) {
          w.stop();
          if (watchers.get(id) === w) watchers.delete(id);
        }
      }
    };
  };
};
