import { checkAiByokCohort } from './ai-byok-cohort.mjs';

// Entry for CI. It always asserts, however it is launched (direct, symlinked
// or wrapped); the logic and constants live in ./ai-byok-cohort.mjs.
checkAiByokCohort(process.env);
