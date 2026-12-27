import { QrCode, Shuffle } from '@tuturuuu/icons/lucide';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@tuturuuu/ui/tabs';
import { useMemo, useState } from 'react';
import { isInSide, useSide } from '../../app/side';
import { Page, PageTitle } from '../../components/page';
import { useI18n } from '../../i18n';
import { slides } from '../../lib/sliding-mark';
import { NEW_DESIGN, QrTool } from './qr';
import { makeNewest } from './qr-ready';
import { RandomTool } from './random';
import { DEFAULT_RANDOM_GENERATOR_SETTINGS } from './random-generator-state';
import { type Tool, toolsList } from './side-list';

/** Two small tools. Both work on this Mac alone, and nothing here is kept. */
export function ToolsView() {
  const { t } = useI18n();
  const [shared] = useState(() => isInSide('tools'));
  const [tool, setTool] = useState<Tool>('qr');
  const list = useMemo(
    () => (shared ? toolsList(tool, t) : null),
    [shared, tool, t]
  );
  useSide(list, (event) => {
    if (
      shared &&
      event.is === 'open' &&
      (event.id === 'qr' || event.id === 'random')
    )
      setTool(event.id);
  });
  // Here, because a tab that is left forgets everything of its own.
  const [design, setDesign] = useState(NEW_DESIGN);
  const [logos] = useState(makeNewest);
  const [settings, setSettings] = useState(DEFAULT_RANDOM_GENERATOR_SETTINGS);
  const qr = <QrTool made={design} setMade={setDesign} logos={logos} />;
  const random = <RandomTool settings={settings} setSettings={setSettings} />;
  // Its own box holds the words for screen readers. Without it they lengthen the
  // whole window, and a low one gets a second scrollbar.
  return (
    <Page steady className="relative space-y-5 pb-24 md:pb-24">
      <header className="space-y-2">
        <PageTitle>{t('tools.title')}</PageTitle>
        <p className="max-w-2xl text-muted-foreground">{t('tools.lead')}</p>
      </header>
      {shared ? (
        tool === 'qr' ? (
          qr
        ) : (
          random
        )
      ) : (
        <Tabs defaultValue="qr" className="gap-5">
          <TabsList ref={slides}>
            <TabsTrigger value="qr">
              <QrCode aria-hidden="true" />
              {t('tools.qr')}
            </TabsTrigger>
            <TabsTrigger value="random">
              <Shuffle aria-hidden="true" />
              {t('tools.random')}
            </TabsTrigger>
          </TabsList>
          <TabsContent value="qr">{qr}</TabsContent>
          <TabsContent value="random">{random}</TabsContent>
        </Tabs>
      )}
    </Page>
  );
}
