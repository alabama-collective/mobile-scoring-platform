import React from 'react';
import { ExternalLink, FileText, PlayCircle } from 'lucide-react';
import { embedUrl, summaryCards, youtubeId, type EhEntry, type SummaryCard } from '../services/pitchVideo';
import type { Round1Section } from '../services/ehUpload';
import { TAC_INBOX, TacEmail } from './JudgeShell';

// EH Round 1 judge screen, below the Rubric band (TAC PM's Canva laptop
// layout, Session 3):
// - Laptop: the "Pitch video" top-left, about half the width. The written
//   summary is cards, the challenge first, then each section in
//   round1Sections order. The first cards stack to the right of the video;
//   the rest flow in two columns below it. Nothing is pinned.
// - Narrow screens: the video, then every card, in one column.
// Judges never see college or team size: the entry has neither.

export const CARDS_BESIDE_VIDEO = 2;
export const VIDEO_HELP = `Video not playing? Try "Open on YouTube", or contact the TAC team at ${TAC_INBOX}.`;

const Card: React.FC<{ card: SummaryCard }> = ({ card }) => (
  <article
    aria-label={card.heading}
    className="bg-tac-ink-900 border border-tac-ink-700 rounded-sm p-4 min-w-0"
  >
    <h3 className="font-display font-bold text-sm text-tac-gold-400 mb-1.5">{card.heading}</h3>
    {/* Long text is never cut off: no height limit, line breaks kept, long
        words and links wrap. */}
    <p className="text-sm text-tac-stone-100 leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere] max-w-[70ch]">
      {card.text}
    </p>
  </article>
);

const Video: React.FC<{ teamName: string; url: string }> = ({ teamName, url }) => {
  const id = youtubeId(url);
  return (
    <section aria-label="Pitch video" className="space-y-1.5 min-w-0 self-start">
      <h2 className="flex items-center gap-1.5 font-display font-bold text-sm text-white">
        <PlayCircle className="w-4 h-4 text-tac-gold-500" /> Pitch video
      </h2>
      {id ? (
        <div className="relative w-full aspect-video bg-black rounded-sm overflow-hidden border border-tac-ink-700">
          <iframe
            src={embedUrl(id)}
            title={`Pitch video for ${teamName}`}
            className="absolute inset-0 w-full h-full"
            allow="fullscreen; picture-in-picture; encrypted-media"
            allowFullScreen
          />
        </div>
      ) : (
        <p role="alert" className="text-sm text-tac-gold-200 bg-tac-ink-900 border border-tac-gold-800 rounded-sm p-3">
          This team's video link isn't working here. Try "Open on YouTube", or contact the TAC team at <TacEmail />.
        </p>
      )}
      {url && (
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-xs text-tac-stone-400 hover:text-white underline underline-offset-2"
        >
          Open on YouTube <ExternalLink className="w-3 h-3" />
        </a>
      )}
      {/* The app can't see errors YouTube shows inside its player (a private
          or deleted video), so the way forward is always on screen. */}
      {id && (
        <p className="text-xs text-tac-stone-400">
          Video not playing? Try "Open on YouTube", or contact the TAC team at <TacEmail />.
        </p>
      )}
    </section>
  );
};

const SummaryHeading = () => (
  <h2 className="flex items-center gap-1.5 font-display font-bold text-sm text-white">
    <FileText className="w-4 h-4 text-tac-gold-500" /> Written summary
  </h2>
);

export const PitchPanels: React.FC<{
  teamName: string;
  // undefined while it loads; null when the team has no entry.
  entry: EhEntry | null | undefined;
  sections: Round1Section[];
  wide: boolean;
}> = ({ teamName, entry, sections, wide }) => {
  if (entry === undefined)
    return (
      <p role="status" aria-label="Pitch loading" className="text-sm text-tac-stone-300 text-center py-6">
        Loading the pitch video and written summary…
      </p>
    );
  if (entry === null)
    return (
      <p className="text-sm text-tac-stone-300 text-center bg-tac-ink-800 border border-tac-ink-700 rounded-sm p-4">
        No pitch video or written summary for this team yet. Contact the TAC team at <TacEmail />.
      </p>
    );

  const cards = summaryCards(entry, sections);
  if (!wide)
    return (
      <div data-layout="stacked" className="space-y-4">
        <Video teamName={teamName} url={entry.youtubeUrl} />
        <section aria-label="Written summary" className="space-y-3">
          <SummaryHeading />
          {cards.map((c) => (
            <Card key={c.key} card={c} />
          ))}
        </section>
      </div>
    );

  const beside = cards.slice(0, CARDS_BESIDE_VIDEO);
  const below = cards.slice(CARDS_BESIDE_VIDEO);
  return (
    <div data-layout="side-by-side" className="space-y-4">
      <div data-part="video-row" className="grid grid-cols-2 gap-4 items-start">
        <Video teamName={teamName} url={entry.youtubeUrl} />
        <section aria-label="Written summary" className="space-y-3 min-w-0">
          <SummaryHeading />
          {beside.map((c) => (
            <Card key={c.key} card={c} />
          ))}
        </section>
      </div>
      {below.length > 0 && (
        <div data-part="more-cards" aria-label="Written summary, continued" className="grid grid-cols-2 gap-4 items-start">
          {below.map((c) => (
            <Card key={c.key} card={c} />
          ))}
        </div>
      )}
    </div>
  );
};
