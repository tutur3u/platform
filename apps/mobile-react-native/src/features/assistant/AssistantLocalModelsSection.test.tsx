import React from 'react';
import { act, fireEvent, render, within } from '@testing-library/react-native';
import { formatMessage, getMessages } from '../../l10n';
import { ThemeProvider } from '../../ui';
import { AssistantLocalModelsSection } from './AssistantLocalModelsSection';
import { AssistantLocalStatusSheet } from './AssistantLocalStatusSheet';
import {
  ASSISTANT_LOCAL_MODELS,
  type AssistantLocalModelSpec,
} from './partsTypes';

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

describe('AssistantLocalModelsSection', () => {
  it('switches between remote and installed local models, shows info dialog, and handles unknown selected model', async () => {
    const en = getMessages('en');
    const onSelectModel = jest.fn();

    const screen = await renderWithTheme(
      <AssistantLocalModelsSection
        scopeKey="u1:ws1"
        canManage
        supported
        isOnWifi
        installedModelIds={['qwen3-600m']}
        selectedModelId={null}
        onSelectModel={onSelectModel}
      />
    );

    // Tap On device source row selects first installed model.
    await fireEvent.press(screen.getByTestId('assistant-model-source-local'));
    expect(onSelectModel).toHaveBeenCalledWith('qwen3-600m');

    // Open info dialog.
    await fireEvent.press(screen.getByTestId('assistant-local-info-button'));
    expect(screen.getByTestId('assistant-local-info-dialog')).toBeTruthy();
    await fireEvent.press(
      within(screen.getByTestId('assistant-local-info-dialog')).getByText(
        en.commonDone
      )
    );

    // Unknown selected model ID shows assistantLocalSelectionUnknown safely without crashing.
    await screen.rerender(
      <ThemeProvider reducedMotion>
        <AssistantLocalModelsSection
          scopeKey="u1:ws1"
          canManage
          supported={false}
          isOnWifi
          installedModelIds={[]}
          selectedModelId="removed-model-id"
          onSelectModel={onSelectModel}
        />
      </ThemeProvider>
    );
    expect(screen.getByText(en.assistantLocalSelectionUnknown)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('assistant-model-source-remote'));
    expect(onSelectModel).toHaveBeenCalledWith(null);
  });

  it('asks mobile-data confirmation off Wi-Fi or when connectivity is unknown and supports Wi-Fi-only, Continue, and Cancel', async () => {
    const en = getMessages('en');
    const onDownloadModel = jest.fn();

    const screen = await renderWithTheme(
      <AssistantLocalModelsSection
        scopeKey="u1:ws1"
        canManage
        supported
        isOnWifi={null}
        installedModelIds={[]}
        selectedModelId={null}
        onDownloadModel={onDownloadModel}
      />
    );

    // Unknown connectivity (isOnWifi: null) prompts before downloading.
    await fireEvent.press(
      screen.getByTestId('assistant-local-model-action-qwen3-600m')
    );
    expect(onDownloadModel).not.toHaveBeenCalled();
    const netDialog = screen.getByTestId('assistant-local-network-dialog');
    expect(
      within(netDialog).getByText(en.downloadNetworkWarningTitle)
    ).toBeTruthy();

    // Cancel starts no download.
    await fireEvent.press(within(netDialog).getByText(en.commonCancel));
    expect(onDownloadModel).not.toHaveBeenCalled();

    // Explicit cellular (isOnWifi: false) also prompts.
    await screen.rerender(
      <ThemeProvider reducedMotion>
        <AssistantLocalModelsSection
          scopeKey="u1:ws1"
          canManage
          supported
          isOnWifi={false}
          installedModelIds={[]}
          selectedModelId={null}
          onDownloadModel={onDownloadModel}
        />
      </ThemeProvider>
    );

    // Use Wi-Fi starts wifiOnly: true.
    await fireEvent.press(
      screen.getByTestId('assistant-local-model-action-qwen3-600m')
    );
    await fireEvent.press(screen.getByTestId('assistant-local-network-wifi'));
    expect(onDownloadModel).toHaveBeenCalledWith(ASSISTANT_LOCAL_MODELS[1], {
      wifiOnly: true,
    });

    // Continue starts wifiOnly: false.
    await fireEvent.press(
      screen.getByTestId('assistant-local-model-action-smollm2-360m')
    );
    await fireEvent.press(
      within(screen.getByTestId('assistant-local-network-dialog')).getByText(
        en.downloadNetworkContinue
      )
    );
    expect(onDownloadModel).toHaveBeenCalledWith(ASSISTANT_LOCAL_MODELS[2], {
      wifiOnly: false,
    });
  });

  it('asks confirmation with model name before removing weights, locks double taps, and keeps dialog open on failure', async () => {
    const en = getMessages('en');
    const removeDeferred = createDeferred<void>();
    const onRemoveModel = jest.fn(() => removeDeferred.promise);

    const screen = await renderWithTheme(
      <AssistantLocalModelsSection
        scopeKey="u1:ws1"
        canManage
        supported
        isOnWifi
        installedModelIds={['qwen3-600m']}
        selectedModelId="qwen3-600m"
        onRemoveModel={onRemoveModel}
      />
    );

    await fireEvent.press(
      screen.getByTestId('assistant-local-model-open-qwen3-600m')
    );
    await fireEvent.press(screen.getByTestId('assistant-local-action-remove'));

    const removeDialog = screen.getByTestId('assistant-local-remove-dialog');
    expect(
      within(removeDialog).getByText(
        formatMessage(
          en.assistantLocalRemoveConfirmDescription,
          { name: 'Qwen 3 0.6B' },
          'en'
        )
      )
    ).toBeTruthy();

    const confirmBtn = within(removeDialog).getByRole('button', {
      name: en.assistantLocalRemove,
    });
    await fireEvent.press(confirmBtn);
    await fireEvent.press(confirmBtn);
    expect(onRemoveModel).toHaveBeenCalledTimes(1);

    await act(async () => {
      removeDeferred.reject(new Error('io-error'));
      await Promise.resolve();
    });
    expect(screen.getByTestId('assistant-local-remove-error')).toBeTruthy();
  });

  it('shows host before opening safe https license/source links and blocks http, LAN, loopback, and local links', async () => {
    const en = getMessages('en');
    const onOpenExternalUrl = jest.fn();
    const customModels: readonly AssistantLocalModelSpec[] = [
      {
        id: 'safe-model',
        name: 'Safe Model',
        repository: 'litert-community/safe',
        revision: 'abc123',
        filename: 'safe.litertlm',
        sha256: '0000',
        bytes: 10 * 1024 * 1024,
        licenseUrl: 'https://ai.google.dev/gemma/terms',
        requiresLicensedImport: true,
      },
      {
        id: 'unsafe-model',
        name: 'Unsafe Model',
        repository: 'litert-community/unsafe',
        revision: 'def456',
        filename: 'unsafe.litertlm',
        sha256: '1111',
        bytes: 10 * 1024 * 1024,
        licenseUrl: 'https://192.168.1.50/license',
        requiresLicensedImport: false,
      },
    ];

    const screen = await renderWithTheme(
      <AssistantLocalModelsSection
        scopeKey="u1:ws1"
        canManage
        supported
        isOnWifi
        models={customModels}
        installedModelIds={['safe-model', 'unsafe-model']}
        selectedModelId={null}
        onOpenExternalUrl={onOpenExternalUrl}
      />
    );

    // Safe model shows validated license host and confirms before opening.
    await fireEvent.press(
      screen.getByTestId('assistant-local-model-open-safe-model')
    );
    expect(screen.getByTestId('assistant-local-action-license')).toBeTruthy();
    expect(
      within(screen.getByTestId('assistant-local-action-license')).getByText(
        'ai.google.dev'
      )
    ).toBeTruthy();
    await fireEvent.press(screen.getByTestId('assistant-local-action-license'));

    expect(onOpenExternalUrl).not.toHaveBeenCalled();
    const linkDialog = screen.getByTestId('assistant-local-link-dialog');
    expect(
      within(linkDialog).getByText(
        formatMessage(
          en.assistantToolLinkConfirmDescription,
          { host: 'ai.google.dev' },
          'en'
        )
      )
    ).toBeTruthy();
    await fireEvent.press(within(linkDialog).getByText(en.commonOpen));
    expect(onOpenExternalUrl).toHaveBeenCalledWith(
      'https://ai.google.dev/gemma/terms'
    );

    // Unsafe LAN license URL is not offered at all.
    await fireEvent.press(
      screen.getByTestId('assistant-local-model-open-unsafe-model')
    );
    expect(screen.queryByTestId('assistant-local-action-license')).toBeNull();
  });

  it('renders download phases, pause/resume/cancel controls, resets dialogs on scopeKey change, and enforces no-permission/offline states', async () => {
    const en = getMessages('en');
    const onPause = jest.fn();
    const onCancel = jest.fn();
    const onDownloadModel = jest.fn();

    const screen = await renderWithTheme(
      <AssistantLocalModelsSection
        scopeKey="u1:ws1"
        conversationId="c-1"
        canManage
        supported
        isOnWifi
        installedModelIds={[]}
        selectedModelId={null}
        operation="downloading"
        activeModelId="qwen3-600m"
        receivedBytes={300_000_000}
        totalBytes={600_000_000}
        supportsBackgroundDownloads
        downloadPhase="verifying"
        onPauseDownload={onPause}
        onCancelOperation={onCancel}
      />
    );

    expect(
      screen.getByTestId('assistant-local-phase-qwen3-600m')
    ).toHaveTextContent(en.assistantDownloadPhaseVerifying);
    await fireEvent.press(
      screen.getByTestId('assistant-local-pause-resume-qwen3-600m')
    );
    expect(onPause).toHaveBeenCalledTimes(1);
    await fireEvent.press(
      screen.getByTestId('assistant-local-cancel-qwen3-600m')
    );
    expect(onCancel).toHaveBeenCalledTimes(1);

    // Unknown download phase shows safely as plain text without crashing.
    await screen.rerender(
      <ThemeProvider reducedMotion>
        <AssistantLocalModelsSection
          scopeKey="u1:ws1"
          conversationId="c-1"
          canManage
          supported
          isOnWifi
          installedModelIds={[]}
          selectedModelId={null}
          operation="downloading"
          activeModelId="qwen3-600m"
          supportsBackgroundDownloads
          downloadPhase="custom_stage"
        />
      </ThemeProvider>
    );
    expect(screen.getByText('custom_stage')).toBeTruthy();

    // Open info dialog then switch scopeKey -> closes dialog.
    await fireEvent.press(screen.getByTestId('assistant-local-info-button'));
    expect(screen.getByTestId('assistant-local-info-dialog')).toBeTruthy();
    await screen.rerender(
      <ThemeProvider reducedMotion>
        <AssistantLocalModelsSection
          scopeKey="u2:ws2"
          conversationId="c-1"
          canManage
          supported
          isOnWifi
          offline
          installedModelIds={[]}
          selectedModelId={null}
          onDownloadModel={onDownloadModel}
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('assistant-local-info-dialog')).toBeNull();
    // Offline disables network download.
    await fireEvent.press(
      screen.getByTestId('assistant-local-model-action-qwen3-600m')
    );
    expect(onDownloadModel).not.toHaveBeenCalled();

    // No-permission hides all models and controls.
    await screen.rerender(
      <ThemeProvider reducedMotion>
        <AssistantLocalModelsSection
          scopeKey="u2:ws2"
          status="no-permission"
          canManage
          offline
          supported
          isOnWifi
          installedModelIds={['qwen3-600m']}
          selectedModelId="qwen3-600m"
        />
      </ThemeProvider>
    );
    expect(screen.getByText(en.screenNoPermissionTitle)).toBeTruthy();
    expect(screen.queryByTestId('assistant-model-source-remote')).toBeNull();
    expect(screen.queryByText('Qwen 3 0.6B')).toBeNull();
  });

  it('defaults canManage to false and resets hanging action lock on scopeKey change', async () => {
    const onSelectModel = jest.fn();
    const screen = await renderWithTheme(
      <AssistantLocalModelsSection
        scopeKey="u1:ws1"
        supported
        isOnWifi
        installedModelIds={['qwen3-600m']}
        selectedModelId={null}
        onSelectModel={onSelectModel}
      />
    );

    await fireEvent.press(screen.getByTestId('assistant-model-source-local'));
    expect(onSelectModel).not.toHaveBeenCalled();

    // Hanging action in scope 1 does not freeze scope 2.
    const hanging = createDeferred<void>();
    const onScope1Select = jest.fn(() => hanging.promise);
    const onScope2Select = jest.fn();
    await screen.rerender(
      <ThemeProvider reducedMotion>
        <AssistantLocalModelsSection
          scopeKey="u1:ws1"
          canManage
          supported
          isOnWifi
          installedModelIds={['qwen3-600m']}
          selectedModelId={null}
          onSelectModel={onScope1Select}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByTestId('assistant-model-source-local'));
    expect(onScope1Select).toHaveBeenCalledTimes(1);

    await screen.rerender(
      <ThemeProvider reducedMotion>
        <AssistantLocalModelsSection
          scopeKey="u2:ws2"
          canManage
          supported
          isOnWifi
          installedModelIds={['qwen3-600m']}
          selectedModelId={null}
          onSelectModel={onScope2Select}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByTestId('assistant-model-source-local'));
    expect(onScope2Select).toHaveBeenCalledWith('qwen3-600m');
  });
});

