// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import {
  actor,
  call,
  context,
  getFlag,
  id,
  item,
  member,
  otherWs,
  rows,
  token,
  update,
  user,
  wsId,
} from '../../items/_office-route-test-fixtures';
import { POST } from './route';

const { generate, consent } = vi.hoisted(() => ({
  generate: vi.fn(),
  consent: vi.fn(),
}));

vi.mock('../generate-office-suggestion', () => ({
  generateOfficeSuggestion: generate,
}));
vi.mock('@tuturuuu/ai/chat/ai-data-consent', () => ({
  enforceAiDataConsent: consent,
}));

const slidesRequest = {
  kind: 'slides_deck',
  input: { outline: 'Quarterly review' },
};

function slides() {
  rows.set(id, { ...item, kind: 'slides', visibility: 'workspace' });
}

describe('Office assist authorization', () => {
  it('rejects unsigned requests even with a share token', async () => {
    slides();
    user.mockResolvedValue({ user: null, authError: null });
    const response = await POST(
      call('POST', '', slidesRequest, token),
      context()
    );
    expect(response.status).toBe(401);
    expect(generate).not.toHaveBeenCalled();
  });

  it.each([
    { canEdit: false, flag: true, workspace: wsId, status: 403 },
    { canEdit: true, flag: false, workspace: wsId, status: 403 },
    { canEdit: true, flag: true, workspace: otherWs, status: 404 },
  ])('denies before provider admission ($status)', async (test) => {
    slides();
    member(true, test.canEdit);
    getFlag.mockResolvedValue(test.flag);
    const response = await POST(
      call('POST', '', slidesRequest),
      context(test.workspace)
    );
    expect(response.status).toBe(test.status);
    expect(generate).not.toHaveBeenCalled();
  });

  it('checks the item kind and consent before generation', async () => {
    slides();
    member(true, true);
    const mismatch = await POST(
      call('POST', '', {
        kind: 'sheets_formula',
        input: { prompt: 'Sum A1:A5' },
      }),
      context()
    );
    expect(mismatch.status).toBe(422);
    consent.mockResolvedValueOnce(new Response(null, { status: 403 }));
    const refused = await POST(call('POST', '', slidesRequest), context());
    expect(refused.status).toBe(403);
    expect(generate).not.toHaveBeenCalled();
  });

  it('passes the authenticated workspace and actor through without updating the item', async () => {
    slides();
    member(true, true);
    generate.mockResolvedValueOnce(Response.json({ applied: false }));
    const request = call('POST', '', slidesRequest);
    const response = await POST(request, context());
    expect(response.status).toBe(200);
    expect(generate).toHaveBeenCalledWith({
      request: slidesRequest,
      wsId,
      actorId: actor,
      signal: request.signal,
    });
    expect(update).not.toHaveBeenCalled();
  });
});
