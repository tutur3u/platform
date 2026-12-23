/**
 * Compares models that find related records, on invented records only. Google is asked only with --send and a key:
 *   bun test/eval/related/run.ts ollama:embeddinggemma-2:270m-q8_0-text
 *   LUMEN_EVAL_GOOGLE_KEY=... bun test/eval/related/run.ts --send google:gemini-embedding-2 google:gemini-embedding-001
 */
import { openDatabase } from '../../../src/db/database';
import { Store } from '../../../src/db/store';
import { cloudConfig, embedCloud, outgoingTokens } from '../../../src/embeddings/cloud';
import { cloudCost, cloudModel } from '../../../src/embeddings/cloud-models';
import { type EmbeddingPurpose, gemmaInput } from '../../../src/embeddings/gemma-config';
import { embed } from '../../../src/embeddings/provider';
import { cosine, embeddingText } from '../../../src/embeddings/vectors';
import { registerSecret } from '../../../src/secrets/redact';
import { questions, rows } from './set';

const BATCH = 16;
const LIMIT_MS = 60_000;
const key = process.env.LUMEN_EVAL_GOOGLE_KEY ?? '';
if (key) registerSecret(key);

const store = new Store(openDatabase(':memory:'));
const texts = rows.map(([, id, data]) => {
  const collection = store.getCollection(id);
  return embeddingText(collection.name, collection.fields, data as never);
});
let tokens = 0;

function asker(provider: string, model: string) {
  if (provider === 'ollama') {
    const baseURL = 'http://127.0.0.1:11434';
    return (input: string[], purpose: EmbeddingPurpose) => embed({ provider, model, baseURL, endpoint: `${baseURL}/api/embed` },
      /embeddinggemma-2/i.test(model) ? input.map((text) => gemmaInput(text, purpose)) : input, undefined, undefined, undefined, LIMIT_MS);
  }
  const config = cloudConfig(provider, model);
  if (!config) throw new Error(`Unknown model ${provider}:${model}`);
  if (!process.argv.includes('--send') || !key) {
    const known = cloudModel(provider, model)!;
    const rough = [...texts, ...questions.map(([question]) => question)].reduce((sum, text) => sum + outgoingTokens(text, known), 0);
    console.log(`${provider}:${model} not asked: it needs --send and a key. It would cost about $${cloudCost(known, rough).toFixed(4)}.`);
    return undefined;
  }
  const access = { key: async () => key, current: () => true, has: async () => true, budget: async () => ({ monthly: null, currency: 'USD' as const, quote: null, spent: 0, uncounted: 0 }) };
  return (input: string[], purpose: EmbeddingPurpose) => {
    let used = 0;
    return embedCloud(config, input, purpose, access, () => true, undefined, (count) => { used = count; }, LIMIT_MS, 'person').finally(() => { tokens += used; });
  };
}

const isVietnamese = (text: string) => /[ăâđêôơưàảãạáằẳẵặắầẩẫậấèẻẽẹéềểễệếìỉĩịíòỏõọóồổỗộốờởỡợớùủũụúừửữựứỳỷỹỵý]/i.test(text);

for (const name of process.argv.slice(2).filter((item) => !item.startsWith('--'))) {
  const [provider, ...rest] = name.split(':');
  const ask = asker(provider!, rest.join(':'));
  if (!ask) continue;
  tokens = 0;
  const all = async (input: string[], purpose: EmbeddingPurpose) => {
    const vectors: Float32Array[] = [];
    for (let i = 0; i < input.length; i += BATCH) vectors.push(...await ask(input.slice(i, i + BATCH), purpose));
    return vectors;
  };
  const started = performance.now();
  const records = await all(texts, 'record');
  const readMs = performance.now() - started;
  const asked = await all(questions.map(([question]) => question), 'query');
  console.log(`\n${name}: ${records.length} records in ${(readMs / 1000).toFixed(1)} s, ${records[0]!.length} numbers each${tokens ? `, ${tokens} tokens` : ''}`);
  for (const language of ['English', 'Vietnamese']) {
    let first = 0;
    let five = 0;
    let mrr = 0;
    let count = 0;
    const missed: string[] = [];
    for (const [index, [question, right]] of questions.entries()) {
      if (isVietnamese(question) !== (language === 'Vietnamese')) continue;
      const order = rows.map(([id], at) => ({ id, score: cosine(asked[index]!, records[at]!) ?? -1 })).sort((a, b) => b.score - a.score);
      const place = order.findIndex(({ id }) => right.includes(id)) + 1;
      count += 1;
      first += Number(place === 1);
      five += Number(place <= 5);
      mrr += 1 / place;
      if (place > 5) missed.push(`${question} (${place})`);
    }
    console.log(`  ${language}: first ${first}, among 5 ${five} of ${count}, MRR ${(mrr / count).toFixed(3)}${missed.length ? ` | ${missed.join('; ')}` : ''}`);
  }
}
