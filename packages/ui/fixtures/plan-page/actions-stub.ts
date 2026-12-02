// Server actions are unavailable in the static fixture; each resolves without effect.
const noop = async () => ({ error: null, data: null });

export const addPollOption = noop;
export const createPoll = noop;
export const deletePoll = noop;
export const deletePollOption = noop;
export const guestLogin = noop;
export const removeUserFromPlan = noop;
export const resetGuestPassword = noop;
export const submitVote = noop;
export const togglePlanLock = noop;
export const toggleWherePoll = noop;
