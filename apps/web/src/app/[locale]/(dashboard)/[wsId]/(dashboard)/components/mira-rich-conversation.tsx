'use client';

import type { UIMessage } from '@tuturuuu/ai/types';
import { type ComponentProps, useMemo, useRef } from 'react';
import { handlers as jsonRenderHandlers } from '@/components/json-render/dashboard-registry';
import { useCreateTransaction } from '@/components/json-render/dashboard-registry/shared';
import {
  createGenerativeUIAdapter,
  useGenerativeUIStore,
} from '@/components/json-render/generative-ui-store';
import { MiraChatConversation } from './mira-chat-conversation';

type Props = Omit<
  ComponentProps<typeof MiraChatConversation>,
  'actionHandlers' | 'generativeUIStore'
> & {
  sendMessage: (message: UIMessage) => Promise<boolean>;
};

export default function MiraRichConversation({ sendMessage, ...props }: Props) {
  const { mutateAsync: createTransaction } = useCreateTransaction();
  const actions = useRef({
    createTransaction,
    sendMessage,
    submitText: props.onAutoSubmitMermaidFix,
  });
  actions.current = {
    createTransaction,
    sendMessage,
    submitText: props.onAutoSubmitMermaidFix,
  };
  const generativeUIStore = useMemo(() => createGenerativeUIAdapter(), []);
  const actionHandlers = useMemo(
    () =>
      jsonRenderHandlers(
        () => (update) => {
          const ui = useGenerativeUIStore.getState().ui;
          useGenerativeUIStore.setState({ ui: update(ui) });
        },
        () => ({
          ...useGenerativeUIStore.getState().ui,
          ...actions.current,
        })
      ),
    []
  );

  return (
    <MiraChatConversation
      {...props}
      actionHandlers={actionHandlers}
      generativeUIStore={generativeUIStore}
    />
  );
}
