// EH Round 1 judge screen (docs/eh-round1-data-design.md, "Judge screen"):
// the pitch video and the written summary. Plain functions, so they can be
// tested.
import type { Round1Section } from './ehUpload';

// A team's entry as the judge's phone reads it (entries/{teamId}). Never
// college or team size: those are in entriesPrivate, which phones can't read.
export interface EhEntry {
  challenge: string;
  youtubeUrl: string;
  sections: Record<string, string>;
}

// The video id from a YouTube link: watch?v=, youtu.be/, /shorts/, /embed/,
// /live/. Null for anything else, including look-alike addresses.
export const youtubeId = (url: string | null | undefined): string | null => {
  if (!url) return null;
  let u: URL;
  try {
    u = new URL(url.trim());
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  const host = u.hostname.toLowerCase().replace(/^(www\.|m\.)/, '');
  const ok = (id: string | null | undefined) => (id && /^[\w-]{6,}$/.test(id) ? id : null);
  if (host === 'youtu.be') return ok(u.pathname.split('/')[1]);
  if (host !== 'youtube.com' && host !== 'youtube-nocookie.com') return null;
  if (u.pathname === '/watch') return ok(u.searchParams.get('v'));
  const [, kind, id] = u.pathname.split('/');
  return ['shorts', 'embed', 'live'].includes(kind) ? ok(id) : null;
};

// The in-app player. playsinline keeps it inside the page on iPhones; the
// no-cookie address sets no YouTube cookies until the video is played.
export const embedUrl = (id: string): string => `https://www.youtube-nocookie.com/embed/${id}?playsinline=1&rel=0`;

export interface SummaryCard {
  key: string;
  heading: string;
  text: string;
}

export const NO_SECTION_TEXT = 'No text for this section.';

// The written summary as cards: the challenge first, then every section in
// round1Sections order. Text under a key not in round1Sections is not shown.
export const summaryCards = (entry: EhEntry, sections: Round1Section[]): SummaryCard[] => [
  { key: 'challenge', heading: 'Challenge', text: entry.challenge || NO_SECTION_TEXT },
  ...[...sections]
    .sort((a, b) => a.order - b.order)
    .map((s) => ({ key: s.key, heading: s.heading, text: (entry.sections?.[s.key] ?? '').trim() || NO_SECTION_TEXT })),
];
