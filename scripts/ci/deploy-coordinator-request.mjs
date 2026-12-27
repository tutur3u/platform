const preConnectCodes = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN']);

function preResponseTransportFailure(error) {
  // DNS and connection refusal establish that a connection could not be
  // made. Fetch can hide partial HTTP headers behind resets and timeouts.
  const cause = error?.cause ?? error;
  return !Array.isArray(cause?.errors) && preConnectCodes.has(cause?.code);
}

async function readReply(response) {
  let text = '';
  let complete = false;
  try {
    if (response.body) {
      const decoder = new TextDecoder();
      for await (const chunk of response.body) {
        text += decoder.decode(chunk, { stream: true });
      }
      text += decoder.decode();
    }
    complete = true;
  } catch {
    // Retain headers and any denial already delivered before the interruption.
  }
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    if (/"error"\s*:\s*"STOPPED"/u.test(text)) body = { error: 'STOPPED' };
  }
  return {
    ...(!complete && { incomplete: true }),
    ok: response.ok && complete && (body !== null || text === ''),
    status: response.status,
    body,
  };
}

export async function coordinatorRequest(
  url,
  init,
  { fetch, sleep, attempts, timeoutMs, strictResponse = false }
) {
  let last;
  let received;
  let onlyTransportFailures = true;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const signal = AbortSignal.timeout(timeoutMs);
    let response;
    try {
      response = await fetch(url, { ...init, signal, redirect: 'error' });
    } catch (error) {
      onlyTransportFailures &&= preResponseTransportFailure(error);
      last = { ok: false, status: 0, body: { error: String(error) } };
    }
    if (response) {
      received = await readReply(response);
      if (
        strictResponse ||
        received.status < 500 ||
        received.body?.error === 'STOPPED'
      )
        return received;
    }
    if (attempt < attempts) await sleep(1_000 * 2 ** (attempt - 1));
  }
  return received ?? { ...last, transportFailure: onlyTransportFailures };
}
