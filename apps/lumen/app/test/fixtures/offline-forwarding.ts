import { RunsHere } from '../../src/local-ai/runs-here';

const address = 'http://127.0.0.1:11434';
let checks = 0;
let words = 0;
const proof = new RunsHere(() => false, undefined, async () => {
  checks++;
  return Response.json({ details: { format: 'gguf' }, ...(checks > 1 && { remote_model: 'forwarded' }) });
}, () => false);
const send = proof.through('ollama', 'invented', async () => { words++; return Response.json({}); });
await proof.prove('ollama', address, 'invented', new AbortController().signal);
for (let attempt = 0; attempt < 2; attempt++) {
  try { await send(address + '/api/chat', { method: 'POST', body: 'invented words' }); }
  catch (error) { if ((error as { code?: string }).code !== 'local_model_elsewhere') throw error; }
}
console.log(JSON.stringify({ checks, words }));
