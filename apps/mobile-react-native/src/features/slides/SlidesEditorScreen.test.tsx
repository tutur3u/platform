import React from 'react';
import { BackHandler } from 'react-native';
import { act, fireEvent, render, within } from '@testing-library/react-native';
import { getMessages } from '../../l10n';
import { ThemeProvider } from '../../ui';
import { SlidesEditorScreen } from './SlidesEditorScreen';
import type {
  SlidesAccess,
  SlidesEditableDeck,
  SlidesSaveRequest,
  SlidesSaveResult,
} from './editTypes';

function renderWithTheme(ui: React.ReactElement) {
  return render(<ThemeProvider>{ui}</ThemeProvider>);
}

const EDIT_ACCESS: SlidesAccess = {
  canRead: true,
  canEdit: true,
  canManage: false,
};

const READ_ONLY_ACCESS: SlidesAccess = {
  canRead: true,
  canEdit: false,
  canManage: false,
};

const NO_ACCESS: SlidesAccess = {
  canRead: false,
  canEdit: false,
  canManage: false,
};

const RICH_MARKDOWN = [
  '# Slide One  ',
  'Intro line with trailing spaces  ',
  '<!-- notes -->',
  'First slide note',
  '---',
  '## Slide Two',
  '```md',
  '---',
  '<!-- notes -->',
  '```',
  '![Architecture](asset://arch-1)',
  '<custom-block data-id="x">raw</custom-block>',
  '<!-- notes -->',
  'Second slide note',
  '---',
  '# Slide Three',
].join('\r\n');

const RICH_DECK: SlidesEditableDeck = {
  id: 'deck-rich',
  kind: 'slides',
  title: 'Product Review',
  revision: 5,
  contentSchema: 'slides',
  contentSchemaVersion: 1,
  hasContent: true,
  content: {
    markdown: RICH_MARKDOWN,
    theme: { palette: 'sorbet', dark: false },
    layouts: [
      { index: 0, layout: 'title' },
      { index: 1, layout: 'split' },
    ],
    pictures: { 'arch-1': { width: 1200, height: 675 } },
    unknownBlock: { keepVerbatim: true, nested: [1, 'two'] },
  },
};

