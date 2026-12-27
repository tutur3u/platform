export const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
export const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export const PPTX = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
export const ODT = 'application/vnd.oasis.opendocument.text';
export const ODS = 'application/vnd.oasis.opendocument.spreadsheet';
export const RTF = 'application/rtf';
export const ODP = 'application/vnd.oasis.opendocument.presentation';
export const EPUB = 'application/epub+zip';
/** Endings of the formats Office used before 2007. Lumen does not read them, but saving a copy in the new one is easy. */
export const OLD_OFFICE = new Set(['doc', 'xls', 'ppt']);
