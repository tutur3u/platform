import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { PictureHosts, ThemeProvider } from '../../ui';
import { DocumentColorSwatchSheet } from './DocumentColorSwatchSheet';
import { DocumentFormatToolbar } from './DocumentFormatToolbar';
import { DocumentLinkDialog } from './DocumentLinkDialog';
import { DocumentMentionSheet } from './DocumentMentionSheet';
import type {
  DocumentMentionOption,
  DocumentToolbarSelectionState,
} from './editTypes';

const baseSelection: DocumentToolbarSelectionState = {
  canUndo: false,
  canRedo: false,
  headingLevel: null,
  bold: false,
  italic: false,
  underline: false,
  strike: false,
  code: false,
  subscript: false,
  superscript: false,
  highlight: false,
  textColor: false,
  listKind: null,
  blockquote: false,
  codeBlock: false,
  align: null,
  link: false,
};

describe('DocumentFormatToolbar', () => {
  test('shows only Flutter actions, hides camera unless available, and enforces list-only indent and undo/redo states', async () => {
    const onFormatAction = jest.fn();
    const onColor = jest.fn();
    const onLink = jest.fn();
    const onInsert = jest.fn();

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <DocumentFormatToolbar
          selection={baseSelection}
          cameraAvailable={false}
          onFormatAction={onFormatAction}
          onColor={onColor}
          onLink={onLink}
          onInsert={onInsert}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('document-format-bold')).toBeOnTheScreen();
    expect(screen.getByTestId('document-format-heading3')).toBeOnTheScreen();
    expect(screen.getByTestId('document-insert-table')).toBeOnTheScreen();
    expect(screen.getByTestId('document-insert-mention')).toBeOnTheScreen();
    expect(screen.queryByTestId('document-insert-camera')).toBeNull();

    // Disabled actions do not fire.
    await fireEvent.press(screen.getByTestId('document-format-undo'));
    await fireEvent.press(screen.getByTestId('document-format-indent'));
    expect(onFormatAction).not.toHaveBeenCalled();

    // Enabled actions route cleanly.
    await fireEvent.press(screen.getByTestId('document-format-bold'));
    await fireEvent.press(screen.getByTestId('document-format-highlight'));
    await fireEvent.press(screen.getByTestId('document-format-textColor'));
    await fireEvent.press(screen.getByTestId('document-format-link'));
    await fireEvent.press(screen.getByTestId('document-insert-table'));

    expect(onFormatAction).toHaveBeenCalledWith('bold');
    expect(onColor).toHaveBeenCalledWith('highlight');
    expect(onColor).toHaveBeenCalledWith('text');
    expect(onLink).toHaveBeenCalledTimes(1);
    expect(onInsert).toHaveBeenCalledWith('table');

    // Inside a list with camera available: indent and camera work.
    await rerender(
      <ThemeProvider reducedMotion>
        <DocumentFormatToolbar
          selection={{ ...baseSelection, listKind: 'bullet', canUndo: true }}
          cameraAvailable
          onFormatAction={onFormatAction}
          onColor={onColor}
          onLink={onLink}
          onInsert={onInsert}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('document-insert-camera')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('document-format-indent'));
    await fireEvent.press(screen.getByTestId('document-format-undo'));
    expect(onFormatAction).toHaveBeenCalledWith('indent');
    expect(onFormatAction).toHaveBeenCalledWith('undo');
  });

  test('disables every control when readOnly is true', async () => {
    const onFormatAction = jest.fn();
    const onColor = jest.fn();
    const onLink = jest.fn();

    await render(
      <ThemeProvider reducedMotion>
        <DocumentFormatToolbar
          selection={{ ...baseSelection, canUndo: true, listKind: 'bullet' }}
          readOnly
          onFormatAction={onFormatAction}
          onColor={onColor}
          onLink={onLink}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('document-format-bold'));
    await fireEvent.press(screen.getByTestId('document-format-link'));
    await fireEvent.press(screen.getByTestId('document-format-highlight'));

    expect(onFormatAction).not.toHaveBeenCalled();
    expect(onColor).not.toHaveBeenCalled();
    expect(onLink).not.toHaveBeenCalled();
  });
});

