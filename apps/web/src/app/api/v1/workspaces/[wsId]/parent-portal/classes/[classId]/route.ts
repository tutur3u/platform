import { connection } from 'next/server';
import { withSessionAuth } from '@/lib/api-auth';
import { handleStaffClasses } from '../../staff-classes';

export const GET = withSessionAuth<{ wsId: string; classId: string }>(
  async (request, { user }, { wsId, classId }) => {
    await connection();
    return handleStaffClasses(request, user, wsId, { type: 'class', classId });
  },
  { allowAppSessionAuth: { targetApp: 'contacts', rejectCliOrigin: true } }
);
