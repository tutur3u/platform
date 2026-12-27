import { cn } from '@tuturuuu/utils/format';
import { type ComponentProps, createContext, type ReactNode, useContext } from 'react';

/** The space between a page's content and its edges. Every page takes it from here, so they line up. */
export const PAGE_X = 'px-4 md:px-6';
const PAGE_Y = 'py-4 md:py-6';

const InSettings = createContext(false);

/** Settings gives its pages their title and margins, so a page inside it brings neither. */
export function SettingsPage({ children }: { children: ReactNode }) {
  return <InSettings value={true}>{children}</InSettings>;
}

/** A page's outer box: the full width with one margin. Long text limits its own line length inside. `steady` is for a page with tabs: it is equally wide with a scrollbar and without. */
export function Page({ className, steady = false, ...props }: ComponentProps<'div'> & { steady?: boolean }) {
  const inside = useContext(InSettings);
  return <div data-page={inside ? undefined : steady ? 'steady' : ''} className={cn('w-full min-w-0', PAGE_X, PAGE_Y, className, inside && 'p-0 md:p-0')} {...props} />;
}

/** A page's heading. Settings already shows it above the page. */
export function PageTitle({ children }: { children: ReactNode }) {
  return useContext(InSettings) ? null : <h1 className="font-semibold text-2xl tracking-tight">{children}</h1>;
}
