import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import {
  AssistantAttachmentSheet,
  AssistantCaptureSheet,
} from './AssistantAttachmentSheet';
import { AssistantAttachmentStrip } from './AssistantAttachmentStrip';
import {
  AssistantCreationHoldBanner,
  AssistantNewChatConfirmationDialog,
} from './AssistantCreationHoldControls';
import { AssistantFormattedAnswer } from './AssistantFormattedAnswer';
import { AssistantInlineVoiceBar } from './AssistantInlineVoiceBar';
import {
  ASSISTANT_REACTIONS,
  AssistantMessageActionsSheet,
  AssistantMessageReactionsBar,
} from './AssistantMessageReactionsBar';
import { AssistantOrderedMessageParts } from './AssistantOrderedMessageParts';
import { AssistantRenderUiCard } from './AssistantRenderUiCard';
import type { AssistantChatAttachment, SafeToolLink } from './chatTypes';

function renderWithTheme(ui: React.ReactElement) {
  return render(<ThemeProvider>{ui}</ThemeProvider>);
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

const OWN_MEDIA = (url: string) =>
  url.startsWith('https://storage.tuturuuu.com/');

describe('AssistantFormattedAnswer & AssistantOrderedMessageParts', () => {
  it('treats HTML as plain text, enforces HTTPS non-local links with host, and handles Mermaid safely', async () => {
    const opened: SafeToolLink[] = [];
    const content = [
      '<script>alert(1)</script>',
      'Visit [Docs](https://docs.tuturuuu.com/help) and [https://bank.example](https://phish.example/steal).',
      'Blocked: [HTTP](http://tuturuuu.com) [Local](https://127.0.0.1/admin) [LAN](https://192.168.1.1/r) [v6](https://[::1]/x) [mDNS](https://nas.local/f).',
      '```mermaid',
      'graph TD; A-->B;',
      '```',
    ].join('\n\n');

    const { getByText, getByTestId, queryByText } = await renderWithTheme(
      <AssistantFormattedAnswer
        scopeKey="acct:ws-1"
        conversationId="c-1"
        content={content}
        isOwnMediaUrl={OWN_MEDIA}
        onRequestOpenLink={(link) => opened.push(link)}
      />
    );

    // Raw HTML stays literal text.
    expect(getByText('<script>alert(1)</script>')).toBeTruthy();

    // Valid HTTPS link displays its host and fires callback only on tap.
    const docsLink = getByText('Docs (docs.tuturuuu.com)');
    expect(opened).toHaveLength(0);
    await fireEvent.press(docsLink);
    expect(opened).toEqual([
      { href: 'https://docs.tuturuuu.com/help', host: 'docs.tuturuuu.com' },
    ]);

    // Spoofed link text shows real host instead of fake bank domain.
    expect(getByText('phish.example')).toBeTruthy();
    expect(queryByText('https://bank.example')).toBeNull();

    // Unsafe / non-HTTPS / local links never invoke callback.
    await fireEvent.press(getByText(/Blocked:/));
    expect(opened).toHaveLength(1);

    // Mermaid renders as plain source card and expands to fullscreen sheet.
    expect(getByText('graph TD; A-->B;')).toBeTruthy();
    await fireEvent.press(
      getByTestId('assistant-formatted-answer-mermaid-expand-3')
    );
    expect(getByTestId('assistant-mermaid-fullscreen-sheet')).toBeTruthy();
  });

  it('renders unknown message part types as plain text without crashing', async () => {
    const { getByTestId, getByText } = await renderWithTheme(
      <AssistantOrderedMessageParts
        scopeKey="acct:ws-1"
        conversationId="c-1"
        messageId="m-1"
        isOwnMediaUrl={OWN_MEDIA}
        parts={[
          { type: 'text', text: 'Answer text' },
          {
            type: 'experimental-widget',
            output: { info: 'Safe fallback text' },
          },
        ]}
      />
    );

    expect(getByText('Answer text')).toBeTruthy();
    expect(getByTestId('assistant-unknown-part-1')).toBeTruthy();
    expect(getByText(/Safe fallback text/)).toBeTruthy();
  });
});

describe('AssistantRenderUiCard', () => {
  it('shows exact fields before data-changing action, locks double-tap, and resets on scope change', async () => {
    const deferred = createDeferred();
    const onAction = jest.fn(() => deferred.promise);

    const spec = {
      root: 'form',
      elements: {
        form: {
          type: 'Form',
          props: {
            title: 'Log expense',
            submitAction: 'log_transaction',
            submitParams: { walletId: 'wallet-main' },
          },
          children: ['amount', 'desc'],
        },
        amount: {
          type: 'Input',
          props: { name: 'amount', label: 'Amount', type: 'number' },
        },
        desc: {
          type: 'Input',
          props: { name: 'description', label: 'Description' },
        },
      },
    };

    const { getByTestId, getByText, queryByTestId, rerender } =
      await renderWithTheme(
        <AssistantRenderUiCard
          scopeKey="acct:ws-1"
          conversationId="c-1"
          output={spec}
          isOwnMediaUrl={OWN_MEDIA}
          canManage
          onAction={onAction}
        />
      );

    await fireEvent.changeText(
      getByTestId('assistant-render-ui-input-amount'),
      '100,50'
    );
    await fireEvent.changeText(
      getByTestId('assistant-render-ui-input-description'),
      'Team lunch'
    );

    // Tapping Submit opens confirmation showing every field that would change (including submitParams).
    await fireEvent.press(getByTestId('assistant-render-ui-form-submit-form'));
    expect(onAction).not.toHaveBeenCalled();
    expect(getByTestId('assistant-tool-change-confirm-dialog')).toBeTruthy();
    expect(getByText('100.5')).toBeTruthy();
    expect(getByText('wallet-main')).toBeTruthy();
    expect(getByText('Team lunch')).toBeTruthy();

    // Double-tapping Confirm fires once while locked.
    const confirmBtn = getByText('Apply change');
    await fireEvent.press(confirmBtn);
    await fireEvent.press(confirmBtn);
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(onAction).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'log_transaction',
        amount: 100.5,
        walletId: 'wallet-main',
        description: 'Team lunch',
      })
    );

    await act(async () => {
      deferred.resolve();
      await deferred.promise;
    });

    // Changing scopeKey clears form inputs and closes dialog.
    await rerender(
      <ThemeProvider>
        <AssistantRenderUiCard
          scopeKey="acct:ws-2"
          conversationId="c-1"
          output={spec}
          isOwnMediaUrl={OWN_MEDIA}
          canManage
          onAction={onAction}
        />
      </ThemeProvider>
    );
    expect(getByTestId('assistant-render-ui-input-amount').props.value).toBe(
      ''
    );
    expect(queryByTestId('assistant-tool-change-confirm-dialog')).toBeNull();
  });

  it('sends only files the person picked and shows readable names', async () => {
    const onAction = jest.fn();
    const spec = {
      root: 'form',
      elements: {
        form: {
          type: 'Form',
          props: {
            title: 'Request',
            submitAction: 'create_time_tracking_request',
            submitParams: {
              title: 'Late entry',
              startTime: '2026-03-01T08:00:00Z',
              endTime: '2026-03-01T09:00:00Z',
              categoryId: 'category-1',
              evidence: ['/not/picked.png'],
              attachments: ['/also/not/picked.png'],
            },
          },
          children: ['files'],
        },
        files: { type: 'FileAttachmentInput', props: { name: 'evidence' } },
      },
    };

    const { getByTestId, getByText } = await renderWithTheme(
      <AssistantRenderUiCard
        scopeKey="acct:ws-1"
        conversationId="c-1"
        output={spec}
        isOwnMediaUrl={OWN_MEDIA}
        canManage
        onAction={onAction}
        onPickFiles={() => ['/picked/photo.png']}
        resolveFieldName={(key, value) =>
          key === 'categoryId' && value === 'category-1' ? 'Design' : null
        }
      />
    );

    await fireEvent.press(getByTestId('assistant-render-ui-form-submit-form'));
    expect(getByText('Design')).toBeTruthy();
    await fireEvent.press(getByText('Apply change'));
    expect(onAction).toHaveBeenLastCalledWith(
      expect.objectContaining({ imageLocalPaths: [] })
    );

    await fireEvent.press(
      getByTestId('assistant-render-ui-file-pick-evidence')
    );
    await fireEvent.press(getByTestId('assistant-render-ui-form-submit-form'));
    await fireEvent.press(getByText('Apply change'));
    expect(onAction).toHaveBeenLastCalledWith(
      expect.objectContaining({ imageLocalPaths: ['/picked/photo.png'] })
    );
  });

  it('sends only visible words to Mira and shows a form before it is sent', async () => {
    const onAction = jest.fn();
    const form = (props: Record<string, unknown>) => ({
      root: 'form',
      elements: {
        form: { type: 'Form', props, children: ['note'] },
        note: {
          type: 'Input',
          props: { name: 'hidden_field_name', label: 'Note' },
        },
      },
    });
    const card = (output: unknown) => (
      <AssistantRenderUiCard
        scopeKey="acct:ws-1"
        conversationId="c-1"
        output={output}
        isOwnMediaUrl={OWN_MEDIA}
        canManage
        onAction={onAction}
      />
    );

    const screen = await renderWithTheme(
      card(
        form({
          submitLabel: 'Continue',
          submitAction: '__ui_action__',
          submitParams: { id: 'hidden request', label: 'hidden label' },
        })
      )
    );
    await fireEvent.press(
      screen.getByTestId('assistant-render-ui-form-submit-form')
    );
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(onAction.mock.calls[0])).toContain('Continue');
    expect(JSON.stringify(onAction.mock.calls[0])).not.toContain('hidden');

    onAction.mockClear();
    await screen.rerender(
      <ThemeProvider>
        {card(form({ submitAction: 'submit_form' }))}
      </ThemeProvider>
    );
    await fireEvent.changeText(
      screen.getByTestId('assistant-render-ui-input-hidden_field_name'),
      'Hello'
    );
    await fireEvent.press(
      screen.getByTestId('assistant-render-ui-form-submit-form')
    );
    expect(onAction).not.toHaveBeenCalled();
    expect(screen.getByText(/Hidden field name.*Hello/i)).toBeTruthy();
    await fireEvent.press(screen.getByText('Send'));
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it('degrades unknown render_ui element types and cycles to plain text without crashing', async () => {
    const cyclicSpec = {
      root: 'a',
      elements: {
        a: { type: 'Stack', props: {}, children: ['b', 'c'] },
        b: { type: 'MysteryWidget', props: { summary: 'Unknown card data' } },
        c: { type: 'Stack', props: {}, children: ['a'] },
      },
    };
    const { getByTestId, getByText } = await renderWithTheme(
      <AssistantRenderUiCard
        scopeKey="acct:ws-1"
        conversationId="c-1"
        output={cyclicSpec}
        isOwnMediaUrl={OWN_MEDIA}
      />
    );
    expect(getByTestId('assistant-render-ui-unknown-b')).toBeTruthy();
    expect(getByText(/Unknown card data/)).toBeTruthy();
  });
});

