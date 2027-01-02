import { confetti } from '@/components/landing/flagship/confetti';
import { escapeText, type Locale } from '@/components/landing/flagship/copy';
import { downloadCopy, type messages } from './copy';
import { inline } from './script';

// The page streams plain HTML. Read the public static manifest on its own
// origin in the browser, without cookies or a Worker-to-Worker subrequest.
export const nightlyScript = String.raw`(async function(){
 const panel=document.getElementById('nightly');
 const status=panel.querySelector('[role=status]');
 const get=selector=>panel.querySelector(selector);
 const integer=n=>Number.isSafeInteger(n)&&n>0;
 const matches=(value,re)=>typeof value==='string'&&re.test(value);
 const valid=(file,extension)=>file?.name==='Tuturuuu-Nightly-macos-arm64.'+extension&&integer(file.size)&&matches(file.sha256,/^[a-f0-9]{64}$/);
 const root='/desktop/nightly/';
 if(panel.dataset.mac==='true'&&navigator.maxTouchPoints>1){
  status.textContent=panel.dataset.other;return;
 }
 status.textContent=panel.dataset.loading;
 try{
   const response=await fetch(root+'latest.json',{credentials:'omit',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(4000)});
   if(response.status!==200||!response.body){await response.body?.cancel();throw Error()}
   const reader=response.body.getReader(),bytes=new Uint8Array(16384);
   let offset=0;
   for(;;){
     const {done,value}=await reader.read();
     if(done)break;
     if(offset+value.length>bytes.length){await reader.cancel();throw Error()}
     bytes.set(value,offset);offset+=value.length;
   }
   const r=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(0,offset)));
   if(r.app!=='com.tuturuuu.desktop.nightly'||r.name!=='Tuturuuu (Nightly)'||r.processor!=='arm64'||
     !matches(r.version,/^(?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){2}$/)||!integer(r.build)||r.build>999999999||
     !matches(r.commit,/^[a-f0-9]{40}$/)||!matches(r.macos,/^[1-9]\d{0,2}(?:\.\d{1,3}){0,2}$/)||
     !matches(r.published,/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/)||!Number.isFinite(Date.parse(r.published))||
     !valid(r.files?.image,'dmg')||!valid(r.files?.zip,'zip'))throw Error();
   const patch=r.version.split('.')[2];
   if(patch!==String(r.build)||patch.length!==8||patch.endsWith('00'))throw Error();
   const day='20'+patch.slice(0,2)+'-'+patch.slice(2,4)+'-'+patch.slice(4,6);
   const date=new Date(day+'T00:00:00Z');
   if(date.toISOString().slice(0,10)!==day)throw Error();
   const label=new Intl.DateTimeFormat(panel.dataset.locale,{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(date);
   const image=r.files.image;
   const path=root+r.version+'/'+image.name;
   const file=await fetch(path,{method:'HEAD',credentials:'omit',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(4000)});
   if(file.status!==200||file.headers.get('content-length')!==String(image.size))throw Error();
   get('.dl-in p').textContent='Nightly '+r.version;
   get('code').textContent=image.sha256;
   get('a[download]').href=path;
   // Keeps "92 MB" and "Apple silicon" on one line, and no new line starts with a dot.
   status.textContent=[label,Math.ceil(image.size/1048576)+'\u00a0MB',panel.dataset.requirements.replace('Apple silicon','Apple\u00a0silicon').replace('{version}',r.macos.replace(/\.0$/,''))].join('\u00a0· ');
   for(const part of panel.querySelectorAll('[hidden]'))part.hidden=false;
 }catch{
   status.textContent=panel.dataset.missing;
 }
})()`;

export function channelPicker(locale: Locale, nightly = false) {
  const t = downloadCopy(locale);
  return `<nav class="dl-channel" aria-label="${escapeText(t('channel.label'))}">
 <a href="?"${nightly ? '' : ' aria-current="page"'}>${escapeText(t('channel.stable'))}</a>
 <a href="?channel=nightly"${nightly ? ' aria-current="page"' : ''}>${escapeText(t('channel.nightly'))}</a></nav>`;
}

export function nightlyPanel(locale: Locale, otherSystem: boolean) {
  const t = downloadCopy(locale);
  const text = (key: keyof typeof messages.en.desktop_download.channel) =>
    escapeText(t(`channel.${key}`));
  return `<div id="nightly" data-locale="${locale === 'vi' ? 'vi-VN' : 'en-GB'}" data-requirements="${escapeText(t('new_desktop.apple_silicon', { version: '{version}' }))}" data-mac="${!otherSystem}" data-other="${text('other')}" data-loading="${text('loading')}" data-missing="${text('missing')}">
 ${otherSystem ? `<p class="lead">${text('other')}</p>` : ''}
 <p class="lead">${text('preview')}</p>
 <div hidden><p class="dl-hint">${text('voiceover')}</p>
 <p class="dl-hint">${text('replace_once')}</p>
 <a class="btn big pop" download>${text('download')}${confetti()}</a></div>
 <p class="dl-facts" role="status">${text('missing')}</p>
 <details class="dl-fold" hidden><summary>${escapeText(t('checksum'))}</summary><div class="dl-in"><p></p><code class="dl-sum" dir="ltr"></code></div></details>
 </div>${inline(nightlyScript)}`;
}
