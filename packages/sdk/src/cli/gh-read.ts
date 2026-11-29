import { spawnSync } from 'node:child_process';
import { stripVTControlCharacters } from 'node:util';
import { type CachedResult, type CiCache, RateBudgetError } from './ci-cache';
import { githubCache } from './ci-github-cache';
import { runCiCommand } from './ci';
import { cachedPages, planApiRead } from './gh-read-api';
import { GhReadUsage } from './gh-read-args';
import { readGraphqlProjection } from './gh-read-graphql';
import { listRuns, planRunRead, viewRun } from './gh-read-runs';

interface GhReadOptions {
  realGh: string;
  env?: NodeJS.ProcessEnv;
  stdoutBytes?: (bytes: Buffer) => void;
  stdout?: (text: string) => void;
  stderr?: (text: string) => void;
  fetchImpl?: typeof fetch;
  now?: () => number;
  wait?: typeof runCiCommand;
  cache?: (host: string) => CiCache;
}

export async function runCachedGhRead(
  argv: string[],
  options: GhReadOptions
): Promise<number | undefined> {
  const [command, sub, ...rest] = argv;
  const env = options.env ?? process.env;
  const stdout = options.stdout ?? ((text) => process.stdout.write(text));
  const stderr = options.stderr ?? ((text) => process.stderr.write(text));
  const report = (result: CachedResult) => {
    if (result.stale) {
      const reset = result.resetAt
        ? `; wait until ${new Date(result.resetAt).toISOString()} for reset`
        : '';
      stderr(
        `[ttr ci] serving stale GitHub data (${result.staleReason ?? 'refresh unavailable'})${reset}.\n`
      );
    }
  };
  const cache =
    options.cache ??
    ((host: string) =>
      githubCache({
        host,
        realGh: options.realGh,
        env,
        fetchImpl: options.fetchImpl,
        now: options.now,
      }));
  const emitJson = (body: unknown, jq?: string) => {
    const json = JSON.stringify(body);
    if (!jq) {
      stdout(`${json}\n`);
      return 0;
    }
    const result = spawnSync('jq', ['-cr', '--', jq], {
      input: json,
      encoding: 'utf8',
      timeout: 10_000,
      maxBuffer: 16 * 1024 * 1024,
      env: { PATH: env.PATH, LANG: env.LANG },
    });
    if (result.status !== 0) {
      stderr(
        result.error &&
          (result.error as NodeJS.ErrnoException).code === 'ENOENT'
          ? '[ttr ci] install jq to use --jq with cached GitHub reads.\n'
          : '[ttr ci] jq could not evaluate the expression on the cached response.\n'
      );
      return 1;
    }
    stdout(result.stdout);
    return 0;
  };

  try {
    if (command === 'api') {
      const plan = planApiRead(argv.slice(1), env);
      if (!plan) return undefined;
      if (plan.projection) {
        const result = await readGraphqlProjection(
          plan.projection,
          plan.ttl,
          env,
          options.realGh,
          options.fetchImpl,
          options.now
        );
        report(result);
        return emitJson(result.body, plan.jq);
      }
      const bodies: unknown[] = [];
      for await (const result of cachedPages(
        cache(plan.host),
        plan.url,
        plan.ttl,
        plan.paginate
      )) {
        report(result);
        if (plan.silent || result.body === null) continue;
        if (plan.download) {
          const bytes = Buffer.from(result.body as string, 'base64');
          if (
            plan.download === 'archive' &&
            process.stdout.isTTY &&
            !plan.allowEscapeSequences
          ) {
            throw new GhReadUsage(
              'Redirect stdout to save the archive, or use --allow-escape-sequences.'
            );
          }
          if (plan.download === 'text' && !plan.allowEscapeSequences) {
            stdout(stripVTControlCharacters(bytes.toString('utf8')));
          } else {
            const stdoutBytes =
              options.stdoutBytes ??
              ((body: Buffer) => process.stdout.write(body));
            stdoutBytes(bytes);
          }
          continue;
        }
        if (plan.slurp) bodies.push(result.body);
        else if (emitJson(result.body, plan.jq) !== 0) return 1;
      }
      return plan.slurp && !plan.silent ? emitJson(bodies, plan.jq) : 0;
    }
    if (command !== 'run' || !sub) return undefined;
    const plan = planRunRead(sub, rest, env);
    if (!plan) return undefined;
    const client = cache(plan.host);
    if (plan.mode === 'watch') {
      const args = ['wait', plan.repo, '--run-id', plan.id];
      if (plan.interval !== undefined)
        args.push('--interval', `${plan.interval}s`);
      const code = await (options.wait ?? runCiCommand)(args, {
        cache: client,
        origin: plan.origin,
        write: stdout,
        stderr,
      });
      return code === 1 && !plan.exit ? 0 : code;
    }

    const { body, code } = await (plan.mode === 'list' ? listRuns : viewRun)(
      plan,
      client,
      report
    );
    if (plan.fields) return emitJson(body, plan.jq) || code;
    if (body) stdout(`${body}\n`);
    return code;
  } catch (error) {
    if (error instanceof RateBudgetError || error instanceof GhReadUsage) {
      stderr(`[ttr ci] ${error.message}\n`);
      return error instanceof RateBudgetError ? error.exitCode : 2;
    }
    // Diagnostics from transports and child processes can contain credentials.
    const status = /^GitHub request failed: HTTP \d{3}$/u.test(
      (error as Error).message
    )
      ? (error as Error).message
      : 'Cached GitHub read failed. Check repository selection, GitHub authentication and supported flags.';
    stderr(`[ttr ci] ${status}\n`);
    return 1;
  }
}
