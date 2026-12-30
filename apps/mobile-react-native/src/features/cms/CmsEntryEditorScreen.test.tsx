import React from 'react';
import { BackHandler } from 'react-native';
import { act, fireEvent, render, within } from '@testing-library/react-native';
import { getMessages } from '../../l10n';
import { ThemeProvider } from '../../ui';
import { CmsEntryEditorScreen } from './CmsEntryEditorScreen';
import type { CmsCollectionRecord, CmsEntryRecord } from './types';

function renderWithTheme(ui: React.ReactElement) {
  return render(<ThemeProvider>{ui}</ThemeProvider>);
}

const COLLECTIONS: readonly CmsCollectionRecord[] = [
  {
    id: 'col-1',
    title: 'Guides',
    slug: 'guides',
    collectionType: 'articles',
    enabled: true,
    entryCount: 2,
  },
  {
    id: 'col-2',
    title: 'Changelog',
    slug: 'changelog',
    collectionType: 'releases',
    enabled: true,
    entryCount: 5,
  },
];

const ENTRY: CmsEntryRecord = {
  id: 'ent-1',
  collectionId: 'col-1',
  title: 'Welcome',
  slug: 'welcome',
  subtitle: 'Intro',
  status: 'draft',
  scheduledFor: '2026-12-30T10:00:00Z',
  metadata: { seoTitle: 'Welcome SEO' },
  profileData: { authorBadge: 'core' },
  extraFields: { localeTag: 'en-US' },
};

const ENTRY_UNLOADED_BLOBS: CmsEntryRecord = {
  id: 'ent-2',
  collectionId: 'col-1',
  title: 'Minimal Entry',
  slug: 'minimal-entry',
  status: 'draft',
};