describe('SlidesEditorScreen', () => {
  it('round-trips editing one slide while preserving every other slide, notes, spaces, CRLF, fences, and unknown content fields', async () => {
    const en = getMessages('en');
    const onSave = jest.fn<Promise<SlidesSaveResult>, [SlidesSaveRequest]>(
      async () => ({ status: 'saved', revision: 6 })
    );

    const screen = await renderWithTheme(
      <SlidesEditorScreen
        scopeKey="u1:ws1"
        status="ready"
        deck={RICH_DECK}
        access={EDIT_ACCESS}
        onSave={onSave}
      />
    );

    expect(screen.getByTestId('slides-count').props.children).toBe('3 slides');
    expect(screen.getByText(en.officeSaved)).toBeTruthy();

    const editedMarkdown = RICH_MARKDOWN.replace(
      '# Slide One  ',
      '# Slide One Edited  '
    );
    await fireEvent.changeText(
      screen.getByTestId('slides-source-input'),
      editedMarkdown
    );

    expect(screen.getByText(en.officeUnsaved)).toBeTruthy();

    await fireEvent.press(screen.getByTestId('slides-save-button'));

    expect(onSave).toHaveBeenCalledTimes(1);
    const sent = onSave.mock.calls[0]![0];
    expect(sent.itemId).toBe('deck-rich');
    expect(Object.keys(sent.body).sort()).toEqual([
      'base_revision',
      'checkpoint',
      'content',
      'content_schema_version',
    ]);
    expect(sent.body).toEqual({
      base_revision: 5,
      checkpoint: true,
      content_schema_version: 1,
      content: {
        markdown: editedMarkdown,
        theme: { palette: 'sorbet', dark: false },
        layouts: [
          { index: 0, layout: 'title' },
          { index: 1, layout: 'split' },
        ],
        pictures: { 'arch-1': { width: 1200, height: 675 } },
        unknownBlock: { keepVerbatim: true, nested: [1, 'two'] },
      },
    });
    expect(screen.getByText(en.officeSaved)).toBeTruthy();
  });

  it('prevents duplicate saves and rapid duplicate Add Slide taps, switches narrow pane to Edit, and allows adding again after editing', async () => {
    let resolveSave: ((result: SlidesSaveResult) => void) | undefined;
    const onSave = jest.fn(
      () =>
        new Promise<SlidesSaveResult>((resolve) => {
          resolveSave = resolve;
        })
    );

    const screen = await renderWithTheme(
      <SlidesEditorScreen
        scopeKey="u1:ws1"
        status="ready"
        deck={{
          ...RICH_DECK,
          id: 'deck-simple',
          content: { markdown: '# Intro' },
        }}
        access={EDIT_ACCESS}
        onSave={onSave}
        addSlideGuardMs={60_000}
      />
    );

    // Switch to Preview tab on compact layout, then double-tap Add Slide
    await fireEvent.press(screen.getByTestId('slides-pane-tabs-preview'));
    expect(screen.getByTestId('slides-preview-pane')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('slides-add-slide'));
    await fireEvent.press(screen.getByTestId('slides-add-slide'));

    // Switched back to Edit pane and added only Slide 2 once
    const input = screen.getByTestId('slides-source-input');
    expect(input.props.value).toBe('# Intro\n\n---\n\n# Slide 2\n');
    expect(screen.getByTestId('slides-count').props.children).toBe('2 slides');

    // Editing resets the double-tap guard so adding Slide 3 works immediately
    await fireEvent.changeText(
      input,
      '# Intro\n\n---\n\n# Slide 2\nBody text\n'
    );
    await fireEvent.press(screen.getByTestId('slides-add-slide'));
    expect(screen.getByTestId('slides-count').props.children).toBe('3 slides');

    // Double-tap Save while request is in flight -> only 1 call
    await fireEvent.press(screen.getByTestId('slides-save-button'));
    await fireEvent.press(screen.getByTestId('slides-save-button'));
    expect(onSave).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveSave?.({ status: 'saved', revision: 6 });
      await Promise.resolve();
    });

    expect(screen.getByTestId('slides-save-status').props.children).toBe(
      getMessages('en').officeSaved
    );
  });

  it('handles 409 conflict without overwriting user edits, keeps draft on reload error, and reloads latest when confirmed', async () => {
    const en = getMessages('en');
    const onSave = jest.fn<Promise<SlidesSaveResult>, [SlidesSaveRequest]>(
      async () => ({ status: 'conflict', currentRevision: 7 })
    );
    const serverLatest: SlidesEditableDeck = {
      ...RICH_DECK,
      revision: 7,
      content: { markdown: '# Server Latest\n---\n# Second' },
    };
    const onReloadLatest = jest
      .fn<Promise<SlidesEditableDeck>, []>()
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce(serverLatest);

    const screen = await renderWithTheme(
      <SlidesEditorScreen
        scopeKey="u1:ws1"
        status="ready"
        deck={RICH_DECK}
        access={EDIT_ACCESS}
        onSave={onSave}
        onReloadLatest={onReloadLatest}
      />
    );

    await fireEvent.changeText(
      screen.getByTestId('slides-source-input'),
      '# Local Draft Kept'
    );
    await fireEvent.press(screen.getByTestId('slides-save-button'));

    const conflictDialog = screen.getByTestId('slides-conflict-dialog');
    expect(screen.getByTestId('slides-source-input').props.value).toBe(
      '# Local Draft Kept'
    );

    // First reload attempt fails -> error stays inside dialog, draft stays intact
    await fireEvent.press(
      within(conflictDialog).getByText(en.officeConflictOpenLatest)
    );
    expect(screen.getByTestId('slides-conflict-error')).toBeTruthy();
    expect(screen.getByTestId('slides-source-input').props.value).toBe(
      '# Local Draft Kept'
    );

    // Cancel keeps draft and leaves conflict banner available
    await fireEvent.press(within(conflictDialog).getByText(en.commonCancel));
    expect(screen.getByTestId('slides-source-input').props.value).toBe(
      '# Local Draft Kept'
    );
    expect(screen.getByTestId('slides-save-error-banner')).toBeTruthy();

    // Reopen conflict dialog via banner action and choose Open latest version
    await fireEvent.press(
      within(screen.getByTestId('slides-save-error-banner')).getByText(
        en.officeConflictOpenLatest
      )
    );
    const reopenedDialog = screen.getByTestId('slides-conflict-dialog');
    await fireEvent.press(
      within(reopenedDialog).getByText(en.officeConflictOpenLatest)
    );

    expect(onReloadLatest).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('slides-source-input').props.value).toBe(
      '# Server Latest\n---\n# Second'
    );
    expect(screen.getByText(en.officeSaved)).toBeTruthy();
  });

  it('keeps everything typed on save failure and prompts before leaving via Back or Android BackHandler', async () => {
    const en = getMessages('en');
    const onBack = jest.fn();
    const onSave = jest.fn<Promise<SlidesSaveResult>, [SlidesSaveRequest]>(
      async () => ({ status: 'error' })
    );

    let backCallback: (() => boolean | null | undefined) | null = null;
    const backSpy = jest
      .spyOn(BackHandler, 'addEventListener')
      .mockImplementation((_event, handler) => {
        backCallback = () =>
          handler({ type: 'hardwareBackPress', timeStamp: 1 }) ?? false;
        return { remove: jest.fn() };
      });

    const screen = await renderWithTheme(
      <SlidesEditorScreen
        scopeKey="u1:ws1"
        status="ready"
        deck={RICH_DECK}
        access={EDIT_ACCESS}
        onSave={onSave}
        onBack={onBack}
      />
    );

    await fireEvent.changeText(
      screen.getByTestId('slides-source-input'),
      '# Unsaved Draft'
    );
    await fireEvent.press(screen.getByTestId('slides-save-button'));

    expect(screen.getByTestId('slides-save-error-banner')).toBeTruthy();
    expect(screen.getByTestId('slides-source-input').props.value).toBe(
      '# Unsaved Draft'
    );

    // Hardware back asks before discarding
    await act(async () => {
      backCallback?.();
    });
    const discardDialog = screen.getByTestId('slides-discard-dialog');
    expect(onBack).not.toHaveBeenCalled();

    // Cancel keeps user on screen with draft intact
    await fireEvent.press(within(discardDialog).getByText(en.commonCancel));
    expect(screen.getByTestId('slides-source-input').props.value).toBe(
      '# Unsaved Draft'
    );

    // Header back -> Discard calls onBack
    await fireEvent.press(screen.getByLabelText(en.navBack));
    const discardAgain = screen.getByTestId('slides-discard-dialog');
    await fireEvent.press(within(discardAgain).getByText(en.officeDiscard));
    expect(onBack).toHaveBeenCalledTimes(1);

    backSpy.mockRestore();
  });

  it('ignores late save answers after switching scopeKey or presentation and resets to empty on switch', async () => {
    let resolveFirstSave: ((result: SlidesSaveResult) => void) | undefined;
    const onSave = jest.fn(
      () =>
        new Promise<SlidesSaveResult>((resolve) => {
          resolveFirstSave = resolve;
        })
    );

    const deckA: SlidesEditableDeck = {
      ...RICH_DECK,
      id: 'deck-a',
      title: 'Deck A',
      content: { markdown: '# Alpha' },
    };
    const deckB: SlidesEditableDeck = {
      ...RICH_DECK,
      id: 'deck-b',
      title: 'Deck B',
      revision: 2,
      content: { markdown: '# Beta' },
    };

    const screen = await renderWithTheme(
      <SlidesEditorScreen
        scopeKey="u1:ws1"
        status="ready"
        deck={deckA}
        access={EDIT_ACCESS}
        onSave={onSave}
      />
    );

    await fireEvent.changeText(
      screen.getByTestId('slides-source-input'),
      '# Alpha Edited'
    );
    await fireEvent.press(screen.getByTestId('slides-save-button'));
    expect(onSave).toHaveBeenCalledTimes(1);

    // Switch to another workspace and deck before Deck A save settles
    await screen.rerender(
      <ThemeProvider>
        <SlidesEditorScreen
          scopeKey="u2:ws2"
          status="ready"
          deck={deckB}
          access={EDIT_ACCESS}
          onSave={onSave}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('slides-source-input').props.value).toBe(
      '# Beta'
    );

    // Late conflict for Deck A must change nothing on Deck B
    await act(async () => {
      resolveFirstSave?.({ status: 'conflict' });
      await Promise.resolve();
    });

    expect(screen.queryByTestId('slides-conflict-dialog')).toBeNull();
    expect(screen.queryByTestId('slides-save-error-banner')).toBeNull();
    expect(screen.getByTestId('slides-source-input').props.value).toBe(
      '# Beta'
    );

    // Switching to null deck starts empty
    await screen.rerender(
      <ThemeProvider>
        <SlidesEditorScreen
          scopeKey="u3:ws3"
          status="empty"
          deck={null}
          access={EDIT_ACCESS}
          onSave={onSave}
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('slides-source-input')).toBeNull();
    expect(
      screen.getByText(getMessages('en').slidesSlidesEmptyTitle)
    ).toBeTruthy();
  });

  it('preserves typed edits when fresh data arrives for the same deck', async () => {
    const screen = await renderWithTheme(
      <SlidesEditorScreen
        scopeKey="u1:ws1"
        status="ready"
        deck={{ ...RICH_DECK, content: { markdown: '# Original' } }}
        access={EDIT_ACCESS}
        onSave={jest.fn()}
      />
    );

    await fireEvent.changeText(
      screen.getByTestId('slides-source-input'),
      '# Actively Typing'
    );

    await screen.rerender(
      <ThemeProvider>
        <SlidesEditorScreen
          scopeKey="u1:ws1"
          status="ready"
          deck={{
            ...RICH_DECK,
            title: 'Updated Title From Server',
            revision: 6,
            content: { markdown: '# Background Refresh' },
          }}
          access={EDIT_ACCESS}
          onSave={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('slides-source-input').props.value).toBe(
      '# Actively Typing'
    );
    expect(screen.getByText('Updated Title From Server')).toBeTruthy();
  });

  it('keeps typed text while a reload passes no presentation, asks before leaving, and shows it to no other account', async () => {
    const en = getMessages('en');
    const onBack = jest.fn();
    const view = (
      status: 'ready' | 'loading',
      deck: SlidesEditableDeck | null,
      scopeKey = 'u1:ws1'
    ) => (
      <ThemeProvider>
        <SlidesEditorScreen
          scopeKey={scopeKey}
          status={status}
          deck={deck}
          access={EDIT_ACCESS}
          onSave={jest.fn()}
          onBack={onBack}
        />
      </ThemeProvider>
    );
    const screen = await render(view('ready', RICH_DECK));
    await fireEvent.changeText(
      screen.getByTestId('slides-source-input'),
      '# Not saved yet'
    );

    await screen.rerender(view('loading', null));
    await fireEvent.press(screen.getByLabelText(en.navBack));
    expect(onBack).not.toHaveBeenCalled();
    await fireEvent.press(
      within(screen.getByTestId('slides-discard-dialog')).getByText(
        en.commonCancel
      )
    );
    await screen.rerender(view('ready', { ...RICH_DECK }));
    expect(screen.getByTestId('slides-source-input').props.value).toBe(
      '# Not saved yet'
    );

    // Another account or workspace never sees it.
    await screen.rerender(view('loading', null, 'u2:ws1'));
    await screen.rerender(view('ready', RICH_DECK, 'u2:ws1'));
    expect(screen.getByTestId('slides-source-input').props.value).toBe(
      RICH_MARKDOWN
    );
  });

  it('opens unreadable or read-only presentations safely and reacts to permission changes on every render', async () => {
    const en = getMessages('en');
    const onSave = jest.fn();

    // 1. Unreadable content (schema v2) -> unsupported, never saved
    const screen = await renderWithTheme(
      <SlidesEditorScreen
        scopeKey="u1:ws1"
        status="ready"
        deck={{ ...RICH_DECK, contentSchemaVersion: 2 }}
        access={EDIT_ACCESS}
        onSave={onSave}
      />
    );
    expect(screen.getByTestId('slides-editor-unsupported')).toBeTruthy();
    expect(screen.queryByTestId('slides-save-button')).toBeNull();
    expect(screen.queryByTestId('slides-add-slide')).toBeNull();
    expect(screen.queryByTestId('slides-present-button')).toBeNull();

    // 2. Revision 0 -> read-only, Present available, Save & Add hidden
    await screen.rerender(
      <ThemeProvider>
        <SlidesEditorScreen
          scopeKey="u1:ws1"
          status="ready"
          deck={{ ...RICH_DECK, revision: 0 }}
          access={EDIT_ACCESS}
          onSave={onSave}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('slides-readonly-badge')).toBeTruthy();
    expect(screen.queryByTestId('slides-save-button')).toBeNull();
    expect(screen.queryByTestId('slides-add-slide')).toBeNull();
    expect(screen.getByTestId('slides-present-button')).toBeTruthy();
    expect(screen.getByTestId('slides-source-input').props.editable).toBe(
      false
    );

    // 3. Editable deck whose canEdit permission is revoked on re-render
    await screen.rerender(
      <ThemeProvider>
        <SlidesEditorScreen
          scopeKey="u1:ws1"
          status="ready"
          deck={RICH_DECK}
          access={READ_ONLY_ACCESS}
          onSave={onSave}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('slides-readonly-badge')).toBeTruthy();
    expect(screen.queryByTestId('slides-save-button')).toBeNull();
    expect(screen.queryByTestId('slides-add-slide')).toBeNull();
    expect(screen.queryByTestId('slides-rename-button')).toBeNull();

    // 4. no-permission hides deck title, actions, and cached content
    await screen.rerender(
      <ThemeProvider>
        <SlidesEditorScreen
          scopeKey="u1:ws1"
          status="ready"
          offline
          deck={RICH_DECK}
          access={NO_ACCESS}
          onSave={onSave}
        />
      </ThemeProvider>
    );
    expect(screen.getByText(en.officeSlidesTitle)).toBeTruthy();
    expect(screen.queryByText('Product Review')).toBeNull();
    expect(screen.queryByTestId('slides-source-input')).toBeNull();
    expect(screen.queryByTestId('slides-present-button')).toBeNull();
    expect(screen.getByText(en.screenNoPermissionTitle)).toBeTruthy();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('covers error with retry, offline, inline rename, presenter tap split, empty presenter, and Vietnamese copy', async () => {
    const vi = getMessages('vi');
    const onRetry = jest.fn();
    const onRenameTitle = jest.fn(async () => ({ title: 'Bản mới' }));

    // Error state with retry in Vietnamese
    const screen = await renderWithTheme(
      <SlidesEditorScreen
        scopeKey="u1:ws1"
        status="error"
        locale="vi"
        deck={null}
        access={EDIT_ACCESS}
        onRetry={onRetry}
      />
    );
    expect(screen.getByText(vi.officeLoadErrorTitle)).toBeTruthy();
    await fireEvent.press(screen.getByText(vi.commonRetry));
    expect(onRetry).toHaveBeenCalledTimes(1);

    // Offline with cached deck
    await screen.rerender(
      <ThemeProvider>
        <SlidesEditorScreen
          scopeKey="u1:ws1"
          status="ready"
          offline
          locale="vi"
          deck={RICH_DECK}
          access={EDIT_ACCESS}
          onRenameTitle={onRenameTitle}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('screen-offline-banner')).toBeTruthy();
    expect(screen.getByText('3 trang chiếu')).toBeTruthy();

    // Inline rename validates blank title and sends strict { title } payload
    await fireEvent.press(screen.getByTestId('slides-rename-button'));
    const renameDialog = screen.getByTestId('slides-rename-dialog');
    await fireEvent.changeText(
      screen.getByTestId('slides-rename-input'),
      '   '
    );
    await fireEvent.press(
      within(renameDialog).getByRole('button', { name: vi.officeRename })
    );
    expect(screen.getByText(vi.commonRequired)).toBeTruthy();
    expect(onRenameTitle).not.toHaveBeenCalled();

    await fireEvent.changeText(
      screen.getByTestId('slides-rename-input'),
      '  Bản mới  '
    );
    await fireEvent.press(
      within(renameDialog).getByRole('button', { name: vi.officeRename })
    );
    expect(onRenameTitle).toHaveBeenCalledWith({
      itemId: 'deck-rich',
      body: { title: 'Bản mới' },
    });

    // Presenter opens, uses 2/3-right and 1/3-left tap split, and syncs index on exit
    await fireEvent.press(screen.getByTestId('slides-present-button'));
    expect(screen.getByTestId('slides-presenter-overlay')).toBeTruthy();
    const stage = screen.getByTestId('slides-presenter-stage');
    await fireEvent(stage, 'layout', {
      nativeEvent: { layout: { width: 300 } },
    });
    // Tap right two-thirds (x = 180 >= 100) -> slide 2
    await fireEvent.press(stage, { nativeEvent: { locationX: 180 } });
    expect(screen.getByTestId('slides-presenter-position').props.children).toBe(
      'Trang chiếu 2/3'
    );
    // Tap left third (x = 50 < 100) -> back to slide 1
    await fireEvent.press(stage, { nativeEvent: { locationX: 50 } });
    expect(screen.getByTestId('slides-presenter-position').props.children).toBe(
      'Trang chiếu 1/3'
    );
    // Tap Next button -> slide 2, exit syncs strip selection to index 1
    await fireEvent.press(screen.getByTestId('slides-presenter-next'));
    await fireEvent.press(screen.getByTestId('slides-presenter-exit'));
    expect(
      screen.getByTestId('slides-strip-item-1').props.accessibilityState
        ?.selected
    ).toBe(true);

    // Empty deck (content: null) opens presenter empty state
    await screen.rerender(
      <ThemeProvider>
        <SlidesEditorScreen
          scopeKey="u1:ws1"
          status="ready"
          locale="vi"
          deck={{ ...RICH_DECK, id: 'deck-empty', content: null }}
          access={EDIT_ACCESS}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('0 trang chiếu')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('slides-present-button'));
    expect(screen.getByTestId('slides-presenter-empty')).toBeTruthy();
    expect(screen.getByText(vi.slidesPresentEmptyTitle)).toBeTruthy();
  });
});
