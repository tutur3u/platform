// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { forwardCalendarRequest } from './gateway';
import { dependencies, events, request, secret } from './gateway-test-fixtures';

describe('mobile Calendar read recovery', () => {
  it.each([502, 503, 504, 'transport'] as const)(
    'recovers an idempotent read after one %s failure',
    async (failure) => {
      const deps = dependencies();
      const cancel = vi.fn();
      if (failure === 'transport') {
        deps.fetch.mockRejectedValueOnce(new TypeError('connection reset'));
      } else {
        deps.fetch.mockResolvedValueOnce(
          new Response(new ReadableStream({ cancel }), { status: failure })
        );
      }

      const response = await forwardCalendarRequest(request(), deps);

      expect(response.status).toBe(200);
      expect(response.headers.get('x-tuturuuu-calendar-failure')).toBeNull();
      expect(deps.fetch).toHaveBeenCalledTimes(2);
      expect(deps.fetch.mock.calls[0]).toEqual(deps.fetch.mock.calls[1]);
      expect(deps.verifyToken).toHaveBeenCalledTimes(1);
      expect(deps.loadSecret).toHaveBeenCalledTimes(1);
      if (failure !== 'transport') expect(cancel).toHaveBeenCalledOnce();
    }
  );

  it('logs a terminal upstream response failure for HTML 200', async () => {
    const deps = dependencies();
    deps.fetch.mockResolvedValue(
      new Response('fixture HTML', {
        headers: { 'content-type': 'text/html' },
      })
    );
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const response = await forwardCalendarRequest(request(), deps);

      expect(response.status).toBe(502);
      expect(response.headers.get('x-tuturuuu-calendar-failure')).toBe(
        'upstream-response'
      );
      expect(error).toHaveBeenCalledExactlyOnceWith(
        'Mobile Calendar gateway upstream failure',
        { status: 200, failure: 'upstream-response' }
      );
      expect(deps.fetch).toHaveBeenCalledTimes(1);
    } finally {
      error.mockRestore();
    }
  });

  it('returns a second upstream failure and its fixed diagnostic', async () => {
    const deps = dependencies();
    deps.fetch
      .mockResolvedValueOnce(Response.json({}, { status: 503 }))
      .mockResolvedValueOnce(
        Response.json(
          { message: 'Unavailable' },
          {
            status: 503,
            headers: { 'X-Tuturuuu-Calendar-Failure': secret },
          }
        )
      );

    const response = await forwardCalendarRequest(request(), deps);

    expect(response.status).toBe(503);
    expect(response.headers.get('x-tuturuuu-calendar-failure')).toBe(
      'upstream-http'
    );
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(deps.fetch).toHaveBeenCalledTimes(2);
  });

  it.each([
    [events, { 'Retry-After': '60' }, {}],
    [events, {}, { 'x-tuturuuu-offline-download': '1' }],
    ['/api/v1/calendar/auth', {}, {}],
    ['/api/v1/calendar/auth/microsoft', {}, {}],
    ['/api/v1/workspaces/personal/calendar/colors', {}, {}],
    [`${events}/a2345678-1234-4000-8000-1234567890ab/attendees`, {}, {}],
  ] as const)(
    'preserves a 503 without replay for %s when replay is excluded',
    async (path, upstreamHeaders, callerHeaders) => {
      const deps = dependencies();
      deps.fetch.mockResolvedValueOnce(
        Response.json({}, { status: 503, headers: upstreamHeaders })
      );
      const response = await forwardCalendarRequest(
        request(path, { headers: callerHeaders }),
        deps
      );

      expect(response.status).toBe(503);
      expect(response.headers.get('retry-after')).toBe(
        'Retry-After' in upstreamHeaders ? '60' : null
      );
      expect(deps.fetch).toHaveBeenCalledTimes(1);
    }
  );

  it('keeps one forwarding deadline across the retry and body read', async () => {
    const deps = dependencies();
    const deadline = new AbortController();
    const timeout = vi
      .spyOn(AbortSignal, 'timeout')
      .mockReturnValue(deadline.signal);
    deps.fetch
      .mockResolvedValueOnce(Response.json({}, { status: 503 }))
      .mockImplementationOnce(async () => {
        return new Response(
          new ReadableStream({
            pull() {
              deadline.abort(
                new DOMException('Deadline exceeded', 'TimeoutError')
              );
            },
          }),
          { headers: { 'Content-Type': 'application/json' } }
        );
      });

    try {
      const response = await forwardCalendarRequest(request(), deps);
      expect(response.status).toBe(503);
      expect(response.headers.get('x-tuturuuu-calendar-failure')).toBe(
        'upstream-timeout'
      );
      expect(timeout).toHaveBeenCalledExactlyOnceWith(20_000);
      expect(deps.fetch).toHaveBeenCalledTimes(2);
      expect(
        deps.fetch.mock.calls.every(([, init]) => init?.signal?.aborted)
      ).toBe(true);
    } finally {
      timeout.mockRestore();
    }
  });

  it('cancels the backoff and skips replay when the caller disconnects', async () => {
    const deps = dependencies();
    const controller = new AbortController();
    let receivedFirst = () => {};
    const firstCanceled = new Promise<void>((resolve) => {
      receivedFirst = resolve;
    });
    deps.fetch.mockResolvedValueOnce(
      new Response(new ReadableStream({ cancel: () => receivedFirst() }), {
        status: 503,
      })
    );

    const pending = forwardCalendarRequest(
      request(events, { signal: controller.signal }),
      deps
    );
    await firstCanceled;
    controller.abort();

    expect((await pending).status).toBe(503);
    expect(deps.fetch).toHaveBeenCalledTimes(1);
  });
});
