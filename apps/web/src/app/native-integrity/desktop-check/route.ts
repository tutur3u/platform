import { randomBytes } from 'node:crypto';
import { connection, type NextRequest } from 'next/server';
import {
  acceptsDesktopCheck,
  checkHeaders,
} from '@/lib/native-integrity/desktop-check';

/** Only a challenge. No account data, credential fields or application bridge. */
export async function GET(request: NextRequest) {
  await connection();
  const key = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  const lang = request.nextUrl.searchParams.get('lang');
  if (
    !acceptsDesktopCheck(request) ||
    request.nextUrl.searchParams.size !== 1 ||
    !key ||
    !/^[a-zA-Z0-9_-]+$/.test(key) ||
    (lang !== 'vi' && lang !== 'en')
  )
    return new Response(null, { status: 404, headers: checkHeaders });
  const nonce = randomBytes(24).toString('base64');
  const label = lang === 'vi' ? 'Kiểm tra bảo mật' : 'Security check';
  const offline =
    lang === 'vi'
      ? 'Không thể tải bước kiểm tra. Hãy kiểm tra kết nối Internet và thử lại.'
      : 'The check could not load. Check your internet connection and try again.';
  return new Response(
    `<!doctype html><html lang="${lang}"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${label}</title><style nonce="${nonce}">:root{color-scheme:light dark;font:16px system-ui}body{display:grid;place-content:center;min-height:90vh;margin:0;padding:0 12px}p{text-align:center}</style></head>
<body><p role="status">${label}</p><div id="check"></div>
<script nonce="${nonce}">
window.desktopResult=new Promise(resolve=>{
  let done=false;
  const timer=setTimeout(failed,90000);
  function finish(value){
    if(done)return;
    done=true;clearTimeout(timer);
    document.getElementById("check").hidden=true;
    if(!value)document.querySelector("p").textContent="${offline}";
    resolve(value||null);
  }
  function failed(){finish(null)}
  addEventListener("error",event=>{if(event.target.tagName==="SCRIPT")failed()},true);
  window.ready=function(){
    if(done)return;
    try{turnstile.render('#check',{sitekey:'${key}',language:'${lang}',theme:'auto',retry:'never','refresh-expired':'never',callback:finish,'expired-callback':failed,'timeout-callback':failed,'error-callback':failed})}catch{failed()}
  };
});
</script><script nonce="${nonce}" src="https://challenges.cloudflare.com/turnstile/v0/api.js?onload=ready&amp;render=explicit" async defer></script></body></html>`,
    {
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        ...checkHeaders,
        'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
        'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}' https://challenges.cloudflare.com; style-src 'nonce-${nonce}'; frame-src https://challenges.cloudflare.com; connect-src https://challenges.cloudflare.com; form-action 'none'; base-uri 'none'; frame-ancestors 'none'`,
      },
    }
  );
}
