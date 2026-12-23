export const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
export const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export const PPTX = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
/** Endings of the formats Office used before 2007. Lumen does not read them, but saving a copy in the new one is easy. */
export const OLD_OFFICE = new Set(['doc', 'xls', 'ppt']);
