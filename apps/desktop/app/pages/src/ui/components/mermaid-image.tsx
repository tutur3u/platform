import { Disclosure, DisclosureTitle } from './disclosure';
import { useEffect, useId, useState } from 'react';
import { cn } from '@tuturuuu/utils/format';
import { useI18n } from '../i18n';
import { type DiagramImage, diagramKeeper, drawnDiagram } from '../lib/diagrams';
import { resolvedTheme } from '../theme';

let renders: Promise<unknown> = Promise.resolve();

/** What a diagram calls itself, if it does. */
export const diagramTitle = (source: string) => /^\s*accTitle\s*:\s*(.+)$/m.exec(source)?.[1]?.slice(0, 200);

/** A diagram with links names them without saying what `xlink` is. A page allows that, a picture doesn't. The links lead nowhere in a picture. */
const asPicture = (svg: string) => /^<svg[^>]*\sxmlns:xlink=/.test(svg) ? svg : svg.replace(/^<svg/, '<svg xmlns:xlink="http://www.w3.org/1999/xlink"');

/** Draw a diagram as an image so its markup is isolated from the Lumen document. */
export function MermaidImage({ source, framed }: { source: string; /** Inside a frame, which has the border already. */ framed?: 'inline' | 'full' }) {
  const { t } = useI18n();
  const id = useId().replace(/\W/g, '');
  const theme = resolvedTheme();
  const [result, setResult] = useState<DiagramImage | undefined>(() => drawnDiagram(theme, source));
  useEffect(() => {
    const known = drawnDiagram(theme, source);
    if (known) return setResult(known);
    let active = true;
    const keep = diagramKeeper();
    const render = async () => {
      if (!active) return;
      if (source.length > 12_000 || /^\s*---|%%\s*\{/m.test(source)) throw new Error();
      const { createMermaidPlugin } = await import('@streamdown/mermaid');
      const css = getComputedStyle(document.documentElement);
      const color = (token: string) => css.getPropertyValue(token).trim();
      const plugin = createMermaidPlugin({ config: {
        securityLevel: 'strict', startOnLoad: false, suppressErrorRendering: true,
        maxTextSize: 12_000, maxEdges: 120, theme: 'base', htmlLabels: false,
        themeVariables: {
          darkMode: theme === 'dark',
          fontFamily: 'Nunito Variable, sans-serif',
          background: color('--background'), primaryColor: color('--muted'),
          primaryTextColor: color('--foreground'), primaryBorderColor: color('--sorbet-field-stroke'),
          lineColor: color('--muted-foreground'), secondaryColor: color('--accent'),
          tertiaryColor: color('--card'),
        },
      }});
      const { svg } = await plugin.getMermaid().render(`lumenDiagram${id}`, source);
      // Remove any local sandbox artifacts if a renderer reports an error.
      document.getElementById(`dlumenDiagram${id}`)?.remove();
      const alt = diagramTitle(source);
      const image = { source, theme, uri: `data:image/svg+xml,${encodeURIComponent(asPicture(svg))}`, alt };
      keep(image);
      if (active) setResult(image);
    };
    renders = renders.then(render).catch(() => {
      document.getElementById(`dlumenDiagram${id}`)?.remove();
      if (active) setResult({ source, theme });
    });
    return () => { active = false; };
  }, [id, source, theme]);

  const current = result?.source === source && result.theme === theme ? result : undefined;
  return (
    <figure className={cn('min-w-0 overflow-auto p-3', !framed && 'rounded-lg border bg-card', framed === 'full' && 'flex min-h-full flex-col justify-center')}>
      {current?.uri
        ? <img src={current.uri} alt={current.alt || t('markdown.diagram')} className="mx-auto block max-w-full" onError={() => setResult({ source, theme })} />
        : <p className="text-muted-foreground" role="status">{t(current ? 'markdown.diagramFailed' : 'markdown.diagramLoading')}</p>}
      {current && <Disclosure className="mt-2"><DisclosureTitle className="cursor-pointer text-muted-foreground text-xs">{t('markdown.diagramSource')}</DisclosureTitle><pre className="overflow-auto text-xs">{source}</pre></Disclosure>}
    </figure>
  );
}
