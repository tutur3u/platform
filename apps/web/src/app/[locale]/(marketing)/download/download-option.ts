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
  size?: string;
  note?: string;
  limits?: string[];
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
  // What to know before installing, beside the main button.
  limits?: string[];
  // For people who use the earlier app with their account.
  keepEarlier?: {
    release?: ShownRelease;
    text: string;
    action: DownloadAction;
  };
  // The app this one replaces. It stays in the details.
  earlier?: { name: string; details: DownloadDetails };
};
