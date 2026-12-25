// Uses Lumen as a person does whose Mac has no network. Every entry is made
// up, and no answer in here holds a secret, a path or an entry. A session is
// the one of lumen-use.mjs. Call these with the network off only: otherwise
// saysOffline loads a sample and sends a made-up key to a provider.
import { addRecord, call, codeOf, keyPlace, saveKey } from './lumen-use.mjs';

const EDITED = 'Rice in stock: 9 kilos';
const FILE = 'delivery.txt';
const FILE_TEXT = 'The baker brings flour and almonds every Friday.';
/** Of a file, a record and nothing at all. The last word may be a beginning. */
const FILE_WORDS = 'almonds baker';
const RECORD_WORDS = 'kilos rice';
const NO_WORDS = 'umbrella';

const at = (path, words) => `${path}?${new URLSearchParams(words)}`;

/** The file is named by the record that Lumen makes from it. */
export async function addFile(session) {
  const added = await call(session, 'POST', 'chat-files', {
    name: FILE,
    data: Buffer.from(FILE_TEXT).toString('base64'),
  });
  const file = added.value?.original?.record;
  const isRead = file && (await hasFile(session, file));
  return { file: isRead ? file : null, code: codeOf(added) };
}

/** Its text, in the record and beside the original, which is still there. */
export async function hasFile(session, file) {
  const { value: record } = await call(session, 'GET', `records/${file}`);
  const { value } = await call(session, 'GET', `chat-files/record/${file}`);
  const { id, name } = value?.original ?? {};
  if (!id || name !== FILE) return false;
  const { value: raw } = await call(session, 'GET', `data/raw/${id}`);
  return record?.data?.text === FILE_TEXT && raw?.text === FILE_TEXT;
}

export async function editRecord(session, list) {
  const read = await call(session, 'GET', `collections/${list}/records`);
  const [record] = read.value?.records ?? [];
  if (!record) return { passed: false, code: codeOf(read) };
  const saved = await call(session, 'PUT', `records/${record.id}`, {
    changes: { title: EDITED },
    base: { title: record.data.title },
  });
  const passed = saved.status === 200 && (await hasEdit(session, list));
  return { passed, code: codeOf(saved) };
}

export async function hasEdit(session, list) {
  const { value } = await call(session, 'GET', `collections/${list}/records`);
  return (
    value?.records?.length === 1 && value.records[0].data?.title === EDITED
  );
}

/**
 * The search of Lumen's page, which asks no model. It has to find the file by
 * its text, the record by its name, each alone, and nothing for other words.
 */
export async function findsByWords(session) {
  const found = [];
  let code = '';
  for (const q of [FILE_WORDS, RECORD_WORDS, NO_WORDS]) {
    const answer = await call(session, 'GET', at('find', { q }));
    code = codeOf(answer);
    if (answer.status !== 200) return { passed: false, code };
    found.push(answer.value?.records ?? []);
  }
  const [files, records, none] = found;
  const passed =
    files.length === 1 &&
    files[0].text?.includes('almonds') === true &&
    records.length === 1 &&
    records[0].id !== files[0].id &&
    none.length === 0;
  return { passed, code };
}

/** The error has to be the one that speaks of the connection, in time. */
async function says(session, limit, name, expected, path, body) {
  const since = Date.now();
  let code = 'no answer';
  let error;
  try {
    // A little longer, so an answer that comes too late is still seen.
    const wait = (limit + 5) * 1000;
    const answer = await call(session, 'POST', path, body, wait);
    code = codeOf(answer);
    error = answer.value?.error;
  } catch {
    // It took longer than anybody waits.
  }
  const seconds = (Date.now() - since) / 1000;
  const { status } = await call(session, 'GET', 'meta').catch(() => ({}));
  return {
    name,
    passed: expected.includes(error) && seconds < limit && status === 200,
    code: `${status === 200 ? code : 'engine gone'}, ${Math.round(seconds)} s`,
  };
}

/**
 * Asks at the same time for everything that needs a network. Each answer has
 * `limit` seconds. A cloud model needs a key before it is asked, so a made-up
 * one is saved where this Lumen keeps its keys, unless there is one. Lumen up
 * to 0.6.2 has no samples and is not asked for them.
 */
export async function saysOffline(session, limit) {
  const asked = [];
  const samples = await call(session, 'GET', 'samples');
  if (samples.status !== 404) {
    const pack = samples.value?.packs?.find(({ here }) => !here);
    asked.push(
      pack
        ? says(
            session,
            limit,
            'samples',
            ['sample_download_offline'],
            `samples/${pack.id}/load`,
            { locale: 'en' }
          )
        : { name: 'samples', passed: false, code: codeOf(samples) }
    );
  }

  const saved = (await keyPlace(session))
    ? '200'
    : await saveKey(session, 'sk-made-up-offline-0123456789');
  asked.push(
    (await keyPlace(session))
      ? says(
          session,
          limit,
          'cloud model',
          ['provider_error', 'provider_timeout'],
          'models/test',
          { provider: 'openai', model: '' }
        )
      : { name: 'cloud model', passed: false, code: saved }
  );

  const lists = await call(session, 'GET', 'collections');
  const list = lists.value?.[0]?.id ?? (await addRecord(session)).list;
  asked.push(
    says(session, limit, 'website', ['data_url_failed'], 'data/raw', {
      collectionId: list,
      source: 'url',
      value: 'https://example.com/',
    })
  );
  return Promise.all(asked);
}