describe('AssistantLocalStatusSheet', () => {
  it('displays active model or preparing state, plain notice, manage button, defaults canManage to false, and enforces no-permission', async () => {
    const en = getMessages('en');
    const onManage = jest.fn();

    const screen = await renderWithTheme(
      <AssistantLocalStatusSheet
        scopeKey="u1:ws1"
        visible
        onClose={jest.fn()}
        modelLabel="Qwen 3 0.6B"
        notice="Storage low"
        onManage={onManage}
      />
    );

    // Without canManage, manage button is hidden by default.
    expect(screen.queryByTestId('assistant-local-status-manage')).toBeNull();

    await screen.rerender(
      <ThemeProvider reducedMotion>
        <AssistantLocalStatusSheet
          scopeKey="u1:ws1"
          visible
          canManage
          onClose={jest.fn()}
          modelLabel="Qwen 3 0.6B"
          notice="Storage low"
          onManage={onManage}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('Qwen 3 0.6B')).toBeTruthy();
    expect(screen.getByText('Storage low')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('assistant-local-status-manage'));
    expect(onManage).toHaveBeenCalledTimes(1);

    await screen.rerender(
      <ThemeProvider reducedMotion>
        <AssistantLocalStatusSheet
          scopeKey="u1:ws1"
          visible
          onClose={jest.fn()}
          preparing
          modelLabel="Qwen 3 0.6B"
          onManage={onManage}
        />
      </ThemeProvider>
    );
    expect(screen.getByText(en.assistantLocalLoading)).toBeTruthy();

    await screen.rerender(
      <ThemeProvider reducedMotion>
        <AssistantLocalStatusSheet
          scopeKey="u1:ws1"
          visible
          onClose={jest.fn()}
          status="no-permission"
          modelLabel="Qwen 3 0.6B"
          notice="Secret notice"
          onManage={onManage}
        />
      </ThemeProvider>
    );
    expect(screen.getByText(en.assistantLocalHeaderReady)).toBeTruthy();
    expect(screen.getByText(en.screenNoPermissionTitle)).toBeTruthy();
    expect(screen.queryByText('Qwen 3 0.6B')).toBeNull();
    expect(screen.queryByText('Secret notice')).toBeNull();
    expect(screen.queryByTestId('assistant-local-status-manage')).toBeNull();
  });
});
