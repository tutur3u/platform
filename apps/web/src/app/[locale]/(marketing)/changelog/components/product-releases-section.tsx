import { ArrowRight } from '@tuturuuu/icons/lucide';
import { SectionEyebrow } from '@/components/landing/shared/section-shell';
import { VersionPlate } from './changelog-chrome';
import { formatDate } from './changelog-data';
import type { ProductRelease } from './product-releases';

/**
 * The newest versions of the apps people install.
 *
 * Long notes collapse into a native `<details>`, so the page stays easy to
 * scan without shipping any state for it.
 */

export interface ProductReleasesCopy {
  beforeInstall: string;
  description: string;
  download: string;
  eyebrow: string;
  fullNotes: string;
  locale: string;
  runsOn: string;
  more: (count: number) => string;
  /** The summary stands in for a release without notes. */
  products: Record<
    ProductRelease['product'],
    { name: string; summary?: string }
  >;
  title: string;
}

const downloads: Record<ProductRelease['product'], string> = {
  desktop: '/download',
  lumen: '/download#lumen-title',
  mac: '/download',
};

const MAX_INLINE_NOTES = 4;

export function ProductReleasesSection({
  copy,
  releases,
}: {
  copy: ProductReleasesCopy;
  releases: ProductRelease[];
}) {
  if (releases.length === 0) return null;

  return (
    <section
      className="relative px-4 py-16 sm:px-6 sm:py-20 lg:px-8"
      id="releases"
    >
      <div className="relative mx-auto w-full max-w-6xl">
        <SectionEyebrow>{copy.eyebrow}</SectionEyebrow>

        <div className="mt-6 grid gap-5 lg:grid-cols-[0.72fr_0.58fr] lg:items-end">
          <h2 className="text-balance font-display font-semibold text-3xl tracking-tight sm:text-4xl">
            {copy.title}
          </h2>
          <p className="text-balance text-foreground/55 leading-relaxed">
            {copy.description}
          </p>
        </div>

        <div className="mt-10 grid gap-3">
          {releases.map((release) => (
            <ReleaseCard
              copy={copy}
              key={`${release.product}-${release.version}`}
              release={release}
            />
          ))}
        </div>
      </div>
    </section>
  );
}

function ReleaseCard({
  copy,
  release,
}: {
  copy: ProductReleasesCopy;
  release: ProductRelease;
}) {
  const { name, summary } = copy.products[release.product];
  const inline = release.notes.slice(0, MAX_INLINE_NOTES);
  const overflow = release.notes.slice(MAX_INLINE_NOTES);

  return (
    <article className="overflow-hidden rounded-2xl border border-foreground/8 bg-foreground/2">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-foreground/7 border-b px-5 py-4 sm:px-6">
        <h3 className="font-display font-semibold text-lg tracking-tight">
          {name}
        </h3>
        <VersionPlate version={release.version} />
        <time
          className="font-mono-ui text-foreground/50 text-xs uppercase tracking-widest sm:ml-auto"
          dateTime={release.publishedAt}
        >
          {formatDate(release.publishedAt, copy.locale)}
        </time>
      </header>

      <div className="px-5 py-5 sm:px-6">
        {release.intro ? (
          <p className="mb-3 text-pretty text-foreground/65 text-sm leading-relaxed">
            {release.intro}
          </p>
        ) : null}

        {inline.length > 0 ? (
          <Notes notes={inline} />
        ) : summary ? (
          <p className="text-pretty text-foreground/65 text-sm leading-relaxed">
            {summary}
          </p>
        ) : null}

        {overflow.length > 0 ? (
          <details className="mt-2">
            <summary className="inline-flex min-h-11 cursor-pointer list-none items-center rounded-full font-medium text-foreground/60 text-sm transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              {copy.more(overflow.length)}
            </summary>
            <Notes notes={overflow} />
          </details>
        ) : null}

        {release.sections?.map(({ title, items }) => (
          <div key={title}>
            <h4 className="mt-5 mb-2 font-medium text-sm">{title}</h4>
            <Notes notes={items} />
          </div>
        ))}

        {release.beforeInstall?.length ? (
          <>
            <h4 className="mt-5 mb-2 font-medium text-sm">
              {copy.beforeInstall}
            </h4>
            <Notes notes={release.beforeInstall} />
          </>
        ) : null}

        {release.runsOn ? (
          <p className="mt-5 text-pretty text-foreground/65 text-sm leading-relaxed">
            <span className="font-medium">{copy.runsOn}</span> {release.runsOn}
          </p>
        ) : null}

        <div className="mt-3 flex flex-wrap items-center gap-x-6">
          <a
            className="group inline-flex min-h-11 items-center gap-1.5 rounded-full font-medium text-dynamic-purple text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            href={downloads[release.product]}
          >
            {copy.download}
            <span className="sr-only">{name}</span>
            <ArrowRight className="h-4 w-4 transition-transform duration-300 group-hover:translate-x-1" />
          </a>
          {release.notesUrl ? (
            <a
              aria-label={`${copy.fullNotes}: ${name} ${release.version}`}
              className="inline-flex min-h-11 items-center rounded-full font-medium text-foreground/60 text-sm transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              href={release.notesUrl}
            >
              {copy.fullNotes}
            </a>
          ) : null}
        </div>
      </div>
    </article>
  );
}

function Notes({ notes }: { notes: string[] }) {
  return (
    <ul className="grid list-disc gap-2 pl-5 text-foreground/65 text-sm leading-relaxed marker:text-foreground/30">
      {notes.map((note) => (
        <li key={note}>{note}</li>
      ))}
    </ul>
  );
}
