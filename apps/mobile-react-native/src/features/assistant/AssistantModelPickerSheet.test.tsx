import React from 'react';
import { act, fireEvent, render, within } from '@testing-library/react-native';
import { getMessages } from '../../l10n';
import { ThemeProvider } from '../../ui';
import { AssistantModelPickerSheet } from './AssistantModelPickerSheet';
import type { AssistantGatewayModelItem } from './partsTypes';

function renderWithTheme(ui: React.ReactElement) {
  return render(<ThemeProvider reducedMotion>{ui}</ThemeProvider>);
}

function createDeferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const MODELS: readonly AssistantGatewayModelItem[] = [
  {
    id: 'provider/fast',
    label: 'Fast',
    provider: 'Provider',
    inputPricePerToken: 0.0000001,
    outputPricePerToken: 0.0000004,
    tags: ['fast', 'general'],
  },
  {
    id: 'provider/reasoning',
    label: 'Reasoning',
    provider: 'Provider',
    description: 'Handles complex requests',
    tags: ['reasoning'],
  },
  {
    id: 'other/vision',
    label: 'Vision',
    provider: 'Other',
    description: 'Image understanding',
  },
];

describe('AssistantModelPickerSheet', () => {
  it('hides locked models by default, supports reveal, search, provider/favorite filters, and selection', async () => {
    const onSelectModel = jest.fn();
    const onClose = jest.fn();

    const screen = await renderWithTheme(
      <AssistantModelPickerSheet
        scopeKey="u1:ws1"
        conversationId="c-1"
        visible
        canManage
        onClose={onClose}
        models={MODELS}
        selectedModelId="provider/fast"
        allowedModels={['provider/fast', 'provider/reasoning']}
        canSyncFavorites
        favoriteModelIds={['provider/fast']}
        onToggleFavorite={jest.fn()}
        onSelectModel={onSelectModel}
      />
    );

    // Locked model is hidden by default.
    expect(
      screen.queryByTestId('assistant-model-tile-other/vision')
    ).toBeNull();
    expect(
      screen.getByTestId('assistant-model-tile-provider/fast')
    ).toBeTruthy();

    // Toggling off Hide unavailable reveals locked model, which cannot be tapped.
    await fireEvent.press(screen.getByTestId('assistant-model-hide-locked'));
    expect(
      screen.getByTestId('assistant-model-tile-other/vision')
    ).toBeTruthy();
    await fireEvent.press(
      screen.getByTestId('assistant-model-select-other/vision')
    );
    expect(onSelectModel).not.toHaveBeenCalled();

    // Filter by provider Other.
    await fireEvent.press(
      screen.getByTestId('assistant-model-chip-provider-Other')
    );
    expect(
      screen.getByTestId('assistant-model-tile-other/vision')
    ).toBeTruthy();
    expect(
      screen.queryByTestId('assistant-model-tile-provider/fast')
    ).toBeNull();

    // Filter by Favorites.
    await fireEvent.press(screen.getByTestId('assistant-model-chip-favorites'));
    expect(
      screen.getByTestId('assistant-model-tile-provider/fast')
    ).toBeTruthy();
    expect(
      screen.queryByTestId('assistant-model-tile-provider/reasoning')
    ).toBeNull();

    // Switch back to All and search for reasoning.
    await fireEvent.press(screen.getByTestId('assistant-model-chip-all'));
    await fireEvent.changeText(
      screen.getByTestId('assistant-model-search'),
      'reasoning'
    );
    expect(
      screen.queryByTestId('assistant-model-tile-other/vision')
    ).toBeNull();
    await fireEvent.press(
      screen.getByTestId('assistant-model-select-provider/reasoning')
    );
    expect(onSelectModel).toHaveBeenCalledWith(MODELS[1]);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('optimistically toggles favorites, sends nextFavorited, rolls back on failure, and blocks double taps', async () => {
    const en = getMessages('en');
    const toggleDeferred = createDeferred<void>();
    const onToggleFavorite = jest.fn(() => toggleDeferred.promise);

    const screen = await renderWithTheme(
      <AssistantModelPickerSheet
        scopeKey="u1:ws1"
        conversationId="c-1"
        visible
        canManage
        onClose={jest.fn()}
        models={MODELS}
        selectedModelId="provider/fast"
        allowedModels={['provider/fast', 'provider/reasoning']}
        canSyncFavorites
        favoriteModelIds={['provider/fast']}
        onToggleFavorite={onToggleFavorite}
        onRefreshFavorites={jest.fn()}
      />
    );

    const favButton = screen.getByTestId(
      'assistant-model-favorite-provider/fast'
    );
    await fireEvent.press(favButton);
    await fireEvent.press(favButton);
    expect(onToggleFavorite).toHaveBeenCalledTimes(1);
    expect(onToggleFavorite).toHaveBeenCalledWith({
      modelId: 'provider/fast',
      nextFavorited: false,
    });

    await act(async () => {
      toggleDeferred.reject(new Error('network'));
      await Promise.resolve();
    });

    expect(screen.getByTestId('assistant-model-favorites-error')).toBeTruthy();
    expect(
      within(screen.getByTestId('assistant-model-favorites-error')).getByText(
        en.assistantModelFavoritesError
      )
    ).toBeTruthy();

    // Starring an unfavorited model sends nextFavorited: true.
    const starDeferred = createDeferred<void>();
    onToggleFavorite.mockImplementationOnce(() => starDeferred.promise);
    await fireEvent.press(
      screen.getByTestId('assistant-model-favorite-provider/reasoning')
    );
    expect(onToggleFavorite).toHaveBeenLastCalledWith({
      modelId: 'provider/reasoning',
      nextFavorited: true,
    });
    await act(async () => {
      starDeferred.resolve();
      await Promise.resolve();
    });
  });

  it('applies external favoriteModelIds updates that arrive while a favorite toggle is in flight', async () => {
    const toggleDeferred = createDeferred<void>();
    const onToggleFavorite = jest.fn(() => toggleDeferred.promise);

    const screen = await renderWithTheme(
      <AssistantModelPickerSheet
        scopeKey="u1:ws1"
        conversationId="c-1"
        visible
        canManage
        onClose={jest.fn()}
        models={MODELS}
        selectedModelId="provider/fast"
        allowedModels={['provider/fast', 'provider/reasoning']}
        canSyncFavorites
        favoriteModelIds={['provider/fast']}
        onToggleFavorite={onToggleFavorite}
      />
    );

    await fireEvent.press(
      screen.getByTestId('assistant-model-favorite-provider/fast')
    );

    // External refresh arrives while toggle is still pending.
    await screen.rerender(
      <ThemeProvider reducedMotion>
        <AssistantModelPickerSheet
          scopeKey="u1:ws1"
          conversationId="c-1"
          visible
          canManage
          onClose={jest.fn()}
          models={MODELS}
          selectedModelId="provider/fast"
          allowedModels={['provider/fast', 'provider/reasoning']}
          canSyncFavorites
          favoriteModelIds={['provider/reasoning']}
          onToggleFavorite={onToggleFavorite}
        />
      </ThemeProvider>
    );

    await act(async () => {
      toggleDeferred.resolve();
      await Promise.resolve();
    });

    await fireEvent.press(screen.getByTestId('assistant-model-chip-favorites'));
    expect(
      screen.getByTestId('assistant-model-tile-provider/reasoning')
    ).toBeTruthy();
    expect(
      screen.queryByTestId('assistant-model-tile-provider/fast')
    ).toBeNull();
  });

  it('defaults canManage to false when omitted', async () => {
    const onSelectModel = jest.fn();
    const onToggleFavorite = jest.fn();

    const screen = await renderWithTheme(
      <AssistantModelPickerSheet
        scopeKey="u1:ws1"
        visible
        onClose={jest.fn()}
        models={MODELS}
        selectedModelId="provider/fast"
        allowedModels={['provider/fast', 'provider/reasoning']}
        canSyncFavorites
        favoriteModelIds={['provider/fast']}
        onSelectModel={onSelectModel}
        onToggleFavorite={onToggleFavorite}
      />
    );

    expect(
      screen.queryByTestId('assistant-model-favorite-provider/fast')
    ).toBeNull();
    await fireEvent.press(
      screen.getByTestId('assistant-model-select-provider/reasoning')
    );
    expect(onSelectModel).not.toHaveBeenCalled();
  });

  it('prevents double selection, unlocks on scopeKey/conversationId change when prior request hangs, and ignores stale responses', async () => {
    const en = getMessages('en');
    const selectDeferred = createDeferred<boolean>();
    const onSelectModel = jest.fn(() => selectDeferred.promise);
    const onClose = jest.fn();

    const screen = await renderWithTheme(
      <AssistantModelPickerSheet
        scopeKey="u1:ws1"
        conversationId="c-1"
        visible
        canManage
        onClose={onClose}
        models={MODELS}
        selectedModelId="provider/fast"
        allowedModels={['provider/fast', 'provider/reasoning']}
        onSelectModel={onSelectModel}
      />
    );

    await fireEvent.changeText(
      screen.getByTestId('assistant-model-search'),
      'reason'
    );
    await fireEvent.press(
      screen.getByTestId('assistant-model-select-provider/reasoning')
    );
    await fireEvent.press(
      screen.getByTestId('assistant-model-select-provider/reasoning')
    );
    expect(onSelectModel).toHaveBeenCalledTimes(1);

    // Changing conversationId resets search, releases the lock while prior request still hangs, and invalidates in-flight selection.
    const onNewScopeSelect = jest.fn(() => Promise.resolve(false));
    await screen.rerender(
      <ThemeProvider reducedMotion>
        <AssistantModelPickerSheet
          scopeKey="u1:ws1"
          conversationId="c-2"
          visible
          canManage
          onClose={onClose}
          models={MODELS}
          selectedModelId="provider/fast"
          allowedModels={['provider/fast', 'provider/reasoning']}
          onSelectModel={onNewScopeSelect}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('assistant-model-search').props.value).toBe('');
    await fireEvent.press(
      screen.getByTestId('assistant-model-select-provider/reasoning')
    );
    expect(onNewScopeSelect).toHaveBeenCalledTimes(1);

    await act(async () => {
      selectDeferred.resolve(true);
      await Promise.resolve();
    });
    expect(onClose).not.toHaveBeenCalled();

    // A rejected selection shows an error inside the sheet without closing.
    const onFailSelect = jest.fn(() => Promise.reject(new Error('timeout')));
    await screen.rerender(
      <ThemeProvider reducedMotion>
        <AssistantModelPickerSheet
          scopeKey="u2:ws2"
          conversationId="c-2"
          visible
          canManage
          onClose={onClose}
          models={MODELS}
          selectedModelId="provider/fast"
          allowedModels={['provider/fast', 'provider/reasoning']}
          onSelectModel={onFailSelect}
        />
      </ThemeProvider>
    );

    await fireEvent.press(
      screen.getByTestId('assistant-model-select-provider/reasoning')
    );
    expect(
      within(screen.getByTestId('assistant-model-selection-error')).getByText(
        en.assistantSettingsSelectionUnconfirmed
      )
    ).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('enforces loading, empty, error, offline, read-only, and no-permission states', async () => {
    const en = getMessages('en');
    const onSelectModel = jest.fn();
    const onRetry = jest.fn();

    const screen = await renderWithTheme(
      <AssistantModelPickerSheet
        scopeKey="u1:ws1"
        visible
        onClose={jest.fn()}
        status="no-permission"
        offline
        models={MODELS}
        selectedModelId="provider/fast"
        onSelectModel={onSelectModel}
      />
    );

    // No-permission hides all cached models, search, and chips.
    expect(screen.getByText(en.assistantModelLabel)).toBeTruthy();
    expect(screen.getByText(en.screenNoPermissionTitle)).toBeTruthy();
    expect(screen.queryByTestId('assistant-model-search')).toBeNull();
    expect(screen.queryByText('Fast')).toBeNull();

    // Loading state.
    await screen.rerender(
      <ThemeProvider reducedMotion>
        <AssistantModelPickerSheet
          scopeKey="u1:ws1"
          visible
          onClose={jest.fn()}
          status="loading"
          models={[]}
          selectedModelId={null}
        />
      </ThemeProvider>
    );
    expect(screen.getByLabelText(en.commonLoading)).toBeTruthy();

    // Error state with retry.
    await screen.rerender(
      <ThemeProvider reducedMotion>
        <AssistantModelPickerSheet
          scopeKey="u1:ws1"
          visible
          onClose={jest.fn()}
          status="error"
          models={[]}
          selectedModelId={null}
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByText(en.commonRetry));
    expect(onRetry).toHaveBeenCalledTimes(1);

    // Offline with cached models shows offline banner and blocks remote model selection.
    await screen.rerender(
      <ThemeProvider reducedMotion>
        <AssistantModelPickerSheet
          scopeKey="u1:ws1"
          visible
          onClose={jest.fn()}
          status="ready"
          offline
          models={MODELS}
          selectedModelId="provider/fast"
          allowedModels={['provider/fast', 'provider/reasoning']}
          onSelectModel={onSelectModel}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('screen-offline-banner')).toBeTruthy();
    await fireEvent.press(
      screen.getByTestId('assistant-model-select-provider/reasoning')
    );
    expect(onSelectModel).not.toHaveBeenCalled();

    // Empty state.
    await screen.rerender(
      <ThemeProvider reducedMotion>
        <AssistantModelPickerSheet
          scopeKey="u1:ws1"
          visible
          onClose={jest.fn()}
          status="empty"
          models={[]}
          selectedModelId={null}
        />
      </ThemeProvider>
    );
    expect(screen.getByText(en.assistantModelEmpty)).toBeTruthy();
  });
});
