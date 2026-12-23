import { AudioLines, Mic } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@tuturuuu/ui/dialog';
import { useState } from 'react';
import { useI18n } from '../i18n';
import { voiceShown } from '../lib/voice-shown';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './single-line-menu';
import { VoiceChat } from './voice-chat';
import { VoiceDictation } from './voice-dictation';

type VoiceProps = { room: number; disabled: boolean; onText: (text: string) => void };

/**
 * Dictate and Talk, for the chat composer. Opening either sends nothing. `onText` is
 * called only from "Add to message", with text to add to the unsent message.
 */
export const VoiceControls = (props: VoiceProps) => voiceShown() ? <Controls {...props} /> : null;

function Controls({ room, disabled, onText }: VoiceProps) {
  const { t } = useI18n();
  const [mode, setMode] = useState<'dictate' | 'talk'>();
  const close = () => setMode(undefined);
  return (
    <div className="flex shrink-0 items-center">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="ghost" size="icon" disabled={disabled} aria-label={t('settings.tab.voice')} title={t('settings.tab.voice')}>
            <Mic aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => setMode('dictate')}><Mic />{t('voice.dictate')}</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setMode('talk')}><AudioLines />{t('voice.talk')}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={Boolean(mode)} onOpenChange={(open) => { if (!open) close(); }}>
        {/* A stray click outside must not drop a recording or a talk. */}
        <DialogContent className="max-h-[90dvh] overflow-y-auto" onInteractOutside={(event) => event.preventDefault()}>
          <DialogHeader>
            <DialogTitle>{t(mode === 'talk' ? 'voice.talk' : 'voice.dictate')}</DialogTitle>
            <DialogDescription>{t(mode === 'talk' ? 'voice.talkHelp' : 'voice.dictateHelp')}</DialogDescription>
          </DialogHeader>
          {mode === 'talk' && <VoiceChat room={room} disabled={disabled} onText={onText} close={close} />}
          {mode === 'dictate' && <VoiceDictation room={room} disabled={disabled} onText={onText} close={close} />}
        </DialogContent>
      </Dialog>
    </div>
  );
}
