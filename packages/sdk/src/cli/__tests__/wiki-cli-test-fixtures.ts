import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { vi } from 'vitest';
import { InvalidFlagError } from '../args';
import { cliErrorMessage } from '../cli-error-message';
import { runCli } from '../commands';

export interface RecordedRequest {
  method: string;
  pathname: string;
  query: Record<string, string>;
  authorization: string | null;
  contentType: string | null;
  rawBody: string;
  jsonBody: unknown;
}

export interface MockResponse {
  status?: number;
  headers?: Record<string, string>;
  json?: unknown;
  text?: string;
}

export type RouteHandler = (request: RecordedRequest) => MockResponse;

export interface WikiCliHarness {
  root: string;
  serverUrl: string;
  recorded: RecordedRequest[];
  setHandler: (next: RouteHandler) => void;
  writeConfig: (config: Record<string, unknown>) => Promise<void>;
  invoke: (
    ...argv: string[]
  ) => Promise<{ exitCode: number; stdout: string; stderr: string }>;
  close: () => Promise<void>;
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * Starts a local HTTP mock API and temp CLI config directory so `ttr wiki`
 * integration tests exercise real argument parsing, config loading, HTTP
 * transport, output formatting and exit codes.
 */
export async function createWikiCliHarness(): Promise<WikiCliHarness> {
  const originalExitCode = process.exitCode;
  const recorded: RecordedRequest[] = [];
  let handler: RouteHandler = () => ({
    status: 500,
    json: { message: 'Unexpected request' },
  });
  const root = await mkdtemp(join(tmpdir(), 'ttr-wiki-int-'));

  const server: Server = createServer(
    async (req: IncomingMessage, res: ServerResponse) => {
      const rawBody = await readBody(req);
      const parsedUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
      let jsonBody: unknown;
      if (rawBody) {
        try {
          jsonBody = JSON.parse(rawBody);
        } catch {
          jsonBody = undefined;
        }
      }
      const entry: RecordedRequest = {
        method: req.method ?? 'GET',
        pathname: parsedUrl.pathname,
        query: Object.fromEntries(parsedUrl.searchParams.entries()),
        authorization: req.headers.authorization ?? null,
        contentType: req.headers['content-type'] ?? null,
        rawBody,
        jsonBody,
      };
      recorded.push(entry);
      const reply = handler(entry);
      const status = reply.status ?? 200;
      if (reply.text !== undefined) {
        res.writeHead(status, {
          'Content-Type': 'text/plain; charset=utf-8',
          ...reply.headers,
        });
        res.end(reply.text);
        return;
      }
      res.writeHead(status, {
        'Content-Type': 'application/json',
        ...reply.headers,
      });
      res.end(JSON.stringify(reply.json ?? {}));
    }
  );
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const serverUrl = `http://127.0.0.1:${port}`;

  async function writeConfig(config: Record<string, unknown>) {
    const configPath = join(root, 'config.json');
    await writeFile(configPath, JSON.stringify(config));
    vi.stubEnv('TUTURUUU_CONFIG', configPath);
  }

  await writeConfig({
    baseUrl: serverUrl,
    currentWorkspaceId: 'ws-default',
    session: {
      accessToken: 'cli-access-token',
      refreshToken: 'cli-refresh-token',
    },
  });

  async function invoke(...argv: string[]) {
    const stdoutChunks: string[] = [];
    const stderrChunks: string[] = [];
    const stdoutSpy = vi
      .spyOn(process.stdout, 'write')
      .mockImplementation((chunk) => {
        stdoutChunks.push(String(chunk));
        return true;
      });
    const stderrSpy = vi
      .spyOn(process.stderr, 'write')
      .mockImplementation((chunk) => {
        stderrChunks.push(String(chunk));
        return true;
      });
    process.exitCode = 0;
    try {
      await runCli(['wiki', ...argv]);
    } catch (error) {
      process.stderr.write(`${cliErrorMessage(error)}\n`);
      process.exitCode = error instanceof InvalidFlagError ? error.exitCode : 1;
    } finally {
      stdoutSpy.mockRestore();
      stderrSpy.mockRestore();
    }
    return {
      exitCode: process.exitCode ?? 0,
      stdout: stdoutChunks.join(''),
      stderr: stderrChunks.join(''),
    };
  }

  async function close() {
    process.exitCode = originalExitCode;
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(root, { recursive: true, force: true });
  }

  return {
    root,
    serverUrl,
    recorded,
    setHandler: (next) => {
      handler = next;
    },
    writeConfig,
    invoke,
    close,
  };
}
