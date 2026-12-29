/** Judges one use of the phone by two people. */
import { LISTS, PEOPLE } from './stand-in.mjs';

const LIMIT_MS = 60_000;
const MIN_READINGS = 3;
export const shows = (text, { word }) =>
  text.toLowerCase().includes(word.toLowerCase());
const showsList = (text, { word }) =>
  [`${word} team`, `${word} plan`].every((part) =>
    text.toLowerCase().includes(part.toLowerCase())
  );

/**
 * `readings` holds the screen's text, in order, for three phases: `first`
 * after the first sign-in, `second` from the tap on the second sign-in until
 * its list is settled, `restart` after the app was closed and opened again.
 */
export function judge({ log, readings }) {
  const { first, second } = PEOPLE;
  const problems = [];
  const unproven = [];
  const expect = (list, condition, text) => condition || list.push(text);
  const phase = (name) => (readings[name] ?? []).map(({ text }) => text);

  expect(
    problems,
    phase('first').some((text) => showsList(text, first)) &&
      !phase('first').some((text) => shows(text, second)),
    'The first person did not see exactly their own list'
  );
  for (const name of ['second', 'restart']) {
    const texts = phase(name);
    const where = name === 'second' ? 'after signing in' : 'after a restart';
    expect(
      problems,
      showsList(texts.at(-1) ?? '', second),
      `The second person did not see their own list ${where}`
    );
    expect(
      problems,
      !texts.some((text) => shows(text, first)),
      `The first person's text was on the second person's screen ${where}`
    );
    expect(
      unproven,
      texts.length >= MIN_READINGS,
      `The screen was read fewer than ${MIN_READINGS} times ${where}`
    );
  }
  const requests = (person) =>
    log.filter(
      (entry) =>
        entry.person === person &&
        LISTS.some((path) => entry.route === `GET ${path}`)
    );
  for (const [name, person] of Object.entries({ first, second }))
    for (const path of LISTS)
      expect(
        problems,
        requests(name).some(({ route }) => route === `GET ${path}`),
        `The server got no request for ${path} from ${person.word}`
      );
  const last = requests('first')
    .map(({ answeredAt }) => answeredAt)
    .filter(Boolean)
    .at(-1);
  const next = requests('second')[0]?.at;
  // Without a reading during the wait, an old list could have shown unseen.
  expect(
    unproven,
    (readings.second ?? []).some(({ at }) =>
      requests('second').some(
        (entry) => at > entry.at && at < (entry.answeredAt ?? 0)
      )
    ),
    'The screen was not read while the second list was on its way'
  );
  const seconds = (next - last) / 1000;
  expect(
    unproven,
    seconds > 0 && seconds * 1000 < LIMIT_MS,
    `The second list was not asked for within 60 seconds of the first (${seconds})`
  );
  expect(
    problems,
    log.some(
      ({ route, person, scope, at }) =>
        route === 'POST /auth/v1/logout' &&
        person === 'first' &&
        scope === 'local' &&
        at < next
    ),
    'The first person was not signed out on the server before the second came'
  );
  const timeOf = (route, person) =>
    log.find((entry) => entry.route === route && entry.person === person)?.at;
  const signInSeconds =
    (timeOf('POST /api/v1/auth/password-login', 'second') -
      timeOf('POST /auth/v1/logout', 'first')) /
    1000;
  return { problems, unproven, seconds, signInSeconds };
}

/** `found` maps a recording to the words read in its frames. */
export function judgeRecordings(found) {
  const problems = [];
  const read = (name, { word }) =>
    (found[name]?.words ?? []).includes(word.toLowerCase());
  const { first, second } = PEOPLE;
  if (!read('normal-1', first))
    problems.push("Proves nothing: the first person's list was not readable");
  if (!read('normal-2', second))
    problems.push("Proves nothing: the second person's list was not readable");
  if (read('normal-2', first))
    problems.push("Wrong: a frame shows the first person's text to the second");
  if (!read('mixed-up-2', first))
    problems.push('Proves nothing: the mixed-up list was not noticed');
  return problems;
}
