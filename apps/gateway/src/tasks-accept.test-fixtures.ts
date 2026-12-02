export const tasksAcceptCases = [
  {
    name: 'unqualified JSON with a rejected JSON profile',
    accept:
      'text/html;q=0.8, application/json, application/json;profile="other";q=0',
    redirect: false,
  },
  {
    name: 'HTML rejected for its UTF-8 charset',
    accept: 'text/html, text/html;charset="UTF-8";q=0',
    redirect: false,
  },
  {
    name: 'JSON explicitly rejected',
    accept: 'text/html;q=0.8, application/json;q=0, */*',
    redirect: true,
  },
  {
    name: 'unqualified JSON with a rejected charset variant',
    accept:
      'application/json;charset=utf-8;q=0, application/json, text/html;q=0.8',
    redirect: false,
  },
  // RFC 9110 §12.5.1 ranks an exact type above a parameterized type wildcard.
  {
    name: 'exact HTML above the parameterized text wildcard',
    accept: 'text/*;charset=utf-8;q=0, text/html',
    redirect: true,
  },
  {
    name: 'HTML with a problem JSON preference',
    accept: 'text/html, application/problem+json',
    redirect: true,
  },
  {
    name: 'text wildcard with a rejected level-one HTML variant',
    accept: 'text/*;q=0.8, text/html;level=1;q=0, application/json;q=0.4',
    redirect: true,
  },
  { name: 'wildcard tie', accept: '*/*', redirect: false },
  {
    name: 'conflicting weights for the same JSON representation',
    accept: 'text/html;q=0.8, application/json;q=0, application/json',
    redirect: false,
  },
  {
    name: 'HTML preferred through the text wildcard',
    accept: 'text/*;q=0.8, */*;q=0.5',
    redirect: true,
  },
  { name: 'absent Accept', accept: null, redirect: false },
] as const;

export function tasksDocumentHeaders(accept: string | null) {
  const headers = new Headers({
    'sec-fetch-mode': 'navigate',
    'sec-fetch-dest': 'document',
  });
  if (accept !== null) headers.set('accept', accept);
  return headers;
}
