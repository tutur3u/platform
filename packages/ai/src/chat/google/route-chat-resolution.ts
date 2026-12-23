import { safeErrorFields } from '@tuturuuu/utils/log-safety';
import { z } from 'zod';

type AdminClientLike = {
  message?: string;
};

type ChatRowLookupResult = PromiseLike<{
  data: { id: string } | null;
  error: { message: string } | null;
}>;

export async function resolveChatIdForUser(
  requestedChatId: string | undefined,
  fetchLatestChatId: () => PromiseLike<{
    data: { id: string } | null;
    error: { message: string } | null;
  }>,
  fetchRequestedChatId?: (chatId: string) => ChatRowLookupResult
): Promise<{ chatId: string } | { error: Response }> {
  if (requestedChatId) {
    const parsedChatId = z.uuid().safeParse(requestedChatId.trim());
    if (!parsedChatId.success) {
      return {
        error: new Response('Invalid chat identifier', { status: 400 }),
      };
    }

    const chatId = parsedChatId.data;
    if (!fetchRequestedChatId) {
      return { chatId };
    }

    const { data, error } = await fetchRequestedChatId(chatId);

    if (error) {
      console.error('Failed to look up chat', safeErrorFields(error));
      return { error: new Response('Internal Server Error', { status: 500 }) };
    }

    if (!data) {
      return { error: new Response('Chat not found', { status: 404 }) };
    }

    return { chatId: data.id };
  }

  const { data, error } = await fetchLatestChatId();

  if (error) {
    console.error('Failed to look up latest chat', safeErrorFields(error));
    return { error: new Response('Internal Server Error', { status: 500 }) };
  }

  if (!data) {
    return { error: new Response('Internal Server Error', { status: 500 }) };
  }

  return { chatId: data.id };
}

type MoveTempFilesToThreadParams = {
  listFiles: (tempStoragePath: string) => PromiseLike<{
    data: { name: string }[] | null;
    error: AdminClientLike | null;
  }>;
  moveFile: (
    fromPath: string,
    toPath: string
  ) => PromiseLike<{ error: AdminClientLike | null }>;
  wsId?: string;
  chatId: string;
  userId: string;
};

export async function moveTempFilesToThread({
  listFiles,
  moveFile,
  wsId,
  chatId,
  userId,
}: MoveTempFilesToThreadParams): Promise<Response | null> {
  if (!wsId) {
    return null;
  }

  const tempStoragePath = `${wsId}/chats/ai/resources/temp/${userId}`;
  const { data: files, error: listError } = await listFiles(tempStoragePath);

  if (listError) {
    console.error('Error getting files:', safeErrorFields(listError));
    return new Response('Could not load chat attachments. Please retry.', {
      status: 502,
    });
  }

  if (!files?.length) {
    return null;
  }

  const moves = await Promise.all(
    files.map(async (file) => {
      const fileName = file.name;
      const { error: copyError } = await moveFile(
        `${tempStoragePath}/${fileName}`,
        `${wsId}/chats/ai/resources/${chatId}/${fileName}`
      );

      if (copyError) {
        console.error('File copy error:', safeErrorFields(copyError));
      }
      return copyError;
    })
  );

  if (moves.some(Boolean)) {
    return new Response('Could not attach every file. Please retry.', {
      status: 502,
    });
  }

  return null;
}
