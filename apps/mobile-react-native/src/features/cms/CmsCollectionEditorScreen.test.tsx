import React from 'react';
import { BackHandler } from 'react-native';
import { act, fireEvent, render, within } from '@testing-library/react-native';
import { getMessages } from '../../l10n';
import { ThemeProvider } from '../../ui';
import { CmsCollectionEditorScreen } from './CmsCollectionEditorScreen';
import type { CmsCollectionRecord } from './types';

function renderWithTheme(ui: React.ReactElement) {
  return render(<ThemeProvider>{ui}</ThemeProvider>);
}

const COLLECTION: CmsCollectionRecord = {
  id: 'col-1',
  title: 'Guides',
  slug: 'guides',
  collectionType: 'articles',
  description: 'Help docs',
  enabled: true,
  entryCount: 4,
  config: { allowComments: false, schemaRevision: 2 },
  extraFields: { webhookTarget: 'prod' },
};

const COLLECTION_UNLOADED_CONFIG: CmsCollectionRecord = {
  id: 'col-2',
  title: 'News',
  slug: 'news',
  collectionType: 'posts',
  description: 'Announcements',
  enabled: true,
  entryCount: 1,
};

describe('CmsCollectionEditorScreen', () => {
  it('preserves and names hidden config and extraFields on save and confirms delete with name', async () => {
    const en = getMessages('en');
    const onSave = jest.fn();
    const onDelete = jest.fn();
    const screen = await renderWithTheme(
      <CmsCollectionEditorScreen
        scopeKey="u1:ws1"
        status="ready"
        collection={COLLECTION}
        onSave={onSave}
        onDelete={onDelete}
      />
    );

    expect(screen.getByTestId('cms-col-preserved-fields')).toBeTruthy();

    await fireEvent.changeText(
      screen.getByTestId('cms-col-title'),
      'Product Guides'
    );
    await fireEvent.press(screen.getByTestId('cms-col-save'));

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'col-1',
        title: 'Product Guides',
        config: { allowComments: false, schemaRevision: 2 },
        extraFields: { webhookTarget: 'prod' },
      })
    );

    await fireEvent.press(screen.getByTestId('cms-col-delete'));
    const deleteDialog = screen.getByTestId('cms-col-delete-dialog');
    expect(
      within(deleteDialog).getByTestId('cms-col-delete-name')
    ).toBeTruthy();
    expect(within(deleteDialog).getByText('Guides')).toBeTruthy();

    await fireEvent.press(within(deleteDialog).getByText(en.commonDelete));
    expect(onDelete).toHaveBeenCalledWith('col-1');
  });

  it('does not coerce unloaded config to an empty object on save', async () => {
    const onSave = jest.fn();
    const screen = await renderWithTheme(
      <CmsCollectionEditorScreen
        scopeKey="u1:ws1"
        status="ready"
        collection={COLLECTION_UNLOADED_CONFIG}
        onSave={onSave}
      />
    );

    expect(screen.queryByTestId('cms-col-preserved-fields')).toBeNull();

    await fireEvent.changeText(screen.getByTestId('cms-col-title'), 'Newsroom');
    await fireEvent.press(screen.getByTestId('cms-col-save'));

    expect(onSave).toHaveBeenCalledTimes(1);
    const payload = onSave.mock.calls[0][0];
    expect('config' in payload).toBe(false);
    expect(payload.config).toBeUndefined();
  });

  it('resets slugEdited, errors, and dialogs when switching records in the same scopeKey and respects manual slug edits', async () => {
    const screen = await renderWithTheme(
      <CmsCollectionEditorScreen
        scopeKey="u1:ws1"
        status="ready"
        collection={COLLECTION}
        onSave={jest.fn()}
        onDelete={jest.fn()}
      />
    );

    await fireEvent.changeText(screen.getByTestId('cms-col-title'), '');
    await fireEvent.press(screen.getByTestId('cms-col-save'));
    expect(screen.getByTestId('cms-col-validation-error')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('cms-col-delete'));
    expect(screen.getByTestId('cms-col-delete-dialog')).toBeTruthy();

    // Switch from editing an item to creating a new one within the SAME scopeKey
    await screen.rerender(
      <ThemeProvider>
        <CmsCollectionEditorScreen
          scopeKey="u1:ws1"
          status="ready"
          collection={null}
          onSave={jest.fn()}
          onDelete={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.queryByTestId('cms-col-validation-error')).toBeNull();
    expect(screen.queryByTestId('cms-col-delete-dialog')).toBeNull();

    // Auto-slugify works again on create
    await fireEvent.changeText(
      screen.getByTestId('cms-col-title'),
      'Help Center'
    );
    expect(screen.getByTestId('cms-col-slug').props.value).toBe('help-center');

    // Manual slug edit stops further auto-slugifying
    await fireEvent.changeText(screen.getByTestId('cms-col-slug'), 'custom-kb');
    await fireEvent.changeText(
      screen.getByTestId('cms-col-title'),
      'Knowledge Base'
    );
    expect(screen.getByTestId('cms-col-slug').props.value).toBe('custom-kb');
  });

  it('shows delete errors inside the open delete dialog and blocks back while saving', async () => {
    const en = getMessages('en');
    let resolveSave!: () => void;
    const onSave = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveSave = resolve;
        })
    );
    const onDelete = jest.fn(() => Promise.reject(new Error('Delete blocked')));
    const onBack = jest.fn();

    const screen = await renderWithTheme(
      <CmsCollectionEditorScreen
        scopeKey="u1:ws1"
        status="ready"
        collection={COLLECTION}
        onSave={onSave}
        onDelete={onDelete}
        onBack={onBack}
      />
    );

    // Trigger delete error inside open dialog
    await fireEvent.press(screen.getByTestId('cms-col-delete'));
    const deleteDialog = screen.getByTestId('cms-col-delete-dialog');
    await fireEvent.press(within(deleteDialog).getByText(en.commonDelete));

    expect(
      within(screen.getByTestId('cms-col-delete-dialog')).getByTestId(
        'cms-col-delete-error'
      )
    ).toBeTruthy();
    expect(
      within(screen.getByTestId('cms-col-delete-dialog')).getByText(
        'Delete blocked'
      )
    ).toBeTruthy();

    await fireEvent.press(
      within(screen.getByTestId('cms-col-delete-dialog')).getByText(
        en.commonCancel
      )
    );

    // Double press save sends once and blocks back while in flight
    await fireEvent.changeText(screen.getByTestId('cms-col-title'), 'Updated');
    await fireEvent.press(screen.getByTestId('cms-col-save'));
    await fireEvent.press(screen.getByTestId('cms-col-save'));
    expect(onSave).toHaveBeenCalledTimes(1);

    await fireEvent.press(screen.getByLabelText(en.navBack));
    expect(onBack).not.toHaveBeenCalled();
    expect(screen.queryByTestId('cms-col-discard-dialog')).toBeNull();

    await act(async () => {
      resolveSave();
    });
  });

  it('prompts discard on dirty back and Android hardware back, and keeps touched fields on refresh', async () => {
    const en = getMessages('en');
    const onBack = jest.fn();
    let backCallback: (() => boolean | null | undefined) | null = null;
    const addListenerSpy = jest
      .spyOn(BackHandler, 'addEventListener')
      .mockImplementation((_event, handler) => {
        backCallback = () =>
          handler({ type: 'hardwareBackPress', timeStamp: 1 }) ?? false;
        return { remove: jest.fn() };
      });

    const screen = await renderWithTheme(
      <CmsCollectionEditorScreen
        scopeKey="u1:ws1"
        status="ready"
        collection={COLLECTION}
        onSave={jest.fn()}
        onBack={onBack}
      />
    );

    await fireEvent.changeText(
      screen.getByTestId('cms-col-title'),
      'Unsaved Title'
    );

    // Fresh data updates untouched description while keeping typed title
    await screen.rerender(
      <ThemeProvider>
        <CmsCollectionEditorScreen
          scopeKey="u1:ws1"
          status="ready"
          collection={{
            ...COLLECTION,
            title: 'Server Title',
            description: 'Fresh server description',
          }}
          onSave={jest.fn()}
          onBack={onBack}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('cms-col-title').props.value).toBe(
      'Unsaved Title'
    );
    expect(screen.getByTestId('cms-col-description').props.value).toBe(
      'Fresh server description'
    );

    // Hardware back prompts discard
    expect(backCallback).not.toBeNull();
    await act(async () => {
      backCallback?.();
    });
    const discardDialog = await screen.findByTestId('cms-col-discard-dialog');
    await fireEvent.press(within(discardDialog).getByText(en.officeDiscard));
    expect(onBack).toHaveBeenCalledTimes(1);

    addListenerSpy.mockRestore();
  });

  it('clears typed draft and open delete dialog on scopeKey change and hides record chrome on no-permission', async () => {
    const en = getMessages('en');
    const screen = await renderWithTheme(
      <CmsCollectionEditorScreen
        scopeKey="u1:ws1"
        status="ready"
        collection={COLLECTION}
        onSave={jest.fn()}
        onDelete={jest.fn()}
      />
    );

    await fireEvent.changeText(screen.getByTestId('cms-col-title'), 'Dirty');
    await fireEvent.press(screen.getByTestId('cms-col-delete'));
    expect(screen.getByTestId('cms-col-delete-dialog')).toBeTruthy();

    await screen.rerender(
      <ThemeProvider>
        <CmsCollectionEditorScreen
          scopeKey="u2:ws2"
          status="ready"
          collection={null}
          onSave={jest.fn()}
          onDelete={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('cms-col-title').props.value).toBe('');
    expect(screen.queryByTestId('cms-col-delete-dialog')).toBeNull();

    await screen.rerender(
      <ThemeProvider>
        <CmsCollectionEditorScreen
          scopeKey="u2:ws2"
          status="no-permission"
          offline
          collection={COLLECTION}
          onSave={jest.fn()}
          onDelete={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText(en.cmsTitleApp)).toBeTruthy();
    expect(screen.queryByText(en.cmsEditCollection)).toBeNull();
    expect(screen.queryByTestId('cms-col-title')).toBeNull();
  });
});
