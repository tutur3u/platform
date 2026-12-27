import { LumenError } from '../errors';

const MAX_OUTPUT = 4 * 1024 * 1024;
const MAX_PREFIX = 16_384;

/** Finds complete values in a streamed JSON records array, independent of transport chunks. */
export class RecordExtractor {
  text = '';
  private position = 0;
  private start = -1;
  private found = false;
  private done = false;
  private quoted = false;
  private escaped = false;
  private readonly closers: string[] = [];

  push(delta: string, onRecord: (value: unknown, raw: string) => void) {
    if (this.text.length + delta.length > MAX_OUTPUT) throw new LumenError('generation_failed', 502);
    this.text += delta;
    if (this.done) return;
    if (!this.found) {
      const prefix = /\{\s*"records"\s*:\s*\[/.exec(this.text.slice(0, MAX_PREFIX));
      if (!prefix) {
        if (this.text.length >= MAX_PREFIX) this.done = true;
        return;
      }
      this.found = true;
      this.position = prefix.index + prefix[0].length;
    }
    while (this.position < this.text.length && !this.done) {
      const index = this.position++;
      const char = this.text[index]!;
      if (this.quoted) {
        if (this.escaped) this.escaped = false;
        else if (char === '\\') this.escaped = true;
        else if (char === '"') this.quoted = false;
        continue;
      }
      if (this.start === -1 && /\s/.test(char)) continue;
      if (!this.closers.length && (char === ',' || char === ']')) {
        if (this.start !== -1) this.emit(index, onRecord);
        if (char === ']') this.done = true;
        continue;
      }
      if (this.start === -1) this.start = index;
      if (char === '"') this.quoted = true;
      else if (char === '{' || char === '[') this.closers.push(char === '{' ? '}' : ']');
      else if (char === '}' || char === ']') {
        if (this.closers.pop() !== char) {
          this.done = true;
        } else if (!this.closers.length) {
          this.emit(index + 1, onRecord);
        }
      }
    }
  }

  private emit(end: number, onRecord: (value: unknown, raw: string) => void) {
    const raw = this.text.slice(this.start, end);
    this.start = -1;
    let value: unknown;
    try {
      value = JSON.parse(raw);
    } catch {
      // The candidate is complete but malformed. Validation will mark it skipped.
    }
    onRecord(value, raw);
  }
}
