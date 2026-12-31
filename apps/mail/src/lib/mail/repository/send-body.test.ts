import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createMailDraft: vi.fn(),
  getMailMessage: vi.fn(),
  requireMailboxAccess: vi.fn(),
  sendWorkspaceEmail: vi.fn(),
}));
vi.mock('./bootstrap', () => ({
  requireMailboxAccess: mocks.requireMailboxAccess,
}));
vi.mock('./drafts', () => ({
  createMailDraft: mocks.createMailDraft,
  updateMailDraft: vi.fn(),
}));
vi.mock('./messages', () => ({ getMailMessage: mocks.getMailMessage }));
vi.mock('./attachments', () => ({ loadOutboundAttachments: async () => [] }));
vi.mock('@tuturuuu/email-service', () => ({
  EmailService: {},
  sendWorkspaceEmail: mocks.sendWorkspaceEmail,
}));

const rows: Record<string, unknown> = {
  mail_mailboxes: { domain_id: 'domain', outbound_provider_override: null },
  mail_domains: {
    cloudflare_account_id: null,
    outbound_provider: 'ses',
    status: 'active',
  },
  mail_messages: { id: 'message' },
  mail_outbound_jobs: { id: 'job' },
};
function table(name: string) {
  const answer = { data: rows[name], error: null };
  const query: Record<string, unknown> = {};
  for (const step of ['select', 'insert', 'update', 'eq'])
    query[step] = () => query;
  query.single = async () => answer;
  query.maybeSingle = async () => answer;
  // biome-ignore lint/suspicious/noThenProperty: stands in for a query builder
  query.then = (done: (value: unknown) => unknown) => done(answer);
  return query;
}

beforeEach(() => vi.clearAllMocks());

it.each([
  {
    name: 'empty',
    stored: '',
    html: '<style>.a{}</style>',
    sent: '',
  },
  {
    name: 'not stored yet',
    stored: null,
    html: '<style>.a{}</style><p>Hi</p>',
    sent: '<p>Hi</p>',
  },
  {
    name: 'stored',
    stored: '<p>Hi</p>',
    html: '<style>.a{}</style><p>Hi</p>',
    sent: '<p>Hi</p>',
  },
])('sends the message body: $name', async ({ stored, html, sent }) => {
  mocks.requireMailboxAccess.mockResolvedValue({
    admin: { schema: () => ({ from: table }) },
    mailbox: { address: 'a@example.com', displayName: 'A' },
  });
  mocks.getMailMessage.mockResolvedValue({ id: 'message', status: 'sent' });
  mocks.createMailDraft.mockResolvedValue({
    id: 'message',
    status: 'draft',
    subject: 'Hello',
    bodyHtml: html,
    bodyText: null,
    sanitizedHtml: stored,
  });
  mocks.sendWorkspaceEmail.mockResolvedValue({ success: true });
  const { sendMailMessage } = await import('./send');
  await sendMailMessage({
    ctx: { user: { id: 'user' }, normalizedWsId: 'ws' } as never,
    mailboxId: 'mailbox',
    payload: {
      subject: 'Hello',
      to: ['b@example.com'],
      bodyHtml: html,
    } as never,
  });
  expect(mocks.sendWorkspaceEmail).toHaveBeenCalledOnce();
  expect(mocks.sendWorkspaceEmail.mock.calls[0]?.[1].content.html).toBe(sent);
});
