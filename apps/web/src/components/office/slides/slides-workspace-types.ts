import type {
  SlidesEditorLabels,
  SlidesPositionFormatter,
  SlidesPresenterLabels,
} from './types';

export interface SlidesSaveStatusLabels {
  dirty: string;
  saving: string;
  saved: string;
  error: string;
}

export interface SlidesWorkspaceToolbarLabels {
  label: string;
  save: string;
  present: string;
  print: string;
  status: SlidesSaveStatusLabels;
}

export interface SlidesPresentationLabels {
  presenter: SlidesPresenterLabels;
  fullscreen: string;
  exitFullscreen: string;
  fullscreenUnavailable: string;
}

export interface SlidesPrintDeckLabels {
  slidePosition: SlidesPositionFormatter;
}

/** Every visible and assistive string, supplied already translated. */
export interface SlidesWorkspaceLabels {
  editor: SlidesEditorLabels;
  toolbar: SlidesWorkspaceToolbarLabels;
  presentation: SlidesPresentationLabels;
  print: SlidesPrintDeckLabels;
}
