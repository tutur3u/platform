import { render } from '@react-email/render';
import PostEmailTemplate from '@/components/email/templates/default-email-template';

export function renderPostEmailHtml(
  props: Parameters<typeof PostEmailTemplate>[0]
): Promise<string> {
  return render(PostEmailTemplate(props));
}
