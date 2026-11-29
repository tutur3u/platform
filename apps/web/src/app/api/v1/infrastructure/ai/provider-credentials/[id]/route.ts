import { handle } from '../handler';

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(request, 'rename', (await context.params).id);
}
