import { LumenError } from '../errors';
import { addCharges, spentOn } from '../usage/charges';
import { noAnswer } from '../usage/no-answer';
import type { UsageCharge } from '../usage/types';
import { withCharge } from './opening';

/** What the requests for one answer cost, each by itself. `first` ends the first message and gives its cost. */
export function answerCharges(first: () => Promise<UsageCharge | undefined> | undefined) {
  const charges: (UsageCharge | undefined)[] = [];
  let connected = true;
  return {
    add: (charge: UsageCharge | undefined) => {
      if (connected) charges.push(charge);
      connected = true;
    },
    /** The request that ends now found no connection. Nothing left, so it is no part of the cost. */
    unsent: () => { connected = false; },
    /** The maker turned the last request down, so nothing is paid for it and the cost of the answer stays known. */
    refused: () => { charges.pop(); },
    /** The cost of an answer that came. */
    paid: async () => {
      const spent = addCharges(charges);
      return spent && withCharge(spent, await first());
    },
    /** The error of an answer that did not come, with the cost as far as it is known. A person who stopped it waits for nothing. */
    failed: async (error: unknown, stopped = false) => {
      if (stopped) return error;
      // The time can run out between two requests too, such as during a lookup. Then no request gives it a code.
      const late = error instanceof Error && error.name === 'TimeoutError' ? new LumenError('provider_timeout', 504) : error;
      const told = await noAnswer(late, async () => spentOn([...charges, await first()]));
      // Nothing was asked, so it was not the provider that took too long.
      return told === late ? error : told;
    },
  };
}
