import { describe, expect, it, vi } from 'vitest';
import {
  noteVerifiedPageSession,
  peekVerifiedPageSession,
  readLoginCookie,
} from '../verified-page-session';

const LOGIN = 'sb-project-auth-token';
const read = (header: string | null) => readLoginCookie(header, LOGIN);

describe('login cookie', () => {
  it('reads one value from any number of pieces, in any order', () => {
    expect(read(`theme=dark; ${LOGIN}=abcdef`)).toBe('abcdef');
    expect(read(`${LOGIN}.1=def; ${LOGIN}.0=abc`)).toBe('abcdef');
    expect(read(`${LOGIN}%2E0=abc; ${LOGIN}.1=def`)).toBe('abcdef');
    const pieces = Array.from({ length: 12 }, (_, i) => `${LOGIN}.${i}=<${i}>`);
    expect(read(pieces.reverse().join('; '))).toBe(
      Array.from({ length: 12 }, (_, i) => `<${i}>`).join('')
    );
  });

  it('counts the empty pieces a renewal leaves as absent', () => {
    expect(read(`${LOGIN}.0=abcdef; ${LOGIN}.1=`)).toBe('abcdef');
    expect(read(`${LOGIN}=abcdef; ${LOGIN}.0=; ${LOGIN}.1=`)).toBe('abcdef');
  });

  it('reads nothing when it is absent or could be read two ways', () => {
    expect(read(null)).toBeNull();
    expect(read(`${LOGIN}=`)).toBeNull();
    expect(read('sb-other-auth-token=abc')).toBeNull();
    expect(read(`${LOGIN}-code-verifier=abc`)).toBeNull();
    expect(read(`${LOGIN}=a; ${LOGIN}=b`)).toBeNull();
    expect(read(`${LOGIN}.0=a; ${LOGIN}.0=b`)).toBeNull();
    expect(read(`${LOGIN}=a; ${LOGIN}.0=b`)).toBeNull();
  });
});

describe('verified page session', () => {
  it('belongs to one request object, across copies of the module', async () => {
    const request = {};
    const session = {
      assurance: [],
      authorization: null,
      login: { name: LOGIN, values: ['one'] },
      sessionId: 'session',
      userId: 'user',
    };
    noteVerifiedPageSession(request, session);
    expect(peekVerifiedPageSession(request)).toBe(session);
    expect(peekVerifiedPageSession({ ...request })).toBeUndefined();
    vi.resetModules();
    const copy = await import('../verified-page-session.js');
    expect(copy.noteVerifiedPageSession).not.toBe(noteVerifiedPageSession);
    expect(copy.peekVerifiedPageSession(request)).toBe(session);
  });
});
