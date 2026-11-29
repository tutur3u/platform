import {
  UPSKII_NATIVE_REQUEST_LIMIT,
  upskiiNativeRequest,
} from '@tuturuuu/internal-api/upskii-native';
import { MeetCallAccessError } from '@tuturuuu/meet-core/features/call/lib/call-access';
import { readBoundedResponseBytes } from '@tuturuuu/utils/read-bounded-response';
import { jsonNoStore } from './access';

export function readUpskiiNativeRequest(request: Request) {
  return readBoundedResponseBytes({
    response: request,
    maxBytes: UPSKII_NATIVE_REQUEST_LIMIT,
  })
    .then((bytes) =>
      upskiiNativeRequest.safeParse(JSON.parse(new TextDecoder().decode(bytes)))
    )
    .catch(() => null);
}

export function upskiiNativeError(error: unknown) {
  return jsonNoStore(
    { code: 'UPSKII_UNAVAILABLE' },
    { status: error instanceof MeetCallAccessError ? error.status : 503 }
  );
}
