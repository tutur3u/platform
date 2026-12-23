// Serves Lumen's own releases at https://tuturuuu.com/lumen/download/.
import { DOWNLOADS, describeDownload } from './downloads.mjs';
import { serve } from './serve.mjs';

export default serve(DOWNLOADS, describeDownload, 'DOWNLOADS');
