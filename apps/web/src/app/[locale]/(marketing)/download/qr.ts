import type { Locale } from '@/components/landing/flagship/copy';

// The codes only ever hold the two public addresses of this page, so they are
// stored instead of encoded on every request. Each word is one row of modules.
// `qr.test.ts` compares them with the QR library.
const SIZE = 25;
const rows: Record<Locale, string> = {
  en: `
    1fd7c7f 104d441 1744c5d 1741b5d 1748c5d 1046c41 1fd557f 0015900
    1b4d641 079aebe 0076359 1a8c46f 09e9641 188a792 1a756df 112c06d
    1379bf6 0014316 1fc7951 104ef13 17537f2 1756cc3 1746a1f 105c677
    1fde149`,
  vi: `
    1fd4c7f 104d441 1748c5d 174bb5d 1748c5d 1047c41 1fd557f 0016900
    1b43641 1d16ebe 0a7e359 061446f 09de641 13aa792 19d06df 141606d
    1355bf6 0018716 1fc7151 1044f11 175d7f1 1756cc0 174661f 1054677
    1fd5549`,
};

export function qrModules(locale: Locale) {
  return rows[locale]
    .trim()
    .split(/\s+/)
    .map((row) => Number.parseInt(row, 16).toString(2).padStart(SIZE, '0'));
}

export function qrCode(locale: Locale, label: string) {
  const path = qrModules(locale)
    .flatMap((row, y) =>
      Array.from(row.matchAll(/1+/g), (run) => {
        const width = run[0].length;
        return `M${run.index} ${y}h${width}v1h-${width}z`;
      })
    )
    .join('');
  return `<svg class="qr" viewBox="0 0 ${SIZE} ${SIZE}" role="img" aria-label="${label}"><path d="${path}" fill="currentColor" shape-rendering="crispEdges"/></svg>`;
}
