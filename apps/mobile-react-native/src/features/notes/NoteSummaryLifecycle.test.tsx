import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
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
  { id: 'smollm2-360m', verified: true },
];

describe('NoteSummaryReviewSheet lifecycle, stop, and scope fences', () => {
  it('stops active generation and unmounts when locked flips from false to true', async () => {
    const onStop = jest.fn();
    const onGenerate = jest.fn();

    const { getByTestId, rerender, toJSON } = await wrap(
      <NoteSummaryReviewSheet
        visible
        scopeKey="acc-1:ws-1"
        noteId="note-1"
        locked={false}
        canSummarize
        canEditNote
        noteText="Note body"
        installedModels={INSTALLED_MODELS}
        onGenerate={onGenerate}
        onStop={onStop}
        onAppend={jest.fn()}
        onClose={jest.fn()}
      />
    );

    await fireEvent.press(getByTestId('note-summary-generate-button'));
    expect(onGenerate).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider mode="light">
        <NoteSummaryReviewSheet
          visible
          scopeKey="acc-1:ws-1"
          noteId="note-1"
          locked
          noteText="Note body"
          installedModels={INSTALLED_MODELS}
          onGenerate={onGenerate}
          onStop={onStop}
          onAppend={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(onStop).toHaveBeenCalledTimes(1);
    expect(toJSON()).toBeNull();
  });

  it('supports stopping at any time and ignores late pieces for older runs or other notes', async () => {
    const onStop = jest.fn();
    const sinks: NoteSummaryStreamSink[] = [];
    const runIds: string[] = [];

    const { getByTestId, queryByTestId, rerender } = await wrap(
      <NoteSummaryReviewSheet
        visible
        scopeKey="acc-1:ws-1"
        noteId="note-1"
        locked={false}
        canSummarize
        canEditNote
        noteText="Note to summarize"
        installedModels={INSTALLED_MODELS}
        onGenerate={(req, sink) => {
          runIds.push(req.runId);
          sinks.push(sink);
        }}
        onStop={onStop}
        onAppend={jest.fn()}
        onClose={jest.fn()}
      />
    );

    // Stop during preparing
    await fireEvent.press(getByTestId('note-summary-generate-button'));
    expect(getByTestId('note-summary-preparing')).toBeTruthy();
    await fireEvent.press(getByTestId('note-summary-generate-button'));
    expect(onStop).toHaveBeenCalledTimes(1);
    expect(getByTestId('note-summary-stopped-banner')).toBeTruthy();

    // Late piece from stopped run 1 is ignored
    await act(async () => {
      sinks[0]?.pushChunk('Late chunk from run 1');
      sinks[0]?.complete('Late final from run 1');
    });
    expect(queryByTestId('note-summary-editor')).toBeNull();
    expect(queryByTestId('note-summary-stream-text')).toBeNull();

    // Late host run update for stopped run 1 is ignored
    await rerender(
      <ThemeProvider mode="light">
        <NoteSummaryReviewSheet
          visible
          scopeKey="acc-1:ws-1"
          noteId="note-1"
          locked={false}
          canSummarize
          canEditNote
          noteText="Note to summarize"
          installedModels={INSTALLED_MODELS}
          run={{
            runId: runIds[0]!,
            scopeKey: 'acc-1:ws-1',
            noteId: 'note-1',
            modelId: 'qwen3-600m',
            phase: 'ready',
            text: 'Stale stopped run text',
          }}
          onGenerate={(req, sink) => {
            runIds.push(req.runId);
            sinks.push(sink);
          }}
          onStop={onStop}
          onAppend={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(queryByTestId('note-summary-editor')).toBeNull();

    // Start run 2 and ignore late host run piece for another note
    await fireEvent.press(getByTestId('note-summary-generate-button'));
    await rerender(
      <ThemeProvider mode="light">
        <NoteSummaryReviewSheet
          visible
          scopeKey="acc-1:ws-1"
          noteId="note-1"
          locked={false}
          canSummarize
          canEditNote
          noteText="Note to summarize"
          installedModels={INSTALLED_MODELS}
          run={{
            runId: runIds[1]!,
            scopeKey: 'acc-1:ws-1',
            noteId: 'note-other',
            modelId: 'qwen3-600m',
            phase: 'ready',
            text: 'Other note summary leak',
          }}
          onGenerate={jest.fn()}
          onStop={onStop}
          onAppend={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(queryByTestId('note-summary-editor')).toBeNull();

    await act(async () => {
      sinks[1]?.complete('Clean run 2 summary');
    });
    expect(getByTestId('note-summary-editor').props.value).toBe(
      'Clean run 2 summary'
    );
  });

  it('aborts oversized output over 8000 chars and never appends on Discard preview', async () => {
    const onStop = jest.fn();
    const onAppend = jest.fn();
    const onClose = jest.fn();
    let capturedSink: NoteSummaryStreamSink | undefined;

    const { getByTestId, queryByTestId } = await wrap(
      <NoteSummaryReviewSheet
        visible
        scopeKey="acc-1:ws-1"
        noteId="note-1"
        locked={false}
        canSummarize
        canEditNote
        noteText="Note body"
        installedModels={INSTALLED_MODELS}
        onGenerate={(_req, sink) => {
          capturedSink = sink;
        }}
        onStop={onStop}
        onAppend={onAppend}
        onClose={onClose}
      />
    );

    await fireEvent.press(getByTestId('note-summary-generate-button'));
    await act(async () => {
      capturedSink?.pushChunk('z'.repeat(8001));
    });

    expect(onStop).toHaveBeenCalledTimes(1);
    expect(getByTestId('note-summary-error-banner')).toBeTruthy();
    expect(queryByTestId('note-summary-editor')).toBeNull();
    expect(
      getByTestId('note-summary-append-button').props.accessibilityState
        .disabled
    ).toBe(true);

    await fireEvent.press(getByTestId('note-summary-discard-button'));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onAppend).not.toHaveBeenCalled();
  });

  it('starts empty when scopeKey or noteId changes and confirms before Android back with unsaved summary', async () => {
    const onStop = jest.fn();
    const onClose = jest.fn();
    let capturedSink: NoteSummaryStreamSink | undefined;

    const { getByTestId, queryByTestId, rerender, container } = await wrap(
      <NoteSummaryReviewSheet
        visible
        scopeKey="acc-1:ws-1"
        noteId="note-1"
        locked={false}
        canSummarize
        canEditNote
        noteText="First note"
        installedModels={INSTALLED_MODELS}
        onGenerate={(_req, sink) => {
          capturedSink = sink;
        }}
        onStop={onStop}
        onAppend={jest.fn()}
        onClose={onClose}
      />
    );

    await fireEvent.press(getByTestId('note-summary-generate-button'));
    await act(async () => {
      capturedSink?.complete('Summary for note 1');
    });
    expect(getByTestId('note-summary-editor').props.value).toBe(
      'Summary for note 1'
    );

    // Android back asks confirmation when unsaved summary exists
    const modals = container.queryAll(
      (node) => typeof node.props.onRequestClose === 'function'
    );
    await act(async () => {
      modals[0]?.props.onRequestClose?.();
    });
    expect(getByTestId('note-summary-discard-dialog')).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();

    // Switching scopeKey resets all state to empty
    await rerender(
      <ThemeProvider mode="light">
        <NoteSummaryReviewSheet
          visible
          scopeKey="acc-2:ws-2"
          noteId="note-1"
          locked={false}
          canSummarize
          canEditNote
          noteText="First note in ws-2"
          installedModels={INSTALLED_MODELS}
          onGenerate={jest.fn()}
          onStop={onStop}
          onAppend={jest.fn()}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    expect(queryByTestId('note-summary-editor')).toBeNull();
    expect(queryByTestId('note-summary-discard-dialog')).toBeNull();

    // Switching noteId in NoteSummaryHost closes open review sheet
    const host = await wrap(
      <NoteSummaryHost
        scopeKey="acc-1:ws-1"
        noteId="note-1"
        locked={false}
        canSummarize
        canEditNote
        noteText="First note"
        installedModels={INSTALLED_MODELS}
        onGenerate={jest.fn()}
        onAppend={jest.fn()}
      />
    );
    await fireEvent.press(host.getByTestId('note-summary-trigger'));
    expect(host.getByTestId('note-summary-review-sheet')).toBeTruthy();

    await host.rerender(
      <ThemeProvider mode="light">
        <NoteSummaryHost
          scopeKey="acc-1:ws-1"
          noteId="note-2"
          locked={false}
          canSummarize
          canEditNote
          noteText="Second note"
          installedModels={INSTALLED_MODELS}
          onGenerate={jest.fn()}
          onAppend={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(host.queryByTestId('note-summary-review-sheet')).toBeNull();
  });

  it('rejects host-driven runs when archived, unsupported, or referencing an unknown/unverified modelId', async () => {
    const onStop = jest.fn();

    const archivedRes = await wrap(
      <NoteSummaryReviewSheet
        visible
        scopeKey="acc-1:ws-1"
        noteId="note-1"
        locked={false}
        archived
        canSummarize
        canEditNote
        noteText="Archived note"
        installedModels={INSTALLED_MODELS}
        run={{
          runId: 'host-run-archived',
          scopeKey: 'acc-1:ws-1',
          noteId: 'note-1',
          modelId: 'qwen3-600m',
          phase: 'ready',
          text: 'Should not load on archived note',
        }}
        onGenerate={jest.fn()}
        onStop={onStop}
        onAppend={jest.fn()}
        onClose={jest.fn()}
      />
    );
    expect(archivedRes.queryByTestId('note-summary-editor')).toBeNull();

    const unsupportedRes = await wrap(
      <NoteSummaryReviewSheet
        visible
        scopeKey="acc-1:ws-1"
        noteId="note-1"
        locked={false}
        deviceSupported={false}
        canSummarize
        canEditNote
        noteText="Unsupported device note"
        installedModels={INSTALLED_MODELS}
        run={{
          runId: 'host-run-unsupported',
          scopeKey: 'acc-1:ws-1',
          noteId: 'note-1',
          modelId: 'qwen3-600m',
          phase: 'ready',
          text: 'Should not load on unsupported device',
        }}
        onGenerate={jest.fn()}
        onStop={onStop}
        onAppend={jest.fn()}
        onClose={jest.fn()}
      />
    );
    expect(unsupportedRes.queryByTestId('note-summary-editor')).toBeNull();

    const badModelRes = await wrap(
      <NoteSummaryReviewSheet
        visible
        scopeKey="acc-1:ws-1"
        noteId="note-1"
        locked={false}
        canSummarize
        canEditNote
        noteText="Note with unverified run model"
        installedModels={[{ id: 'qwen3-600m', verified: true }]}
        run={{
          runId: 'host-run-bad-model',
          scopeKey: 'acc-1:ws-1',
          noteId: 'note-1',
          modelId: 'unverified-model',
          phase: 'ready',
          text: 'Should be rejected as missingModel',
        }}
        onGenerate={jest.fn()}
        onStop={onStop}
        onAppend={jest.fn()}
        onClose={jest.fn()}
      />
    );
    expect(badModelRes.queryByTestId('note-summary-editor')).toBeNull();
    expect(badModelRes.getByTestId('note-summary-error-banner')).toBeTruthy();
    expect(onStop).toHaveBeenCalledWith({
      runId: 'host-run-bad-model',
      scopeKey: 'acc-1:ws-1',
      noteId: 'note-1',
    });
  });
});
