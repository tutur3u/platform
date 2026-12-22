import { bindProject, parseAccess, type WithData } from './project';
import { errorReply, Protocol } from './protocol';
import { toolset } from './tools';

export const MAX_FRAME_BYTES = 256 * 1024;
type Write = (line: string) => Promise<void>;

/** Bound retained bytes even for a client that never sends a newline. */
export async function serve(input: AsyncIterable<Uint8Array>, write: Write, tools: ReturnType<typeof toolset>) {
  const send = (message: object) => write(JSON.stringify(message) + '\n');
  const protocol = new Protocol(tools, send);
  const buffer = Buffer.alloc(MAX_FRAME_BYTES);
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0;
  let overflow = false;

  async function consume() {
    if (overflow) return send(errorReply(null, -32600, 'Request too large'));
    let message: unknown;
    try {
      message = JSON.parse(decoder.decode(buffer.subarray(0, size)));
    } catch {
      return send(errorReply(null, -32700, 'Parse error'));
    }
    return protocol.receive(message);
  }

  try {
    for await (const chunk of input) {
      let start = 0;
      while (start < chunk.length) {
        const newline = chunk.indexOf(10, start);
        const end = newline < 0 ? chunk.length : newline;
        if (size + end - start > MAX_FRAME_BYTES) overflow = true;
        if (!overflow) {
          buffer.set(chunk.subarray(start, end), size);
          size += end - start;
        }
        if (newline < 0) break;
        await consume();
        size = 0;
        overflow = false;
        start = newline + 1;
      }
    }
    // Discard partial frames and stop outstanding writes and provider work on EOF.
    protocol.disconnect();
  } catch (error) {
    protocol.cancel();
    throw error;
  } finally {
    await protocol.drain();
  }
}

export async function mcpCommand(home: string, args: string[], withData: WithData): Promise<void> {
  const access = parseAccess(args);
  const tools = toolset(access, bindProject(home, access, withData));
  const write: Write = (line) => new Promise((resolve, reject) => {
    process.stdout.write(line, (error) => error ? reject(error) : resolve());
  });
  await serve(process.stdin, write, tools);
}
