import { getCloudflareContext } from '@opennextjs/cloudflare/cloudflare-context';
import { connection } from 'next/server';
import {
  type BetaReleaseStatuses,
  knownStatus,
} from '@/lib/app-release-status';
import { getBetaReleaseStatuses } from '@/lib/app-release-status.server';
import {
  getDesktopRelease,
  getSavedDesktopRelease,
} from '@/lib/desktop-downloads.server';
import {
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
import { frame } from './document';
import { downloadMain } from './sections';

// A source that cannot be read leaves its rows without a download. The page
// has started streaming by then, so a failure must not end the document.
async function settle<T>(read: Promise<T>, fallback: T) {
  try {
    return await read;
  } catch (error) {
    console.error('Download page release data could not be read', error);
    return fallback;
  }
}

type Releases = {
  mobile: MobileStoreListings;
  betaStatus: BetaReleaseStatuses;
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

/** Keeps the Worker alive for a read the response does not wait for. */
function finishInBackground(task: Promise<unknown>) {
  try {
    getCloudflareContext().ctx.waitUntil(task);
  } catch {
    // Outside a Worker, the server process outlives the request.
  }
}

async function readReleases() {
  // Holds each answer as it arrives.
  const known: Releases = {
    mobile: {
      ios: resolveMobileChannels('ios', {}),
      android: resolveMobileChannels('android', {}),
    },
    betaStatus: { ios: 'unknown', android: 'unknown', desktop: 'unknown' },
  };
  const reads = (async () => {
    await Promise.all([
      settle(getMobileStoreListings(), known.mobile).then((mobile) => {
        known.mobile = mobile;
      }),
      settle(getBetaReleaseStatuses(), known.betaStatus).then((betaStatus) => {
        known.betaStatus = betaStatus;
      }),
    ]);
    return {
      desktop: await settle(
        getDesktopRelease(...desktopArguments(known)),
        null
      ),
    };
  })();
  finishInBackground(reads);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), WAIT_MS);
  });
  const answer = await Promise.race([reads, late]);
  clearTimeout(timer);
  // One set of answers for the whole page, whatever arrives from here on.
  const now = { ...known };
  const desktop = answer
    ? answer.desktop
    : await settle(getSavedDesktopRelease(...desktopArguments(now)), null);
  return { ...now, desktop };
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
  const body = readReleases().then(({ mobile, betaStatus, desktop }) =>
    downloadMain({
      locale,
      detected: detectPlatform(userAgent),
      architecture: detectDesktopArchitecture(
        userAgent,
        request.headers.get('sec-ch-ua-arch'),
        request.headers.get('sec-ch-ua-bitness')
      ),
      options: buildDownloadOptions(
        downloadCopy(locale),
        desktop,
        mobile,
        betaStatus
      ),
    })
  );

  // The header and styles go out at once; the rest follows the release data.
  const { opening, closing } = frame[locale];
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
