import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { PictureHosts, ThemeProvider } from '../../ui';
import { AssistantCreationHoldBanner } from './AssistantCreationHoldControls';
import { AssistantFormattedAnswer } from './AssistantFormattedAnswer';
import {
  AssistantGeneratedImageCard,
  AssistantSourceLinkItem,
} from './AssistantMediaAndSources';
import { AssistantMessageReactionsBar } from './AssistantMessageReactionsBar';
import { AssistantRenderUiCard } from './AssistantRenderUiCard';

function renderWithTheme(ui: React.ReactElement) {
  return render(
    <PictureHosts value={['external.example', 'storage.tuturuuu.com']}>
      <ThemeProvider>{ui}</ThemeProvider>
    </PictureHosts>
  );
}

const OWN_MEDIA = (url: string) =>
  url.startsWith('https://storage.tuturuuu.com/');

describe('mira-chat safety regressions', () => {
  it('loads Mira answer markdown images, generated images, and form Avatars only when isOwnMediaUrl returns true', async () => {
    const mdAllowed = await renderWithTheme(
      <AssistantFormattedAnswer
        scopeKey="acct:ws-1"
        conversationId="c-1"
        content="Here is ![Own chart](https://storage.tuturuuu.com/chart.png) and ![External tracker](https://evil.example/pixel.png)"
        isOwnMediaUrl={OWN_MEDIA}
      />
    );
    const mdImages = mdAllowed.container.queryAll(
      (node) => node.type === 'Image'
    );
    expect(mdImages).toHaveLength(1);
    expect(mdImages[0]?.props.source).toEqual({
      uri: 'https://storage.tuturuuu.com/chart.png',
    });
    expect(mdAllowed.getByText(/External tracker/)).toBeTruthy();

    // Missing isOwnMediaUrl loads nothing and falls back to text.
    const mdMissing = await renderWithTheme(
      <AssistantFormattedAnswer
        scopeKey="acct:ws-1"
        conversationId="c-1"
        content="![Own chart](https://storage.tuturuuu.com/chart.png)"
        isOwnMediaUrl={undefined as unknown as (url: string) => boolean}
      />
    );
    expect(
      mdMissing.container.queryAll((node) => node.type === 'Image')
    ).toHaveLength(0);
    expect(mdMissing.getByText('Own chart')).toBeTruthy();

    // Generated image respects isOwnMediaUrl.
    const genBlocked = await renderWithTheme(
      <AssistantGeneratedImageCard
        scopeKey="acct:ws-1"
        image={{
          id: 'img-1',
          imageUrl: 'https://external.example/gen.png',
          alt: 'Sunset diagram',
        }}
        isOwnMediaUrl={OWN_MEDIA}
      />
    );
    expect(
      genBlocked.container.queryAll((node) => node.type === 'Image')
    ).toHaveLength(0);
    expect(genBlocked.getByText('Sunset diagram')).toBeTruthy();

    const genAllowed = await renderWithTheme(
      <AssistantGeneratedImageCard
        scopeKey="acct:ws-1"
        image={{
          id: 'img-2',
          imageUrl: 'https://storage.tuturuuu.com/gen.png',
          alt: 'Own diagram',
        }}
        isOwnMediaUrl={OWN_MEDIA}
      />
    );
    expect(
      genAllowed.container.queryAll((node) => node.type === 'Image')
    ).toHaveLength(1);

    // Form Avatar loads uri only when isOwnMediaUrl returns true; otherwise initials only.
    const avatarSpec = (src: string) => ({
      root: 'av',
      elements: {
        av: {
          type: 'Avatar',
          props: { src, fallback: 'Minh Tran' },
        },
      },
    });

    const avatarBlocked = await renderWithTheme(
      <AssistantRenderUiCard
        scopeKey="acct:ws-1"
        output={avatarSpec('https://external.example/avatar.png')}
        isOwnMediaUrl={OWN_MEDIA}
      />
    );
    expect(
      avatarBlocked.container.queryAll((node) => node.type === 'Image')
    ).toHaveLength(0);

    const avatarAllowed = await renderWithTheme(
      <AssistantRenderUiCard
        scopeKey="acct:ws-1"
        output={avatarSpec('https://storage.tuturuuu.com/avatar.png')}
        isOwnMediaUrl={OWN_MEDIA}
      />
    );
    expect(
      avatarAllowed.container.queryAll((node) => node.type === 'Image')
    ).toHaveLength(1);
  });

  it('prevents spoofed host titles in AssistantSourceLinkItem', async () => {
    const view1 = await renderWithTheme(
      <AssistantSourceLinkItem
        url="https://evil.example/phish"
        title="https://bank.example/evil.example"
        onRequestOpenLink={jest.fn()}
      />
    );
    expect(view1.getByText('evil.example')).toBeTruthy();
    expect(view1.queryByText(/bank\.example/)).toBeNull();

    const view2 = await renderWithTheme(
      <AssistantSourceLinkItem
        url="https://evil.example/phish"
        title="evil.example.bank.example"
        onRequestOpenLink={jest.fn()}
      />
    );
    expect(view2.getByText('evil.example')).toBeTruthy();
    expect(view2.queryByText(/bank\.example/)).toBeNull();
  });

  it('sends pre-filled visible render_ui values, prefers visible fields over hidden submitParams, validates ISO dates and 5-file cap across every file field', async () => {
    const onAction = jest.fn();

    // Pre-filled visible amount (42) overrides hidden submitParams amount (999).
    const prefillSpec = {
      root: 'form',
      elements: {
        form: {
          type: 'Form',
          props: {
            title: 'Expense',
            submitAction: 'log_transaction',
            submitParams: { amount: 999, walletId: 'w-1' },
          },
          children: ['amount'],
        },
        amount: {
          type: 'Input',
          props: { name: 'amount', label: 'Amount', value: '42' },
        },
      },
    };
    const prefillView = await renderWithTheme(
      <AssistantRenderUiCard
        scopeKey="acct:ws-1"
        output={prefillSpec}
        isOwnMediaUrl={OWN_MEDIA}
        canManage
        onAction={onAction}
      />
    );
    await fireEvent.press(
      prefillView.getByTestId('assistant-render-ui-form-submit-form')
    );
    expect(prefillView.getByText('42')).toBeTruthy();
    expect(prefillView.queryByText('999')).toBeNull();
    await fireEvent.press(prefillView.getByText('Apply change'));
    expect(onAction).toHaveBeenCalledWith(
      expect.objectContaining({ amount: 42, walletId: 'w-1' })
    );

    // Time tracking request: rejects non-ISO date, enforces max 5 files, collects from any file field.
    onAction.mockClear();
    const ttSpec = {
      root: 'form',
      elements: {
        form: {
          type: 'Form',
          props: {
            title: 'Missed time',
            submitAction: 'create_time_tracking_request',
            submitParams: {
              title: 'Client call',
              startTime: 'not-a-date',
              endTime: '2026-03-01T10:00:00Z',
            },
          },
          children: ['start', 'receipt', 'proof'],
        },
        start: {
          type: 'Input',
          props: { name: 'startTime', label: 'Start', value: 'not-a-date' },
        },
        receipt: { type: 'FileAttachmentInput', props: { name: 'receipt' } },
        proof: { type: 'FileAttachmentInput', props: { name: 'proof' } },
      },
    };

    const pickMap: Record<string, string[]> = {
      receipt: ['/a.png', '/b.png', '/c.png'],
      proof: ['/d.png', '/e.png', '/f.png'],
    };
    const ttView = await renderWithTheme(
      <AssistantRenderUiCard
        scopeKey="acct:ws-1"
        output={ttSpec}
        isOwnMediaUrl={OWN_MEDIA}
        canManage
        onAction={onAction}
        onPickFiles={(fieldKey) => pickMap[fieldKey] ?? []}
      />
    );

    // Invalid date blocks confirmation.
    await fireEvent.press(
      ttView.getByTestId('assistant-render-ui-form-submit-form')
    );
    expect(
      ttView.queryByTestId('assistant-tool-change-confirm-dialog')
    ).toBeNull();

    // Fix startTime to valid ISO date, pick 6 files total -> blocked by 5-file cap.
    await fireEvent.changeText(
      ttView.getByTestId('assistant-render-ui-input-startTime'),
      '2026-03-01T08:00:00Z'
    );
    await fireEvent.press(
      ttView.getByTestId('assistant-render-ui-file-pick-receipt')
    );
    await fireEvent.press(
      ttView.getByTestId('assistant-render-ui-file-pick-proof')
    );
    await fireEvent.press(
      ttView.getByTestId('assistant-render-ui-form-submit-form')
    );
    expect(
      ttView.queryByTestId('assistant-tool-change-confirm-dialog')
    ).toBeNull();

    // Reduce proof to 2 files (5 total across receipt + proof) -> succeeds with all 5 paths.
    pickMap.proof = ['/d.png', '/e.png'];
    await fireEvent.press(
      ttView.getByTestId('assistant-render-ui-file-pick-proof')
    );
    await fireEvent.press(
      ttView.getByTestId('assistant-render-ui-form-submit-form')
    );
    expect(
      ttView.getByTestId('assistant-tool-change-confirm-dialog')
    ).toBeTruthy();
    await fireEvent.press(ttView.getByText('Apply change'));
    expect(onAction).toHaveBeenCalledWith(
      expect.objectContaining({
        startTime: '2026-03-01T08:00:00.000Z',
        endTime: '2026-03-01T10:00:00.000Z',
        imageLocalPaths: ['/a.png', '/b.png', '/c.png', '/d.png', '/e.png'],
      })
    );
  });

  it('defaults omitted permissions to false on render_ui, reactions bar, and creation hold banner', async () => {
    const onReact = jest.fn();
    const reactionsView = await renderWithTheme(
      <AssistantMessageReactionsBar
        scopeKey="acct:ws-1"
        messageId="m-1"
        reactions={[{ emoji: '\u{1f44d}', count: 1, userIds: [] }]}
        onToggleReaction={onReact}
      />
    );
    await fireEvent.press(
      reactionsView.getByTestId('assistant-reaction-m-1-like')
    );
    expect(onReact).not.toHaveBeenCalled();

    const holdView = await renderWithTheme(
      <AssistantCreationHoldBanner
        scopeKey="acct:ws-1"
        visible
        onCheckHistory={jest.fn()}
        onStartNewChat={jest.fn()}
      />
    );
    expect(
      holdView.queryByTestId('assistant-creation-hold-history')
    ).toBeNull();
    expect(holdView.queryByTestId('assistant-creation-hold-new')).toBeNull();
  });
});
