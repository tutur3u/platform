import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import normalizer from '../ci/normalize-release-notes.js';

export class BetaHistoryUnavailableError extends Error {}

export function renderBuildTestNotes(history, identity) {
  if (
    !identity ||
    !/^\d+\.\d+\.\d+$/.test(identity.version ?? '') ||
    !/^[a-f0-9]{40}$/.test(identity.sourceSha ?? '') ||
    !/^[1-9]\d*$/.test(String(identity.number ?? ''))
  )
    throw new BetaHistoryUnavailableError('Invalid beta build provenance');
  if (
    history?.build &&
    (history.build.version !== identity.version ||
      String(history.build.number) !== String(identity.number) ||
      history.build.sourceSha !== identity.sourceSha)
  )
    throw new BetaHistoryUnavailableError(
      'Beta history does not match the uploaded build'
    );
  const entries = history?.releases?.filter(
    (item) => item.version === identity.version
  );
  if (entries?.length !== 1)
    throw new BetaHistoryUnavailableError(
      'Exact beta version history is unavailable'
    );
  const sourceChanges = entries[0].changes;
  if (
    !Array.isArray(sourceChanges) ||
    !sourceChanges.length ||
    sourceChanges.some((item) => typeof item !== 'string' || !item.trim())
  ) {
    throw new BetaHistoryUnavailableError(
      'Exact beta version has no test notes'
    );
  }
  const changes = normalizer
    .normalizeMobileReleaseNotes(sourceChanges.join('\n'))
    .split('\n')
    .filter(Boolean)
    .map((line) => line.slice(2));
  if (!changes.length)
    throw new BetaHistoryUnavailableError(
      'Exact beta version has no product test notes'
    );
  let notes = `Please test ${identity.version}:`;
  for (const change of changes) {
    const bullet = `\n- ${change.trim()}`;
    if (notes.length + bullet.length > 4000)
      throw new BetaHistoryUnavailableError(
        'Beta change exceeds the test notes limit'
      );
    notes += bullet;
  }
  if (!notes.includes('\n- '))
    throw new BetaHistoryUnavailableError(
      'Beta change exceeds the test notes limit'
    );
  return notes;
}

function cleanRetainedMobileNotes(current) {
  const lines = current.split('\n');
  if (
    /^Please test \d+\.\d+\.\d+:$/u.test(lines[0]) &&
    lines.length > 1 &&
    lines.slice(1).every((line) => /^[-*]\s+\S/u.test(line))
  ) {
    const bullets = normalizer.normalizeMobileReleaseNotes(
      lines.slice(1).join('\n')
    );
    return bullets ? `${lines[0]}\n${bullets}` : lines[0];
  }
  return lines
    .filter(
      (line) =>
        !/^\s*[-*]\s+/u.test(line) ||
        normalizer.normalizeMobileReleaseNotes(line)
    )
    .join('\n');
}

export async function ensureBuildWhatsNew(apple, buildId, notes) {
  const path = `/v1/builds/${buildId}/betaBuildLocalizations?limit=200`;
  const readEnglish = async () => {
    const resources = await apple(path);
    if (resources.links?.next)
      throw new Error('Ambiguous beta localization pagination');
    const english =
      resources.data?.filter((item) => item.attributes?.locale === 'en-US') ??
      [];
    if (english.length > 1)
      throw new Error('Multiple English beta localizations');
    if (
      typeof english[0]?.attributes?.whatsNew === 'string' &&
      english[0].attributes.whatsNew.trim()
    ) {
      const current = english[0].attributes.whatsNew;
      if (cleanRetainedMobileNotes(current) === current) return null;
    }
    return english;
  };
  let english = await readEnglish();
  if (english === null) return 'preserved';
  const retainedNotes = (resources) => {
    const current = resources[0]?.attributes?.whatsNew;
    if (typeof current !== 'string') return null;
    const filtered = cleanRetainedMobileNotes(current);
    const content = filtered.trim();
    // A generated heading alone has no product notes; manual prose does.
    return content && !/^Please test \d+\.\d+\.\d+:$/u.test(content)
      ? filtered
      : null;
  };
  notes =
    retainedNotes(english) ??
    (typeof notes === 'function' ? await notes() : notes);
  if (typeof notes !== 'string' || !notes.trim() || notes.length > 4000) {
    throw new BetaHistoryUnavailableError(
      'Version-specific beta test notes are unavailable'
    );
  }
  english = await readEnglish();
  if (english === null) return 'preserved';
  notes = retainedNotes(english) ?? notes;
  const existing = english[0];
  if (existing && !existing.id)
    throw new Error('Beta localization identity is missing');
  await apple(
    existing
      ? `/v1/betaBuildLocalizations/${existing.id}`
      : '/v1/betaBuildLocalizations',
    {
      method: existing ? 'PATCH' : 'POST',
      body: JSON.stringify({
        data: {
          type: 'betaBuildLocalizations',
          ...(existing ? { id: existing.id } : {}),
          attributes: existing
            ? { whatsNew: notes }
            : { locale: 'en-US', whatsNew: notes },
          ...(!existing
            ? {
                relationships: {
                  build: { data: { type: 'builds', id: buildId } },
                },
              }
            : {}),
        },
      }),
    }
  );
  const confirmed = await apple(path);
  const saved =
    confirmed.data?.filter((item) => item.attributes?.locale === 'en-US') ?? [];
  if (saved.length !== 1 || saved[0].attributes?.whatsNew !== notes) {
    throw new Error('Beta test notes readback failed');
  }
  return existing ? 'filled' : 'created';
}

