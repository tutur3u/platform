import { deleteLink } from '../manager';

export function DELETE(
  request: Request,
  { params }: { params: Promise<{ linkId: string }> }
) {
  return deleteLink(request, params);
}
