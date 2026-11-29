import { enforceAiDataConsent } from '@tuturuuu/ai/chat/ai-data-consent';
import { officeItemRoute, requireOfficeActor } from '@/lib/office/http';
import { officeBody } from '@/lib/office/input';
import { notFound, OfficeHttpError } from '@/lib/office/response';
import { generateOfficeSuggestion } from '../generate-office-suggestion';
import { requestSchema } from '../request';

export const POST = officeItemRoute('canEdit', async (context) => {
  const { actorId, wsId, req, viewer } = requireOfficeActor(context);
  const { item } = context;
  if (!viewer.workspaceMember) throw new OfficeHttpError('forbidden');
  if (item.kind !== 'slides' && item.kind !== 'sheet') notFound();

  const request = await officeBody(requestSchema, req, 64 * 1024);
  if ((item.kind === 'slides') !== (request.kind === 'slides_deck')) {
    throw new OfficeHttpError('invalid_kind');
  }

  const refusal = await enforceAiDataConsent(req, actorId);
  if (refusal) return refusal;
  return generateOfficeSuggestion({
    request,
    wsId,
    actorId,
    signal: req.signal,
  });
});
