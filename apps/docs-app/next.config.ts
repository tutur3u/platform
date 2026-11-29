import { createTuturuuuNextConfig } from '@tuturuuu/utils/next-config';

// The Worker serves this app; the start-bridge codemod and the SEO policy
// guard read this config for its robots policy.
export default createTuturuuuNextConfig({ seoApp: 'docs-app' });
