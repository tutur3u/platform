import { TUTURUUU_LOCAL_LOGO_URL } from '@tuturuuu/ui/custom/tuturuuu-logo-urls';
import type { Copy, Locale } from './copy';
import { signup } from './pricing';

function brand(loading: 'eager' | 'lazy') {
  return `<a class="brand" href="/home"><img src="${TUTURUUU_LOCAL_LOGO_URL}" alt="" width="32" height="32" loading="${loading}"><span>Tuturuuu</span></a>`;
}

export function navigation(t: Copy, locale: Locale) {
  const languages = `<div class="lang" role="group" aria-label="${t.languagesNav}">${(
    ['en', 'vi'] as const
  )
    .map(
      (code) =>
        `<a href="?lang=${code}" lang="${code}" hreflang="${code}" ${code === locale ? 'aria-current="true"' : ''} aria-label="${code === 'en' ? 'EN · English' : 'VI · Tiếng Việt'}">${code.toUpperCase()}</a>`
    )
    .join('')}</div>`;
  const links = `<a href="#apps">${t.products}</a>
    <a href="#pricing">${t.price}</a><a href="#open">${t.open}</a>
    <a href="/about">${t.about}</a>`;
  return `<a class="skip" href="#main">${t.skip}</a>
    <header class="top"><nav class="bar wrap" aria-label="${t.nav}">
      ${brand('eager')}
      <div class="links">${links}</div>
      <div class="sp"></div>${languages}
      <a class="signin" href="/login">${t.login}</a>
      <a class="btn sm" href="${signup}">${t.start}</a>
      <a class="burger" href="#menu" aria-label="${t.openMenu}"><svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 8h18M3 16h18" stroke="currentColor" stroke-width="2.25" stroke-linecap="round"/></svg></a>
      <div class="sheet" id="menu" tabindex="-1">
        <a class="scrim" href="#closed" tabindex="-1" aria-hidden="true"></a>
        <div class="panel">
          <a class="x" href="#closed" aria-label="${t.closeMenu}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5l14 14M19 5 5 19" fill="none" stroke="currentColor" stroke-width="2"/></svg></a>
          <div class="jump"><a href="#task">${t.follow}</a>${links}</div>${languages}
          <a class="btn quiet" href="/login">${t.login}</a>
        </div>
      </div><span id="closed" tabindex="-1"></span>
    </nav></header>`;
}

export function footer(t: Copy) {
  return `<footer><div class="wrap">${brand('lazy')}<nav aria-label="${t.footer}">
    <a href="/products">${t.products}</a><a href="/about">${t.about}</a>
    <a href="/careers">${t.careers}</a><a href="/security">${t.security}</a>
    <a href="/privacy">${t.privacy}</a><a href="/terms">${t.terms}</a>
  </nav><p>${t.sample}</p></div></footer>`;
}
