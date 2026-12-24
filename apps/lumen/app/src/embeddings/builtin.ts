import { standalone } from '../standalone';
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { LlamaEmbeddingContext } from 'node-llama-cpp';
import { LumenError } from '../errors';
import { downloadVerified, verifyArtifact } from '../local-ai/download';
import type { JobContext } from '../local-ai/jobs';
import { ensurePrivateDir } from '../paths';
import { GEMMA, gemmaInput, type EmbeddingPurpose } from './gemma-config';
import { parseVector } from './vectors';

const SOURCE_HOSTS = new Set(['huggingface.co', 'cas-bridge.xethub.hf.co', 'cdn-lfs.hf.co', 'cdn-lfs-us-1.hf.co', 'cdn-lfs-eu-1.hf.co', 'us.aws.cdn.hf.co', 'eu.aws.cdn.hf.co']);
const CONTEXT = 8192;

export class BuiltinEmbeddings {
  private readonly directory: string;
  private readonly path: string;
  private context?: Promise<LlamaEmbeddingContext>;

  /** `shared` is the first project's folder. One copy there serves every project, except those that already have their own. */
  constructor(home: string, shared = home) {
    const name = `${GEMMA.model}-${GEMMA.artifact.digest.slice(0, 12)}.gguf`;
    const own = join(home, 'models');
    this.directory = existsSync(join(own, name)) ? own : join(shared, 'models');
    this.path = join(this.directory, name);
  }

  get downloaded() {
    return !standalone && statSync(this.path, { throwIfNoEntry: false })?.size === GEMMA.artifact.bytes;
  }

  async download(job: JobContext) {
    if (standalone) throw new LumenError('embeddings_builtin_unavailable', 409);
    ensurePrivateDir(this.directory);
    if (!(await verifyArtifact(this.path, GEMMA.artifact))) {
      await downloadVerified(GEMMA.artifact, this.path, SOURCE_HOSTS, job);
    }
    job.signal.throwIfAborted();
  }

  async embed(input: string[], purpose: EmbeddingPurpose, signal?: AbortSignal, reportTokens?: (tokens: number) => void) {
    const context = await this.load();
    const output = [];
    let inputTokens = 0;
    for (const text of input) {
      signal?.throwIfAborted();
      const tokens = context.model.tokenize(gemmaInput(text, purpose), true).slice(0, CONTEXT - 8);
      const { vector } = await context.getEmbeddingFor(tokens);
      const parsed = parseVector([...vector]);
      if (parsed?.length !== 768) throw new LumenError('embeddings_invalid_response', 502);
      output.push(parsed);
      inputTokens += tokens.length;
    }
    signal?.throwIfAborted();
    reportTokens?.(inputTokens);
    return output;
  }

  private load() {
    return this.context ??= this.createContext().catch((error) => {
      this.context = undefined;
      if (error instanceof LumenError) throw error;
      throw new LumenError('embeddings_builtin_unavailable', 502);
    });
  }

  private async createContext() {
    if (!this.downloaded) throw new LumenError('embeddings_download_required', 409);
    if (!(await verifyArtifact(this.path, GEMMA.artifact))) throw new LumenError('download_integrity', 502);
    const { getLlama, LlamaLogLevel } = await import('node-llama-cpp');
    const llama = await getLlama({ build: 'never', skipDownload: true, logLevel: LlamaLogLevel.disabled });
    const model = await llama.loadModel({ modelPath: this.path });
    try {
      return await model.createEmbeddingContext({ contextSize: CONTEXT, batchSize: CONTEXT });
    } catch (error) {
      await model.dispose();
      throw error;
    }
  }
}
