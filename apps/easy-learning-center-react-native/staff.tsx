import { register } from './register';
import { createPreview } from './src/internal/preview';
import { createServices } from './src/services';

// For staff testers only. The builds for parents start at index.tsx and never
// contain the sample family.
register({ ...createServices(), openSample: createPreview });
