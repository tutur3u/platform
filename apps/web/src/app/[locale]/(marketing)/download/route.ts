import { connection } from 'next/server';
import {
  type BetaReleaseStatuses,
  knownStatus,
} from '@/lib/app-release-status';
import { getBetaReleaseStatuses } from '@/lib/app-release-status.server';
import { getDesktopRelease } from '@/lib/desktop-downloads.server';
import {
  detectDesktopArchitecture,
  detectPlatform,
} from '@/lib/download-platform';
import { getMobileStoreListings } from '@/lib/mobile-store-listings.server';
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

async function readReleases() {
  const [mobile, betaStatus] = await Promise.all([
    settle(getMobileStoreListings(), {
      ios: { store: null, betaUrl: null },
      android: { store: null, betaUrl: null },
    }),
    settle<BetaReleaseStatuses>(getBetaReleaseStatuses(), {
      ios: 'unknown',
      android: 'unknown',
      desktop: 'unknown',
    }),
  ]);
  const status = knownStatus(betaStatus.desktop);
  const desktop = await settle(
    getDesktopRelease(
      status?.version,
      status?.build,
      status?.desktopRelease,
      status?.desktopComplete,
      status?.macosListed
    ),
    null
  );
  return { mobile, betaStatus, desktop };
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
