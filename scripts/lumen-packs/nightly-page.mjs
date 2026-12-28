import { isVersion } from './downloads.mjs';
import { IMAGE, NIGHTLY } from './nightly.mjs';

const messages = {
  en: {
    language: 'Tiếng Việt',
    warning:
      'Nightly is a test version. It may be unstable and stores your data in a separate folder.',
    download: 'Download for Mac',
    version: 'Version',
    build: 'Build',
    requires: 'or later',
    empty: 'There’s no Nightly download available right now.',
    error: 'We couldn’t verify this download. Please try again later.',
    other: 'Other platforms',
    platforms: 'Nightly supports only Macs with Apple silicon.',
  },
  vi: {
    language: 'English',
    warning:
      'Nightly là bản thử nghiệm, có thể hoạt động chưa ổn định và lưu dữ liệu trong thư mục riêng.',
    download: 'Tải về cho Mac',
    version: 'Phiên bản',
    build: 'Bản dựng',
    requires: 'trở lên',
    empty: 'Hiện chưa có bản Nightly để tải về.',
    error: 'Chưa thể xác minh bản tải xuống. Vui lòng thử lại sau.',
    other: 'Nền tảng khác',
    platforms: 'Nightly hiện chỉ hỗ trợ máy Mac dùng chip Apple silicon.',
  },
};

// Only the release number can select a file. Never follow a URL in a listing.
async function offer(bucket) {
  try {
    const pointer = await bucket.get('current/latest.json');
    if (!pointer) return { state: 'empty' };
    if (
      !Number.isSafeInteger(pointer.size) ||
      pointer.size < 1 ||
      pointer.size > 16384
    )
      return { state: 'error' };
    const data = await pointer.json();
    const { version, build, processor, macos, files } = data;
    const image = files?.image;
    if (
      data.app !== 'com.tuturuuu.desktop.nightly' ||
      data.name !== 'Tuturuuu (Nightly)' ||
      processor !== 'arm64' ||
      !isVersion(version) ||
      !Number.isSafeInteger(build) ||
      build < 1 ||
      build > 999999999 ||
      typeof macos !== 'string' ||
      !/^[1-9]\d{0,2}(?:\.\d{1,3}){0,2}$/u.test(macos) ||
      image?.name !== IMAGE ||
      !Number.isSafeInteger(image.size) ||
      image.size < 1 ||
      typeof image.sha256 !== 'string' ||
      !/^[a-f0-9]{64}$/u.test(image.sha256)
    )
      return { state: 'error' };
    const path = `${version}/${IMAGE}`;
    const object = await bucket.head(`fixed/${path}`);
    if (object?.size !== image.size) return { state: 'error' };
    return { state: 'ready', version, build, macos, path };
  } catch {
    return { state: 'error' };
  }
}

const styles = `
:root{color-scheme:light dark;font:100%/1.55 ui-rounded,system-ui,sans-serif;background:Canvas;color:CanvasText}
body{max-width:46rem;margin:auto;padding:0 clamp(26px,10px + 2.5vw,46px)}
header,header span{display:flex;align-items:center;gap:.75rem}
header{justify-content:space-between;padding:1.5rem 0}
header span{font-size:1.125rem;font-weight:750;letter-spacing:-.03em}
svg{width:2rem;height:2rem}
main{margin:clamp(3rem,10vh,8rem) auto;text-align:center;max-width:32rem}
h1{font-size:clamp(3rem,12vw,5rem);line-height:1.1;letter-spacing:-.06em;margin:0}
p{font-size:1.125rem;margin:1.5rem auto;text-wrap:balance}
a,summary{color:inherit;text-underline-offset:.25rem;cursor:pointer}
a:focus-visible,summary:focus-visible{outline:3px solid Highlight;outline-offset:5px}
.download{display:inline-block;background:CanvasText;color:Canvas;padding:1rem 2rem;border-radius:99px;font-weight:700;text-decoration:none}
.download:hover{text-decoration:underline}
small{display:block;font-size:.9375rem;margin-top:1rem}
details{margin:2rem auto;border-top:1px solid color-mix(in srgb,CanvasText 20%,transparent)}
summary,header a{padding-block:.75rem;font-weight:600}
details p{font-size:1rem;margin:0}
@media(max-width:24rem){header span{font-size:1rem}header{flex-wrap:wrap}}
`;

// Transparent mark from the website's public brand assets.
const logo =
  '<svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="320" height="320" fill="none" viewBox="0 0 320 320"><path fill="#E94646" fill-rule="evenodd" d="M320 16C320 7.16344 312.837 0 304 0C295.163 0 288 7.16345 288 16V272C288 280.837 280.837 288 272 288H80C71.1634 288 64 295.163 64 304C64 312.837 71.1634 320 80 320H288H304C312.837 320 320 312.837 320 304V288V16Z" clip-rule="evenodd"/><path fill="#FB7B05" fill-rule="evenodd" d="M256 80C256 71.1634 248.837 64 240 64C231.163 64 224 71.1634 224 80V208C224 216.837 216.837 224 208 224H80C71.1634 224 64 231.163 64 240C64 248.837 71.1634 256 80 256H224H240C248.837 256 256 248.837 256 240V224V80Z" clip-rule="evenodd"/><path fill="#4ACA3F" fill-rule="evenodd" d="M192 80C192 71.1634 184.837 64 176 64C167.163 64 160 71.1634 160 80V144C160 152.837 152.837 160 144 160H80C71.1634 160 64 167.163 64 176C64 184.837 71.1634 192 80 192H160H176C184.837 192 192 184.837 192 176V160V80Z" clip-rule="evenodd"/><path fill="#4180E9" fill-rule="evenodd" d="M16 0C7.16344 0 0 7.16344 0 16C0 24.8366 7.16344 32 16 32H240C248.837 32 256 24.8366 256 16C256 7.16344 248.837 0 240 0H16ZM32 80C32 71.1634 24.8366 64 16 64C7.16344 64 0 71.1634 0 80V304C0 312.837 7.16344 320 16 320C24.8366 320 32 312.837 32 304V80Z" clip-rule="evenodd"/></svg>';

export async function page(request, bucket, lang) {
  const copy = messages[lang];
  const other = lang === 'en' ? 'vi' : 'en';
  const href = other === 'vi' ? NIGHTLY + 'vi/' : NIGHTLY;
  const result = await offer(bucket);
  const action =
    result.state === 'ready'
      ? `<a class="download" href="${NIGHTLY}${result.path}" download>${copy.download}</a>
<small>Apple silicon · macOS ${result.macos} ${copy.requires}<br>
${copy.version} ${result.version} · ${copy.build} ${result.build}</small>`
      : `<p role="status">${copy[result.state]}</p>`;
  const html = `<!doctype html>
<html lang="${lang}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Tuturuuu Nightly</title><style>${styles}</style></head>
<body><header><span>${logo} Tuturuuu</span>
<a lang="${other}" hreflang="${other}" href="${href}">${copy.language}</a></header>
<main><h1>Nightly</h1><p>${copy.warning}</p>${action}
<details><summary>${copy.other}</summary><p>${copy.platforms}</p></details>
</main></body></html>`;
  return new Response(request.method === 'HEAD' ? null : html, {
    status: result.state === 'error' ? 503 : 200,
    headers: {
      'Cache-Control': 'no-store',
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy':
        "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    },
  });
}
