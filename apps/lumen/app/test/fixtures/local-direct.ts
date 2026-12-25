// Started by a test with a proxy in its environment. It asks two invented local programs the way Lumen does, and once plainly to show that the proxy works.
import { RunsHere } from '../../src/local-ai/runs-here';
import { localFetch } from '../../src/llm/local-fetch';

const port = process.argv[2]!;
const said: Record<string, string> = {};
for (const here of [true, false]) for (const [provider, path] of [['ollama', '/api/chat'], ['lmstudio', '/v1/chat/completions']] as const) for (const host of ['localhost', '127.0.0.1']) {
  const base = `http://${host}:${port}/v1`;
  const proof = new RunsHere(() => here, async () => 'off');
  said[`${provider} ${host} ${here}`] = await localFetch(base, proof.through(provider, 'paper-boat'))(`http://${host}:${port}${path}`, { method: 'POST', body: 'words' })
    .then((response) => response.text(), (error: { code?: string; message: string }) => error.code ?? error.message);
}
await fetch(`http://127.0.0.1:${port}/plain`).then((response) => response.text(), () => '');
console.log(JSON.stringify(said));
