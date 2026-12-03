import { render } from '@react-email/render';
import { describe, expect, it } from 'vitest';
import WorkspaceInviteEmail from './workspace-invite';

const renderInvite = () =>
  render(
    WorkspaceInviteEmail({
      inviteeName: 'Invitee Name',
      inviterName: 'Inviter Name',
      workspaceName: 'Example Workspace',
      workspaceId: '00000000-0000-0000-0000-000000000000',
    })
  );

describe('WorkspaceInviteEmail layout', () => {
  it('declares a device-width viewport so mobile clients do not lay out at 980px', async () => {
    const html = await renderInvite();

    expect(html).toMatch(
      /<meta content="width=device-width, initial-scale=1" name="viewport"\/>/
    );
  });

  it('lets the card fill the frame up to the 600px email width', async () => {
    const html = await renderInvite();
    const card = html.match(/<table[^>]*style="(max-width:37\.5rem[^"]*)"/);

    expect(card?.[1]).toContain('width:100%');
    expect(card?.[1]).toContain('margin-top:2.5rem');
    expect(card?.[1]).toContain('border-width:1px');
  });

  it('keeps the body free of outer margin and padding', async () => {
    const html = await renderInvite();
    const body = html.match(/<body style="([^"]*)"/);

    expect(body?.[1]).toContain('margin:0');
    expect(body?.[1]).not.toContain('margin-top:auto');
  });
});