describe('DocumentLinkDialog', () => {
  test('shows host for https/http links, auto-prefixes https://, clears on empty, and refuses unsafe schemes', async () => {
    const onSave = jest.fn();
    const onCancel = jest.fn();

    await render(
      <ThemeProvider reducedMotion>
        <DocumentLinkDialog
          scopeKey="acc-1:ws-1"
          documentId="doc-1"
          visible
          initialUrl=""
          onSave={onSave}
          onCancel={onCancel}
        />
      </ThemeProvider>
    );

    await fireEvent.changeText(
      screen.getByTestId('document-link-input'),
      'javascript:alert(1)'
    );
    await fireEvent.press(screen.getByText('Save'));
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.queryByTestId('document-link-host')).toBeNull();
    expect(
      screen.getByText('Link not allowed: javascript:alert(1)')
    ).toBeOnTheScreen();

    await fireEvent.changeText(
      screen.getByTestId('document-link-input'),
      'tuturuuu.com/docs'
    );
    expect(screen.getByTestId('document-link-host')).toHaveTextContent(
      'Host: tuturuuu.com'
    );
    await fireEvent.press(screen.getByText('Save'));
    expect(onSave).toHaveBeenCalledWith('https://tuturuuu.com/docs');

    await fireEvent.changeText(screen.getByTestId('document-link-input'), '');
    await fireEvent.press(screen.getByText('Save'));
    expect(onSave).toHaveBeenCalledWith(null);
  });

  test('drops draft and closes when scopeKey or documentId changes', async () => {
    const onCancel = jest.fn();

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <DocumentLinkDialog
          scopeKey="acc-1:ws-1"
          documentId="doc-1"
          visible
          initialUrl="https://tuturuuu.com"
          onSave={jest.fn()}
          onCancel={onCancel}
        />
      </ThemeProvider>
    );

    await rerender(
      <ThemeProvider reducedMotion>
        <DocumentLinkDialog
          scopeKey="acc-2:ws-2"
          documentId="doc-1"
          visible
          initialUrl=""
          onSave={jest.fn()}
          onCancel={onCancel}
        />
      </ThemeProvider>
    );

    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('document-link-input').props.value).toBe('');
  });
});

