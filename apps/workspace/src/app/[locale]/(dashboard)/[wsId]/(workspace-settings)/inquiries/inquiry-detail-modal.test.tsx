// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { InquiryDetailModal } from './inquiry-detail-modal';
import type { ExtendedSupportInquiry } from './page';

const mediaPath = '00000000-0000-4000-8000-000000008001/photo.png';
const signedUrl =
  'https://test.supabase.co/storage/v1/object/sign/support_inquiries/photo.png?token=test';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock('./hooks', () => ({
  useInquiryMediaUrlsQuery: () => ({
    data: { [mediaPath]: signedUrl },
    isLoading: false,
  }),
  useUpdateInquiryMutation: () => ({ isPending: false, mutate: vi.fn() }),
}));

const inquiry = {
  id: '00000000-0000-4000-8000-000000008002',
  creator_id: '00000000-0000-4000-8000-000000008001',
  created_at: '2026-12-31T00:00:00Z',
  email: 'user@example.com',
  images: [mediaPath],
  is_read: true,
  is_resolved: false,
  message: 'Message',
  name: 'User',
  product: 'web',
  subject: 'Subject',
  type: 'support',
  users: null,
} as unknown as ExtendedSupportInquiry;

describe('InquiryDetailModal pictures', () => {
  beforeEach(() => {
    render(<InquiryDetailModal inquiry={inquiry} isOpen onClose={vi.fn()} />);
  });

  it('loads the small and the full picture straight from storage', () => {
    const small = screen.getByAltText('Attachment 1');
    expect(small).toHaveAttribute('src', signedUrl);
    expect(small).not.toHaveAttribute('srcset');

    fireEvent.click(small);

    const full = screen.getByAltText('Full size attachment');
    expect(full).toHaveAttribute('src', signedUrl);
    expect(full).not.toHaveAttribute('srcset');
  });

  it('opens a picture in a new tab without access to this page', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    fireEvent.click(screen.getByAltText('Attachment 1'));
    fireEvent.click(screen.getByText('Open in New Tab'));
    expect(open).toHaveBeenCalledExactlyOnceWith(
      signedUrl,
      '_blank',
      'noopener,noreferrer'
    );
  });
});