describe('AssistantAttachmentStrip, sheets, voice bar, reactions, and creation hold', () => {
  it('shows attachment metadata, blocks spoofed media, locks retry, and confirms document host', async () => {
    const retryDeferred = createDeferred();
    const onRetry = jest.fn(() => retryDeferred.promise);
    const onOpenDoc = jest.fn();

    const attachments: readonly AssistantChatAttachment[] = [
      {
        id: 'a-up',
        name: 'photo.png',
        size: 1024,
        type: 'image/png',
        previewUrl: 'https://cdn.tuturuuu.com/photo.png',
        uploadState: 'uploading',
        uploadProgress: 0.4,
      },
      {
        id: 'a-spoof',
        name: 'fake.html',
        size: 512,
        type: 'image/png',
        localPath: '/tmp/fake.html',
        uploadState: 'uploaded',
      },
      {
        id: 'a-fail',
        name: 'voice.m4a',
        size: 4096,
        type: 'audio/mp4',
        uploadState: 'error',
        failure: 'network',
      },
      {
        id: 'a-big',
        name: 'huge.zip',
        size: 40 * 1024 * 1024,
        type: 'application/zip',
        uploadState: 'error',
        failure: 'tooLarge',
      },
      {
        id: 'a-doc',
        name: 'spec.pdf',
        size: 8192,
        type: 'application/pdf',
        signedUrl: 'https://files.tuturuuu.com/spec.pdf',
        uploadState: 'uploaded',
      },
    ];

    const { getByTestId, queryByTestId, getByText } = await renderWithTheme(
      <AssistantAttachmentStrip
        scopeKey="acct:ws-1"
        conversationId="c-1"
        attachments={attachments}
        onRetry={onRetry}
        onOpenDocument={onOpenDoc}
      />
    );

    // Upload spinner wins over thumbnail.
    expect(getByTestId('assistant-attachment-spinner-a-up')).toBeTruthy();
    expect(queryByTestId('assistant-attachment-thumb-a-up')).toBeNull();
    expect(getByText('40%')).toBeTruthy();

    // Spoofed HTML claiming image/png shows mismatch badge and no image thumbnail.
    expect(getByTestId('assistant-attachment-mismatch-a-spoof')).toBeTruthy();
    expect(queryByTestId('assistant-attachment-thumb-a-spoof')).toBeNull();

    // Retryable failure locks against double-tap; non-retryable tooLarge omits Retry.
    await fireEvent.press(getByTestId('assistant-attachment-retry-a-fail'));
    await fireEvent.press(getByTestId('assistant-attachment-retry-a-fail'));
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(queryByTestId('assistant-attachment-retry-a-big')).toBeNull();

    await act(async () => {
      retryDeferred.resolve();
      await retryDeferred.promise;
    });

    // Document tap confirms host before calling callback.
    await fireEvent.press(getByTestId('assistant-attachment-a-doc'));
    expect(onOpenDoc).not.toHaveBeenCalled();
    expect(getByTestId('assistant-attachment-link-dialog')).toBeTruthy();
    await fireEvent.press(getByText('Open'));
    expect(onOpenDoc).toHaveBeenCalledWith(
      'https://files.tuturuuu.com/spec.pdf',
      'files.tuturuuu.com'
    );
  });

  it('closes attachment and capture sheets on scope change and hides camera when unsupported', async () => {
    const onClose = jest.fn();
    const { rerender, queryByTestId, getByTestId } = await renderWithTheme(
      <AssistantCaptureSheet
        scopeKey="acct:ws-1"
        conversationId="c-1"
        visible
        cameraSupported={false}
        onClose={onClose}
        onCapturePhoto={jest.fn()}
        onCaptureVideo={jest.fn()}
        onCaptureAudio={jest.fn()}
      />
    );
    expect(queryByTestId('assistant-capture-photo')).toBeNull();
    expect(queryByTestId('assistant-capture-video')).toBeNull();
    expect(getByTestId('assistant-capture-audio')).toBeTruthy();

    await rerender(
      <ThemeProvider>
        <AssistantCaptureSheet
          scopeKey="acct:ws-2"
          conversationId="c-1"
          visible
          cameraSupported={false}
          onClose={onClose}
          onCaptureAudio={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(onClose).toHaveBeenCalledTimes(1);

    const onCloseAttach = jest.fn();
    const attachView = await renderWithTheme(
      <AssistantAttachmentSheet
        scopeKey="acct:ws-1"
        conversationId="c-1"
        visible
        hasAttachments={false}
        onClose={onCloseAttach}
        onPickFiles={jest.fn()}
        onPickGalleryMedia={jest.fn()}
      />
    );
    expect(attachView.queryByTestId('assistant-attach-clear')).toBeNull();
  });

  it('controls inline voice bar states, 120s resume cap, and double-tap send lock', async () => {
    const sendDeferred = createDeferred();
    const onSendNow = jest.fn(() => sendDeferred.promise);
    const onResume = jest.fn();

    const { getByTestId } = await renderWithTheme(
      <AssistantInlineVoiceBar
        scopeKey="acct:ws-1"
        conversationId="c-1"
        state={{
          status: 'paused',
          seconds: 120,
          levels: [0.3, 0.7],
        }}
        onCancel={jest.fn()}
        onPause={jest.fn()}
        onResume={onResume}
        onRestart={jest.fn()}
        onAttach={jest.fn()}
        onSendNow={onSendNow}
      />
    );

    expect(getByTestId('assistant-voice-timer').props.children).toBe('2:00');
    await fireEvent.press(getByTestId('assistant-voice-resume'));
    expect(onResume).not.toHaveBeenCalled();

    await fireEvent.press(getByTestId('assistant-voice-send'));
    await fireEvent.press(getByTestId('assistant-voice-send'));
    expect(onSendNow).toHaveBeenCalledTimes(1);

    await act(async () => {
      sendDeferred.resolve();
      await sendDeferred.promise;
    });
  });

  it('handles message reactions, refreshRequired guard, draft omission, and creation hold flows', async () => {
    const onReact = jest.fn();
    const onRefresh = jest.fn();
    const likeValue = ASSISTANT_REACTIONS[0]!.value;

    const reactionsView = await renderWithTheme(
      <AssistantMessageReactionsBar
        scopeKey="acct:ws-1"
        conversationId="c-1"
        messageId="m-1"
        actorId="u-1"
        reactions={[{ emoji: likeValue, count: 2, userIds: ['u-1', 'u-2'] }]}
        reactionRefreshRequired
        onToggleReaction={onReact}
        onRefreshReactions={onRefresh}
      />
    );
    await fireEvent.press(
      reactionsView.getByTestId('assistant-refresh-reactions-m-1')
    );
    expect(onRefresh).toHaveBeenCalledWith('m-1');
    expect(onReact).not.toHaveBeenCalled();

    // Draft (non-persisted) message actions omit reactions and reply.
    const draftSheet = await renderWithTheme(
      <AssistantMessageActionsSheet
        scopeKey="acct:ws-1"
        conversationId="c-1"
        visible
        messageId="draft-1"
        isPersisted={false}
        canCopy
        canReply
        canReact
        canRefreshReactions={false}
        canReport={false}
        selectedReactionValues={[]}
        onClose={jest.fn()}
        onCopy={jest.fn()}
        onReply={jest.fn()}
        onReact={jest.fn()}
      />
    );
    expect(draftSheet.getByTestId('assistant-action-copy')).toBeTruthy();
    expect(
      draftSheet.queryByTestId('assistant-actions-reactions-row')
    ).toBeNull();
    expect(draftSheet.queryByTestId('assistant-action-reply')).toBeNull();

    // Creation hold banner exposes all 3 actions and confirmation dialog exposes 3 choices.
    const onHistory = jest.fn();
    const onStartNew = jest.fn();
    const holdView = await renderWithTheme(
      <AssistantCreationHoldBanner
        scopeKey="acct:ws-1"
        attemptId="att-1"
        visible
        canViewHistory
        canStartNewChat
        onCheckHistory={onHistory}
        onStartNewChat={onStartNew}
      />
    );
    await fireEvent.press(
      holdView.getByTestId('assistant-creation-hold-history')
    );
    await fireEvent.press(holdView.getByTestId('assistant-creation-hold-new'));
    expect(onHistory).toHaveBeenCalledTimes(1);
    expect(onStartNew).toHaveBeenCalledTimes(1);

    const dialogView = await renderWithTheme(
      <AssistantNewChatConfirmationDialog
        scopeKey="acct:ws-1"
        conversationId={null}
        visible
        canViewHistory
        onCancel={jest.fn()}
        onInspectHistory={onHistory}
        onConfirmNewChat={onStartNew}
      />
    );
    expect(
      dialogView.getByTestId('assistant-new-chat-inspect-history')
    ).toBeTruthy();
    expect(dialogView.getByText('Start a new chat')).toBeTruthy();
    expect(dialogView.getByText('Cancel')).toBeTruthy();
  });
});
