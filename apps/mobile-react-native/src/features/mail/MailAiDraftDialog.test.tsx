import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { MailAiDraftDialog } from './MailAiDraftDialog';
import { getMaxAiDraftInstructionsLength } from './organizeHelpers';
import type { MailAiDraftResult } from './organizeTypes';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

describe('MailAiDraftDialog', () => {
  it('never replaces typed text automatically: shows review preview first and only applies when chosen', async () => {
    let resolveGenerate!: (result: MailAiDraftResult) => void;
    const onGenerate = jest.fn(
      () =>
        new Promise<MailAiDraftResult>((resolve) => {
          resolveGenerate = resolve;
        })
    );
    const onApply = jest.fn();
    const onClose = jest.fn();

    const { getByTestId, getByText } = await wrap(
      <MailAiDraftDialog
        scopeKey="acct-1:ws-1"
        mailboxId="box-1"
        visible
        canSend
        canUseAiDraft
        currentSubject="Draft subject"
        currentBody="User typed body"
        recipients={['alex@tuturuuu.com', 'incomplete-recipient']}
        onGenerate={onGenerate}
        onApply={onApply}
        onClose={onClose}
      />
    );

    // Blank prompt is refused.
    await fireEvent.press(getByTestId('mail-ai-generate'));
    expect(getByText('Required')).toBeTruthy();
    expect(onGenerate).not.toHaveBeenCalled();

    // Enter instructions and double-tap Generate -> sends once.
    await fireEvent.changeText(
      getByTestId('mail-ai-instructions-input'),
      'Make it friendlier'
    );
    await fireEvent.press(getByTestId('mail-ai-generate'));
    await fireEvent.press(getByTestId('mail-ai-generate'));
    expect(onGenerate).toHaveBeenCalledTimes(1);
    expect(onGenerate).toHaveBeenCalledWith({
      mode: 'rewrite',
      instructions: 'Make it friendlier',
      bodyText: 'User typed body',
      subject: 'Draft subject',
      recipients: ['alex@tuturuuu.com'],
    });

    await act(async () => {
      resolveGenerate({
        subject: 'Friendly follow-up',
        content: 'Hi Alex, thanks again for meeting today.',
      });
      await Promise.resolve();
    });

    // Generating NEVER auto-applies or closes.
    expect(onApply).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(getByTestId('mail-ai-preview')).toBeTruthy();
    expect(getByTestId('mail-ai-preview-subject').props.children).toBe(
      'Friendly follow-up'
    );
    expect(getByTestId('mail-ai-preview-content').props.children).toBe(
      'Hi Alex, thanks again for meeting today.'
    );

    // User chooses Apply -> now onApply fires.
    await fireEvent.press(getByTestId('mail-ai-preview-apply'));
    expect(onApply).toHaveBeenCalledTimes(1);
    expect(onApply).toHaveBeenCalledWith({
      subject: 'Friendly follow-up',
      content: 'Hi Alex, thanks again for meeting today.',
      selectionOnly: false,
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('cancelling preview leaves typed text untouched and edit prompt preserves typed instructions', async () => {
    const onGenerate = jest.fn().mockResolvedValue({
      subject: 'Generated',
      content: 'Proposed text',
    });
    const onApply = jest.fn();
    const onClose = jest.fn();

    const { getByTestId } = await wrap(
      <MailAiDraftDialog
        scopeKey="acct-1:ws-1"
        mailboxId="box-1"
        visible
        canSend
        canUseAiDraft
        currentSubject=""
        currentBody=""
        onGenerate={onGenerate}
        onApply={onApply}
        onClose={onClose}
      />
    );

    await fireEvent.changeText(
      getByTestId('mail-ai-instructions-input'),
      'Short update'
    );
    await fireEvent.press(getByTestId('mail-ai-generate'));
    expect(getByTestId('mail-ai-preview')).toBeTruthy();

    await fireEvent.press(getByTestId('mail-ai-preview-edit-prompt'));
    expect(getByTestId('mail-ai-instructions-input').props.value).toBe(
      'Short update'
    );

    await fireEvent.press(getByTestId('mail-ai-generate'));
    await fireEvent.press(getByTestId('mail-ai-preview-cancel'));
    expect(onApply).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('refuses passage apply if body changed since generation started', async () => {
    const onGenerate = jest.fn().mockResolvedValue({
      subject: 'Ignored subject',
      content: 'Shorter sentence.',
    });
    const onApply = jest.fn();

    const { getByTestId, getByText, queryByTestId, rerender } = await wrap(
      <MailAiDraftDialog
        scopeKey="acct-1:ws-1"
        mailboxId="box-1"
        visible
        canSend
        canUseAiDraft
        currentSubject="Status"
        currentBody="Intro. Long sentence here."
        selectedPassage="Long sentence here."
        onGenerate={onGenerate}
        onApply={onApply}
        onClose={jest.fn()}
      />
    );

    await fireEvent.changeText(
      getByTestId('mail-ai-instructions-input'),
      'Tighten wording'
    );
    await fireEvent.press(getByTestId('mail-ai-generate'));

    // Passage rewrite preview hides subject.
    expect(queryByTestId('mail-ai-preview-subject')).toBeNull();

    // Underlying composer text changes before user presses Apply.
    await rerender(
      <ThemeProvider mode="light">
        <MailAiDraftDialog
          scopeKey="acct-1:ws-1"
          mailboxId="box-1"
          visible
          canSend
          canUseAiDraft
          currentSubject="Status"
          currentBody="User edited this body meanwhile."
          selectedPassage="Long sentence here."
          onGenerate={onGenerate}
          onApply={onApply}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    await fireEvent.press(getByTestId('mail-ai-preview-apply'));
    expect(onApply).not.toHaveBeenCalled();
    expect(getByText('Message changed. Generate again.')).toBeTruthy();
  });

  it('keeps prompt open with typed text on failed generation and asks before discarding unsaved instructions', async () => {
    const onGenerate = jest
      .fn()
      .mockRejectedValueOnce(new Error('AI service unavailable'));
    const onClose = jest.fn();

    const { getByTestId, getByText } = await wrap(
      <MailAiDraftDialog
        scopeKey="acct-1:ws-1"
        mailboxId="box-1"
        visible
        canSend
        canUseAiDraft
        currentSubject=""
        currentBody=""
        onGenerate={onGenerate}
        onApply={jest.fn()}
        onClose={onClose}
      />
    );

    await fireEvent.changeText(
      getByTestId('mail-ai-instructions-input'),
      'Write an agenda'
    );
    await fireEvent.press(getByTestId('mail-ai-generate'));

    expect(getByTestId('mail-ai-error')).toBeTruthy();
    expect(getByText('AI service unavailable')).toBeTruthy();
    expect(getByTestId('mail-ai-instructions-input').props.value).toBe(
      'Write an agenda'
    );

    // Cancel with typed instructions prompts discard confirmation.
    await fireEvent.press(getByTestId('mail-ai-cancel'));
    expect(getByTestId('mail-ai-discard-confirm')).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();

    await fireEvent.press(getByTestId('mail-ai-discard-confirm-button'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('refuses generation offline, enforces no-permission, and drops late response on scope or mailbox change', async () => {
    let resolveLate!: (result: MailAiDraftResult) => void;
    const onGenerate = jest.fn(
      () =>
        new Promise<MailAiDraftResult>((resolve) => {
          resolveLate = resolve;
        })
    );
    const onApply = jest.fn();
    const onClose = jest.fn();

    const { getByTestId, queryByTestId, rerender } = await wrap(
      <MailAiDraftDialog
        scopeKey="acct-1:ws-1"
        mailboxId="box-1"
        visible
        offline
        canSend
        canUseAiDraft
        currentSubject=""
        currentBody=""
        onGenerate={onGenerate}
        onApply={onApply}
        onClose={onClose}
      />
    );

    // Offline refuses generation.
    expect(getByTestId('mail-ai-offline-banner')).toBeTruthy();
    await fireEvent.press(getByTestId('mail-ai-generate'));
    expect(onGenerate).not.toHaveBeenCalled();

    // Online generation started, then mailbox changes before response arrives.
    await rerender(
      <ThemeProvider mode="light">
        <MailAiDraftDialog
          scopeKey="acct-1:ws-1"
          mailboxId="box-1"
          visible
          offline={false}
          canSend
          canUseAiDraft
          currentSubject=""
          currentBody=""
          onGenerate={onGenerate}
          onApply={onApply}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    await fireEvent.changeText(
      getByTestId('mail-ai-instructions-input'),
      'Summarize Q4'
    );
    await fireEvent.press(getByTestId('mail-ai-generate'));

    await rerender(
      <ThemeProvider mode="light">
        <MailAiDraftDialog
          scopeKey="acct-1:ws-1"
          mailboxId="box-2"
          visible
          offline={false}
          canSend
          canUseAiDraft
          currentSubject=""
          currentBody=""
          onGenerate={onGenerate}
          onApply={onApply}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    await act(async () => {
      resolveLate({
        subject: 'Leaked Q4',
        content: 'Confidential summary',
      });
      await Promise.resolve();
    });

    expect(onClose).toHaveBeenCalled();
    expect(queryByTestId('mail-ai-preview')).toBeNull();
    expect(onApply).not.toHaveBeenCalled();

    // No permission hides input and buttons.
    await rerender(
      <ThemeProvider mode="light">
        <MailAiDraftDialog
          scopeKey="acct-1:ws-1"
          mailboxId="box-2"
          visible
          canSend={false}
          currentSubject="Private"
          currentBody="Private body"
          onGenerate={onGenerate}
          onApply={onApply}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    expect(getByTestId('mail-ai-no-permission')).toBeTruthy();
    expect(queryByTestId('mail-ai-instructions-input')).toBeNull();
    expect(queryByTestId('mail-ai-generate')).toBeNull();
  });

  it('defaults canUseAiDraft to false and refuses overlong instructions with the passage-adjusted limit', async () => {
    const onGenerate = jest.fn();
    const { getByTestId, getByText, queryByTestId, rerender } = await wrap(
      <MailAiDraftDialog
        scopeKey="acct-1:ws-1"
        mailboxId="box-1"
        visible
        canSend
        currentSubject="Status"
        currentBody="Body"
        selectedPassage="Body"
        onGenerate={onGenerate}
        onApply={jest.fn()}
        onClose={jest.fn()}
      />
    );

    expect(getByTestId('mail-ai-no-permission')).toBeTruthy();
    expect(queryByTestId('mail-ai-instructions-input')).toBeNull();

    await rerender(
      <ThemeProvider mode="light">
        <MailAiDraftDialog
          scopeKey="acct-1:ws-1"
          mailboxId="box-1"
          visible
          canSend
          canUseAiDraft
          currentSubject="Status"
          currentBody="Body"
          selectedPassage="Body"
          onGenerate={onGenerate}
          onApply={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    const maxPrompt = getMaxAiDraftInstructionsLength('Body');
    const tooLong = 'x'.repeat(maxPrompt + 1);
    await fireEvent.changeText(
      getByTestId('mail-ai-instructions-input'),
      tooLong
    );
    expect(getByTestId('mail-ai-instructions-input').props.value).toBe(tooLong);
    await fireEvent.press(getByTestId('mail-ai-generate'));
    expect(onGenerate).not.toHaveBeenCalled();
    expect(getByText(new RegExp(String(maxPrompt)))).toBeTruthy();
  });
});
