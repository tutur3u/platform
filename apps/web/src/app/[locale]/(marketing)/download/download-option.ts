import type {
  DownloadPlatform,
  PackageArchitecture,
} from '@/lib/download-platform';

export type DownloadAction = {
  href: string;
  label: string;
  // Used in the list, where the platform is named beside the button.
  shortLabel?: string;
  external: boolean;
};

// What someone may need to check a file or finish installing it.
export type DownloadDetails = {
  version: string;
  publishedAt?: string;
  size?: string;
  requirements?: string;
  note?: string;
  links: DownloadAction[];
  sha256?: string;
};

// What stands beside a download, so people see which one they get.
export type ShownRelease = { label: string; publishedAt?: string };

// Fully translated view model. Text is plain; the document escapes it.
export type DownloadOption = {
  platform: DownloadPlatform;
  name: string;
  requirements: string;
  action: DownloadAction | null;
  release?: ShownRelease;
  architecture?: PackageArchitecture;
  // Why there is no download, in the list and beside the main button.
  missing?: { label: string; note: string };
  details?: DownloadDetails;
  // What to see before installing, beside the main button.
  warnings?: string[];
  // Whether the app works with an account.
  account?: string;
  // Where to go when the new app doesn't fit.
  otherwise?: { question: string; action: DownloadAction; version?: string }[];
  // Folded below the main button.
  goodToKnow?: string[];
  // The new app for the other kind of Mac. It stands in the details.
  sibling?: { name: string; details: DownloadDetails };
  // The app this one replaces. It stays in the details.
  earlier?: { name: string; details: DownloadDetails };
};
