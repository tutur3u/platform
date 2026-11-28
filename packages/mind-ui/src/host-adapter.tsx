'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTheme } from 'next-themes';
import {
  type ComponentType,
  createContext,
  type ReactNode,
  useContext,
  useMemo,
} from 'react';

export const MIND_DEFAULT_LABS_HREF = '/worlds/labs';

export type MindHostTheme = 'light' | 'dark';

export type MindHostLinkProps = {
  children?: ReactNode;
  className?: string;
  href: string;
};

export type MindHostImageProps = {
  alt: string;
  className?: string;
  height?: number;
  onError?: () => void;
  src: string;
  unoptimized?: boolean;
  width?: number;
};

export type MindHostAdapter = {
  Image: ComponentType<MindHostImageProps>;
  Link: ComponentType<MindHostLinkProps>;
  basePath?: string;
  labsHref: string;
  push: (href: string) => void;
  refresh: () => void;
  replace: (href: string) => void;
  theme: MindHostTheme;
};

type MindNextRouter = {
  push: (href: string) => void;
  refresh: () => void;
  replace: (href: string) => void;
};

const MindHostAdapterContext = createContext<MindHostAdapter | null>(null);

const DefaultMindLink = ({ children, className, href }: MindHostLinkProps) => (
  <Link className={className} href={href}>
    {children}
  </Link>
);

const DefaultMindImage = ({
  alt,
  className,
  height,
  onError,
  src,
  unoptimized,
  width,
}: MindHostImageProps) => (
  <Image
    alt={alt}
    className={className}
    height={height ?? 16}
    onError={onError}
    src={src}
    unoptimized={unoptimized}
    width={width ?? 16}
  />
);

const FallbackMindLink = ({ children, className, href }: MindHostLinkProps) => (
  <a className={className} href={href}>
    {children}
  </a>
);

const FallbackMindImage = ({
  alt,
  className,
  height,
  onError,
  src,
  width,
}: MindHostImageProps) => (
  <img
    alt={alt}
    className={className}
    height={height}
    onError={onError}
    src={src}
    width={width}
  />
);

function useOptionalNextRouter(): MindNextRouter | null {
  try {
    return useRouter();
  } catch {
    return null;
  }
}

function useDefaultMindTheme(): MindHostTheme {
  try {
    const { resolvedTheme } = useTheme();
    return resolvedTheme === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

function useDefaultMindHostAdapter(): MindHostAdapter {
  const router = useOptionalNextRouter();
  const theme = useDefaultMindTheme();

  return useMemo(() => {
    const navigate = (
      method: 'push' | 'replace' | 'refresh',
      href?: string
    ) => {
      if (!router) {
        throw new Error(
          'Mind navigation is unavailable. Mount MindHostAdapterProvider.'
        );
      }
      if (method === 'refresh') {
        router.refresh();
        return;
      }
      router[method](href ?? '');
    };

    return {
      Image: router ? DefaultMindImage : FallbackMindImage,
      Link: router ? DefaultMindLink : FallbackMindLink,
      labsHref: MIND_DEFAULT_LABS_HREF,
      push: (href: string) => navigate('push', href),
      refresh: () => navigate('refresh'),
      replace: (href: string) => navigate('replace', href),
      theme,
    };
  }, [router, theme]);
}

export function MindHostAdapterProvider({
  children,
  value,
}: {
  children: ReactNode;
  value?: Partial<MindHostAdapter>;
}) {
  const defaults = useDefaultMindHostAdapter();
  const merged = useMemo<MindHostAdapter>(
    () => ({
      Image: value?.Image ?? defaults.Image,
      Link: value?.Link ?? defaults.Link,
      basePath: value?.basePath ?? defaults.basePath,
      labsHref: value?.labsHref ?? defaults.labsHref,
      push: value?.push ?? defaults.push,
      refresh: value?.refresh ?? defaults.refresh,
      replace: value?.replace ?? defaults.replace,
      theme: value?.theme ?? defaults.theme,
    }),
    [defaults, value]
  );

  return (
    <MindHostAdapterContext.Provider value={merged}>
      {children}
    </MindHostAdapterContext.Provider>
  );
}

export function useMindHostAdapter(): MindHostAdapter {
  const provided = useContext(MindHostAdapterContext);
  const defaults = useDefaultMindHostAdapter();
  return provided ?? defaults;
}
