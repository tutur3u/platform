import { childrenNamed, type XmlElement } from './file-ooxml-xml.ts';

/** Number format 2 is `0.00` in every workbook. */
const TWO_DECIMALS = '2';

/**
 * Decimal places per cell style, for plain formats such as `0.00`. Dates,
 * currencies, percentages and grouped numbers have no entry.
 */
export function readStyleDecimals(
  styles: XmlElement
): ReadonlyMap<string, number> {
  const formats = new Map([[TWO_DECIMALS, 2]]);
  for (const list of childrenNamed(styles, 'numFmts')) {
    for (const format of childrenNamed(list, 'numFmt')) {
      const id = format.getAttributeNS(null, 'numFmtId');
      const code = format.getAttributeNS(null, 'formatCode') ?? '';
      const places = /^0\.(0{1,14})$/.exec(code)?.[1];
      if (id === null) continue;
      if (places) formats.set(id, places.length);
      else formats.delete(id);
    }
  }
  const decimals = new Map<string, number>();
  for (const list of childrenNamed(styles, 'cellXfs')) {
    let index = 0;
    for (const style of childrenNamed(list, 'xf')) {
      const places = formats.get(style.getAttributeNS(null, 'numFmtId') ?? '');
      if (places !== undefined) decimals.set(String(index), places);
      index += 1;
    }
  }
  return decimals;
}
