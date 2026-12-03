import { describe, it, expect } from 'vitest';
import { embedUrl, summaryCards, youtubeId, NO_SECTION_TEXT } from '../services/pitchVideo';
import { SAMPLE_VIDEO } from '../../scripts/ehPracticeSheet';

describe('youtubeId reads the video id from a YouTube link', () => {
  it.each([
    [SAMPLE_VIDEO, 'aqz-KE-bpKQ'],
    ['https://youtube.com/watch?v=aqz-KE-bpKQ&t=30s', 'aqz-KE-bpKQ'],
    ['https://m.youtube.com/watch?v=aqz-KE-bpKQ', 'aqz-KE-bpKQ'],
    ['https://youtu.be/aqz-KE-bpKQ?si=abc', 'aqz-KE-bpKQ'],
    ['https://www.youtube.com/shorts/aqz-KE-bpKQ', 'aqz-KE-bpKQ'],
    ['https://www.youtube.com/embed/aqz-KE-bpKQ', 'aqz-KE-bpKQ'],
    ['https://www.youtube.com/live/aqz-KE-bpKQ', 'aqz-KE-bpKQ'],
    ['  https://youtu.be/aqz-KE-bpKQ  ', 'aqz-KE-bpKQ'],
    // Capitals in the address (not in the video id, which is case-sensitive).
    ['HTTPS://WWW.YOUTUBE.COM/WATCH?V=aqz-KE-bpKQ', 'aqz-KE-bpKQ'],
    ['https://www.YouTube.com/Watch?v=aqz-KE-bpKQ', 'aqz-KE-bpKQ'],
    ['https://www.youtube.com/SHORTS/aqz-KE-bpKQ', 'aqz-KE-bpKQ'],
    // A timestamp, or a video opened from a playlist: the one video, from the start.
    ['https://www.youtube.com/watch?v=aqz-KE-bpKQ&t=30s', 'aqz-KE-bpKQ'],
    ['https://www.youtube.com/watch?v=aqz-KE-bpKQ&list=PLexample123', 'aqz-KE-bpKQ'],
  ])('%s', (url, id) => {
    expect(youtubeId(url)).toBe(id);
  });

  it.each([
    '',
    'not a link',
    'https://vimeo.com/12345678',
    'https://youtube.com.example.com/watch?v=aqz-KE-bpKQ',
    'https://www.youtube.com/watch',
    'https://www.youtube.com/channel/abcdefgh',
    'https://www.youtube.com/playlist?list=PLexample123',
    'www.youtube.com/watch?v=aqz-KE-bpKQ',
    'javascript:alert(1)',
  ])('null for %j', (url) => {
    expect(youtubeId(url)).toBeNull();
  });

  it('the in-app player address plays inside the page and sets no cookies until played', () => {
    expect(embedUrl('aqz-KE-bpKQ')).toBe('https://www.youtube-nocookie.com/embed/aqz-KE-bpKQ?playsinline=1&rel=0');
  });
});

describe('summaryCards', () => {
  const sections = [
    { key: 'b', heading: 'Second', order: 2 },
    { key: 'a', heading: 'First', order: 1 },
    { key: 'c', heading: 'Third', order: 3 },
  ];
  const entry = { challenge: 'Talent Without Barriers', youtubeUrl: SAMPLE_VIDEO, sections: { c: 'C text', a: 'A text', b: '  ', extra: 'Not shown' } };

  it('puts the challenge first, then the sections in their order', () => {
    expect(summaryCards(entry, sections).map((c) => c.heading)).toEqual(['Challenge', 'First', 'Second', 'Third']);
    expect(summaryCards(entry, sections)[0].text).toBe('Talent Without Barriers');
  });

  it('an empty section says so, and text under an unknown key is left out', () => {
    const cards = summaryCards(entry, sections);
    expect(cards.find((c) => c.key === 'b')!.text).toBe(NO_SECTION_TEXT);
    expect(cards.some((c) => c.text === 'Not shown')).toBe(false);
  });
});
