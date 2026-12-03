import {
  chatUploadCleanupResponse,
  deleteClaimedChatUploads,
} from '../../../../features/call/server/chat-upload-cleanup';

/** Realtime room cleanup; accepts only the room's service credential. */
export async function POST(request: Request) {
  try {
    const acked = await deleteClaimedChatUploads(request);
    return Response.json({ acked });
  } catch (error) {
    return chatUploadCleanupResponse(error);
  }
}
