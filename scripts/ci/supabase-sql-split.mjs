// A port of the Supabase CLI statement splitter (github.com/supabase/cli/pkg
// parser.SplitAndTrim, pkg v1.2.3, state.go and token.go). `supabase db push`
// splits each migration with it and sends every piece as its own
// extended-protocol query, so the server parses each piece on its own. The
// splitter does not follow PostgreSQL's lexer everywhere (it knows no
// backslash escapes in E'' strings, for one), so the guard classifies these
// pieces and refuses a file whose pieces do not match the statements
// PostgreSQL reads from the whole file.
//
// Each class mirrors the Go state of the same name. `data` is the token so
// far, ending with `char`; next() returns the next state, or null to end the
// token. Go compares UTF-8 byte windows; every delimiter compared here is
// ASCII or a whole `$tag$` taken from `data`, so comparing UTF-16 code units
// gives the same answers.

const BEGIN_ATOMIC = 'ATOMIC';
const END_ATOMIC = 'END';

const isLetter = (char) => /^\p{L}$/u.test(char);
const isDigit = (char) => /^\p{Nd}$/u.test(char);
const isIdentifierRune = (char) =>
  char !== undefined &&
  (isLetter(char) || isDigit(char) || char === '_' || char === '$');
// Go's unicode.IsSpace: ASCII space and control whitespace, NEL, NBSP and
// the other Unicode White_Space code points.
const SPACE = new Set(
  [
    0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x20, 0x85, 0xa0, 0x1680, 0x2000, 0x2001,
    0x2002, 0x2003, 0x2004, 0x2005, 0x2006, 0x2007, 0x2008, 0x2009, 0x200a,
    0x2028, 0x2029, 0x202f, 0x205f, 0x3000,
  ].map((codePoint) => String.fromCodePoint(codePoint))
);
const isSpace = (char) => SPACE.has(char);
const equalFold = (a, b) => a.toUpperCase() === b.toUpperCase();
const lastRune = (text) => [...text.slice(-2)].at(-1);

function isBeginAtomic(data) {
  const offset = data.length - BEGIN_ATOMIC.length;
  if (offset < 0 || !equalFold(data.slice(offset), BEGIN_ATOMIC)) return false;
  if (offset > 0 && isIdentifierRune(lastRune(data.slice(0, offset))))
    return false;
  let prefix = data.slice(0, offset);
  while (prefix && isSpace(lastRune(prefix)))
    prefix = prefix.slice(0, -lastRune(prefix).length);
  const begin = prefix.length - 'BEGIN'.length;
  if (begin < 0 || !equalFold(prefix.slice(begin), 'BEGIN')) return false;
  return begin === 0 || !isIdentifierRune(lastRune(prefix.slice(0, begin)));
}

class ReadyState {
  next(char, data) {
    switch (char) {
      case '$':
        return new TagState(data.length - 1);
      case "'":
      case '"':
        return new QuoteState(char);
      case '-':
        return new CommentState();
      case '/':
        return new BlockState();
      case '\\':
        return new EscapeState();
      case ';':
        return null;
      case '(':
        return new AtomicState(this, ')');
      case 'c':
      case 'C':
        if (isBeginAtomic(data)) return new AtomicState(this, END_ATOMIC);
    }
    return this;
  }
}

class CommentState {
  next(char, data) {
    // No characters are escaped in comments, the same as dollar quotes.
    if (char === '-') return new DollarState('\n');
    return new ReadyState().next(char, data);
  }
}

class BlockState {
  depth = 0;
  next(char, data) {
    const window = data.slice(-2);
    if (window === '/*') {
      this.depth += 1;
      return this;
    }
    if (this.depth === 0) return new ReadyState().next(char, data);
    if (window === '*/') {
      this.depth -= 1;
      if (this.depth === 0) return new ReadyState();
    }
    return this;
  }
}

class QuoteState {
  escape = false;
  constructor(delimiter) {
    this.delimiter = delimiter;
  }
  next(char, data) {
    if (this.escape) {
      // Preserve the escaped quote ''.
      if (char === this.delimiter) {
        this.escape = false;
        return this;
      }
      return new ReadyState().next(char, data);
    }
    if (char === this.delimiter) this.escape = true;
    return this;
  }
}

class DollarState {
  constructor(delimiter) {
    this.delimiter = delimiter;
  }
  next(_char, data) {
    return data.endsWith(this.delimiter) ? new ReadyState() : this;
  }
}

class TagState {
  constructor(offset) {
    this.offset = offset;
  }
  next(char, data) {
    if (char === '$') return new DollarState(data.slice(this.offset));
    if (isLetter(char) || isDigit(char) || char === '_') return this;
    return new ReadyState().next(char, data);
  }
}

class EscapeState {
  next() {
    return new ReadyState();
  }
}

class AtomicState {
  constructor(prev, delimiter) {
    this.prev = prev;
    this.delimiter = delimiter;
  }
  next(char, data) {
    // In a quoted state the current delimiter does not count.
    const current = this.prev.next(char, data);
    if (current !== null) this.prev = current;
    if (
      this.prev instanceof ReadyState &&
      equalFold(data.slice(-this.delimiter.length), this.delimiter)
    )
      return new ReadyState();
    return this;
  }
}

function trimSpace(text) {
  const chars = [...text];
  let start = 0;
  let end = chars.length;
  while (start < end && isSpace(chars[start])) start += 1;
  while (end > start && isSpace(chars[end - 1])) end -= 1;
  return {
    text: chars.slice(start, end).join(''),
    lead: chars.slice(0, start).join('').length,
  };
}

/**
 * Splits `sql` as SplitAndTrim does: each token ends after a top-level `;`
 * (or at the end of input), loses its trailing semicolons and surrounding
 * whitespace, and is sent unless empty. Returns each piece with its offset in
 * `sql` (UTF-16 code units).
 */
export function splitLikeSupabase(sql) {
  const pieces = [];
  let state = new ReadyState();
  let start = 0;
  let data = '';
  const emit = () => {
    const token = data.replace(/;+$/u, '');
    const { text, lead } = trimSpace(token);
    if (text) pieces.push({ text, offset: start + lead });
    start += data.length;
    data = '';
  };
  for (const char of sql) {
    data += char;
    state = state.next(char, data);
    if (state === null) {
      emit();
      state = new ReadyState();
    }
  }
  if (data) emit();
  return pieces;
}
