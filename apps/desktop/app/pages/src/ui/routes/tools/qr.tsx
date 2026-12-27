import {
  Copy,
  Download,
  ImageUp,
  QrCode,
  RotateCcw,
  X,
} from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Label } from '@tuturuuu/ui/label';
import { toast } from '@tuturuuu/ui/sonner';
import { Switch } from '@tuturuuu/ui/switch';
import { Textarea } from '@tuturuuu/ui/textarea';
import { QRCodeCanvas } from 'qrcode.react';
import {
  type Dispatch,
  type SetStateAction,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { flushSync } from 'react-dom';
import { EmptyState } from '../../components/empty-state';
import { useI18n } from '../../i18n';
import { type Saved, saveFile } from '../../this-mac';
import {
  drawPicture,
  LOGO_TYPES,
  type LogoTrouble,
  type QrLogo,
  readLogo,
  toBlob,
} from './qr-picture';
import { makeReady, type Newest, type ReadyFile } from './qr-ready';
import {
  colourTrouble,
  levelFor,
  LOGO_VERSION,
  logoSize,
  type QrStyle,
  STYLES,
} from './qr-rules';

const TITLE_LENGTH = 50;
type QrDesign = {
  text: string;
  title: string;
  colour: string;
  background: string;
  style: QrStyle;
  logo: QrLogo | null;
};
export const NEW_DESIGN: QrDesign = {
  text: '',
  title: '',
  colour: '#000000',
  background: '#ffffff',
  style: 'default',
  logo: null,
};
/** One measure of the web's picture is this many pixels. */
const SHARP = 4;
/** Most files are ready sooner, and words that come and go would only disturb. */
const SLOW_MS = 500;
const TROUBLE = {
  type: 'tools.qr.logoType',
  size: 'tools.qr.logoSize',
  small: 'tools.qr.logoSmall',
  large: 'tools.qr.logoLarge',
  broken: 'tools.qr.logoBroken',
} as const satisfies Record<LogoTrouble, string>;
/** Closing the window is no trouble, so it says nothing. */
const SAVE_TROUBLE = {
  busy: 'tools.save.busy',
  wrong_ending: 'tools.save.wrongEnding',
  too_large: 'tools.save.tooLarge',
  disk_full: 'tools.save.diskFull',
  unknown: 'tools.save.unknown',
  failed: 'tools.save.failed',
} as const satisfies Record<Exclude<Saved, 'saved' | 'cancelled'>, string>;
const STYLE_NAMES = {
  default: 'tools.qr.plain',
  brand: 'tools.qr.titled',
  'scan-me': 'tools.qr.scanMe',
} as const satisfies Record<QrStyle, string>;

/** Makes a QR code out of a text. The picture is drawn here, so it needs no network. */
export function QrTool({
  made,
  setMade,
  logos,
}: {
  made: QrDesign;
  setMade: Dispatch<SetStateAction<QrDesign>>;
  /** It lives as long as the design. A logo may still be read after a look at the other tab. */
  logos: Newest;
}) {
  const { t, language } = useI18n();
  const id = useId();
  const { text, title, colour, background, style, logo } = made;
  const [trouble, setTrouble] = useState<LogoTrouble | null>(null);
  const [over, setOver] = useState(false);
  const code = useRef<HTMLCanvasElement>(null);
  const shown = useRef<HTMLCanvasElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const adder = useRef<HTMLButtonElement>(null);
  /** The file of one picture, and what that picture was drawn from. */
  const [ready, setReady] = useState<{
    made: QrDesign;
    words: string;
    file: ReadyFile;
  } | null>(null);
  const put = (change: Partial<QrDesign>) =>
    setMade((before) => ({ ...before, ...change }));
  const level = levelFor(text, logo !== null);
  const isReady = text !== '' && level !== null;
  const colours = colourTrouble(colour, background, logo !== null);
  /** It is still shown, but there is nothing in it to read. */
  const isLost = colours === 'lost';
  const isPoor = isLost || colours === 'poor';
  const words = (
    style === 'brand' ? title : t('tools.qr.scanMe')
  ).toLocaleUpperCase(language);

  /** Null until the file of exactly this picture is there. */
  const file =
    isReady && ready?.made === made && ready.words === words
      ? ready.file
      : null;
  const isMaking = isReady && !file;
  const [isSlow, setIsSlow] = useState(false);
  // Every change begins the wait anew, so nothing is said to somebody typing.
  useEffect(() => {
    if (!isMaking) return;
    const timer = setTimeout(() => setIsSlow(true), SLOW_MS);
    return () => {
      clearTimeout(timer);
      setIsSlow(false);
    };
  }, [isMaking, made]);

  // The code itself is drawn first, because it is a child of this one.
  useEffect(() => {
    const canvas = shown.current;
    if (!isReady || !code.current || !canvas) return;
    const { style, background, logo } = made;
    drawPicture(canvas, {
      code: code.current,
      style,
      background,
      title: words,
      logo,
      scale: SHARP,
    });
    return makeReady(
      () => toBlob(canvas, 'png'),
      (file) => setReady({ made, words, file })
    );
  }, [isReady, level, made, words]);

  async function choose(file: File | undefined) {
    if (!file) return;
    await logos.read(
      () => readLogo(file),
      (image) => {
        setTrouble(typeof image === 'string' ? image : null);
        if (typeof image !== 'string')
          put({
            logo: {
              image,
              ...logoSize(image.naturalWidth, image.naturalHeight, file.type),
              rounded: false,
            },
          });
      }
    );
  }
  function clear(change: Partial<QrDesign>) {
    logos.forget();
    setTrouble(null);
    put(change);
  }
  async function save() {
    if (!file) return;
    if (file === 'failed') {
      // The same picture is made once more, so that trying again can help.
      put({});
      toast.error(t('tools.save.failed'));
      return;
    }
    try {
      // Nothing may take time before this call, see `makeReady`.
      const saved = await saveFile(t('tools.qr'), 'png', file);
      if (saved === 'saved') toast.success(t('tools.save.saved'));
      else if (saved !== 'cancelled') toast.error(t(SAVE_TROUBLE[saved]));
    } catch {
      toast.error(t('tools.save.failed'));
    }
  }
  async function copy() {
    if (!shown.current) return;
    try {
      await navigator.clipboard.write([
        new ClipboardItem({ 'image/png': toBlob(shown.current, 'png') }),
      ]);
      toast.success(t('tools.qr.copied'));
    } catch {
      toast.error(t('tools.notCopied'));
    }
  }

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="space-y-5">
        <div className="space-y-2">
          <Label htmlFor={`${id}-text`}>{t('tools.qr.text')}</Label>
          <Textarea
            id={`${id}-text`}
            value={text}
            placeholder={t('tools.qr.textHint')}
            aria-invalid={level === null}
            aria-describedby={level === null ? `${id}-long` : undefined}
            onChange={(event) => put({ text: event.target.value })}
          />
          {level === null && (
            <p
              id={`${id}-long`}
              role="alert"
              className="text-destructive text-sm"
            >
              {t(logo ? 'tools.qr.tooLongLogo' : 'tools.qr.tooLong')}
            </p>
          )}
        </div>
        <fieldset className="space-y-2">
          <legend className="font-medium text-sm">{t('tools.qr.style')}</legend>
          <div className="flex flex-wrap gap-2">
            {STYLES.map((name) => (
              <Button
                key={name}
                type="button"
                size="sm"
                variant={name === style ? 'secondary' : 'outline'}
                aria-pressed={name === style}
                onClick={() => put({ style: name })}
              >
                {t(STYLE_NAMES[name])}
              </Button>
            ))}
          </div>
        </fieldset>
        {style === 'brand' && (
          <div className="space-y-2">
            <Label htmlFor={`${id}-title`}>{t('tools.qr.title')}</Label>
            <Textarea
              id={`${id}-title`}
              rows={2}
              className="resize-none"
              maxLength={TITLE_LENGTH}
              value={title}
              placeholder={t('tools.qr.titleHint')}
              onChange={(event) => put({ title: event.target.value })}
            />
          </div>
        )}
        <div className="flex flex-wrap gap-5">
          {(
            [
              ['colour', 'tools.qr.foreground'],
              ['background', 'tools.qr.background'],
            ] as const
          ).map(([field, name]) => (
            <Label key={field} className="flex items-center gap-2">
              <input
                type="color"
                className="h-9 w-12 cursor-pointer rounded-md border bg-transparent p-1"
                value={made[field]}
                onChange={(event) => put({ [field]: event.target.value })}
              />
              {t(name)}
            </Label>
          ))}
        </div>
        {colours && (
          <p
            role={isPoor ? 'alert' : 'status'}
            className={`text-sm ${isPoor ? 'text-destructive' : 'text-muted-foreground'}`}
          >
            {t(isPoor ? 'tools.qr.coloursPoor' : 'tools.qr.coloursUnsure')}
          </p>
        )}
        <div className="space-y-2">
          <p className="font-medium text-sm">{t('tools.qr.logo')}</p>
          <input
            ref={picker}
            type="file"
            className="hidden"
            accept={LOGO_TYPES.join()}
            onChange={(event) => {
              void choose(event.target.files?.[0]);
              event.target.value = '';
            }}
          />
          {logo ? (
            <div className="flex flex-wrap items-center gap-4 rounded-lg border p-3">
              <img
                src={logo.image.src}
                alt=""
                className={`size-12 border object-contain ${logo.rounded ? 'rounded-xl' : 'rounded'}`}
              />
              <Label className="flex items-center gap-2">
                <Switch
                  checked={logo.rounded}
                  onCheckedChange={(rounded) =>
                    put({ logo: { ...logo, rounded } })
                  }
                />
                {t('tools.qr.rounded')}
              </Label>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="ml-auto"
                onClick={() => {
                  // This button goes away, and the keyboard goes on where a new logo is chosen.
                  flushSync(() => clear({ logo: null }));
                  adder.current?.focus();
                }}
              >
                <X aria-hidden="true" />
                {t('tools.qr.removeLogo')}
              </Button>
            </div>
          ) : (
            <button
              ref={adder}
              type="button"
              className={`flex w-full flex-col items-center gap-1 rounded-lg border border-dashed p-5 text-center text-sm ${over ? 'border-primary bg-primary/5' : ''}`}
              onClick={() => picker.current?.click()}
              onDragOver={(event) => {
                event.preventDefault();
                setOver(true);
              }}
              onDragLeave={() => setOver(false)}
              onDrop={(event) => {
                event.preventDefault();
                setOver(false);
                void choose(event.dataTransfer.files[0]);
              }}
            >
              <ImageUp
                aria-hidden="true"
                className="size-6 text-muted-foreground"
              />
              {t('tools.qr.addLogo')}
              <span className="text-muted-foreground text-xs">
                {t('tools.qr.logoHint')}
              </span>
            </button>
          )}
          {trouble && (
            <p role="alert" className="text-destructive text-sm">
              {t(TROUBLE[trouble])}
            </p>
          )}
        </div>
      </div>
      <section
        aria-label={t('tools.qr')}
        className="space-y-3 lg:sticky lg:top-4"
      >
        {isReady ? (
          <>
            <div className="hidden">
              <QRCodeCanvas
                ref={code}
                value={text}
                size={1024}
                marginSize={2}
                level={level}
                minVersion={logo ? LOGO_VERSION : 1}
                fgColor={colour}
                bgColor={background}
              />
            </div>
            <canvas
              ref={shown}
              role="img"
              aria-label={t('tools.qr.picture')}
              className="mx-auto w-full max-w-72 rounded-lg border"
            />
          </>
        ) : (
          <EmptyState
            icon={QrCode}
            title={t('tools.qr.empty')}
            hint={t('tools.qr.emptyHint')}
          />
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            className="flex-1"
            disabled={!isReady || isLost}
            onClick={() => void copy()}
          >
            <Copy aria-hidden="true" />
            {t('tools.qr.copy')}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={!file || isLost}
            onClick={() => void save()}
          >
            <Download aria-hidden="true" />
            {t('app.save')}
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => clear(NEW_DESIGN)}
          >
            <RotateCcw aria-hidden="true" />
            {t('tools.qr.reset')}
          </Button>
        </div>
        {/* Always here, so that it is read out and nothing moves. */}
        <p
          role="status"
          className="min-h-4 text-center text-muted-foreground text-xs"
        >
          {isMaking && isSlow && t('tools.qr.making')}
        </p>
      </section>
    </div>
  );
}
