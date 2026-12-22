import type { DesktopPackageArchitecture } from '@/lib/desktop-downloads';
import type { DownloadPlatform } from '@/lib/download-platform';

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
  links: DownloadAction[];
  sha256?: string;
};

// Fully translated view model. Text is plain; the document escapes it.
export type DownloadOption = {
  platform: DownloadPlatform;
  name: string;
  requirements: string;
  action: DownloadAction | null;
  architecture?: DesktopPackageArchitecture;
  // Why there is no download, in the list and beside the main button.
  missing?: { label: string; note: string };
  details?: DownloadDetails;
};
