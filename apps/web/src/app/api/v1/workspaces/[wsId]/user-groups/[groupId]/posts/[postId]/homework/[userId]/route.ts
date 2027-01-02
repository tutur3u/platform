import { connection } from 'next/server';
import { withSessionAuth } from '@/lib/api-auth';
import {
  type HandedInParams,
  readHandedIn,
  returnHandedIn,
} from './handed-in-homework';

const options = {
  allowAppSessionAuth: { targetApp: 'contacts', rejectCliOrigin: true },
} as const;

export const GET = withSessionAuth<HandedInParams>(
  async (request, { user }, params) => {
    await connection();
    return readHandedIn(request, user, params);
  },
  options
);

export const POST = withSessionAuth<HandedInParams>(
  async (request, { user }, params) => {
    await connection();
    return returnHandedIn(request, user, params);
  },
  options
);
