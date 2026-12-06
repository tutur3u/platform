import {
  access,
  lstat,
  mkdir,
  open,
  readdir,
  realpath,
  rename,
  writeFile,
  type FileHandle,
} from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import {
  nodeAddPacket,
  parseProfileConfig,
  profiles,
  renderManifests,
  upPlan,
  type NodeRecord,
  type Profile,
  type ProfileConfig,
} from '@tuturuuu/research-onprem';
import { readTemplates } from '@tuturuuu/research-onprem/node';
import { operatorConfigPath } from './bench-paths';
import { isNonRegularOpenError, safeReadFlags } from './dataset-files';
import type { CliIo } from './commands';

type ParseArgs = (argv: readonly string[]) => {
  positional: string[];
  flags: Map<string, string | true>;
};

export const onPremHelp = `  up --profile demo|onprem|gpu-node --config <file> [--write <dir>]
      Validate an on-prem profile and print what it runs: adapters, model hosts (named by
      where they really run) and credential variable names. --write emits the service
      manifests (compose or systemd) for an operator to review and start; up itself never
      starts anything. --example prints a starting config for the profile.
  node add --id <id> --name <name> --hostname <tunnel-host> --server vllm|ollama|llamacpp
           --rotation-owner <owner> [--token-duration-hours <1-2160>]
           [--out <dir>] [--register <config>]
      Dry run only: print the one-use provider packet that puts a GPU node behind Cloudflare
      Tunnel and Access (preimage readback, exact payloads with Access verified before DNS,
      readback asserting exact 401 and deleting access-headers, reverse-order restore). An
      operator executes it under its own Security Desk ACK. --register adds the node to a
      profile config (a local file write; no provider call).
`;

function flag(
  flags: Map<string, string | true>,
  name: string
): string | undefined {
  const value = flags.get(name);
  return typeof value === 'string' ? value : undefined;
}

async function exists(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false
  );
}

/**
 * The nearest ancestor of `path` that is generated or ingested content: a
 * generated dataset (manifest.json beside truth/) or an ingest output
 * (report.json beside documents.json). Returns null when there is none.
 */
export async function contentRoot(path: string): Promise<string | null> {
  for (let dir = dirname(path), depth = 0; depth < 64; depth++) {
    if (
      ((await exists(join(dir, 'manifest.json'))) &&
        (await exists(join(dir, 'truth')))) ||
      ((await exists(join(dir, 'report.json'))) &&
        (await exists(join(dir, 'documents.json'))))
    )
      return dir;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
  return null;
}

/** Hard ceiling on operator JSON configs (1 MiB), preventing /dev/zero or huge-file DoS. */
export const maxOperatorConfigBytes = 1024 * 1024;

async function readBoundedConfigHandle(
  handle: FileHandle,
  sizeHint: number,
  flagName: string,
  maxBytes: number
): Promise<string> {
  if (sizeHint > maxBytes)
    throw new TypeError(
      `${flagName} exceeds the ${maxBytes}-byte config size limit`
    );
  const limit = maxBytes + 1;
  const chunks: Uint8Array[] = [];
  let length = 0;
  while (length < limit) {
    const chunk = new Uint8Array(
      Math.min(limit - length, Math.max(sizeHint + 1 - length, 16 * 1024))
    );
    const { bytesRead } = await handle.read(chunk, 0, chunk.length, length);
    if (bytesRead === 0) break;
    chunks.push(chunk.subarray(0, bytesRead));
    length += bytesRead;
  }
  if (length > maxBytes)
    throw new TypeError(
      `${flagName} exceeds the ${maxBytes}-byte config size limit`
    );
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return new TextDecoder().decode(bytes);
}

/**
 * Reads an operator JSON file (`--models`, `--config`, `--profile-config`)
 * through a single `O_NONBLOCK | O_NOFOLLOW` handle: refuses symlinks,
 * non-regular files (directories, FIFOs, sockets), files not owned by the
 * current user or root, group/world writable modes (`go-w`), files whose
 * opened `fstat` identity does not match `realpath`/`lstat` or sits inside
 * generated or ingested content, and files larger than `maxOperatorConfigBytes`.
 */
export async function readCheckedOperatorFile(
  io: CliIo,
  file: string,
  flagName: string,
  maxBytes = maxOperatorConfigBytes
): Promise<{ path: string; text: string }> {
  const given = resolve(io.cwd, file);
  const flags = safeReadFlags();
  let handle: FileHandle;
  try {
    handle = await open(given, flags);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ELOOP' || code === 'EMLINK' || code === 'EFTYPE')
      throw new TypeError(
        `${flagName} must be an operator file (symlinks are refused)`
      );
    if (isNonRegularOpenError(error))
      throw new TypeError(`${flagName} must be a regular file`);
    throw error;
  }
  try {
    const info = await handle.stat();
    if (!info.isFile())
      throw new TypeError(`${flagName} must be a regular file`);
    if (info.nlink > 1)
      throw new TypeError(
        `${flagName} has multiple hard links (hard links are refused)`
      );
    const uid = typeof process.getuid === 'function' ? process.getuid() : null;
    if (uid !== null && info.uid !== uid && info.uid !== 0)
      throw new TypeError(
        `${flagName} ${given} must be owned by the current user or root`
      );
    if ((info.mode & 0o022) !== 0)
      throw new TypeError(
        `${flagName} ${given} is writable by other users; run chmod go-w on it`
      );
    const real = await realpath(given);
    const named = await lstat(real);
    if (
      !named.isFile() ||
      named.nlink > 1 ||
      named.dev !== info.dev ||
      named.ino !== info.ino
    )
      throw new TypeError(
        `${flagName} must be an operator file (changed during read; symlinks and hard links are refused)`
      );
    for (const candidate of [given, real])
      if (await contentRoot(candidate))
        throw new TypeError(
          `${flagName} must be an operator file, never one inside generated or ingested content`
        );
    const text = await readBoundedConfigHandle(
      handle,
      info.size,
      flagName,
      maxBytes
    );
    return { path: real, text };
  } finally {
    await handle.close();
  }
}

/** Parses operator JSON without echoing file content snippets in error messages. */
export function parseOperatorJson(text: string, flagName: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new TypeError(`${flagName} is not valid JSON`);
  }
}

