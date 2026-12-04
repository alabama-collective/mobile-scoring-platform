import { describe, it, expect, vi } from 'vitest';
import { PassThrough } from 'node:stream';
import { createPrompt } from '../../scripts/passcodePrompt';

// The staff scripts' hidden passcode prompt. Keys arrive as the bytes a Mac
// Terminal sends. "Terminal window" is a real TTY; "piped" is anything else
// (for example `!` in Claude Code, or an answer piped in by a test run).
// Made-up text only, never a real passcode.

const DEL = '\x7f'; // Backspace on a Mac
const CTRL_H = '\b'; // Backspace on some terminals
const LEFT = '\x1b[D';
const DELETE = '\x1b[3~';
const CTRL_U = '\x15';
const OPTION_BACKSPACE = '\x1b\x7f';
const PASTE_START = '\x1b[200~';
const PASTE_END = '\x1b[201~';

const setup = (tty: boolean) => {
  const input = new PassThrough() as PassThrough & { isTTY?: boolean; setRawMode?: (on: boolean) => void };
  input.isTTY = tty;
  input.setRawMode = () => {};
  const output = new PassThrough();
  let shown = '';
  output.on('data', (d) => (shown += d.toString()));
  const exit = vi.fn();
  const prompt = createPrompt({ input, output, exit });
  const type = (...keys: string[]) => keys.forEach((k) => input.write(k));
  // Everything the screen showed, without the question and cursor codes.
  const shownText = () => shown.replace(/\x1b\[[0-9;]*[A-Za-z~]/g, '').replace('Staff passcode: ', '').trim();
  return { prompt, type, shownText, exit, shown: () => shown };
};

const answer = async (tty: boolean, ...keys: string[]) => {
  const t = setup(tty);
  const got = t.prompt.ask('Staff passcode: ', true);
  t.type(...keys, '\r');
  const result: { value?: string; error?: string } = await got.then(
    (v) => ({ value: v }),
    (e: Error) => ({ error: e.message })
  );
  t.prompt.close();
  return { ...result, shownText: t.shownText() };
};

describe.each([
  ['in a Terminal window', true],
  ['piped', false],
])('The passcode prompt, %s', (_label, tty) => {
  it('a typo corrected with Backspace gives the right passcode', async () => {
    expect((await answer(tty, 'abx', DEL, 'c')).value).toBe('abc');
    expect((await answer(tty, 'abx', CTRL_H, 'c')).value).toBe('abc');
    expect((await answer(tty, 'abxy', DEL, DEL, 'c')).value).toBe('abc');
  });

  it('Ctrl+U starts again; Option+Backspace removes the last word', async () => {
    expect((await answer(tty, 'wrong', CTRL_U, 'right')).value).toBe('right');
    expect((await answer(tty, 'ab cd', OPTION_BACKSPACE, 'x')).value).toBe('ab x');
  });

  it('Option characters and a paste come through exactly', async () => {
    expect((await answer(tty, 'caf', 'é', 'ñ')).value).toBe('caféñ');
    expect((await answer(tty, 'pasted-text-123')).value).toBe('pasted-text-123');
    expect((await answer(tty, PASTE_START, 'pasted', PASTE_END)).value).toBe('pasted');
  });

  it('nothing typed ever shows on screen', async () => {
    for (const keys of [['abx', DEL, 'c'], ['caf', 'é'], [PASTE_START, 'pasted', PASTE_END]]) {
      expect((await answer(tty, ...keys)).shownText).toBe('');
    }
  });

  it('answers in a row still arrive in order (passcode, then UPLOAD)', async () => {
    const t = setup(tty);
    t.type('abc\r', 'UPLOAD\r');
    expect(await t.prompt.ask('Staff passcode: ', true)).toBe('abc');
    expect(await t.prompt.ask('Type UPLOAD to continue: ')).toBe('UPLOAD');
    t.prompt.close();
  });
});

describe('Keys only a Terminal window can apply', () => {
  it('in a Terminal window, the arrow keys and Delete edit the passcode', async () => {
    expect((await answer(true, 'ac', LEFT, 'b')).value).toBe('abc');
    expect((await answer(true, 'abcx', LEFT, DELETE)).value).toBe('abc');
  });

  it('piped, they stop before sign-in, and the message shows no typed text', async () => {
    for (const keys of [['ac', LEFT, 'b'], ['abcx', LEFT, DELETE]]) {
      const r = await answer(false, ...keys);
      expect(r).not.toHaveProperty('value');
      expect(r.error).toBe(
        "the passcode had keys this window can't read (for example arrow keys). Run it again in the Terminal app. Nothing was sent."
      );
      expect(r.error).not.toMatch(/ac|abcx/);
    }
  });
});

describe('Ctrl+C at the prompt', () => {
  it('stops cleanly, saying nothing was sent', async () => {
    const t = setup(true);
    void t.prompt.ask('Staff passcode: ', true);
    t.type('ab', '\x03');
    await new Promise((r) => setTimeout(r, 10));
    expect(t.shown()).toContain('Stopped. Nothing was sent.');
    expect(t.shownText()).not.toContain('ab');
    expect(t.exit).toHaveBeenCalledWith(130);
  });
});
