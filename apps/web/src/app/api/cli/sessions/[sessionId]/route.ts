import { handleCliSessionRevoke } from '@/lib/cli-sessions/session-handlers';
import { supabaseCliSessionStore } from '@/lib/cli-sessions/store';

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ sessionId: string }> }
) {
  const { sessionId } = await params;
  return handleCliSessionRevoke(request, sessionId, supabaseCliSessionStore);
}
