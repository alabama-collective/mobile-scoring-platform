import { describe, it, expect, vi } from 'vitest';
import { entryWatcher, type ListenToEntry } from '../services/entryWatch';
import type { EhEntry } from '../services/pitchVideo';

// Tab 4 reads a team's entry only while this device has a PIN sign-in
// (firestore.rules, entries). After "Not you?" or staff "Sign out
// everywhere", the database refuses the read and the listener stops. The
// next judge on the same device must get a fresh listener, and see
// "Loading", never "No pitch video for this team yet".

const ENTRY: EhEntry = { challenge: 'Talent Without Barriers', youtubeUrl: 'https://youtu.be/aqz-KE-bpKQ', sections: {} };

const setup = () => {
  const listeners: { id: string; data: (e: EhEntry | null) => void; refused: () => void; stop: ReturnType<typeof vi.fn> }[] = [];
  const listen: ListenToEntry = (id, data, refused) => {
    const stop = vi.fn();
    listeners.push({ id, data, refused, stop });
    return stop;
  };
  const shown: Record<string, EhEntry | null | undefined> = {};
  const watch = entryWatcher(listen, (id, entry) => {
    shown[id] = entry;
  });
  return { listeners, shown, watch };
};

describe('entryWatcher', () => {
  it('listens once per team, however many screens ask', () => {
    const { listeners, watch } = setup();
    const stopA = watch(['team-1', 'team-2']);
    const stopB = watch(['team-1']);
    expect(listeners.map((l) => l.id)).toEqual(['team-1', 'team-2']);
    stopA();
    expect(listeners[0].stop).not.toHaveBeenCalled();
    expect(listeners[1].stop).toHaveBeenCalled();
    stopB();
    expect(listeners[0].stop).toHaveBeenCalled();
  });

  it('shows the entry, or null when the team has none', () => {
    const { listeners, shown, watch } = setup();
    watch(['team-1', 'team-2']);
    listeners[0].data(ENTRY);
    listeners[1].data(null);
    expect(shown).toEqual({ 'team-1': ENTRY, 'team-2': null });
  });

  it('a refused read goes back to loading, not "no entry"', () => {
    const { listeners, shown, watch } = setup();
    watch(['team-1']);
    listeners[0].data(ENTRY);
    listeners[0].refused();
    expect(shown['team-1']).toBeUndefined();
  });

  it('after a refused read, the next judge on the device gets a fresh listener', () => {
    const { listeners, shown, watch } = setup();
    const stop = watch(['team-1']);
    listeners[0].refused();
    stop(); // the signed-out judge's screen closes
    watch(['team-1']); // the next judge signs in
    expect(listeners).toHaveLength(2);
    listeners[1].data(ENTRY);
    expect(shown['team-1']).toBe(ENTRY);
  });

  it('a refused read while the screen is still open: the next ask listens again', () => {
    const { listeners, watch } = setup();
    watch(['team-1']);
    listeners[0].refused();
    watch(['team-1']);
    expect(listeners).toHaveLength(2);
  });
});

describe('entryWatcher after a refused read', () => {
  it("the old screen closing never stops the next judge's listener", () => {
    const { listeners, watch } = setup();
    const oldScreen = watch(['team-1']);
    listeners[0].refused();
    watch(['team-1']); // the next judge's screen
    oldScreen();
    expect(listeners[1].stop).not.toHaveBeenCalled();
  });
});
