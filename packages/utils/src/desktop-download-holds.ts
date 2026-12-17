import type {
  DesktopDownload,
  DesktopPlatform,
  DesktopRelease,
} from './desktop-downloads';
import { parseDesktopTag } from './desktop-release-tag';

// Direct installers the site must not offer without explicit evidence.
//
// Every macOS direct build up to and including desktop-v0.27.58-1000040
// signs a restricted keychain entitlement without a provisioning profile, so
// macOS refuses to launch it. A version or build number alone never shows
// that a package works, so a macOS package is offered only when all of these
// hold:
// - its tag is on the shared release train, with a ledger build above
//   MACOS_HELD_THROUGH_BUILD (old, run-ID and unparsable tags stay held);
// - its tag is not in MACOS_HELD_TAGS;
// - its exact disk image SHA-256 is either listed in MACOS_APPROVED_RELEASES
//   or carried by the publisher's installed-launch marker on that same
//   release (see installedMacosMarker below).
// Windows and Linux are never held here.
export const MACOS_HELD_THROUGH_BUILD = 1_000_040;

// Explicit holds for a release that passed its checks but must not be offered.
export const MACOS_HELD_TAGS: ReadonlySet<string> = new Set<string>();

// Explicit approvals: tag -> exact disk image SHA-256 (lowercase hex). Use
// only for a release whose installed copy passed review but whose release
// notes carry no publisher marker.
export const MACOS_APPROVED_RELEASES: Readonly<Record<string, string>> =
  Object.freeze({});

// Ledger builds stay far below GitHub run IDs, which legacy tags appended.
const LEDGER_BUILD_LIMIT = 2_100_000_000;

export type MacosHoldPolicy = {
  heldThroughBuild: number;
  heldTags: ReadonlySet<string>;
  approved: Readonly<Record<string, string>>;
};

export const MACOS_HOLD_POLICY: MacosHoldPolicy = {
  heldThroughBuild: MACOS_HELD_THROUGH_BUILD,
  heldTags: MACOS_HELD_TAGS,
  approved: MACOS_APPROVED_RELEASES,
};

const MARKER_NAME = 'tuturuuu-desktop-macos-installed';
const MARKER =
  /^<!-- tuturuuu-desktop-macos-installed \{"tag":"([^"\\]+)","sha256":"([a-f0-9]{64})"\} -->$/u;

// The publisher writes one marker line when this run's installed smoke test
// launched exactly these disk image bytes. Returns the marked SHA-256 only
// when that line is the only one naming the marker and is exactly the line the
// publisher writes for this tag; anything else makes the proof ambiguous.
// Mirrors provenMacosMarker in scripts/app-version/desktop-manifest.mjs.
export function installedMacosMarker(
  body: unknown,
  tag: string
): string | null {
  if (typeof body !== 'string') return null;
  const lines = body
    .split(/\r\n|\n|\r/u)
    .filter((line) => line.includes(MARKER_NAME));
  const match = lines.length === 1 ? MARKER.exec(lines[0] ?? '') : null;
  return match?.[1] === tag ? (match[2] ?? null) : null;
}

// Returns the ledger build of a shared-train tag, or null.
export function ledgerBuild(tag: string): number | null {
  const suffix = parseDesktopTag(tag).build;
  // The release writer never pads a build with zeros.
  if (!suffix || !/^[1-9]\d{0,9}$/u.test(suffix)) return null;
  const build = Number(suffix);
  return build < LEDGER_BUILD_LIMIT ? build : null;
}

export function isDesktopPlatformHeld(platform: DesktopPlatform) {
  return platform === 'macos';
}

type Candidate = Pick<
  DesktopDownload,
  'platform' | 'tag' | 'sha256' | 'installVerified'
>;

export function isWithheldDesktopDownload(
  { platform, tag, sha256, installVerified }: Candidate,
  policy: MacosHoldPolicy = MACOS_HOLD_POLICY
) {
  if (!isDesktopPlatformHeld(platform)) return false;
  const build = ledgerBuild(tag);
  if (build === null || build <= policy.heldThroughBuild) return true;
  if (policy.heldTags.has(tag)) return true;
  if (!/^[a-f0-9]{64}$/u.test(sha256)) return true;
  const approved = Object.hasOwn(policy.approved, tag)
    ? policy.approved[tag]
    : undefined;
  return !(approved === sha256 || installVerified === sha256);
}

// Removes withheld packages; a release left with none reads as no release.
export function withholdDesktopDownloads(
  release: DesktopRelease | null,
  policy: MacosHoldPolicy = MACOS_HOLD_POLICY
): DesktopRelease | null {
  if (!release) return null;
  const downloads = release.downloads.filter(
    (download) => !isWithheldDesktopDownload(download, policy)
  );
  if (downloads.length === release.downloads.length) return release;
  return downloads.length ? { ...release, downloads } : null;
}