const LEDGER_BUILD_FLOOR = 1_000_000;

/**
 * Refuses to distribute a build after a newer iOS build was uploaded, for
 * example while this run waited for processing. Testers never move back.
 */
export async function assertNewestIosBuild(
  apple,
  appId,
  buildNumber,
  internalOnly = false
) {
  const buildAudienceType = internalOnly
    ? 'INTERNAL_ONLY'
    : 'APP_STORE_ELIGIBLE';
  const newest = await apple(
    `/v1/builds?${new URLSearchParams({ ...iosBuilds(appId), 'filter[buildAudienceType]': buildAudienceType, sort: '-uploadedDate', limit: '1' })}`
  );
  const number = Number(newest.data?.[0]?.attributes?.version);
  if (Number.isSafeInteger(number) && number > Number(buildNumber))
    throw new Error(
      `A newer iOS build ${number} exists; build ${buildNumber} is not distributed`
    );
  // The upload job also re-checks source order after waiting for processing:
  // a newer main commit may have allocated a ledger build meanwhile.
  // The build's own ledger entry names its commit, so this also works in the
  // review-retry job, whose checkout is the main head.
  if (
    process.env.LEDGER_RECHECK === 'true' &&
    Number(buildNumber) >= LEDGER_BUILD_FLOOR
  ) {
    const { github, isStale, localGit, readLedger } =
      await import('../app-version/allocate.mjs');
    localGit.fetchLedger({ shallow: true });
    const { entries, internalEntries } = readLedger();
    const entry = (internalOnly ? internalEntries : entries).find(
      (item) => item.build === Number(buildNumber)
    );
    if (!entry)
      throw new Error(`Build ${buildNumber} has no release ledger entry`);
    const token = process.env.GITHUB_TOKEN;
    if (
      await isStale({
        request: (path, options) => github(path, { ...options, token }),
        sha: entry.sha,
        git: localGit,
        internalOnly,
      })
    ) {
      // Lets the workflow release the main head, which carries this
      // build's changes, instead of retrying a build that can never ship.
      if (!internalOnly && process.env.GITHUB_OUTPUT)
        appendFileSync(process.env.GITHUB_OUTPUT, 'ledger_stale=true\n');
      throw new Error(
        `A newer main commit holds the release ledger; build ${buildNumber} is not distributed`
      );
    }
  }
}

/** iOS and Mac share ledger build numbers; TestFlight queries name the platform. */
export function iosBuilds(appId) {
  return { 'filter[app]': appId, 'filter[preReleaseVersion.platform]': 'IOS' };
}

function githubApi(run, path, jq) {
  return JSON.parse(
    run('gh', ['api', `repos/tutur3u/platform/${path}`, '--jq', jq], {
      encoding: 'utf8',
      timeout: 30_000,
      maxBuffer: 1024 * 1024,
    })
  );
}

