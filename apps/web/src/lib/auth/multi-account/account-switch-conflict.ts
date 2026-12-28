import type { WebAccountMutationResponse } from './types';

export function accountSwitchConflict(): WebAccountMutationResponse {
  return {
    accounts: [],
    activeAccountId: null,
    success: false,
    errorCode: 'switch_conflict',
    error: 'Account switch state changed',
  };
}
