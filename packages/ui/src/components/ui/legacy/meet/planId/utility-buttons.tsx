'use client';

import type { MeetTogetherPlan } from '@tuturuuu/types/primitives/MeetTogetherPlan';
import CopyLinkButton, { generateCanonicalMeetUrl } from './copy-link-button';
import DownloadAsPNG from './download-as-png';
import EmailButton from './email-button';
import ShowQRButton from './show-qr-button';

interface UtilityButtonsProps {
  plan: MeetTogetherPlan;
  handlePNG: () => Promise<void>;
  planBaseUrl?: string;
}

/** Share actions: the link first, then QR, email and image export. */
export default function UtilityButtons({
  plan,
  handlePNG,
  planBaseUrl,
}: UtilityButtonsProps) {
  if (!plan?.id) return null;
  const url = generateCanonicalMeetUrl(plan.id, planBaseUrl);

  return (
    <div className="flex w-full items-center gap-2 lg:w-auto">
      <CopyLinkButton url={url} className="flex-1 lg:flex-none" />
      <ShowQRButton url={url} />
      <EmailButton plan={plan} url={url} />
      <DownloadAsPNG onClick={handlePNG} />
    </div>
  );
}
