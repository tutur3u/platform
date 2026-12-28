export function signInUrl(locale: string, contact = false) {
  const prefix = locale === 'vi' ? '/vi' : '';
  const url = new URL(`${prefix}/login`, 'https://tuturuuu.com');
  if (contact) url.searchParams.set('returnUrl', `${prefix}/contact`);
  return url.href;
}
