/** Letters of code pages that the platform has no decoder for: what stands for the bytes from 128 on. */
const DOS: Record<number, string> = {
  437: 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u00a0',
  850: 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜø£Ø×ƒáíóúñÑªº¿®¬½¼¡«»░▒▓│┤ÁÂÀ©╣║╗╝¢¥┐└┴┬├─┼ãÃ╚╔╩╦╠═╬¤ðÐÊËÈıÍÎÏ┘┌█▄¦Ì▀ÓßÔÒõÕµþÞÚÛÙýÝ¯´\u00ad±‗¾¶§÷¸°¨·¹³²■\u00a0',
};
const LABELS: Record<number, string> = { 874: 'windows-874', 866: 'ibm866', 932: 'shift_jis', 936: 'gbk', 949: 'euc-kr', 950: 'big5', 10000: 'macintosh', 10007: 'x-mac-cyrillic', 20866: 'koi8-r', 21866: 'koi8-u', 28592: 'iso-8859-2', 54936: 'gb18030', 65001: 'utf-8' };
const decoders = new Map<number, (bytes: Uint8Array) => string>();

/** Bytes in a Windows, Mac or DOS code page as text. An unknown page is read as the Western one. */
export function decodePage(bytes: Uint8Array, page: number): string {
  let decode = decoders.get(page);
  if (!decode) {
    const own = DOS[page];
    if (own) decode = (from) => Array.from(from, (byte) => byte < 128 ? String.fromCharCode(byte) : own[byte - 128]).join('');
    else {
      let decoder: TextDecoder;
      try { decoder = new TextDecoder(LABELS[page] ?? (page >= 1250 && page <= 1258 ? `windows-${page}` : 'windows-1252')); } catch { decoder = new TextDecoder('windows-1252'); }
      decode = (from) => decoder.decode(from);
    }
    decoders.set(page, decode);
  }
  return decode(bytes);
}

/**
 * Before Unicode, Vietnamese was written with fonts that drew its letters in the place of others: TCVN3 in fonts named ".Vn…",
 * and VNI in fonts named "VNI-…", with a second letter for most accents. Read without the font, such a text is unreadable.
 */
const TCVN = new Map([...'¸áµà¶ả·ã¹ạ¨ă¾ắ»ằ¼ẳ½ẵÆặ©âÊấÇầÈẩÉẫËậ®đÐéÌèÎẻÏẽÑẹªêÕếÒềÓểÔễÖệÝí×ìØỉÜĩÞịãóßòáỏâõäọ«ôèốåồæổçỗéộ¬ơíớêờëởìỡîợóúïùñủòũôụ\u00adưøứõừöử÷ữùựýýúỳûỷüỹþỵ¡Ă¢Â§Đ£Ê¤Ô¥Ơ¦Ư'].join('').match(/../gu)!.map((pair) => [pair[0]!, pair[1]!]));
const FIVE = 'ùøûõï', SIX = 'âáàåãä';
const VNI = new Map<string, string>();
for (const [base, marks, letters] of [
  ['a', `${FIVE}êéèúüë${SIX}`, 'áàảãạăắằẳẵặâấầẩẫậ'], ['e', FIVE + SIX, 'éèẻẽẹêếềểễệ'], ['o', FIVE + SIX, 'óòỏõọôốồổỗộ'],
  ['u', FIVE, 'úùủũụ'], ['y', FIVE.slice(0, 4), 'ýỳỷỹ'], ['ô', FIVE, 'ớờởỡợ'], ['ö', FIVE, 'ứừửữự'], ['', 'ôöñæóòî', 'ơưđỉĩịỵ'],
] as const) [...marks].forEach((mark, at) => VNI.set(base + mark, letters[at]!));

export type OldFont = 'tcvn' | 'TCVN' | 'vni';
export const oldFont = (name: string): OldFont | undefined => /^\.vn/i.test(name) ? /H$/.test(name.trim()) ? 'TCVN' : 'tcvn' : /^vni[- ]/i.test(name) ? 'vni' : undefined;

/** The Vietnamese text that a font like this showed for these letters. */
export function fromOldFont(text: string, font: OldFont) {
  if (font === 'vni') {
    return text.replace(/[aeouyôö][ùøûõïêéèúüëâáàåãä]|[ôöñæóòî]/gi, (found) => {
      const [base] = found;
      const whole = VNI.get(found.toLowerCase());
      const letter = whole ?? (VNI.get(base!.toLowerCase()) ?? base!) + found.slice(1);
      return base === base!.toLowerCase() ? letter : whole ? whole.toUpperCase() : (VNI.get(base!.toLowerCase())?.toUpperCase() ?? base!) + found.slice(1);
    });
  }
  const letters = Array.from(text, (letter) => TCVN.get(letter) ?? letter).join('');
  // These fonts have capitals in the place of small letters too.
  return font === 'TCVN' ? letters.toUpperCase() : letters;
}
