// Worker entrypoint for `src/core/opaque-ids.workerd.test.ts`: it seals and
// opens owner ids inside workerd and reports the result or the thrown error.
import {
  openChannelOwner,
  openPreviewOwner,
  sealChannelOwner,
  sealPreviewOwner,
} from '../src/core/opaque-ids';

type Input = {
  secret: string;
  owner: string;
  topic: string;
  scope: { projectId: string; port: number; roomId?: string };
  channelSeal: string;
  previewSeal: string;
};

const attempt = (run: () => string | null) => {
  try {
    return { value: run() };
  } catch (error) {
    return { error: String(error) };
  }
};

export default {
  async fetch(request: Request) {
    const input = (await request.json()) as Input;
    const { secret, owner, topic, scope } = input;
    const channel = attempt(() => sealChannelOwner(secret, topic, owner));
    const preview = attempt(() => sealPreviewOwner(secret, scope, owner));
    return Response.json({
      channel,
      preview,
      openedChannel: attempt(() =>
        openChannelOwner(secret, topic, channel.value ?? '')
      ),
      openedPreview: attempt(() =>
        openPreviewOwner(secret, scope, preview.value ?? '')
      ),
      openedNodeChannel: attempt(() =>
        openChannelOwner(secret, topic, input.channelSeal)
      ),
      openedNodePreview: attempt(() =>
        openPreviewOwner(secret, scope, input.previewSeal)
      ),
    });
  },
};
