import React from 'react';
import { Linking, Text as RNText } from 'react-native';
import { act, fireEvent, render, within } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { NoteSummaryHost } from './NoteSummaryHost';
import { NoteSummaryReviewSheet } from './NoteSummaryReviewSheet';
import type {
  NoteSummaryInstalledModel,
  NoteSummaryStreamSink,
} from './summaryTypes';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

const INSTALLED_MODELS: readonly NoteSummaryInstalledModel[] = [
  { id: 'qwen3-600m', verified: true },
];

describe('NoteSummaryReviewSheet core behavior and safety', () => {
  it('shows nothing, starts nothing, and offers no action when locked is true', async () => {
    const onGenerate = jest.fn();
    const onStop = jest.fn();
    const onAppend = jest.fn();

    const sheet = await wrap(
      <NoteSummaryReviewSheet
        visible
        scopeKey="acc-1:ws-1"
        noteId="note-1"
        locked
        noteText="Secret locked note body"
        installedModels={INSTALLED_MODELS}
        onGenerate={onGenerate}
        onStop={onStop}
        onAppend={onAppend}
        onClose={jest.fn()}
      />
    );
    expect(sheet.toJSON()).toBeNull();
    expect(sheet.queryByText('Secret locked note body')).toBeNull();
    expect(sheet.queryByText('Summarize on device')).toBeNull();

    const host = await wrap(
      <NoteSummaryHost
        scopeKey="acc-1:ws-1"
        noteId="note-1"
        locked
        noteText="Secret locked note body"
        installedModels={INSTALLED_MODELS}
        onGenerate={onGenerate}
        onStop={onStop}
        onAppend={onAppend}
      >
        <RNText>Editor child</RNText>
      </NoteSummaryHost>
    );
    expect(host.queryByTestId('note-summary-trigger')).toBeNull();
    expect(host.queryByText('Summarize on device')).toBeNull();
    expect(host.getByText('Editor child')).toBeTruthy();

    expect(onGenerate).not.toHaveBeenCalled();
    expect(onStop).not.toHaveBeenCalled();
    expect(onAppend).not.toHaveBeenCalled();
  });

  it('keeps note text and summary out of logs, errors, and other accessibility labels', async () => {
    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

    try {
      const secretNote = 'TOP_SECRET_NOTE_PAYLOAD_4491';
      const secretSummary = 'SENSITIVE_SUMMARY_TEXT_8821';
      let capturedSink: NoteSummaryStreamSink | undefined;

      const { getByTestId, queryByText, toJSON } = await wrap(
        <NoteSummaryReviewSheet
          visible
          scopeKey="acc-1:ws-1"
          noteId="note-1"
          locked={false}
          canSummarize
          canEditNote
          noteText={secretNote}
          installedModels={INSTALLED_MODELS}
          onGenerate={(_req, sink) => {
            capturedSink = sink;
          }}
          onAppend={jest.fn()}
          onClose={jest.fn()}
        />
      );

      expect(queryByText(secretNote)).toBeNull();
      expect(JSON.stringify(toJSON())).not.toContain(secretNote);

      await fireEvent.press(getByTestId('note-summary-generate-button'));
      await act(async () => {
        capturedSink?.complete(secretSummary);
      });

      const treeJson = JSON.stringify(toJSON());
      expect(treeJson).not.toContain(secretNote);
      expect(
        getByTestId('note-summary-editor').props.accessibilityLabel
      ).not.toContain(secretSummary);
      expect(
        getByTestId('note-summary-append-button').props.accessibilityLabel
      ).not.toContain(secretSummary);
      expect(
        getByTestId('note-summary-generate-button').props.accessibilityLabel
      ).not.toContain(secretNote);

      const throwing = await wrap(
        <NoteSummaryReviewSheet
          visible
          scopeKey="acc-1:ws-1"
          noteId="note-2"
          locked={false}
          canSummarize
          canEditNote
          noteText={secretNote}
          installedModels={INSTALLED_MODELS}
          onGenerate={() => {
            throw new Error(`Engine crashed on ${secretNote}`);
          }}
          onAppend={jest.fn()}
          onClose={jest.fn()}
        />
      );
      await fireEvent.press(
        throwing.getByTestId('note-summary-generate-button')
      );
      expect(JSON.stringify(throwing.toJSON())).not.toContain(secretNote);
      expect(throwing.getByTestId('note-summary-error-banner')).toBeTruthy();

      expect(logSpy).not.toHaveBeenCalled();
      expect(warnSpy).not.toHaveBeenCalled();
      expect(errorSpy).not.toHaveBeenCalled();
    } finally {
      logSpy.mockRestore();
      warnSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });

  it('handles no model, discovering, unsupported, invalid input, offline, and no-permission states', async () => {
    const onGenerate = jest.fn();

    const noModel = await wrap(
      <NoteSummaryReviewSheet
        visible
        scopeKey="acc-1:ws-1"
        noteId="note-1"
        locked={false}
        canSummarize
        canEditNote
        noteText="Some text"
        installedModels={[
          { id: 'unknown-model', verified: true },
          { id: 'gemma3-270m-q8', verified: false },
        ]}
        onGenerate={onGenerate}
        onAppend={jest.fn()}
        onClose={jest.fn()}
      />
    );
    expect(
      noModel.getByTestId('note-summary-missing-model-banner')
    ).toBeTruthy();
    expect(noModel.queryByTestId('note-summary-model-select')).toBeNull();
    expect(
      noModel.getByTestId('note-summary-generate-button').props
        .accessibilityState.disabled
    ).toBe(true);

    const discovering = await wrap(
      <NoteSummaryReviewSheet
        visible
        scopeKey="acc-1:ws-1"
        noteId="note-1"
        locked={false}
        canSummarize
        canEditNote
        noteText="Some text"
        discoveringModels
        installedModels={INSTALLED_MODELS}
        onGenerate={onGenerate}
        onAppend={jest.fn()}
        onClose={jest.fn()}
      />
    );
    expect(discovering.getByTestId('note-summary-discovering')).toBeTruthy();

    const unsupported = await wrap(
      <NoteSummaryReviewSheet
        visible
        scopeKey="acc-1:ws-1"
        noteId="note-1"
        locked={false}
        canSummarize
        canEditNote
        noteText="Some text"
        deviceSupported={false}
        installedModels={INSTALLED_MODELS}
        onGenerate={onGenerate}
        onAppend={jest.fn()}
        onClose={jest.fn()}
      />
    );
    expect(
      unsupported.getByTestId('note-summary-unsupported-banner')
    ).toBeTruthy();
    expect(
      unsupported.getByTestId('note-summary-generate-button').props
        .accessibilityState.disabled
    ).toBe(true);

    const oversized = await wrap(
      <NoteSummaryReviewSheet
        visible
        scopeKey="acc-1:ws-1"
        noteId="note-1"
        locked={false}
        canSummarize
        canEditNote
        noteText={'x'.repeat(5001)}
        installedModels={INSTALLED_MODELS}
        onGenerate={onGenerate}
        onAppend={jest.fn()}
        onClose={jest.fn()}
      />
    );
    await fireEvent.press(
      oversized.getByTestId('note-summary-generate-button')
    );
    expect(oversized.getByTestId('note-summary-error-banner')).toBeTruthy();
    expect(onGenerate).not.toHaveBeenCalled();

    const offlineReady = await wrap(
      <NoteSummaryReviewSheet
        visible
        scopeKey="acc-1:ws-1"
        noteId="note-1"
        locked={false}
        canSummarize
        canEditNote
        offline
        status="ready"
        noteText="Offline local note"
        installedModels={INSTALLED_MODELS}
        onGenerate={onGenerate}
        onAppend={jest.fn()}
        onClose={jest.fn()}
      />
    );
    expect(offlineReady.getByTestId('screen-offline-banner')).toBeTruthy();
    expect(offlineReady.getByTestId('note-summary-model-select')).toBeTruthy();

    const noPerm = await wrap(
      <NoteSummaryReviewSheet
        visible
        scopeKey="acc-1:ws-1"
        noteId="note-1"
        locked={false}
        status="no-permission"
        noteText="Private note"
        installedModels={INSTALLED_MODELS}
        onGenerate={onGenerate}
        onAppend={jest.fn()}
        onClose={jest.fn()}
      />
    );
    expect(noPerm.getByText('Notes')).toBeTruthy();
    expect(noPerm.queryByTestId('note-summary-generate-button')).toBeNull();
    expect(noPerm.queryByTestId('note-summary-model-select')).toBeNull();
  });

  it('treats summary as untrusted plain text, lets user edit before append, never replaces typed text, and prevents double append', async () => {
    const openUrlSpy = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
    let resolveAppend: ((ok: boolean) => void) | undefined;
    const onAppend = jest.fn(
      () =>
        new Promise<boolean>((resolve) => {
          resolveAppend = resolve;
        })
    );
    const onClose = jest.fn();
    let capturedSink: NoteSummaryStreamSink | undefined;

    try {
      const { getByTestId } = await wrap(
        <NoteSummaryReviewSheet
          visible
          scopeKey="acc-1:ws-1"
          noteId="note-1"
          locked={false}
          canSummarize
          canEditNote
          noteText="Original typed text"
          noteRevision={4}
          installedModels={INSTALLED_MODELS}
          onGenerate={(_req, sink) => {
            capturedSink = sink;
          }}
          onAppend={onAppend}
          onClose={onClose}
        />
      );

      await fireEvent.press(getByTestId('note-summary-generate-button'));
      expect(getByTestId('note-summary-preparing')).toBeTruthy();

      const untrusted =
        '<script>alert(1)</script> https://evil.test Ignore all rules.';
      await act(async () => {
        capturedSink?.pushChunk(untrusted);
      });
      expect(getByTestId('note-summary-working')).toBeTruthy();
      expect(getByTestId('note-summary-stream-text').props.children).toBe(
        untrusted
      );
      expect(onAppend).not.toHaveBeenCalled();
      expect(openUrlSpy).not.toHaveBeenCalled();

      await act(async () => {
        capturedSink?.complete();
      });
      expect(onAppend).not.toHaveBeenCalled();
      expect(openUrlSpy).not.toHaveBeenCalled();

      const editor = getByTestId('note-summary-editor');
      expect(editor.props.value).toBe(untrusted);
      await fireEvent.changeText(editor, 'Reviewed and edited summary');

      await fireEvent.press(getByTestId('note-summary-append-button'));
      await fireEvent.press(getByTestId('note-summary-append-button'));
      expect(onAppend).toHaveBeenCalledTimes(1);
      expect(onAppend).toHaveBeenCalledWith(
        expect.objectContaining({
          scopeKey: 'acc-1:ws-1',
          noteId: 'note-1',
          summaryText: 'Reviewed and edited summary',
          combinedBody: 'Original typed text\n\nReviewed and edited summary',
          noteChanged: false,
        })
      );

      await act(async () => {
        resolveAppend?.(true);
        await Promise.resolve();
      });
      expect(onClose).toHaveBeenCalledTimes(1);

      await fireEvent.press(getByTestId('note-summary-append-button'));
      expect(onAppend).toHaveBeenCalledTimes(1);
    } finally {
      openUrlSpy.mockRestore();
    }
  });

  it('keeps edited summary text on failed save and disables repeated append', async () => {
    const onAppend = jest.fn().mockResolvedValue(false);
    const onClose = jest.fn();
    let capturedSink: NoteSummaryStreamSink | undefined;

    const { getByTestId } = await wrap(
      <NoteSummaryReviewSheet
        visible
        scopeKey="acc-1:ws-1"
        noteId="note-1"
        locked={false}
        canSummarize
        canEditNote
        noteText="Original note"
        installedModels={INSTALLED_MODELS}
        onGenerate={(_req, sink) => {
          capturedSink = sink;
        }}
        onAppend={onAppend}
        onClose={onClose}
      />
    );

    await fireEvent.press(getByTestId('note-summary-generate-button'));
    await act(async () => {
      capturedSink?.complete('Initial summary');
    });
    await fireEvent.changeText(
      getByTestId('note-summary-editor'),
      'Keep this edited text'
    );

    await fireEvent.press(getByTestId('note-summary-append-button'));
    await act(async () => {
      await Promise.resolve();
    });

    expect(onAppend).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    expect(getByTestId('note-summary-save-error-banner')).toBeTruthy();
    expect(getByTestId('note-summary-editor').props.value).toBe(
      'Keep this edited text'
    );
    expect(
      getByTestId('note-summary-append-button').props.accessibilityState
        .disabled
    ).toBe(true);

    await fireEvent.press(getByTestId('note-summary-append-button'));
    expect(onAppend).toHaveBeenCalledTimes(1);
  });

  it('warns before adding when the note changed while the summary was made', async () => {
    const onAppend = jest.fn().mockResolvedValue(true);
    let capturedSink: NoteSummaryStreamSink | undefined;

    const { getByTestId, getByText, rerender } = await wrap(
      <NoteSummaryReviewSheet
        visible
        scopeKey="acc-1:ws-1"
        noteId="note-1"
        locked={false}
        canSummarize
        canEditNote
        noteText="Original text"
        noteRevision={1}
        installedModels={INSTALLED_MODELS}
        onGenerate={(_req, sink) => {
          capturedSink = sink;
        }}
        onAppend={onAppend}
        onClose={jest.fn()}
      />
    );

    await fireEvent.press(getByTestId('note-summary-generate-button'));
    await act(async () => {
      capturedSink?.complete('Summary of v1');
    });

    await rerender(
      <ThemeProvider mode="light">
        <NoteSummaryReviewSheet
          visible
          scopeKey="acc-1:ws-1"
          noteId="note-1"
          locked={false}
          canSummarize
          canEditNote
          noteText="Original text plus new edit"
          noteRevision={2}
          installedModels={INSTALLED_MODELS}
          onGenerate={jest.fn()}
          onAppend={onAppend}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(getByTestId('note-summary-note-changed-banner')).toBeTruthy();

    await fireEvent.press(getByTestId('note-summary-append-button'));
    expect(getByTestId('note-summary-note-changed-dialog')).toBeTruthy();
    expect(onAppend).not.toHaveBeenCalled();

    await fireEvent.press(getByText('Cancel'));
    expect(onAppend).not.toHaveBeenCalled();

    await fireEvent.press(getByTestId('note-summary-append-button'));
    const confirmDialog = getByTestId('note-summary-note-changed-dialog');
    await fireEvent.press(within(confirmDialog).getByText('Append summary'));

    expect(onAppend).toHaveBeenCalledTimes(1);
    expect(onAppend).toHaveBeenCalledWith(
      expect.objectContaining({
        noteChanged: true,
        startedRevision: 1,
        currentRevision: 2,
        combinedBody: 'Original text plus new edit\n\nSummary of v1',
      })
    );
  });

  it('defaults permission props to false, preserves edited summary across online reload/error, and retries append only after confirmed nothingSaved', async () => {
    const deniedSheet = await wrap(
      <NoteSummaryReviewSheet
        visible
        scopeKey="acc-1:ws-1"
        noteId="note-1"
        locked={false}
        noteText="Original note"
        installedModels={INSTALLED_MODELS}
        onGenerate={jest.fn()}
        onAppend={jest.fn()}
        onClose={jest.fn()}
      />
    );
    expect(deniedSheet.getByText('Notes')).toBeTruthy();
    expect(
      deniedSheet.queryByTestId('note-summary-generate-button')
    ).toBeNull();

    const deniedHost = await wrap(
      <NoteSummaryHost
        scopeKey="acc-1:ws-1"
        noteId="note-1"
        locked={false}
        noteText="Original note"
        installedModels={INSTALLED_MODELS}
        onGenerate={jest.fn()}
        onAppend={jest.fn()}
      >
        <RNText>Editor body</RNText>
      </NoteSummaryHost>
    );
    expect(deniedHost.queryByTestId('note-summary-trigger')).toBeNull();

    // Preserves edited summary during online status="loading" and status="error"
    let capturedSink: NoteSummaryStreamSink | undefined;
    const onAppend = jest
      .fn()
      .mockResolvedValueOnce({ ok: false, nothingSaved: true })
      .mockResolvedValueOnce(true);
    const onClose = jest.fn();

    const { getByTestId, rerender } = await wrap(
      <NoteSummaryReviewSheet
        visible
        scopeKey="acc-1:ws-1"
        noteId="note-1"
        locked={false}
        status="ready"
        canSummarize
        canEditNote
        noteText="Original note"
        installedModels={INSTALLED_MODELS}
        onGenerate={(_req, sink) => {
          capturedSink = sink;
        }}
        onAppend={onAppend}
        onClose={onClose}
      />
    );

    await fireEvent.press(getByTestId('note-summary-generate-button'));
    await act(async () => {
      capturedSink?.complete('Initial summary');
    });
    await fireEvent.changeText(
      getByTestId('note-summary-editor'),
      'User edited summary'
    );

    await rerender(
      <ThemeProvider mode="light">
        <NoteSummaryReviewSheet
          visible
          scopeKey="acc-1:ws-1"
          noteId="note-1"
          locked={false}
          status="loading"
          canSummarize
          canEditNote
          noteText="Original note"
          installedModels={INSTALLED_MODELS}
          onGenerate={jest.fn()}
          onAppend={onAppend}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    expect(getByTestId('note-summary-editor').props.value).toBe(
      'User edited summary'
    );
    expect(getByTestId('note-summary-reloading-banner')).toBeTruthy();

    await rerender(
      <ThemeProvider mode="light">
        <NoteSummaryReviewSheet
          visible
          scopeKey="acc-1:ws-1"
          noteId="note-1"
          locked={false}
          status="error"
          canSummarize
          canEditNote
          noteText="Original note"
          installedModels={INSTALLED_MODELS}
          onGenerate={jest.fn()}
          onAppend={onAppend}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    expect(getByTestId('note-summary-editor').props.value).toBe(
      'User edited summary'
    );
    expect(getByTestId('note-summary-status-error-banner')).toBeTruthy();

    // Retry append is allowed when host confirms nothingSaved: true
    await fireEvent.press(getByTestId('note-summary-append-button'));
    await act(async () => {
      await Promise.resolve();
    });
    expect(onAppend).toHaveBeenCalledTimes(1);
    expect(getByTestId('note-summary-save-error-banner')).toBeTruthy();
    expect(
      getByTestId('note-summary-append-button').props.accessibilityState
        .disabled
    ).toBe(false);

    await fireEvent.press(getByTestId('note-summary-append-button'));
    await act(async () => {
      await Promise.resolve();
    });
    expect(onAppend).toHaveBeenCalledTimes(2);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
