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

/** One thought per entry. `**` marks the names of buttons and menus. */
export type NoteStep = { text?: string; action?: DownloadAction };

export type NotePart = { points: string[] } | { steps: NoteStep[] };

/** An entry that opens on its own, also through a link to its `id`. */
export type NoteFold = { id: string; title: string; parts: NotePart[] };

/** What to read before installing. */
export type DownloadNote = {
  // Names its place on the page, so links lead there.
  id: string;
  // The system or systems it is about.
  system: string;
  title: string;
  // The link to it in the list, when the title is too long there.
  shortTitle?: string;
  // Always visible, so only what nobody may miss. `OPEN_POINTS` at most.
  points: string[];
  // Shown in a fold of its own.
  sha256?: string;
  links: DownloadAction[];
  folds: NoteFold[];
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
