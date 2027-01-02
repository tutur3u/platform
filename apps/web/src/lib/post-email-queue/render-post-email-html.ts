import { render } from '@react-email/render';
import PostEmailTemplate from '@/components/email/templates/default-email-template';
import { createPostEmailMediaUrl } from '@/lib/post-email-media';

export function renderPostEmailHtml(
  props: Omit<Parameters<typeof PostEmailTemplate>[0], 'mediaUrl'>
): Promise<string> {
  return render(
    PostEmailTemplate({ ...props, mediaUrl: createPostEmailMediaUrl })
  );
}
