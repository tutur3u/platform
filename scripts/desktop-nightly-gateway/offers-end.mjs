import { need } from './requests.mjs';

/**
 * Every gateway offers until this moment. Later it only confirms, withdraws and stops.
 * Another moment needs a reading and a deploy.
 */
export const OFFERS_END = Date.parse('2027-01-16T00:00:00+07:00');

/** For all that puts something in front of people. The test place has no end. */
export const assertOffersGoOn = (now, end = OFFERS_END) =>
  need(now < end, 403, 'ended');
