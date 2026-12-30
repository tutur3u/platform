type OpenSession = {
  /** The access token has run out, as a saved one has after an hour. */
  expired?: boolean;
  name: string;
  refresh: string;
  user: string;
};

/** Stands in for the auth server: the sessions that are still open. */
export const provider: {
  down: boolean;
  fetch: typeof globalThis.fetch;
  sessions: OpenSession[];
} = {
  down: false,
  sessions: [],
  fetch: async (input, init) => {
    if (provider.down) throw new TypeError('fetch failed');
    const url = new URL(String(input));
    const refuse = (status: number, code: string) =>
      Response.json({ code }, { status });
    if (url.pathname.endsWith('/logout')) {
      const sent = new Headers(init?.headers).get('authorization');
      const session = provider.sessions.find(
        ({ refresh }) => sent === `Bearer access-${refresh}`
      );
      if (!session) return refuse(403, 'session_not_found');
      if (session.expired) return refuse(403, 'bad_jwt');
      const oneSession = url.searchParams.get('scope') === 'local';
      provider.sessions = provider.sessions.filter((other) =>
        oneSession ? other !== session : other.user !== session.user
      );
      return new Response(null, { status: 204 });
    }
    const { refresh_token } = JSON.parse(String(init?.body));
    const session = provider.sessions.find(
      ({ refresh }) => refresh === refresh_token
    );
    if (!session) return refuse(400, 'refresh_token_not_found');
    session.refresh = `${session.refresh}-renewed`;
    session.expired = false;
    return Response.json({ access_token: `access-${session.refresh}` });
  },
};
