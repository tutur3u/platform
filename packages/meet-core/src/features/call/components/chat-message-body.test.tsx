// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';

vi.mock(
  'next/dynamic',
  () => import('../../../../../../apps/meet/src/runtime/next-dynamic')
);
// The renderer chunk never arrives, like a slow or stalled network.
vi.mock('@tuturuuu/ui/chat/ai-message-markdown', () => new Promise(() => {}));

const { ChatMessageBody } = await import('./chat-message-body');

afterEach(cleanup);

it('shows the message text while the markdown renderer is still loading', async () => {
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <ul>
        <li>
          <ChatMessageBody body={'Hello **team**\nsecond line'} />
        </li>
        <li>
          <ChatMessageBody assistant body="An answer from Mira" />
        </li>
      </ul>
    </NextIntlClientProvider>
  );
  expect(
    await screen.findByText(/Hello \*\*team\*\*\s+second line/)
  ).toBeTruthy();
  expect(screen.getByText('An answer from Mira')).toBeTruthy();
});
