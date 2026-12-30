import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { getMessages } from '../../l10n';
import { ThemeProvider } from '../../ui';
import type {
  SlidesAccess,
  SlidesEditableDeck,
  SlidesMarkdownSlide,
  SlidesSaveResult,
} from './editTypes';
import { SlidesEditorScreen } from './SlidesEditorScreen';
import { SlidesPresenterOverlay } from './SlidesPresenterOverlay';

function renderWithTheme(ui: React.ReactElement) {
  return render(<ThemeProvider reducedMotion>{ui}</ThemeProvider>);
}

const EDIT_ACCESS: SlidesAccess = {
  canRead: true,
  canEdit: true,
  canManage: false,
};

function makeDeck(
  overrides: Partial<SlidesEditableDeck> = {}
): SlidesEditableDeck {
  return {
    id: 'deck-1',
    kind: 'slides',
    title: 'Q4 Deck',
    revision: 5,
    contentSchema: 'slides',
    contentSchemaVersion: 1,
    hasContent: true,
    content: { markdown: '# Slide 1\n---\n# Slide 2\n---\n# Slide 3' },
    ...overrides,
  };
}

describe('SlidesEditorScreen and SlidesPresenterOverlay fault regressions', () => {
  it('clean reload passing deck: null keeps saved revision so a stale revision cannot overwrite it', async () => {
    const onSave = jest.fn(async (): Promise<SlidesSaveResult> => ({
      status: 'saved',
      revision: 6,
    }));
    const view = (
      status: 'ready' | 'loading',
      deck: SlidesEditableDeck | null
    ) => (
      <ThemeProvider reducedMotion>
        <SlidesEditorScreen
          scopeKey="u1:ws1"
          status={status}
          deck={deck}
          access={EDIT_ACCESS}
          onSave={onSave}
        />
      </ThemeProvider>
    );

    const screen = await render(view('ready', makeDeck()));
    await fireEvent.changeText(
      screen.getByTestId('slides-source-input'),
      '# Saved Rev 6'
    );
    await fireEvent.press(screen.getByTestId('slides-save-button'));
    await act(async () => {});
    expect(onSave).toHaveBeenCalledTimes(1);

    // Clean reload transiently passes deck: null, then stale rev 5 arrives.
    await screen.rerender(view('loading', null));
    await screen.rerender(
      view(
        'ready',
        makeDeck({ revision: 5, content: { markdown: '# Stale Rev 5' } })
      )
    );

    expect(screen.getByTestId('slides-source-input').props.value).toBe(
      '# Saved Rev 6'
    );
  });

  it('non-slides item hides its title under Slides header and omits content-version description', async () => {
    const en = getMessages('en');
    const sheetItem = makeDeck({
      id: 'sheet-99',
      kind: 'sheet',
      title: 'Private Payroll Sheet',
    });

    const screen = await renderWithTheme(
      <SlidesEditorScreen
        scopeKey="u1:ws1"
        status="ready"
        deck={sheetItem}
        access={EDIT_ACCESS}
      />
    );

    expect(screen.getByText(en.officeSlidesTitle)).toBeTruthy();
    expect(screen.queryByText('Private Payroll Sheet')).toBeNull();
    expect(screen.getByTestId('slides-editor-unsupported')).toBeTruthy();
    expect(screen.queryByText(en.officeUnsupportedDescription)).toBeNull();
  });

  it('presenter renders non-selectable text and inert links inside tap-to-advance stage', async () => {
    const onOpenLink = jest.fn();
    const slides: readonly SlidesMarkdownSlide[] = [
      {
        markdown: '# Intro\n\nSee [Handbook](https://docs.example.com/guide)',
        speakerNotes: '',
        startOffset: 0,
      },
      { markdown: '# Slide Two', speakerNotes: '', startOffset: 50 },
    ];

    const screen = await renderWithTheme(
      <SlidesPresenterOverlay
        scopeKey="u1:ws1"
        deckId="deck-1"
        visible
        slides={slides}
        initialIndex={0}
        onExit={jest.fn()}
        onOpenLink={onOpenLink}
      />
    );

    const preview = screen.getByTestId('slides-presenter-slide');
    const textNodes = preview.queryAll((node) => node.type === 'Text');
    expect(textNodes.length).toBeGreaterThan(0);
    for (const node of textNodes) {
      expect(node.props.selectable).not.toBe(true);
    }
    expect(
      screen.queryByTestId('slides-preview-link')?.props.onPress
    ).toBeUndefined();
    expect(onOpenLink).not.toHaveBeenCalled();
  });

  it('presenter keeps current slide position when slides.length changes during presentation', async () => {
    const makeSlides = (count: number): SlidesMarkdownSlide[] =>
      Array.from({ length: count }, (_, idx) => ({
        markdown: `# Slide ${idx + 1}`,
        speakerNotes: '',
        startOffset: idx * 20,
      }));

    const view = (slides: readonly SlidesMarkdownSlide[]) => (
      <ThemeProvider reducedMotion>
        <SlidesPresenterOverlay
          scopeKey="u1:ws1"
          deckId="deck-1"
          visible
          slides={slides}
          initialIndex={0}
          onExit={jest.fn()}
        />
      </ThemeProvider>
    );

    const screen = await render(view(makeSlides(4)));
    await fireEvent.press(screen.getByTestId('slides-presenter-next'));
    await fireEvent.press(screen.getByTestId('slides-presenter-next'));
    expect(screen.getByTestId('slides-presenter-position')).toHaveTextContent(
      'Slide 3 of 4'
    );

    // Background refresh adds a 5th slide -> stays on slide 3 instead of jumping to slide 1.
    await screen.rerender(view(makeSlides(5)));
    expect(screen.getByTestId('slides-presenter-position')).toHaveTextContent(
      'Slide 3 of 5'
    );

    // Background refresh shrinks to 2 slides -> clamps to slide 2.
    await screen.rerender(view(makeSlides(2)));
    expect(screen.getByTestId('slides-presenter-position')).toHaveTextContent(
      'Slide 2 of 2'
    );
  });
});
