import { configureOracles } from '@tanstack/oracles';

// Every oracle property id in this package; a replay or registration of any
// other id fails.
configureOracles({ registry: ['meet-end-save-bound'] });
