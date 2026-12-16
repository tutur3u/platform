import { createPublicBuildInfoHandler } from '@tuturuuu/utils/build-info-route';

// Public deploy probe: only the app name, serving commit and build time.
// No session, actor or release metadata is read, so it needs no admin check.
export const GET = createPublicBuildInfoHandler('infrastructure');