describe('DocumentColorSwatchSheet', () => {
  test('offers None and all 8 app Sorbet hues and closes on scopeKey change', async () => {
    const onSelect = jest.fn();
    const onClose = jest.fn();

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <DocumentColorSwatchSheet
          scopeKey="acc-1:ws-1"
          documentId="doc-1"
          visible
          channel="highlight"
          onSelect={onSelect}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    for (const hue of [
      'yellow',
      'orange',
      'red',
      'pink',
      'purple',
      'blue',
      'green',
      'gray',
    ]) {
      expect(screen.getByTestId(`document-swatch-${hue}`)).toBeOnTheScreen();
    }

    await fireEvent.press(screen.getByTestId('document-swatch-blue'));
    await fireEvent.press(screen.getByTestId('document-swatch-none'));
    expect(onSelect).toHaveBeenNthCalledWith(1, 'blue');
    expect(onSelect).toHaveBeenNthCalledWith(2, null);

    await rerender(
      <ThemeProvider reducedMotion>
        <DocumentColorSwatchSheet
          scopeKey="acc-1:ws-2"
          documentId="doc-1"
          visible
          channel="highlight"
          onSelect={onSelect}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('DocumentMentionSheet', () => {
  const hostOptions: readonly DocumentMentionOption[] = [
    { id: 'u-1', label: 'Linh', type: 'user' },
    { id: 'p-1', label: 'Mobile Rewrite', type: 'project', subtitle: 'active' },
  ];

  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  test('renders only host-provided entities and ignores an answer from an older search', async () => {
    let resolveFirst:
      | ((items: readonly DocumentMentionOption[]) => void)
      | null = null;
    let resolveSecond:
      | ((items: readonly DocumentMentionOption[]) => void)
      | null = null;

    const onSearchTasks = jest.fn((query: string) => {
      if (query === 'ap') {
        return new Promise<readonly DocumentMentionOption[]>((resolve) => {
          resolveFirst = resolve;
        });
      }
      return new Promise<readonly DocumentMentionOption[]>((resolve) => {
        resolveSecond = resolve;
      });
    });

    await render(
      <ThemeProvider reducedMotion>
        <DocumentMentionSheet
          scopeKey="acc-1:ws-1"
          documentId="doc-1"
          visible
          options={hostOptions}
          onSearchTasks={onSearchTasks}
          onSelect={jest.fn()}
          onClose={jest.fn()}
          now={new Date(2026, 11, 26)}
        />
      </ThemeProvider>
    );

    expect(
      screen.getByTestId('document-mention-item-user-u-1')
    ).toBeOnTheScreen();
    expect(
      screen.getByTestId('document-mention-item-project-p-1')
    ).toBeOnTheScreen();

    // 1 character does not query server.
    await fireEvent.changeText(
      screen.getByTestId('document-mention-search'),
      'a'
    );
    await act(() => {
      jest.advanceTimersByTime(350);
    });
    expect(onSearchTasks).not.toHaveBeenCalled();

    // First search ("ap").
    await fireEvent.changeText(
      screen.getByTestId('document-mention-search'),
      'ap'
    );
    await act(() => {
      jest.advanceTimersByTime(300);
    });
    expect(onSearchTasks).toHaveBeenCalledWith('ap');

    // Second newer search ("api").
    await fireEvent.changeText(
      screen.getByTestId('document-mention-search'),
      'api'
    );
    await act(() => {
      jest.advanceTimersByTime(300);
    });
    expect(onSearchTasks).toHaveBeenCalledWith('api');

    // Newer search resolves first, then older search resolves late.
    await act(async () => {
      resolveSecond?.([
        { id: 't-new', label: 'API contract', displayNumber: 8, type: 'task' },
      ]);
      await Promise.resolve();
    });
    expect(
      screen.getByTestId('document-mention-item-task-t-new')
    ).toBeOnTheScreen();

    await act(async () => {
      resolveFirst?.([
        {
          id: 't-stale',
          label: 'API stale match',
          displayNumber: 1,
          type: 'task',
        },
      ]);
      await Promise.resolve();
    });
    expect(
      screen.queryByTestId('document-mention-item-task-t-stale')
    ).toBeNull();
    expect(
      screen.getByTestId('document-mention-item-task-t-new')
    ).toBeOnTheScreen();
  });

  test('ignores a late search response and closes when scopeKey changes', async () => {
    let resolveSearch:
      | ((items: readonly DocumentMentionOption[]) => void)
      | null = null;
    const onSearchTasks = jest.fn(
      () =>
        new Promise<readonly DocumentMentionOption[]>((resolve) => {
          resolveSearch = resolve;
        })
    );
    const onClose = jest.fn();

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <DocumentMentionSheet
          scopeKey="acc-1:ws-1"
          documentId="doc-1"
          visible
          options={hostOptions}
          onSearchTasks={onSearchTasks}
          onSelect={jest.fn()}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    await fireEvent.changeText(
      screen.getByTestId('document-mention-search'),
      'launch'
    );
    await act(() => {
      jest.advanceTimersByTime(300);
    });

    await rerender(
      <ThemeProvider reducedMotion>
        <DocumentMentionSheet
          scopeKey="acc-2:ws-2"
          documentId="doc-2"
          visible
          options={[]}
          onSearchTasks={onSearchTasks}
          onSelect={jest.fn()}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    expect(onClose).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveSearch?.([
        { id: 't-other-ws', label: 'Launch secret', type: 'task' },
      ]);
      await Promise.resolve();
    });

    expect(
      screen.queryByTestId('document-mention-item-task-t-other-ws')
    ).toBeNull();
  });

  test('loads person pictures only from checked https addresses and shows initials otherwise', async () => {
    const people: readonly DocumentMentionOption[] = [
      {
        id: 'u-https',
        label: 'An Nguyen',
        type: 'user',
        avatarUrl: 'https://cdn.tuturuuu.com/avatars/an.png',
      },
      {
        id: 'u-http',
        label: 'Binh Tran',
        type: 'user',
        avatarUrl: 'http://cdn.tuturuuu.com/avatars/binh.png',
      },
      {
        id: 'u-bad',
        label: 'Chi Le',
        type: 'user',
        avatarUrl: 'javascript:alert(1)',
      },
      {
        id: 'u-none',
        label: 'Dung Pham',
        type: 'user',
        avatarUrl: null,
      },
    ];

    await render(
      <PictureHosts value={['cdn.tuturuuu.com']}>
        <ThemeProvider reducedMotion>
          <DocumentMentionSheet
            scopeKey="acc-1:ws-1"
            documentId="doc-1"
            visible
            options={people}
            onSelect={jest.fn()}
            onClose={jest.fn()}
          />
        </ThemeProvider>
      </PictureHosts>
    );

    expect(
      screen.getByTestId('document-mention-avatar-user-u-https-image').props
        .source
    ).toEqual({ uri: 'https://cdn.tuturuuu.com/avatars/an.png' });

    expect(
      screen.queryByTestId('document-mention-avatar-user-u-http-image')
    ).toBeNull();
    expect(screen.getByText('BT')).toBeOnTheScreen();

    expect(
      screen.queryByTestId('document-mention-avatar-user-u-bad-image')
    ).toBeNull();
    expect(screen.getByText('CL')).toBeOnTheScreen();

    expect(
      screen.queryByTestId('document-mention-avatar-user-u-none-image')
    ).toBeNull();
    expect(screen.getByText('DP')).toBeOnTheScreen();
  });
});
