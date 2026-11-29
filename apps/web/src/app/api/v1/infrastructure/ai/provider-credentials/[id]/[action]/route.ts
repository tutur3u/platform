import { connection } from 'next/server';
import { handle } from '../../handler';

type Context = { params: Promise<{ id: string; action: string }> };

export async function GET(request: Request, context: Context) {
  await connection();
  const { id, action } = await context.params;
  if (action !== 'events') return new Response(null, { status: 404 });
  return handle(request, 'events', id);
}

export async function POST(request: Request, context: Context) {
  const { id, action } = await context.params;
  switch (action) {
    case 'default':
      return handle(request, 'set_default', id);
    case 'enable':
    case 'disable':
    case 'verify':
    case 'rotate':
      return handle(request, action, id);
    default:
      return new Response(null, { status: 404 });
  }
}
