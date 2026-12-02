'use client';

import dynamic from 'next/dynamic';

export const MailPdfViewer = dynamic(
  () =>
    import('@tuturuuu/ui/custom/education/modules/resources/pdf-viewer').then(
      (module) => module.PDFViewer
    ),
  { ssr: false }
);
