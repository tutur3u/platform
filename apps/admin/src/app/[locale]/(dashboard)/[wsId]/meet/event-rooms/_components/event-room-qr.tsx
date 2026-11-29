'use client';

import { Download } from '@tuturuuu/icons';
import {
  type MeetEventRoom,
  meetEventRoomShareUrl,
} from '@tuturuuu/internal-api/infrastructure/meet-event-rooms';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { QRCodeSVG } from 'qrcode.react';
import { useRef } from 'react';

const PNG_SIZE = 2048;

function triggerDownload(href: string, filename: string) {
  const link = document.createElement('a');
  link.href = href;
  link.download = filename;
  link.click();
}

function serializeSvg(svg: SVGSVGElement) {
  const clone = svg.cloneNode(true) as SVGSVGElement;
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  return new XMLSerializer().serializeToString(clone);
}

/**
 * Scannable code for slides and posters. It encodes the short link when the
 * room has one (shorter codes scan more reliably from a distance) and the full
 * join URL otherwise. Modules stay black on white in both themes because
 * scanners read inverted codes unreliably.
 */
export function EventRoomQr({
  room,
}: {
  room: Pick<MeetEventRoom, 'joinUrl' | 'shortUrl' | 'slug'>;
}) {
  const t = useTranslations('meet-event-rooms');
  const svgRef = useRef<SVGSVGElement>(null);
  const value = meetEventRoomShareUrl(room);
  const filename = `meet-${room.slug}-qr`;

  const downloadSvg = () => {
    if (!svgRef.current) return;
    const blob = new Blob([serializeSvg(svgRef.current)], {
      type: 'image/svg+xml',
    });
    const href = URL.createObjectURL(blob);
    triggerDownload(href, `${filename}.svg`);
    URL.revokeObjectURL(href);
  };

  const downloadPng = () => {
    if (!svgRef.current) return;
    const image = new Image();
    const source = URL.createObjectURL(
      new Blob([serializeSvg(svgRef.current)], { type: 'image/svg+xml' })
    );
    image.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = PNG_SIZE;
      canvas.height = PNG_SIZE;
      const context = canvas.getContext('2d');
      if (!context) {
        URL.revokeObjectURL(source);
        toast.error(t('download_failed'));
        return;
      }
      context.imageSmoothingEnabled = false;
      context.drawImage(image, 0, 0, PNG_SIZE, PNG_SIZE);
      URL.revokeObjectURL(source);
      triggerDownload(canvas.toDataURL('image/png'), `${filename}.png`);
    };
    image.onerror = () => {
      URL.revokeObjectURL(source);
      toast.error(t('download_failed'));
    };
    image.src = source;
  };

  return (
    <div className="flex flex-col items-center gap-3">
      <div className="w-full max-w-xs rounded-lg border bg-background p-3">
        <QRCodeSVG
          ref={svgRef}
          value={value}
          size={512}
          level="M"
          marginSize={2}
          title={value}
          data-testid="event-room-qr"
          data-value={value}
          className="aspect-square h-auto w-full"
        />
      </div>
      <div className="flex flex-wrap justify-center gap-2">
        <Button size="sm" variant="outline" onClick={downloadPng}>
          <Download className="h-4 w-4" />
          {t('download_png')}
        </Button>
        <Button size="sm" variant="outline" onClick={downloadSvg}>
          <Download className="h-4 w-4" />
          {t('download_svg')}
        </Button>
      </div>
    </div>
  );
}