describe('CmsEntryEditorScreen', () => {
  it('preserves and names hidden metadata, profileData, schedule, and extraFields on save and locks collection on edit', async () => {
    const onSave = jest.fn();
    const screen = await renderWithTheme(
      <CmsEntryEditorScreen
        scopeKey="u1:ws1"
        status="ready"
        entry={ENTRY}
        collections={COLLECTIONS}
        onSave={onSave}
      />
    );

    expect(screen.getByTestId('cms-entry-preserved-fields')).toBeTruthy();
    expect(
      screen.getByTestId('cms-entry-collection').props.accessibilityState
        ?.disabled
    ).toBe(true);

    await fireEvent.changeText(
      screen.getByTestId('cms-entry-title'),
      'Welcome Updated'
    );
    await fireEvent.press(screen.getByTestId('cms-entry-save'));

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'ent-1',
        title: 'Welcome Updated',
        scheduledFor: '2026-12-30T10:00:00Z',
        metadata: { seoTitle: 'Welcome SEO' },
        profileData: { authorBadge: 'core' },
        extraFields: { localeTag: 'en-US' },
      })
    );
  });

  it('does not coerce unloaded metadata or profileData to empty objects on save', async () => {
    const onSave = jest.fn();
    const screen = await renderWithTheme(
      <CmsEntryEditorScreen
        scopeKey="u1:ws1"
        status="ready"
        entry={ENTRY_UNLOADED_BLOBS}
        collections={COLLECTIONS}
        onSave={onSave}
      />
    );

    expect(screen.queryByTestId('cms-entry-preserved-fields')).toBeNull();

    await fireEvent.changeText(
      screen.getByTestId('cms-entry-title'),
      'Minimal Updated'
    );
    await fireEvent.press(screen.getByTestId('cms-entry-save'));

    expect(onSave).toHaveBeenCalledTimes(1);
    const payload = onSave.mock.calls[0][0];
    expect('metadata' in payload).toBe(false);
    expect('profileData' in payload).toBe(false);
    expect(payload.metadata).toBeUndefined();
    expect(payload.profileData).toBeUndefined();
  });

  it('resets slugEdited, errors, and dialogs when switching records in the same scopeKey and respects manual slug edits', async () => {
    const screen = await renderWithTheme(
      <CmsEntryEditorScreen
        scopeKey="u1:ws1"
        status="ready"
        entry={ENTRY}
        collections={COLLECTIONS}
        onSave={jest.fn()}
        onDelete={jest.fn()}
      />
    );

    await fireEvent.changeText(screen.getByTestId('cms-entry-title'), '');
    await fireEvent.press(screen.getByTestId('cms-entry-save'));
    expect(screen.getByTestId('cms-entry-validation-error')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('cms-entry-delete'));
    expect(screen.getByTestId('cms-entry-delete-dialog')).toBeTruthy();

    // Switch to create mode in the same scopeKey
    await screen.rerender(
      <ThemeProvider>
        <CmsEntryEditorScreen
          scopeKey="u1:ws1"
          status="ready"
          entry={null}
          collections={COLLECTIONS}
          onSave={jest.fn()}
          onDelete={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.queryByTestId('cms-entry-validation-error')).toBeNull();
    expect(screen.queryByTestId('cms-entry-delete-dialog')).toBeNull();

    // Auto-slugify works on create
    await fireEvent.changeText(
      screen.getByTestId('cms-entry-title'),
      'Launch Notes'
    );
    expect(screen.getByTestId('cms-entry-slug').props.value).toBe(
      'launch-notes'
    );

    // Manual slug edit stops further auto-slugifying
    await fireEvent.changeText(
      screen.getByTestId('cms-entry-slug'),
      'custom-slug'
    );
    await fireEvent.changeText(
      screen.getByTestId('cms-entry-title'),
      'Updated Title'
    );
    expect(screen.getByTestId('cms-entry-slug').props.value).toBe(
      'custom-slug'
    );
  });

  it('shows delete errors inside the open delete dialog with entry name, and prompts discard on dirty back', async () => {
    const en = getMessages('en');
    const onDelete = jest.fn(() => Promise.reject(new Error('Cannot delete')));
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
      <CmsEntryEditorScreen
        scopeKey="u1:ws1"
        status="ready"
        entry={ENTRY}
        collections={COLLECTIONS}
        onSave={jest.fn()}
        onDelete={onDelete}
        onBack={onBack}
      />
    );

    await fireEvent.press(screen.getByTestId('cms-entry-delete'));
    const deleteDialog = screen.getByTestId('cms-entry-delete-dialog');
    expect(within(deleteDialog).getByText('Welcome')).toBeTruthy();

    await fireEvent.press(within(deleteDialog).getByText(en.commonDelete));
    expect(
      within(screen.getByTestId('cms-entry-delete-dialog')).getByTestId(
        'cms-entry-delete-error'
      )
    ).toBeTruthy();
    expect(
      within(screen.getByTestId('cms-entry-delete-dialog')).getByText(
        'Cannot delete'
      )
    ).toBeTruthy();

    await fireEvent.press(
      within(screen.getByTestId('cms-entry-delete-dialog')).getByText(
        en.commonCancel
      )
    );

    await fireEvent.changeText(
      screen.getByTestId('cms-entry-title'),
      'Dirty Entry'
    );
    await act(async () => {
      backCallback?.();
    });
    const discardDialog = await screen.findByTestId('cms-entry-discard-dialog');
    await fireEvent.press(within(discardDialog).getByText(en.officeDiscard));
    expect(onBack).toHaveBeenCalledTimes(1);

    addListenerSpy.mockRestore();
  });

  it('keeps chosen collection and status when late collections arrive, clears on scopeKey change, and hides record chrome on no-permission', async () => {
    const en = getMessages('en');
    const onSave = jest.fn();
    const screen = await renderWithTheme(
      <CmsEntryEditorScreen
        scopeKey="u1:ws1"
        status="ready"
        entry={null}
        collections={COLLECTIONS}
        onSave={onSave}
      />
    );

    await fireEvent.changeText(
      screen.getByTestId('cms-entry-title'),
      'Release 2'
    );
    await fireEvent.press(screen.getByTestId('cms-entry-collection'));
    await fireEvent.press(screen.getByText('Changelog'));
    await fireEvent.press(screen.getByTestId('cms-entry-status'));
    await fireEvent.press(screen.getByText(en.cmsStatusPublished));

    // Late collections refresh must not reset chosen values
    await screen.rerender(
      <ThemeProvider>
        <CmsEntryEditorScreen
          scopeKey="u1:ws1"
          status="ready"
          entry={null}
          collections={[...COLLECTIONS]}
          defaultCollectionId="col-1"
          onSave={onSave}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('cms-entry-save'));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        collectionId: 'col-2',
        status: 'published',
      })
    );

    await screen.rerender(
      <ThemeProvider>
        <CmsEntryEditorScreen
          scopeKey="u2:ws2"
          status="ready"
          entry={null}
          collections={COLLECTIONS}
          onSave={onSave}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('cms-entry-title').props.value).toBe('');

    await screen.rerender(
      <ThemeProvider>
        <CmsEntryEditorScreen
          scopeKey="u2:ws2"
          status="no-permission"
          offline
          entry={ENTRY}
          collections={COLLECTIONS}
          onSave={onSave}
        />
      </ThemeProvider>
    );
    expect(screen.getByText(en.cmsTitleApp)).toBeTruthy();
    expect(screen.queryByText(en.cmsEditEntry)).toBeNull();
    expect(screen.queryByTestId('cms-entry-title')).toBeNull();
  });
});
