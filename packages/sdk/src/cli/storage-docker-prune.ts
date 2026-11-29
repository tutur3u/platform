import type { StorageReport } from './storage-analyze';
import { dockerOverrides, verifyLocalDocker } from './storage-docker-local';
import type { Exec, StepResult } from './storage-prune';
import { parseDockerSize } from './storage-targets';

export interface DockerImagePlanOptions {
  exec: Exec;
  env?: NodeJS.ProcessEnv;
  isSocket?: (path: string) => boolean;
}

export function dockerImagePrunePlan(
  report: StorageReport,
  cutoff: number,
  { exec, env, isSocket }: DockerImagePlanOptions
) {
  const images = report.docker?.usage.find((row) => /image/iu.test(row.type));
  if (!images?.reclaimableBytes || cutoff <= 0) return null;

  const docker = verifyLocalDocker(exec, env, isSocket);
  if (!docker.ok) return docker;
  // List and prune share Docker's age filter, including the containerd
  // store's local record timestamp. Pin the cutoff for both commands.
  const filter = `until=${new Date(cutoff).toISOString()}`;
  const listed = exec(
    docker.argv([
      'image',
      'ls',
      '--all',
      '--no-trunc',
      '--quiet',
      '--filter',
      filter,
    ]),
    undefined,
    dockerOverrides
  );
  if (listed.status !== 0)
    return {
      ok: false as const,
      reason: 'could not list Docker images by age',
    };
  const ids = new Set(listed.stdout.trim().split(/\s+/u).filter(Boolean));
  if (!ids.size) return null;

  const usage = exec(
    docker.argv(['system', 'df', '-v', '--format', '{{json .Images}}']),
    undefined,
    dockerOverrides
  );
  if (usage.status !== 0)
    return {
      ok: false as const,
      reason: 'could not measure eligible Docker images',
    };
  const sizes = new Map<string, number>();
  try {
    const rows = JSON.parse(usage.stdout) as {
      ID: string;
      Containers: string;
      Size: string;
    }[];
    for (const row of rows) {
      if (ids.has(row.ID) && row.Containers === '0')
        sizes.set(row.ID, parseDockerSize(row.Size));
    }
  } catch {
    return {
      ok: false as const,
      reason: 'could not read Docker image disk usage',
    };
  }
  // Full image sizes can count shared layers more than once. Docker decides
  // what it can remove and reports the bytes actually reclaimed.
  const bytes = [...sizes.values()].reduce((sum, size) => sum + size, 0);
  return bytes > 0
    ? { ok: true as const, bytes, filter, host: docker.host }
    : null;
}

export function dockerPruneResult(stdout: string): StepResult {
  const total =
    /^Total reclaimed space:\s*([0-9]+(?:\.[0-9]+)?\s*[kKMGT]?B)[ \t]*\r?$/mu.exec(
      stdout
    )?.[1];
  if (!total) return 'Docker did not report how much space it reclaimed';
  const reclaimedBytes = parseDockerSize(total);
  return reclaimedBytes > 0
    ? { reclaimedBytes }
    : {
        reclaimedBytes,
        failure: 'Docker reported 0 B reclaimed; no disk space was freed',
      };
}
