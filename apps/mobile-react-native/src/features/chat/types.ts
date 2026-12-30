export type ChatConversationKind = 'channel' | 'direct' | 'group' | 'ai';

export interface ChatConversationSummary {
  id: string;
  title: string;
  kind: ChatConversationKind;
  preview: string;
  timeLabel: string;
  unreadCount: number;
  pinned?: boolean;
  muted?: boolean;
  fromSelf?: boolean;
}

export type ChatDeliveryStatus = 'sent' | 'unsent' | 'failed';

export interface ChatMessageRow {
  id: string;
  senderName: string;
  content: string;
  timeLabel: string;
  mine: boolean;
  deleted?: boolean;
  deliveryStatus: ChatDeliveryStatus;
}
