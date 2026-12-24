// pdf.js as `unpdf` ships it, without a copy of its own worker file. Loaded after the memory limit is set.
export { getDocument } from 'unpdf/pdfjs';
export { registerImageDecoders } from 'unpdf';
