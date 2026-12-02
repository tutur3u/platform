import { getNormalizedURL } from '@tanstack/react-router/ssr/server';
import { tasksDocumentUrl } from './document-url';

export function withTasksDocumentUrl<T>(fetch: (request: Request) => T) {
  return (request: Request): T => {
    if (request.method === 'GET' || request.method === 'HEAD') {
      const original = new URL(request.url);
      tasksDocumentUrl.set({
        normalized: getNormalizedURL(original).url,
        search: original.search,
      });
    }
    return fetch(request);
  };
}
