// Serves Lumen's demo packs at https://tuturuuu.com/lumen/packs/.
import { describe, PREFIX } from './files.mjs';
import { serve } from './serve.mjs';

export default serve(PREFIX, describe, 'PACKS');
