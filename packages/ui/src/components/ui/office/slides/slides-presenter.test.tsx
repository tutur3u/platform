// @vitest-environment jsdom
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { clampIndex } from './slides-editor';
import { SlidesMarkdownSlide } from './slides-markdown-renderer';
import { SlidesPresenter } from './slides-presenter';
import { SlidesWorkspace } from './slides-workspace';
import type { SlidesWorkspaceLabels } from './slides-workspace-types';
import type { SlidesDeckSlide, SlidesPresenterLabels } from './types';
import type { SlidesPresenterTimerController } from './use-slides-presenter-timer';

const presenterLabels: SlidesPresenterLabels = {
  current: 'Current slide',
  next: 'Next slide',
  end: 'End of deck',
  notes: { label: 'Speaker notes', empty: 'No speaker notes' },
  timer: {
    label: 'Presenter timer',
    start: 'Start timer',
    pause: 'Pause timer',
    resume: 'Resume timer',
    reset: 'Reset timer',
  },
  controls: {
    label: 'Slide navigation',
    previous: 'Previous slide',
    next: 'Next slide',
    exit: 'Exit presenter',
    slidePosition: (position, total) => `${position} / ${total}`,
  },
};

const workspaceLabels: SlidesWorkspaceLabels = {
  editor: {
    source: { label: 'Deck source', placeholder: 'Write slides' },
    slides: {
      label: 'Slides',
      emptyTitle: 'Empty deck',
      emptyDescription: 'Add a slide',
      slidePosition: (position, total) => `Slide ${position} of ${total}`,
    },
    preview: { label: 'Slide preview', emptyTitle: 'No slide' },
    notes: presenterLabels.notes,
  },
  toolbar: {
    label: 'Workspace toolbar',
    save: 'Save',
    present: 'Present',
    print: 'Print',
    status: {
      dirty: 'Unsaved changes',
      saving: 'Saving...',
      saved: 'Saved',
      error: 'Save failed',
    },
  },
  presentation: {
    presenter: presenterLabels,
    fullscreen: 'Fullscreen',
    exitFullscreen: 'Exit fullscreen',
    fullscreenUnavailable: 'Fullscreen unavailable',
  },
  print: {
    slidePosition: (position, total) => `Print ${position} of ${total}`,
  },
};

function makeTimer(
  overrides: Partial<SlidesPresenterTimerController> = {}
): SlidesPresenterTimerController {
  return {
    state: { kind: 'idle' },
    elapsedMs: 0,
    start: vi.fn(),
    pause: vi.fn(),
    resume: vi.fn(),
    reset: vi.fn(),
    ...overrides,
  };
}

const sampleSlides: SlidesDeckSlide[] = [
  { markdown: '# Opening', speakerNotes: 'Greet the audience' },
  { markdown: '# Demo', speakerNotes: '   ' },
  { markdown: '# Closing', speakerNotes: 'Share next steps' },
];

const simpleRenderer = (
  slide: SlidesDeckSlide,
  context: { surface: string }
) => <div data-testid={`slide-${context.surface}`}>{slide.markdown}</div>;

