// The questions the staff scripts ask in the terminal (scripts/scores.ts and
// scripts/upload.ts), including the hidden staff passcode. One reader for the
// whole run, so answers arrive in order whether they are typed or piped in.
//
// In a Terminal window, Node's line editor applies Backspace, Delete, the
// arrow keys, Ctrl+U, Option+Backspace and pasting as you type. Anywhere else
// (for example `!` in Claude Code), keys arrive as raw characters, so a
// corrected typo would reach Firebase as a wrong passcode. There the hidden
// answer is cleaned the same way, and keys that can't be applied (arrows,
// Delete) stop the script before it signs in. What is typed is never shown,
// nor its length.
import { createInterface } from 'node:readline';
import type { Readable, Writable } from 'node:stream';

export const UNREADABLE_KEYS =
  "the passcode had keys this window can't read (for example arrow keys). Run it again in the Terminal app. Nothing was sent.";

// Apply the edits a Terminal window would have made to raw typed keys.
// Returns null when a key can't be applied (arrow keys, Delete, other codes).
export const applyTypedEdits = (raw: string): string | null => {
  const keys = Array.from(raw.replace(/\x1b\[20[01]~/g, '')); // bracketed-paste markers
  let text: string[] = [];
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    if (k === '\x7f' || k === '\b') text.pop(); // Backspace
    else if (k === '\x15') text = []; // Ctrl+U
    else if (k === '\x1b' && (keys[i + 1] === '\x7f' || keys[i + 1] === '\b')) {
      // Option+Backspace: the word before, and any spaces after it.
      const s = text.join('').replace(/\S*\s*$/, '');
      text = Array.from(s);
      i++;
    } else if (k === '\x1b' || (k < ' ' && k !== '\t')) return null;
    else text.push(k);
  }
  return text.join('');
};

export const createPrompt = ({
  input,
  output,
  exit = (code) => process.exit(code),
}: {
  input: Readable & { isTTY?: boolean };
  output: Writable;
  exit?: (code: number) => void;
}) => {
  const tty = !!input.isTTY;
  const rl = createInterface({ input, output, terminal: tty });
  const pending: string[] = [];
  const waiting: ((line: string) => void)[] = [];
  rl.on('line', (line) => (waiting.length ? waiting.shift()!(line) : pending.push(line)));
  let hideTyping = false;
  (rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput = (s: string) => {
    if (!hideTyping) output.write(s); // show nothing while the passcode is typed
  };
  // Ctrl+C at any question: every question comes before the database is changed.
  rl.on('SIGINT', () => {
    hideTyping = false;
    output.write('\nStopped. Nothing was sent.\n');
    rl.close();
    exit(130);
  });

  const ask = async (question: string, hidden = false): Promise<string> => {
    output.write(question);
    hideTyping = hidden;
    const line = pending.length ? pending.shift()! : await new Promise<string>((done) => waiting.push(done));
    hideTyping = false;
    if (hidden) output.write('\n');
    if (hidden && !tty) {
      const edited = applyTypedEdits(line);
      if (edited === null) throw new Error(UNREADABLE_KEYS);
      return edited.trim();
    }
    return line.trim();
  };

  return { ask, close: () => rl.close() };
};