/**
 * Reads a profile config the operator owns. It names the hosts that receive
 * document text, so it is refused when symlinked, hard-linked, inside
 * generated or ingested content, inside the profile's own data and output
 * directories, owned by another non-root user, or writable by other users.
 * Mode, link count, owner, identity, and bytes come from a single open file
 * handle.
 */
export async function readOperatorProfile(
  io: CliIo,
  file: string,
  output?: string,
  flagName: '--config' | '--profile-config' = '--config'
): Promise<{ path: string; config: ProfileConfig }> {
  const given = resolve(io.cwd, file);
  const { path: real, text } = await readCheckedOperatorFile(
    io,
    file,
    flagName
  );
  const config = parseOperatorJson(text, flagName) as ProfileConfig;
  const base = dirname(real);
  const data = resolve(base, config?.paths?.data ?? 'research-data');
  const out = resolve(base, config?.paths?.out ?? 'research-out');
  await operatorConfigPath(
    given,
    { data: [data, out], out: output ?? out },
    flagName
  );
  return { path: real, config };
}

async function writeFiles(
  dir: string,
  files: Record<string, string>
): Promise<string[]> {
  try {
    if ((await readdir(dir)).length > 0)
      throw new TypeError(`Output directory is not empty: ${dir}`);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const written: string[] = [];
  for (const [name, text] of Object.entries(files)) {
    const target = join(dir, ...name.split('/'));
    await mkdir(dirname(target), { recursive: true, mode: 0o700 });
    await writeFile(target, text, { mode: 0o600, flag: 'wx' });
    written.push(target);
  }
  return written;
}

const examples: Record<Profile, object> = {
  demo: {
    version: 1,
    profile: 'demo',
    boundary: 'client-machines',
    paths: { data: 'research-data', out: 'research-out' },
    clientEndpoints: [
      {
        id: 'this-machine',
        name: 'This machine',
        baseUrl: 'http://127.0.0.1:11434/v1',
      },
    ],
    models: [],
  },
  onprem: {
    version: 1,
    profile: 'onprem',
    boundary: 'our-machines',
    paths: { data: 'research-data', out: 'research-out' },
    postgres: { urlEnv: 'RESEARCH_PG_URL' },
    blobs: {
      endpoint: 'https://s3.research.example.com',
      bucket: 'research-files',
      region: 'us-east-1',
      accessKeyIdEnv: 'RESEARCH_S3_ACCESS_KEY_ID',
      secretAccessKeyEnv: 'RESEARCH_S3_SECRET_ACCESS_KEY',
    },
    vectors: { kind: 'pgvector' },
    services: { postgres: true },
    nodes: [],
    models: [],
  },
  'gpu-node': {
    version: 1,
    profile: 'gpu-node',
    boundary: 'our-machines',
    nodes: ['<the node record ttr research node add printed>'],
    models: [],
    node: '<the same node record>',
    serve: {
      listen: 'http://127.0.0.1:8000',
      models: [],
      tunnelCredentialsFile: '/etc/cloudflared/research-node-<id>.json',
      access: {
        teamName: '<cloudflare-zero-trust-team-name>',
        audTag: '<64-hex-access-application-aud>',
      },
    },
  },
};

export async function runUpCommand(
  argv: readonly string[],
  io: CliIo,
  parseArgs: ParseArgs
): Promise<number> {
  const { flags } = parseArgs(argv);
  const profile = flag(flags, '--profile') as Profile | undefined;
  if (!profile || !profiles.includes(profile)) {
    io.stderr(`ttr research up needs --profile ${profiles.join('|')}\n`);
    return 2;
  }
  if (flags.has('--example')) {
    io.stdout(`${JSON.stringify(examples[profile], null, 2)}\n`);
    return 0;
  }
  const file = flag(flags, '--config');
  if (!file) {
    io.stderr(
      `ttr research up --profile ${profile} needs --config <file>; --example prints a starting config.\n`
    );
    return 2;
  }
  const write = flag(flags, '--write');
  const out = write ? resolve(io.cwd, write) : undefined;
  const { config } = await readOperatorProfile(io, file, out);
  const valid = parseProfileConfig(config);
  if (valid.config.profile !== profile)
    throw new TypeError(
      `--profile ${profile} does not match the config's profile ${valid.config.profile}`
    );
  const plan: Record<string, unknown> = { ...upPlan(valid), writes: 'none' };
  if (out) {
    const files = renderManifests(valid, await readTemplates());
    plan.writes = 'local files only';
    plan.written = await writeFiles(out, files);
  }
  io.stdout(`${JSON.stringify(plan, null, 2)}\n`);
  return 0;
}

const refusedNodeFlags = [
  '--apply',
  '--execute',
  '--yes',
  '--create',
  '--login',
  '--token',
];

export async function runNodeCommand(
  argv: readonly string[],
  io: CliIo,
  parseArgs: ParseArgs
): Promise<number> {
  const { positional, flags } = parseArgs(argv);
  if (positional[0] !== 'add') {
    io.stderr(`Usage:\n${onPremHelp}`);
    return 2;
  }
  const refused = refusedNodeFlags.find((name) => flags.has(name));
  if (refused) {
    io.stderr(
      `ttr research node add is dry-run only and has no ${refused}: it never logs in, creates a tunnel, token, Access application or DNS record. An operator executes the printed packet under its own Security Desk ACK.\n`
    );
    return 2;
  }
  const durationRaw = flag(flags, '--token-duration-hours');
  // Decimal digits only, so the recorded lifetime is exactly what was typed.
  if (durationRaw !== undefined && !/^[1-9][0-9]{0,3}$/.test(durationRaw))
    throw new TypeError(
      '--token-duration-hours must be a whole number of hours, 1 to 2160'
    );
  const serviceTokenDurationHours =
    durationRaw === undefined ? undefined : Number(durationRaw);
  const { node, files } = await nodeAddPacket({
    id: flag(flags, '--id') ?? '',
    name: flag(flags, '--name') ?? '',
    tunnelHostname: flag(flags, '--hostname') ?? '',
    server: (flag(flags, '--server') ?? '') as NodeRecord['server'],
    rotationOwner: flag(flags, '--rotation-owner') ?? '',
    serviceTokenDurationHours,
  });
  const register = flag(flags, '--register');
  if (register) await registerNode(io, register, node);
  const outFlag = flag(flags, '--out');
  if (!outFlag) {
    io.stdout(files['PACKET.md'] ?? '');
    io.stderr(
      `Dry run: no provider call was made. Write the packet files with --out <dir>.${register ? ` Registered ${node.id} in ${register}.` : ''}\n`
    );
    return 0;
  }
  const written = await writeFiles(resolve(io.cwd, outFlag), files);
  io.stdout(
    `${JSON.stringify(
      {
        node,
        provider: 'no call made; execute the packet under a Security Desk ACK',
        registered: register ? resolve(io.cwd, register) : null,
        written,
      },
      null,
      2
    )}\n`
  );
  return 0;
}

async function registerNode(
  io: CliIo,
  file: string,
  node: NodeRecord
): Promise<void> {
  const { path, config } = await readOperatorProfile(io, file);
  const nodes = Array.isArray(config.nodes) ? config.nodes : [];
  const existing = nodes.find((entry) => entry?.id === node.id);
  if (existing) {
    if (JSON.stringify(existing) === JSON.stringify(node)) return;
    throw new TypeError(
      `Node ${node.id} is already registered with different settings`
    );
  }
  const next = { ...config, nodes: [...nodes, node] };
  parseProfileConfig(next);
  const temporary = join(
    dirname(path),
    `.${basename(path)}.${process.pid}.tmp`
  );
  await writeFile(temporary, `${JSON.stringify(next, null, 2)}\n`, {
    mode: 0o600,
    flag: 'wx',
  });
  await rename(temporary, path);
}
