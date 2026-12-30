import { getCloudflareContext } from '@opennextjs/cloudflare/cloudflare-context';
import { connection } from 'next/server';
import {
  type BetaReleaseStatuses,
  knownStatus,
} from '@/lib/app-release-status';
import { getBetaReleaseStatuses } from '@/lib/app-release-status.server';
import type { DesktopRelease } from '@/lib/desktop-downloads';
import {
  getDesktopRelease,
  getSavedDesktopRelease,
} from '@/lib/desktop-downloads.server';
import {
  type DesktopArchitecture,
  detectDesktopArchitecture,
  detectPlatform,
} from '@/lib/download-platform';
import { resolveMobileChannels } from '@/lib/mobile-store-listings';
import {
  getMobileStoreListings,
  type MobileStoreListings,
} from '@/lib/mobile-store-listings.server';
import { buildDownloadOptions } from './build-download-options';
import { downloadCopy } from './copy';
import { frame, nightlyOpening } from './document';
import {
  NEW_DESKTOP_SYSTEMS,
  type NewDesktopSystem,
  type NewDesktops,
  NO_NEW_DESKTOP,
  systemFor,
} from './new-desktop';
import { getNewDesktop } from './new-desktop.server';
import { downloadMain, nightlyMain } from './sections';

// A source that cannot be read leaves its rows without a download. The page
// has started streaming by then, so a failure must not end the document.
async function settle<T>(read: Promise<T>, fallback: () => T | Promise<T>) {
  try {
    return await read;
  } catch (error) {
    console.error('Download page release data could not be read', error);
    return fallback();
  }
}

type Releases = {
  mobile: MobileStoreListings;
  betaStatus: BetaReleaseStatuses;
  newDesktops: NewDesktops;
  // Missing until the lookup has answered.
  desktop?: DesktopRelease | null;
};

const desktopArguments = ({ betaStatus }: Releases) => {
  const status = knownStatus(betaStatus.desktop);
  return [
    status?.version,
    status?.build,
    status?.desktopRelease,
    status?.desktopComplete,
    status?.macosListed,
  ] as const;
};

// How long the page waits for release data. After that it shows what it has,
// and the reads go on for the next visitors.
const WAIT_MS = 1200;
// The copy that ships with the website has no macOS package, so a Mac visitor
// without one waits up to this long in total.
const MAC_WAIT_MS = 4000;

/** The answer of a task, or null when it takes longer. */
async function within<T>(task: Promise<T>, milliseconds: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), milliseconds);
  });
  const answer = await Promise.race([task, late]);
  clearTimeout(timer);
  return answer;
}

const offersMac = (release?: DesktopRelease | null) =>
  release?.downloads.some(({ platform }) => platform === 'macos') ?? false;

/** Keeps the Worker alive for a read the response does not wait for. */
function finishInBackground(task: Promise<unknown>) {
  try {
    getCloudflareContext().ctx.waitUntil(task);
  } catch {
    // Outside a Worker, the server process outlives the request.
  }
}

async function readReleases(onMac: boolean, architecture: DesktopArchitecture) {
  // Holds each answer as it arrives.
  const known: Releases = {
    mobile: {
      ios: resolveMobileChannels('ios', {}),
      android: resolveMobileChannels('android', {}),
    },
    betaStatus: { ios: 'unknown', android: 'unknown', desktop: 'unknown' },
    newDesktops: NO_NEW_DESKTOP,
  };
  // The packages are chosen by the status the page shows with them, also when
  // a newer one arrives during the read.
  const fromSaved = async () => {
    const seen = { ...known };
    const desktop = await settle(
      getSavedDesktopRelease(...desktopArguments(seen)),
      () => null
    );
    return { ...seen, desktop };
  };
  const status = settle(getBetaReleaseStatuses(), () => known.betaStatus).then(
    (betaStatus) => {
      known.betaStatus = betaStatus;
    }
  );
  // The lookup needs only the status, so no other read holds it up.
  const lookup = status.then(async () => {
    known.desktop = await settle(
      getDesktopRelease(...desktopArguments(known)),
      async () => (await fromSaved()).desktop
    );
  });
  const readApp = async (system: NewDesktopSystem) => {
    const app = await settle(getNewDesktop(system), () => null);
    known.newDesktops = { ...known.newDesktops, [system]: app };
  };
  const apps = new Map(
    NEW_DESKTOP_SYSTEMS.map((system) => [system, readApp(system)] as const)
  );
  const current = async () => {
    const { desktop, ...seen } = known;
    return desktop === undefined ? fromSaved() : { ...seen, desktop };
  };
  const reads = Promise.all([
    settle(getMobileStoreListings(), () => known.mobile).then((mobile) => {
      known.mobile = mobile;
    }),
    lookup,
    ...apps.values(),
  ]).then(current);
  finishInBackground(reads);
  // Each return is one set of answers for the whole page.
  const answer = await within(reads, WAIT_MS);
  if (answer) return answer;
  const early = await current();
  const system = systemFor('macos', architecture);
  if (
    !onMac ||
    (system && early.newDesktops[system]) ||
    offersMac(early.desktop)
  )
    return early;
  // The status alone can name the macOS package, before the lookup ends.
  const mac = status.then(async () => {
    const seen = await current();
    if (offersMac(seen.desktop)) return seen;
    await lookup;
    if (system && !offersMac(known.desktop)) await apps.get(system);
    return current();
  });
  return (await within(mac, MAC_WAIT_MS - WAIT_MS)) ?? current();
}

// Chromium leaves the processor out of its user agent. Asking for it lets
// Windows and Linux visitors get their package as the main download, on the
// first visit too.
const architectureHints = 'Sec-CH-UA-Arch, Sec-CH-UA-Bitness';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ locale: string }> }
) {
  const { locale } = await params;
  if (locale !== 'en' && locale !== 'vi')
    return new Response(null, { status: 404 });

  await connection();
  const userAgent = request.headers.get('user-agent');
  const detected = detectPlatform(userAgent);
  const architecture = detectDesktopArchitecture(
    userAgent,
    request.headers.get('sec-ch-ua-arch'),
    request.headers.get('sec-ch-ua-bitness')
  );
  const nightly =
    new URL(request.url).searchParams.get('channel') === 'nightly';
  const body = nightly
    ? Promise.resolve(
        nightlyMain(locale, detected !== 'macos' || architecture === 'x64')
      )
    : readReleases(detected === 'macos', architecture).then(
        ({ mobile, betaStatus, newDesktops, desktop }) =>
          downloadMain({
            locale,
            detected,
            architecture,
            options: buildDownloadOptions(
              downloadCopy(locale),
              desktop,
              mobile,
              betaStatus,
              { detected, architecture },
              newDesktops
            ),
          })
      );

  // The header and styles go out at once; the rest follows the release data.
  const { closing } = frame[locale];
  const opening = nightly ? nightlyOpening(locale) : frame[locale].opening;
  const encoder = new TextEncoder();
  let started = false;
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (!started) {
        started = true;
        controller.enqueue(encoder.encode(opening));
        return;
      }
      controller.enqueue(encoder.encode((await body) + closing));
      controller.close();
    },
  });
  return new Response(stream, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Language': locale,
      'Accept-CH': architectureHints,
      'Critical-CH': architectureHints,
      // The document depends on the visitor's device and language.
      'Cache-Control':
        'private, no-cache, no-store, max-age=0, must-revalidate',
    },
  });
}
