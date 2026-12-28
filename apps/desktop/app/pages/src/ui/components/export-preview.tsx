import { Download } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@tuturuuu/ui/dialog';
import { toast } from '@tuturuuu/ui/sonner';
import { useMemo } from 'react';
import { useI18n } from '../i18n';
import { downloadText } from '../lib/download';
import { VisualJson } from './visual-json';

export interface JsonExport {
  fileName: string;
  content: string;
}

export function ExportPreview({ file, close }: { file?: JsonExport; close: () => void }) {
  const { t } = useI18n();
  const data = useMemo(() => file ? JSON.parse(file.content) : null, [file]);
  return (
    <Dialog open={Boolean(file)} onOpenChange={(open) => !open && close()}>
      <DialogContent className="flex max-h-[85dvh] flex-col sm:max-w-2xl">
        <DialogTitle>{t('json.exportPreview')}</DialogTitle>
        <DialogDescription className="truncate" title={file?.fileName}>{file?.fileName}</DialogDescription>
        <div className="min-h-0 overflow-auto">{file && <VisualJson value={data} />}</div>
        <DialogFooter>
          <Button variant="outline" onClick={close}>{t('app.cancel')}</Button>
          <Button onClick={() => {
            if (!file) return;
            downloadText(file.fileName, file.content);
            toast.success(t('records.exported', { name: file.fileName }));
            close();
          }}>
            <Download aria-hidden="true" />{t('json.download')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
