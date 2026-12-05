import type { DetectedFormat, Reader } from '../types';
import { readArchive } from './archive';
import { readEml, readMbox, readMsg } from './email';
import { readLegacyOffice } from './legacy-office';
import { readAudio, readImage } from './media';
import { readOfficeOpenXml } from './office';
import { readPdf } from './pdf';
import { readCsv, readText } from './text';

/** One reader per detected format. `unknown` has no reader: the file is stored, hashed and flagged. */
export const readers: Readonly<Partial<Record<DetectedFormat, Reader>>> = {
  pdf: readPdf,
  image: readImage,
  audio: readAudio,
  eml: readEml,
  mbox: readMbox,
  msg: readMsg,
  docx: readOfficeOpenXml,
  xlsx: readOfficeOpenXml,
  pptx: readOfficeOpenXml,
  odf: readOfficeOpenXml,
  doc: readLegacyOffice,
  xls: readLegacyOffice,
  ppt: readLegacyOffice,
  csv: readCsv,
  text: readText,
  zip: readArchive,
  tar: readArchive,
  gzip: readArchive,
  '7z': readArchive,
  rar: readArchive,
};
