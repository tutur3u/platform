import type { NextRequest } from 'next/server';
import { officeContentRequestLimit } from './office-request-policy';
import { whiteboardSaveByteLimit } from './whiteboard-request-policy';

type RequestContentBody =
  | { kind: 'parsed'; value: unknown }
  | { kind: 'oversize'; bytes: number; maxBytes: number };

export async function readRequestContentBody(
  request: NextRequest,
  defaultMaxBytes: number
): Promise<RequestContentBody | null> {
  const officeLimit = officeContentRequestLimit(request);
  const whiteboardLimit = whiteboardSaveByteLimit(request);
  const maxBytes = officeLimit ?? whiteboardLimit ?? defaultMaxBytes;
  const opaqueField =
    officeLimit !== undefined
      ? 'content'
      : whiteboardLimit !== undefined
        ? 'snapshot'
        : null;
  try {
    const body = request.clone().body;
    if (!body) return null;
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let bytes = 0;
    let text = '';
    try {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        bytes += chunk.value.byteLength;
        if (bytes > maxBytes) {
          void reader.cancel().catch(() => {});
          return { kind: 'oversize', bytes, maxBytes };
        }
        text += decoder.decode(chunk.value, { stream: true });
      }
      text += decoder.decode();
    } finally {
      reader.releaseLock();
    }
    if (!text.trim()) return null;

    let value: unknown = JSON.parse(text);
    if (
      opaqueField &&
      value &&
      typeof value === 'object' &&
      !Array.isArray(value)
    ) {
      value = Object.fromEntries(
        Object.entries(value).filter(([key]) => key !== opaqueField)
      );
    }
    return { kind: 'parsed', value };
  } catch {
    // Preserve the route's invalid JSON response.
    return null;
  }
}
