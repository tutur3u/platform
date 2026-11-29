import { deleteLink, getLink, updateLink } from '../manager';

type Context = { params: Promise<{ linkId: string }> };

export function GET(request: Request, { params }: Context) {
  return getLink(request, params);
}

export function PATCH(request: Request, { params }: Context) {
  return updateLink(request, params);
}

export function DELETE(request: Request, { params }: Context) {
  return deleteLink(request, params);
}
