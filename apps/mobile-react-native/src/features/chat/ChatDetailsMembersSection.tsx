import React from 'react';
import { View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import { parseHttpUrl } from '../../logic/shared/url';
import {
  Avatar,
  ListRow,
  Section,
  SkeletonRows,
  Text,
  useTheme,
} from '../../ui';
import { formatPersonName } from './peopleSafety';
import type {
  ChatConversationDetail,
  ChatSharedContentData,
} from './peopleTypes';

export interface ChatDetailsMembersSectionProps {
  locale: Locale;
  conversation: ChatConversationDetail;
}

export function ChatDetailsMembersSection({
  locale,
  conversation,
}: ChatDetailsMembersSectionProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  return (
    <Section title={m.chatMembers}>
      {conversation.members.length === 0 ? (
        <View style={{ padding: theme.space['4'] }}>
          <Text variant="body-sm" tone="muted">
            {m.chatNoMembers}
          </Text>
        </View>
      ) : (
        conversation.members.map((member, index) => {
          const name = formatPersonName(member.user, m.chatUnknownSender);
          return (
            <ListRow
              key={member.id || member.userId}
              title={name}
              subtitle={member.role}
              leading={
                <Avatar
                  name={name}
                  uri={member.user.avatarUrl}
                  size={36}
                  tone="blue"
                />
              }
              divider={index < conversation.members.length - 1}
              testID={`chat-member-${member.userId}`}
            />
          );
        })
      )}
    </Section>
  );
}

export interface ChatDetailsSharedSectionProps {
  locale: Locale;
  content: ChatSharedContentData | null;
  onOpenLink?: (url: string) => void;
}

export function ChatDetailsSharedSection({
  locale,
  content,
  onOpenLink,
}: ChatDetailsSharedSectionProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  if (content === null) {
    return (
      <Section title={m.chatShared}>
        <View style={{ padding: theme.space['3'] }}>
          <SkeletonRows
            count={2}
            loadingLabel={m.commonLoading}
            testID="chat-shared-loading"
          />
        </View>
      </Section>
    );
  }

  const hasPhotos = content.photos.length > 0;
  const hasFiles = content.files.length > 0;
  const hasLinks = content.links.length > 0;

  if (!hasPhotos && !hasFiles && !hasLinks) {
    return (
      <Section title={m.chatShared}>
        <View style={{ padding: theme.space['4'] }}>
          <Text variant="body-sm" tone="muted">
            {m.chatNoSharedContent}
          </Text>
        </View>
      </Section>
    );
  }

  return (
    <View style={{ gap: theme.space['3'] }}>
      {hasPhotos ? (
        <Section title={m.chatPhotos}>
          {content.photos.map((photo, index) => (
            <ListRow
              key={photo.id}
              title={photo.filename}
              leadingIcon="image-outline"
              leadingTone="blue"
              divider={index < content.photos.length - 1}
              testID={`chat-shared-photo-${photo.id}`}
            />
          ))}
        </Section>
      ) : null}

      {hasFiles ? (
        <Section title={m.chatFiles}>
          {content.files.map((file, index) => (
            <ListRow
              key={file.id}
              title={file.filename}
              leadingIcon="document-outline"
              leadingTone="gray"
              divider={index < content.files.length - 1}
              testID={`chat-shared-file-${file.id}`}
            />
          ))}
        </Section>
      ) : null}

      {hasLinks ? (
        <Section title={m.chatLinks}>
          {content.links.map((link, index) => {
            const parsedUrl = parseHttpUrl(link.url);
            const safeUrl = parsedUrl?.href ?? null;
            const canOpen = Boolean(onOpenLink && safeUrl);
            return (
              <ListRow
                key={`${link.messageId}-${index}`}
                title={link.url}
                subtitle={parsedUrl?.host}
                leadingIcon="link-outline"
                leadingTone="teal"
                showChevron={canOpen}
                onPress={
                  canOpen && safeUrl && onOpenLink
                    ? () => onOpenLink(safeUrl)
                    : undefined
                }
                divider={index < content.links.length - 1}
                testID={`chat-shared-link-${link.messageId}-${index}`}
              />
            );
          })}
        </Section>
      ) : null}
    </View>
  );
}