describe('SlidesPresenter state and bounds', () => {
  it('clamps slide indexes safely across empty and populated decks', () => {
    expect(clampIndex(-2, 0)).toBe(0);
    expect(clampIndex(5, 0)).toBe(0);
    expect(clampIndex(-1, 3)).toBe(0);
    expect(clampIndex(1, 3)).toBe(1);
    expect(clampIndex(99, 3)).toBe(2);
  });

  it('enforces next/prev button bounds, next preview, and speaker notes per slide', () => {
    const onIndexChange = vi.fn();
    const { rerender } = render(
      <SlidesPresenter
        slides={sampleSlides}
        index={0}
        onIndexChange={onIndexChange}
        renderSlide={simpleRenderer}
        timer={makeTimer()}
        labels={presenterLabels}
      />
    );

    expect(screen.getByTestId('slide-presenter-current')).toHaveTextContent(
      '# Opening'
    );
    expect(screen.getByTestId('slide-presenter-next')).toHaveTextContent(
      '# Demo'
    );
    expect(screen.getByText('Greet the audience')).toBeInTheDocument();
    expect(screen.getByText('1 / 3')).toBeInTheDocument();

    const prevButton = screen.getByRole('button', { name: 'Previous slide' });
    const nextButton = screen.getByRole('button', { name: 'Next slide' });
    expect(prevButton).toBeDisabled();
    expect(nextButton).toBeEnabled();

    fireEvent.click(nextButton);
    expect(onIndexChange).toHaveBeenLastCalledWith(1);

    rerender(
      <SlidesPresenter
        slides={sampleSlides}
        index={1}
        onIndexChange={onIndexChange}
        renderSlide={simpleRenderer}
        timer={makeTimer()}
        labels={presenterLabels}
      />
    );
    expect(screen.getByText('No speaker notes')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Previous slide' })
    ).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Next slide' })).toBeEnabled();

    rerender(
      <SlidesPresenter
        slides={sampleSlides}
        index={2}
        onIndexChange={onIndexChange}
        renderSlide={simpleRenderer}
        timer={makeTimer()}
        labels={presenterLabels}
      />
    );
    expect(screen.getByText('Share next steps')).toBeInTheDocument();
    expect(screen.getByText('End of deck')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next slide' })).toBeDisabled();
    expect(
      screen.getByRole('button', { name: 'Previous slide' })
    ).toBeEnabled();
  });

  it('clamps keyboard navigation at deck boundaries and ignores keys on interactive controls', () => {
    const onIndexChange = vi.fn();
    const onExit = vi.fn();
    const { container, rerender } = render(
      <SlidesPresenter
        slides={sampleSlides}
        index={0}
        onIndexChange={onIndexChange}
        renderSlide={simpleRenderer}
        timer={makeTimer()}
        labels={presenterLabels}
        onExit={onExit}
      />
    );

    const region = container.querySelector('section[tabindex="0"]');
    expect(region).not.toBeNull();
    if (!region) throw new Error('presenter region missing');

    fireEvent.keyDown(region, { key: 'ArrowLeft' });
    expect(onIndexChange).toHaveBeenLastCalledWith(0);

    fireEvent.keyDown(region, { key: 'ArrowRight' });
    expect(onIndexChange).toHaveBeenLastCalledWith(1);

    fireEvent.keyDown(region, { key: 'End' });
    expect(onIndexChange).toHaveBeenLastCalledWith(2);

    fireEvent.keyDown(region, { key: 'Home' });
    expect(onIndexChange).toHaveBeenLastCalledWith(0);

    // Keys dispatched from a child button must not trigger deck navigation.
    onIndexChange.mockClear();
    fireEvent.keyDown(screen.getByRole('button', { name: 'Next slide' }), {
      key: ' ',
    });
    expect(onIndexChange).not.toHaveBeenCalled();

    rerender(
      <SlidesPresenter
        slides={sampleSlides}
        index={2}
        onIndexChange={onIndexChange}
        renderSlide={simpleRenderer}
        timer={makeTimer()}
        labels={presenterLabels}
        onExit={onExit}
      />
    );
    fireEvent.keyDown(region, { key: 'PageDown' });
    expect(onIndexChange).toHaveBeenLastCalledWith(2);

    fireEvent.keyDown(region, { key: 'Escape' });
    expect(onExit).toHaveBeenCalledTimes(1);
  });

  it('handles out-of-range indexes and empty decks without crashing', () => {
    const { rerender } = render(
      <SlidesPresenter
        slides={sampleSlides}
        index={99}
        onIndexChange={vi.fn()}
        renderSlide={simpleRenderer}
        timer={makeTimer()}
        labels={presenterLabels}
      />
    );
    expect(screen.getByText('3 / 3')).toBeInTheDocument();
    expect(screen.getByText('Share next steps')).toBeInTheDocument();

    rerender(
      <SlidesPresenter
        slides={[]}
        index={0}
        onIndexChange={vi.fn()}
        renderSlide={simpleRenderer}
        timer={makeTimer()}
        labels={presenterLabels}
      />
    );
    expect(
      screen.getByRole('button', { name: 'Previous slide' })
    ).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Next slide' })).toBeDisabled();
  });
});

describe('SlidesWorkspace presenter flow and save lifecycle', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('drives presenter navigation, notes, and timer end-to-end and preserves index on exit', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-29T00:00:00.000Z'));

    render(
      <SlidesWorkspace
        initialSource={
          '# First\n<!-- notes -->\nNote 1\n---\n# Second\n<!-- notes -->\nNote 2'
        }
        renderSlide={simpleRenderer}
        labels={workspaceLabels}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Present' }));
    expect(screen.getByText('1 / 2')).toBeInTheDocument();
    expect(screen.getByText('Note 1')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Start timer' }));
    act(() => {
      vi.advanceTimersByTime(65_000);
    });
    expect(screen.getByText('1:05')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Pause timer' }));
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(screen.getByText('1:05')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Next slide' }));
    expect(screen.getByText('2 / 2')).toBeInTheDocument();
    expect(screen.getByText('Note 2')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Reset timer' }));
    expect(screen.getByText('0:00')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Exit presenter' }));
    expect(screen.getByRole('button', { name: 'Present' })).toBeInTheDocument();
    expect(screen.getByText('Note 2')).toBeInTheDocument();
  });

  it('preserves reordered slides and notes when the saved deck reopens', async () => {
    const opening = '# Opening\n<!-- notes -->\nOpening cue\n';
    const closing = '# Closing\n<!-- notes -->\nClosing cue\n';
    const reordered = closing + '---\n' + opening;
    const save = vi.fn<(source: string) => Promise<void>>().mockResolvedValue();
    const props = { labels: workspaceLabels, renderSlide: simpleRenderer };
    const { unmount } = render(
      <SlidesWorkspace
        {...props}
        initialSource={opening + '---\n' + closing}
        saveAdapter={{ save }}
      />
    );

    fireEvent.change(screen.getByRole('textbox', { name: 'Deck source' }), {
      target: { value: reordered },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.getByText('Saved')).toBeInTheDocument());
    expect(save).toHaveBeenCalledExactlyOnceWith(reordered);
    unmount();

    render(
      <SlidesWorkspace {...props} initialSource={save.mock.calls[0]![0]} />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Present' }));
    expect(screen.getByTestId('slide-presenter-current')).toHaveTextContent(
      '# Closing'
    );
    expect(screen.getByText('Closing cue')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Next slide' }));
    expect(screen.getByTestId('slide-presenter-current')).toHaveTextContent(
      '# Opening'
    );
    expect(screen.getByText('Opening cue')).toBeInTheDocument();
  });

  it('keeps save errors visible across edits until a retry succeeds and stays dirty for mid-save edits', async () => {
    let resolveSecondSave: (() => void) | undefined;
    const save = vi
      .fn<(source: string) => Promise<void>>()
      .mockRejectedValueOnce(new Error('409 revision conflict'))
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            resolveSecondSave = resolve;
          })
      );

    render(
      <SlidesWorkspace
        initialSource="# Initial"
        saveAdapter={{ save }}
        renderSlide={simpleRenderer}
        labels={workspaceLabels}
      />
    );

    const textarea = screen.getByRole('textbox', { name: 'Deck source' });
    const saveButton = screen.getByRole('button', { name: 'Save' });
    expect(saveButton).toBeDisabled();

    fireEvent.change(textarea, { target: { value: '# Stale edit' } });
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
    expect(saveButton).toBeEnabled();

    fireEvent.click(saveButton);
    await waitFor(() => {
      expect(screen.getByText('Save failed')).toBeInTheDocument();
    });

    // Further typing keeps the failed save state visible until retried.
    fireEvent.change(textarea, { target: { value: '# Fresh edit' } });
    expect(screen.getByText('Save failed')).toBeInTheDocument();

    fireEvent.keyDown(textarea, { key: 's', ctrlKey: true });
    await waitFor(() => {
      expect(screen.getByText('Saving...')).toBeInTheDocument();
    });
    expect(save).toHaveBeenLastCalledWith('# Fresh edit');

    // Editing while a save is in flight keeps the deck dirty after the save finishes.
    fireEvent.change(textarea, { target: { value: '# Newer edit' } });
    act(() => resolveSecondSave?.());
    await waitFor(() => {
      expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
    });
  });

  it('strips raw HTML and switches link interactivity by slide surface', () => {
    const slide: SlidesDeckSlide = {
      markdown:
        '# Deck\n\n<script>alert(1)</script>\n\n[Docs](https://example.com) [Bad](javascript:alert(1))',
      speakerNotes: '',
    };

    const { rerender, container } = render(
      <SlidesMarkdownSlide
        slide={slide}
        context={{ index: 0, surface: 'presenter-current' }}
      />
    );
    expect(container.querySelector('script')).toBeNull();
    const safeLink = screen.getByRole('link', { name: 'Docs' });
    expect(safeLink).toHaveAttribute('href', 'https://example.com');
    expect(safeLink).toHaveAttribute('target', '_blank');
    expect(safeLink).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.queryByRole('link', { name: 'Bad' })).toBeNull();

    rerender(
      <SlidesMarkdownSlide
        slide={slide}
        context={{ index: 0, surface: 'thumbnail' }}
      />
    );
    expect(screen.queryByRole('link', { name: 'Docs' })).toBeNull();
    expect(screen.getByText('Docs').tagName).toBe('SPAN');
  });
});
