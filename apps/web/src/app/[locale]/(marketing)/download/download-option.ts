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

/** What to read before installing. It is never folded away. */
export type DownloadNote = {
  // Names its place on the page, so links lead there.
  id: string;
  // The system or systems it is about.
  system: string;
  title: string;
  // The link to it in the list, when the title is too long there.
  shortTitle?: string;
  // Warnings about losing data stand first and in bold.
  important: string[];
  texts: string[];
  sha256?: string;
  links: DownloadAction[];
  restore?: { steps: string; action: DownloadAction }[];
};

// Fully translated view model. Text is plain; the document escapes it.
export type DownloadOption = {
  platform: DownloadPlatform;
  name: string;
  // The line under the title, for visitors with this system.
  lead: string;
  // Version, size and system, or what stands in for them.
  facts: string;
  action: DownloadAction | null;
  architecture?: PackageArchitecture;
  // Why there is no download, in the list and beside the main button.
  missing?: { label: string; note: string };
  note?: DownloadNote;
  // How to install the file, and the checksum the note doesn't show.
  help?: { text: string; sha256?: string };
  // What is missing for signing in to this app.
  noSignIn?: string;
  // What to know about the new app, folded.
  about?: { title: string; older: string[]; lumen: string[] };
  // The app for the other kind of Mac. It has its own row.
  otherMac?: DownloadOption;
  // The app a new one replaces, when no row offers it.
  earlier?: DownloadOption;
};
