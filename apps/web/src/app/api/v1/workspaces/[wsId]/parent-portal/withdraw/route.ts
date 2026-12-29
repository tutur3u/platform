import { connection } from 'next/server';
import { withSessionAuth } from '@/lib/api-auth';
import { handleStaffClasses } from '../staff-classes';

export const POST = withSessionAuth<{ wsId: string }>(
  async (request, { user }, { wsId }) => {
    await connection();
    return handleStaffClasses(request, user, wsId, { type: 'withdraw' });
  },
  { allowAppSessionAuth: { targetApp: 'contacts', rejectCliOrigin: true } }
);
