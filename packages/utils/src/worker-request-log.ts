/** Logs one request summary. Workers Logs applies the configured head sampling. */
export async function withWorkerRequestLog(
  request: Request,
  fetchResponse: () => Response | Promise<Response>
): Promise<Response> {
  const started = performance.now();
  const path = new URL(request.url).pathname.replace(/%3f.*$/iu, '');
  const ray = request.headers.get('cf-ray');
  let status: number | null = null;
  try {
    const response = await fetchResponse();
    status = response.status;
    return response;
  } catch (error) {
    // The runtime also records uncaught exceptions. Use a fixed message for
    // Calendar sign-in and preserve the Worker failure signal.
    if (
      /^(?:\/calendar)?\/(?:api\/v1\/calendar\/auth(?:\/|$)|(?:(?:en|vi)\/)?verify-token\/?$)/u.test(
        path.replace(/\/{2,}/gu, '/')
      )
    )
      throw new Error('Calendar sign-in request failed');
    throw error;
  } finally {
    console.info({
      event: 'http.request',
      method: request.method,
      path,
      status,
      durationMs: performance.now() - started,
      ...(/^[\da-f]{16}(?:-[a-z]{3})?$/iu.test(ray ?? '')
        ? { rayId: ray }
        : {}),
    });
  }
}
