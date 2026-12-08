import {
  Check,
  CheckCheck,
  ExternalLink,
  Globe,
  LinkIcon,
  Loader2,
  Lock,
} from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import { Separator } from '@tuturuuu/ui/separator';
import { useTranslations } from 'next-intl';
import { QRCodeCanvas } from 'qrcode.react';
import type React from 'react';
import { useState } from 'react';
import { BASE_URL } from '@/constants/common';

interface DocumentShareDialogProps {
  isOpen: boolean;
  onClose: () => void;
  documentId: string;
  isPublic: boolean;
  onUpdateVisibility: (isPublic: boolean) => Promise<void>;
}

const DocumentShareDialog: React.FC<DocumentShareDialogProps> = ({
  isOpen,
  onClose,
  documentId,
  isPublic,
  onUpdateVisibility,
}) => {
  const t = useTranslations('ws-documents.share');
  const [updating, setUpdating] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const handleVisibilityChange = async (newIsPublic: boolean) => {
    setUpdating(true);
    await onUpdateVisibility(newIsPublic);
    setCopiedLink(false);
    setUpdating(false);
  };

  const publicLink = `${BASE_URL}/documents/${documentId}`;

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent>
        <div className="text-center">
          <DialogHeader className="mb-4">
            <DialogTitle>{t('title')}</DialogTitle>
            <DialogDescription></DialogDescription>
          </DialogHeader>

          <div className="flex gap-2">
            <Button
              type="button"
              variant="secondary"
              className="w-full"
              onClick={() => handleVisibilityChange(true)}
              disabled={isPublic}
            >
              {isPublic ? (
                <Check className="h-4 w-4" />
              ) : updating ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Globe className="h-4 w-4" />
              )}
              <div className="line-clamp-1">{t('visibility_public')}</div>
            </Button>
            <Button
              type="button"
              variant="secondary"
              className="w-full"
              onClick={() => handleVisibilityChange(false)}
              disabled={!isPublic}
            >
              {!isPublic ? (
                <Check className="h-4 w-4" />
              ) : updating ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Lock className="h-4 w-4" />
              )}
              <div className="line-clamp-1">{t('visibility_private')}</div>
            </Button>
          </div>

          {isPublic && (
            <>
              <Separator className="my-4" />
              <div className="flex items-center justify-center">
                <QRCodeCanvas
                  value={publicLink}
                  size={256}
                  marginSize={2}
                  className="rounded-lg"
                />
              </div>
            </>
          )}

          <Separator className="my-4" />

          <div className="grid w-full gap-2">
            <Button
              type="button"
              variant="outline"
              className="w-full"
              onClick={() => {
                navigator.clipboard.writeText(publicLink);
                setCopiedLink(true);
                setTimeout(() => setCopiedLink(false), 2000);
              }}
              disabled={!isPublic || copiedLink}
            >
              {copiedLink ? (
                <CheckCheck className="h-4 w-4" />
              ) : (
                <LinkIcon className="h-4 w-4" />
              )}
              {t('copy_public_link')}
            </Button>
            <Button
              type="button"
              className="w-full"
              onClick={() => window.open(publicLink)}
              disabled={!isPublic}
            >
              <ExternalLink className="h-4 w-4" />
              {t('open_public_link')}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default DocumentShareDialog;
