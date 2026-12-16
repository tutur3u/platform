export const people = `<svg width="0" height="0" style="position:absolute" aria-hidden="true">
<defs>
<g id="td-b"><rect x="9" y="31" width="30" height="46" rx="15" fill="var(--b)"/><circle cx="24" cy="18" r="14" fill="var(--k)"/><circle cx="19" cy="18.5" r="1.8" fill="var(--s)"/><circle cx="29" cy="18.5" r="1.8" fill="var(--s)"/><path d="M20 23.5q4 3.6 8 0" fill="none" stroke="var(--s)" stroke-width="1.8" stroke-linecap="round"/></g></defs>
<symbol id="td-kiri" viewBox="0 -8 48 64"><use href="#td-b"/><path d="M8.6 25C6 9 14 2.5 24 2.5S42 9 39.4 25c-2.6-1-3.4-5-3.4-10-5 0-9-1.6-11.5-4.6C21 14 17 15.4 12 15.4c0 5-.8 8.6-3.4 9.6Z" fill="var(--h)"/></symbol>
<symbol id="td-tavi" viewBox="0 -8 48 64"><use href="#td-b"/><path d="M12 10c2-7 8-9 12-8 2-3 7-3 8 1 3 1 4 4 4 7-8 1-16-2-24 0Z" fill="var(--h)"/>
<g fill="none" stroke="var(--s)" stroke-width="1.8"><circle cx="18.5" cy="18.5" r="5"/><circle cx="29.5" cy="18.5" r="5"/><path d="M23.5 18h1"/></g></symbol>
<symbol id="td-pim" viewBox="0 -8 48 64"><use href="#td-b"/><path d="M24 5V0" stroke="var(--h)" stroke-width="2.2" stroke-linecap="round"/><path d="M24 0c0-5 4-7 8.5-6.5C32.5-2 29 .5 24 0ZM24 1.5c-4.5.5-7.5-1.5-8-5.5 4.5-.5 7.5 1.5 8 5.5Z" fill="var(--h)"/></symbol>
<symbol id="td-zeni" viewBox="0 -8 48 64"><use href="#td-b"/><circle cx="24" cy="-1" r="5.5" fill="var(--h)"/><path d="M10 17C10 8 16 3 24 3s14 5 14 14c-4-5-9-7-14-7s-10 2-14 7Z" fill="var(--h)"/></symbol>
<symbol id="td-oro" viewBox="0 -8 48 64"><use href="#td-b"/><path d="M10.5 12.5C11.5 6 17 2.5 24 2.5S36.5 6 37.5 12.5Z" fill="var(--h)"/><rect x="21" y="10.5" width="24" height="4" rx="2" fill="var(--h)"/></symbol>
</svg>`;

export function person(name: 'kiri' | 'tavi' | 'pim' | 'zeni' | 'oro') {
  return `<svg class="d-bean d-${name}" viewBox="0 -8 48 64" aria-hidden="true"><use href="#td-${name}"/></svg>`;
}

export const tick =
  '<svg class="d-tick" viewBox="0 0 16 16" aria-hidden="true"><path d="m3 8.5 3.5 3.5L13 4.5"/></svg>';
export const burst = '<i class="d-cf" aria-hidden="true"></i>';