async function historyFromArtifact(run, artifactId, identity) {
  const directory = await mkdtemp(join(tmpdir(), 'beta-test-notes-'));
  try {
    const archive = join(directory, 'history.zip');
    await writeFile(
      archive,
      run(
        'gh',
        ['api', `repos/tutur3u/platform/actions/artifacts/${artifactId}/zip`],
        { timeout: 30_000, maxBuffer: 1024 * 1024 }
      )
    );
    const history = JSON.parse(
      run('unzip', ['-p', archive, 'release_history.json'], {
        encoding: 'utf8',
        timeout: 30_000,
        maxBuffer: 1024 * 1024,
      })
    );
    return renderBuildTestNotes(history, identity);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

// Ledger builds name their commit through the validated `app-b<build>` tag
// (scripts/app-version). The production store run for that commit holds the
// history artifact; renderBuildTestNotes checks the build identity inside it.
const HISTORY_RETENTION_DAYS = 14;
// Branches whose store runs upload builds: main, then the retired production
// branch for builds uploaded before main took over.
const UPLOAD_BRANCHES = ['main', 'production'];

async function readLedgerBuildHistory(
  buildNumber,
  version,
  { run, ledger, now = Date.now }
) {
  const readEntries =
    ledger ??
    (async () => {
      const { localGit, readLedger } =
        await import('../app-version/allocate.mjs');
      localGit.fetchLedger({ shallow: true });
      return readLedger().entries;
    });
  const entry = (await readEntries()).find(
    (item) => item.build === buildNumber
  );
  if (!entry || entry.version !== version)
    throw new Error('Ledger beta build has no matching ledger entry');
  // Review retries share the release SHA but never upload, and they run
  // every few minutes. GitHub returns at most 1,000 runs per filtered search,
  // so search one-day windows across the history artifact's retention (14
  // days), newest first, skipping review-only runs. Store releases run on
  // main; runs on the retired production branch stay listed for builds
  // uploaded before main took over.
  const runs = [];
  const day = 24 * 60 * 60_000;
  for (let back = 0; back <= HISTORY_RETENTION_DAYS; back++) {
    const date = new Date(now() - back * day).toISOString().slice(0, 10);
    for (const branch of UPLOAD_BRANCHES) {
      for (let page = 1; page <= 10; page++) {
        const listed =
          githubApi(
            run,
            `actions/workflows/mobile-deploy-stores.yaml/runs?branch=${branch}&created=${date}&per_page=100&page=${page}`,
            '{workflow_runs:[.workflow_runs[]|{id,head_branch,head_sha,display_title}]}'
          ).workflow_runs ?? [];
        runs.push(
          ...listed.filter(
            (item) =>
              item.head_branch === branch &&
              (item.display_title ===
                `Mobile Store Deployment ${entry.sha} (release)` ||
                (item.head_sha === entry.sha &&
                  !/^Mobile Store Deployment [a-f0-9]{40} /u.test(
                    item.display_title
                  ))) &&
              !item.display_title?.endsWith('(retry_ios_review)') &&
              !item.display_title?.endsWith('(release_ios_internal)')
          )
        );
        if (listed.length < 100) break;
      }
    }
  }
  for (const upload of runs) {
    const artifacts = githubApi(
      run,
      `actions/runs/${upload.id}/artifacts?per_page=100`,
      '{artifacts:[.artifacts[]|{id,name,expired,size_in_bytes}]}'
    );
    const match = artifacts.artifacts?.find(
      (item) =>
        item.name === 'mobile-beta-release-history' &&
        !item.expired &&
        item.size_in_bytes <= 1024 * 1024
    );
    if (!match) continue;
    try {
      return await historyFromArtifact(run, match.id, {
        version,
        number: String(buildNumber),
        sourceSha: entry.sha,
      });
    } catch {
      // Another run for the same commit; keep looking.
    }
  }
  throw new Error('Original ledger beta history artifact is unavailable');
}

// Read only the original upload's nonsecret history artifact, never today's checkout.
async function readOriginalBuildHistory(
  number,
  version,
  { run = execFileSync, ledger, now } = {}
) {
  const buildNumber = Number(number);
  if (buildNumber >= LEDGER_BUILD_FLOOR)
    return readLedgerBuildHistory(buildNumber, version, { run, ledger, now });
  const runNumber = Math.floor((buildNumber - 100000) / 1000);
  const attempt = buildNumber - 100000 - runNumber * 1000;
  if (
    !Number.isSafeInteger(buildNumber) ||
    runNumber < 1 ||
    attempt < 1 ||
    attempt >= 1000
  ) {
    throw new Error('Beta build does not identify an upload run');
  }
  const api = (path) =>
    JSON.parse(
      run(
        'gh',
        [
          'api',
          `repos/tutur3u/platform/${path}`,
          '--jq',
          path.includes('/workflows/')
            ? '{workflow_runs:[.workflow_runs[]|{id,run_number,run_attempt,head_branch,head_sha}]}'
            : path.includes('/attempts/')
              ? '{id,run_number,run_attempt,head_branch,head_sha,event}'
              : '{artifacts:[.artifacts[]|{id,name,expired,size_in_bytes}]}',
        ],
        {
          encoding: 'utf8',
          timeout: 30_000,
          maxBuffer: 1024 * 1024,
        }
      )
    );
  let upload;
  for (let page = 1; page <= 5; page++) {
    const result = api(
      `actions/workflows/mobile-deploy-stores.yaml/runs?event=push&per_page=100&page=${page}`
    );
    upload = result.workflow_runs?.find(
      (item) =>
        item.run_number === runNumber && item.head_branch === 'production'
    );
    if (upload || (result.workflow_runs?.length ?? 0) < 100) break;
  }
  if (!upload || !/^[a-f0-9]{40}$/.test(upload.head_sha ?? ''))
    throw new Error('Original beta upload source is unavailable');
  // The list endpoint reports the latest attempt, which may have rerun only
  // another job. Resolve the attempt encoded in this binary's build number.
  const original = api(`actions/runs/${upload.id}/attempts/${attempt}`);
  if (
    original.id !== upload.id ||
    original.run_number !== runNumber ||
    original.run_attempt !== attempt ||
    original.head_branch !== 'production' ||
    original.event !== 'push' ||
    original.head_sha !== upload.head_sha
  )
    throw new Error('Original beta upload attempt is unavailable');
  const artifacts = api(`actions/runs/${upload.id}/artifacts?per_page=100`);
  const matches =
    artifacts.artifacts?.filter(
      (item) => item.name === 'mobile-beta-release-history' && !item.expired
    ) ?? [];
  if (matches.length !== 1 || matches[0].size_in_bytes > 1024 * 1024)
    throw new Error('Original beta history artifact is unavailable');
  const directory = await mkdtemp(join(tmpdir(), 'beta-test-notes-'));
  try {
    const archive = join(directory, 'history.zip');
    await writeFile(
      archive,
      run(
        'gh',
        [
          'api',
          `repos/tutur3u/platform/actions/artifacts/${matches[0].id}/zip`,
        ],
        { timeout: 30_000, maxBuffer: 1024 * 1024 }
      )
    );
    const history = JSON.parse(
      run('unzip', ['-p', archive, 'release_history.json'], {
        encoding: 'utf8',
        timeout: 30_000,
        maxBuffer: 1024 * 1024,
      })
    );
    const identity = {
      version,
      number: String(number),
      sourceSha: original.head_sha,
    };
    return renderBuildTestNotes(history, identity);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function readUploadedBuildTestNotes(version, number, sourceSha) {
  const history = JSON.parse(
    await readFile(
      new URL('../../apps/mobile/assets/release_history.json', import.meta.url),
      'utf8'
    )
  );
  if (!history.build)
    throw new Error('Uploaded beta history provenance is missing');
  return renderBuildTestNotes(history, {
    version,
    number: String(number),
    sourceSha,
  });
}

export async function originalBuildHistory(...args) {
  try {
    return await readOriginalBuildHistory(...args);
  } catch (error) {
    throw new BetaHistoryUnavailableError(
      'Original beta history is unavailable',
      { cause: error }
    );
  }
}
export async function uploadedBuildTestNotes(version, number) {
  const sourceSha =
    process.env.PIN_MOBILE === 'true'
      ? process.env.SOURCE_SHA
      : process.env.GITHUB_SHA;
  try {
    return await readUploadedBuildTestNotes(version, number, sourceSha);
  } catch (error) {
    throw new BetaHistoryUnavailableError(
      'Uploaded beta history is unavailable',
      { cause: error }
    );
  }
}
