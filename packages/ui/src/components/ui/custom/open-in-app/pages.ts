/**
 * The pages of tuturuuu.com that may open in the app. A link comes from any
 * website or program, so it is read strictly: only these shapes, plain letters,
 * digits, "-" and "_", and a few named settings of a view. Without percent
 * codes and dots there is nothing to decode and no step to another folder.
 * The website keeps the same rule; `test/link-cases.json` holds both to it.
 */
const ORIGIN = 'https://tuturuuu.com';
const MAX_LENGTH = 1024;
const SEGMENT = /^[A-Za-z0-9_-]{1,80}$/;
const WORKSPACE =
  /^(?:personal|internal|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i;
const ROOM =
  /^(?:[a-z0-9]{9}-?[a-z0-9]{9}-?[a-z0-9]{8}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i;

/** Apps at tuturuuu.com/<app>, whose next part names a workspace. */
const APPS = new Set(
  'calendar chat contacts docs drive finance forms mail sheets slides tasks whiteboards'.split(
    ' '
  )
);
/** Pages below a workspace. */
const PAGES = new Set(
  'calendar chat documents drive finance habits notes notifications tasks'.split(
    ' '
  )
);
/** Never, wherever they stand: signing in, codes, money, files, actions. */
const NEVER = new Set(
  `accept add-account api api-keys auth billing checkout download embed export f
  import invite invites join keys login logout native-integrity new onboarding
  parent-invite parent-links pay payment public reset-password s secret secrets
  settings share shared signup sso token tokens verify verify-token`.split(
    /\s+/
  )
);
const KEPT = new Set(['date', 'page', 'tab', 'view']);
const DROPPED = /^(?:ref|utm_[a-z]{1,20})$/;

function queryOf(text: string): string | null {
  const kept: string[] = [];
  const seen = new Set<string>();
  for (const pair of text === '' ? [] : text.split('&')) {
    const match = /^([A-Za-z0-9_]{1,32})=([A-Za-z0-9_-]{0,64})$/.exec(pair);
    if (!match) return null;
    const key = match[1] as string;
    if (seen.has(key) || seen.size >= 8) return null;
    seen.add(key);
    if (KEPT.has(key)) kept.push(pair);
    else if (!DROPPED.test(key)) return null;
  }
  return kept.length ? `?${kept.join('&')}` : '';
}

function isListed(parts: readonly string[]): boolean {
  const [first, second] = parts;
  if (first === undefined) return false;
  if (first === 'meet') {
    const rest =
      second === 'en' || second === 'vi' ? parts.slice(2) : parts.slice(1);
    return rest.length === 2 && rest[0] === 'r' && ROOM.test(rest[1] as string);
  }
  if (parts.some((part) => NEVER.has(part.toLowerCase()))) return false;
  if (APPS.has(first)) return second === undefined || WORKSPACE.test(second);
  if (!WORKSPACE.test(first)) return false;
  return second === undefined || PAGES.has(second);
}

/** The page for a path such as `tasks/personal/boards`, or null. */
export function pageAddress(pathAndQuery: string): string | null {
  if (pathAndQuery.length > MAX_LENGTH) return null;
  const at = pathAndQuery.indexOf('?');
  const path = (at < 0 ? pathAndQuery : pathAndQuery.slice(0, at)).replace(
    /\/$/,
    ''
  );
  const parts = path.split('/');
  if (!parts.every((part) => SEGMENT.test(part))) return null;
  const isLocalized = parts[0] === 'en' || parts[0] === 'vi';
  if (!isListed(isLocalized ? parts.slice(1) : parts)) return null;
  const query = queryOf(at < 0 ? '' : pathAndQuery.slice(at + 1));
  return query === null ? null : `${ORIGIN}/${path}${query}`;
}
