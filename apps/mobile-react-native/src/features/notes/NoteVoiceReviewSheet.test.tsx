import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { NoteVoiceControlsBar } from './NoteVoiceControlsBar';
import { NoteVoiceReviewSections } from './NoteVoiceReviewSections';
import { NoteVoiceReviewSheet } from './NoteVoiceReviewSheet';
import type { NoteVoiceJob } from './partsTypes';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

const COMPLETED_JOB: NoteVoiceJob = {
  id: '11111111-1111-4111-8111-111111111111',
  workspaceId: 'ws-1',
  status: 'completed',
  revision: 4,
  transcript: 'Discuss the release schedule with Minh.',
  artifact: {
    title: 'Release sync',
    summary: 'Discuss release readiness.',
    decisions: ['Ship on Friday'],
    actionItems: [
      {
        task: 'Review deployment',
        owner: 'Minh',
        dueDate: null,
        evidence: 'Discuss the release schedule with Minh.',
      },
    ],
    recommendations: [],
    openQuestions: [],
  },
};

describe('NoteVoiceReviewSheet and controls', () => {
  it('renders nothing and calls no callbacks when locked is true across all voice parts', async () => {
    const onStartRecording = jest.fn();
    const onPlayAudio = jest.fn();
    const onSendAudio = jest.fn();
    const onSave = jest.fn();

    const sheet = await wrap(
      <NoteVoiceReviewSheet
        visible
        scopeKey="acc-1:ws-1"
        noteId="note-1"
        locked
        status="ready"
        workspaceId="ws-1"
        job={COMPLETED_JOB}
        onStartRecording={onStartRecording}
        onPlayAudio={onPlayAudio}
        onSendAudio={onSendAudio}
        onSave={onSave}
        onClose={jest.fn()}
      />
    );
    expect(sheet.toJSON()).toBeNull();
    expect(sheet.queryByText('Discuss release readiness.')).toBeNull();

    const controls = await wrap(
      <NoteVoiceControlsBar
        scopeKey="acc-1:ws-1"
        noteId="note-1"
        locked
        capture={{ status: 'paused', seconds: 12, hasRecording: true }}
        onStartRecording={onStartRecording}
        onPlayAudio={onPlayAudio}
        onSendAudio={onSendAudio}
      />
    );
    expect(controls.toJSON()).toBeNull();

    const sections = await wrap(
      <NoteVoiceReviewSections locked job={COMPLETED_JOB} />
    );
    expect(sections.toJSON()).toBeNull();

    expect(onStartRecording).not.toHaveBeenCalled();
    expect(onPlayAudio).not.toHaveBeenCalled();
    expect(onSendAudio).not.toHaveBeenCalled();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('never starts recording automatically and invokes record, play, and send only on explicit press', async () => {
    const onStartRecording = jest.fn();
    const onPlayAudio = jest.fn();
    const onSendAudio = jest.fn();
    const onResumeRecording = jest.fn();

    const { getByTestId, rerender } = await wrap(
      <NoteVoiceReviewSheet
        visible
        scopeKey="acc-1:ws-1"
        noteId="note-1"
        locked={false}
        status="ready"
        workspaceId="ws-1"
        canUseVoiceNotes
        canSaveNote
        capture={{ status: 'idle', seconds: 0 }}
        onStartRecording={onStartRecording}
        onPlayAudio={onPlayAudio}
        onSendAudio={onSendAudio}
        onSave={jest.fn()}
        onClose={jest.fn()}
      />
    );

    expect(onStartRecording).not.toHaveBeenCalled();
    expect(onPlayAudio).not.toHaveBeenCalled();
    expect(onSendAudio).not.toHaveBeenCalled();

    await fireEvent.press(getByTestId('note-voice-start-recording'));
    expect(onStartRecording).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider mode="light">
        <NoteVoiceReviewSheet
          visible
          scopeKey="acc-1:ws-1"
          noteId="note-1"
          locked={false}
          status="ready"
          workspaceId="ws-1"
          canUseVoiceNotes
          canSaveNote
          capture={{
            status: 'paused',
            seconds: 120,
            levels: [0.2, 0.8],
            hasRecording: true,
          }}
          onResumeRecording={onResumeRecording}
          onPlayAudio={onPlayAudio}
          onSendAudio={onSendAudio}
          onSave={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(getByTestId('note-voice-duration').props.children).toBe('2:00');
    expect(
      getByTestId('note-voice-resume-recording').props.accessibilityState
        .disabled
    ).toBe(true);

    await fireEvent.press(getByTestId('note-voice-play-toggle'));
    expect(onPlayAudio).toHaveBeenCalledTimes(1);

    await fireEvent.press(getByTestId('note-voice-send-audio'));
    expect(onSendAudio).toHaveBeenCalledTimes(1);
  });

  it('shows reviewed text before saving, never replaces existing typed text, and locks double-tap saves', async () => {
    let resolveSave!: () => void;
    const onSave = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveSave = resolve;
        })
    );

    const { getByTestId, getByText } = await wrap(
      <NoteVoiceReviewSheet
        visible
        scopeKey="acc-1:ws-1"
        noteId="note-1"
        locked={false}
        status="ready"
        workspaceId="ws-1"
        canUseVoiceNotes
        canSaveNote
        existingNoteBody="My existing typed notes"
        job={COMPLETED_JOB}
        onSave={onSave}
        onClose={jest.fn()}
      />
    );

    expect(onSave).not.toHaveBeenCalled();
    expect(getByText('Summary')).toBeTruthy();
    expect(getByText('Discuss release readiness.')).toBeTruthy();
    expect(getByTestId('note-voice-text-input').props.value).toContain(
      'Discuss release readiness.'
    );

    await fireEvent.changeText(
      getByTestId('note-voice-text-input'),
      'Reviewed voice text'
    );
    await fireEvent.press(getByTestId('note-voice-save-button'));
    await fireEvent.press(getByTestId('note-voice-save-button'));

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        jobId: COMPLETED_JOB.id,
        title: 'Release sync',
        reviewedText: 'Reviewed voice text',
        combinedBody: 'My existing typed notes\n\nReviewed voice text',
        notePayload: {
          id: COMPLETED_JOB.id,
          title: 'Release sync',
          content: {
            type: 'doc',
            content: [
              {
                type: 'paragraph',
                content: [{ type: 'text', text: 'Reviewed voice text' }],
              },
            ],
          },
        },
      })
    );

    await act(async () => {
      resolveSave();
      await Promise.resolve();
    });
  });

  it('keeps everything typed when save fails, and asks before closing when there is text', async () => {
    const onClose = jest.fn();
    const onSave = jest.fn(async () => {
      throw new Error('server unavailable');
    });

    const { getByTestId, getByLabelText, getByText, container } = await wrap(
      <NoteVoiceReviewSheet
        visible
        scopeKey="acc-1:ws-1"
        noteId="note-1"
        locked={false}
        status="ready"
        workspaceId="ws-1"
        canUseVoiceNotes
        canSaveNote
        job={COMPLETED_JOB}
        onSave={onSave}
        onSaveError={jest.fn()}
        onClose={onClose}
      />
    );

    await fireEvent.changeText(
      getByTestId('note-voice-title-input'),
      'Edited voice title'
    );
    await fireEvent.changeText(
      getByTestId('note-voice-text-input'),
      'Keep this exact edited draft'
    );

    await fireEvent.press(getByTestId('note-voice-save-button'));

    expect(getByTestId('note-voice-save-error')).toBeTruthy();
    expect(getByTestId('note-voice-title-input').props.value).toBe(
      'Edited voice title'
    );
    expect(getByTestId('note-voice-text-input').props.value).toBe(
      'Keep this exact edited draft'
    );
    expect(onClose).not.toHaveBeenCalled();

    // Closing via header Close button asks first.
    await fireEvent.press(getByLabelText('Close'));
    expect(getByTestId('note-voice-discard-dialog')).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();

    // Cancel discard keeps draft open.
    await fireEvent.press(getByText('Cancel'));
    expect(onClose).not.toHaveBeenCalled();

    // Closing via Android hardware back (Modal onRequestClose) also asks first.
    const sheetModal = container.queryAll(
      (node) => typeof node.props.onRequestClose === 'function'
    )[0];
    await act(async () => {
      sheetModal?.props.onRequestClose?.();
    });
    expect(getByTestId('note-voice-discard-dialog')).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();

    await fireEvent.press(getByText('Discard'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('refuses saving silent or review_required jobs, resets on scope change, and enforces no-permission', async () => {
    const onSave = jest.fn();
    const onClose = jest.fn();

    const silentJob: NoteVoiceJob = {
      id: 'job-silent',
      workspaceId: 'ws-1',
      status: 'completed',
      revision: 4,
      transcript: '   ',
      artifact: {},
    };

    const { getByTestId, getByText, queryByText, queryByTestId, rerender } =
      await wrap(
        <NoteVoiceReviewSheet
          visible
          scopeKey="acc-1:ws-1"
          noteId="note-1"
          locked={false}
          status="ready"
          workspaceId="ws-1"
          canUseVoiceNotes
          canSaveNote
          job={silentJob}
          onSave={onSave}
          onClose={onClose}
        />
      );

    expect(getByTestId('note-voice-no-speech')).toBeTruthy();
    expect(
      getByTestId('note-voice-save-button').props.accessibilityState.disabled
    ).toBe(true);
    await fireEvent.press(getByTestId('note-voice-save-button'));
    expect(onSave).not.toHaveBeenCalled();

    // review_required refuses save and auto retry.
    await rerender(
      <ThemeProvider mode="light">
        <NoteVoiceReviewSheet
          visible
          scopeKey="acc-1:ws-1"
          noteId="note-1"
          locked={false}
          status="ready"
          workspaceId="ws-1"
          canUseVoiceNotes
          canSaveNote
          job={{
            ...silentJob,
            id: 'job-rev',
            status: 'review_required',
            transcript: 'Speech',
          }}
          onSave={onSave}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    expect(getByTestId('note-voice-review-required-banner')).toBeTruthy();
    expect(
      getByTestId('note-voice-save-button').props.accessibilityState.disabled
    ).toBe(true);

    // Scope change resets to empty cleanly and rejects mismatched workspace job.
    await rerender(
      <ThemeProvider mode="light">
        <NoteVoiceReviewSheet
          visible
          scopeKey="acc-1:ws-2"
          noteId="note-1"
          locked={false}
          status="ready"
          workspaceId="ws-2"
          canUseVoiceNotes
          canSaveNote
          job={COMPLETED_JOB}
          onSave={onSave}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    expect(queryByText('Discuss release readiness.')).toBeNull();
    expect(getByTestId('note-voice-text-input').props.value).toBe('');

    // no-permission shows only general Notes title, no content or actions.
    await rerender(
      <ThemeProvider mode="light">
        <NoteVoiceReviewSheet
          visible
          scopeKey="acc-1:ws-1"
          noteId="note-1"
          locked={false}
          status="ready"
          canUseVoiceNotes={false}
          workspaceId="ws-1"
          job={COMPLETED_JOB}
          onSave={onSave}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    expect(getByTestId('note-voice-no-permission')).toBeTruthy();
    expect(getByText('Notes')).toBeTruthy();
    expect(queryByText('Review voice note')).toBeNull();
    expect(queryByText('Discuss release readiness.')).toBeNull();
    expect(queryByTestId('note-voice-save-button')).toBeNull();
    expect(queryByTestId('note-voice-controls-bar')).toBeNull();
  });

  it('covers loading, empty, error with retry, offline, closing without text, and named delete confirmation', async () => {
    const onClose = jest.fn();
    const onRetry = jest.fn();
    const onDiscardResult = jest.fn();

    const { getByTestId, getByLabelText, getByText, queryByTestId, rerender } =
      await wrap(
        <NoteVoiceReviewSheet
          visible
          scopeKey="acc-1:ws-1"
          noteId="note-1"
          locked={false}
          status="loading"
          canUseVoiceNotes
          canSaveNote
          onSave={jest.fn()}
          onClose={onClose}
        />
      );
    expect(getByTestId('note-voice-loading')).toBeTruthy();

    await rerender(
      <ThemeProvider mode="light">
        <NoteVoiceReviewSheet
          visible
          scopeKey="acc-1:ws-1"
          noteId="note-1"
          locked={false}
          status="empty"
          canUseVoiceNotes
          canSaveNote
          onSave={jest.fn()}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    expect(getByTestId('note-voice-empty')).toBeTruthy();

    // Closing with no text closes immediately without confirmation dialog.
    await fireEvent.press(getByLabelText('Close'));
    expect(queryByTestId('note-voice-discard-dialog')).toBeNull();
    expect(onClose).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider mode="light">
        <NoteVoiceReviewSheet
          visible
          scopeKey="acc-1:ws-1"
          noteId="note-1"
          locked={false}
          status="error"
          canUseVoiceNotes
          canSaveNote
          onRetry={onRetry}
          onSave={jest.fn()}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    expect(getByTestId('note-voice-error')).toBeTruthy();
    await fireEvent.press(getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider mode="light">
        <NoteVoiceReviewSheet
          visible
          scopeKey="acc-1:ws-1"
          noteId="note-1"
          locked={false}
          status="ready"
          offline
          workspaceId="ws-1"
          canUseVoiceNotes
          canSaveNote
          job={COMPLETED_JOB}
          onDiscardResult={onDiscardResult}
          onSave={jest.fn()}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    expect(getByTestId('note-voice-offline-banner')).toBeTruthy();
    expect(
      getByTestId('note-voice-save-button').props.accessibilityState.disabled
    ).toBe(true);

    // Deleting private voice result asks confirmation with the record's title.
    await fireEvent.press(getByTestId('note-voice-delete-result'));
    expect(getByTestId('note-voice-delete-dialog')).toBeTruthy();
    expect(
      getByText(
        'Delete "Release sync"? Suggestions need your review and are not saved yet.'
      )
    ).toBeTruthy();
  });

  it('defaults voice permissions to false, keeps edited recording pinned when another arrives, saves verbatim formatting, and clears dirty flag after save', async () => {
    const deniedControls = await wrap(
      <NoteVoiceControlsBar
        scopeKey="acc-1:ws-1"
        noteId="note-1"
        locked={false}
        capture={{ status: 'idle', seconds: 0 }}
        onStartRecording={jest.fn()}
      />
    );
    expect(deniedControls.toJSON()).toBeNull();

    const deniedSheet = await wrap(
      <NoteVoiceReviewSheet
        visible
        scopeKey="acc-1:ws-1"
        noteId="note-1"
        locked={false}
        status="ready"
        workspaceId="ws-1"
        job={COMPLETED_JOB}
        onSave={jest.fn()}
        onClose={jest.fn()}
      />
    );
    expect(deniedSheet.getByTestId('note-voice-no-permission')).toBeTruthy();

    const JOB_B: NoteVoiceJob = {
      id: '22222222-2222-4222-8222-222222222222',
      workspaceId: 'ws-1',
      status: 'completed',
      revision: 1,
      transcript: 'Fresh second recording transcript.',
      artifact: {
        title: 'Second recording',
        summary: 'Second summary.',
      },
    };

    const onSave = jest.fn().mockResolvedValue(undefined);
    const onClose = jest.fn();

    const { getByTestId, getByLabelText, queryByTestId, rerender } = await wrap(
      <NoteVoiceReviewSheet
        visible
        scopeKey="acc-1:ws-1"
        noteId="note-1"
        locked={false}
        status="ready"
        workspaceId="ws-1"
        canUseVoiceNotes
        canSaveNote
        job={COMPLETED_JOB}
        onSave={onSave}
        onClose={onClose}
      />
    );

    // Edit job A with indentation and an empty line
    const editedBody = '  First line indented\n\nSecond paragraph';
    await fireEvent.changeText(
      getByTestId('note-voice-text-input'),
      editedBody
    );

    // Another recording (JOB_B) arrives while person has unsaved typed edits -> job A stays open
    await rerender(
      <ThemeProvider mode="light">
        <NoteVoiceReviewSheet
          visible
          scopeKey="acc-1:ws-1"
          noteId="note-1"
          locked={false}
          status="ready"
          workspaceId="ws-1"
          canUseVoiceNotes
          canSaveNote
          job={JOB_B}
          onSave={onSave}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    expect(getByTestId('note-voice-text-input').props.value).toBe(editedBody);

    // Saving submits job A's id and verbatim formatting (with empty line paragraph without content)
    await fireEvent.press(getByTestId('note-voice-save-button'));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        jobId: COMPLETED_JOB.id,
        reviewedText: editedBody,
        notePayload: {
          id: COMPLETED_JOB.id,
          title: 'Release sync',
          content: {
            type: 'doc',
            content: [
              {
                type: 'paragraph',
                content: [{ type: 'text', text: '  First line indented' }],
              },
              { type: 'paragraph' },
              {
                type: 'paragraph',
                content: [{ type: 'text', text: 'Second paragraph' }],
              },
            ],
          },
        },
      })
    );

    // After saving job A, the waiting JOB_B starts with its own text
    await act(async () => {
      await Promise.resolve();
    });
    expect(getByTestId('note-voice-title-input').props.value).toBe(
      'Second recording'
    );
    expect(getByTestId('note-voice-text-input').props.value).toContain(
      'Second summary.'
    );

    // Save JOB_B too; closing right after save does not ask "Discard unsaved changes?"
    await fireEvent.press(getByTestId('note-voice-save-button'));
    await act(async () => {
      await Promise.resolve();
    });
    await fireEvent.press(getByLabelText('Close'));
    expect(queryByTestId('note-voice-discard-dialog')).toBeNull();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
