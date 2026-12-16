import { readFileSync } from 'node:fs';
import { isNotFound, isRedirect } from '@tanstack/router-core';
import { describe, expect, it } from 'vitest';
import {
  notFound,
  permanentRedirect,
  RedirectType,
  redirect,
  unstable_rethrow,
} from '../rsc/navigation';
import type {
  Metadata,
  MetadataRoute,
  NextConfig,
  ResolvingMetadata,
  ResolvingViewport,
  Viewport,
} from './index';

describe('next bridge exports', () => {
  it('publishes the Option A next and rsc/navigation subpaths in package.json', () => {
    const manifest = JSON.parse(
      readFileSync(new URL('../../package.json', import.meta.url), 'utf8')
    ) as { exports: Record<string, string> };

    expect(manifest.exports['./next']).toBe('./src/next/index.ts');
    expect(manifest.exports['./next/root-params']).toBe(
      './src/next/root-params.ts'
    );
    expect(manifest.exports['./next/font/google']).toBe(
      './src/next/font-google.ts'
    );
    expect(manifest.exports['./next/font/local']).toBe(
      './src/next/font-local.ts'
    );
    expect(manifest.exports['./rsc/navigation']).toBe(
      './src/rsc/navigation.ts'
    );
  });

  it('exposes the plain next type surface cleanly', () => {
    const metadata: Metadata = { title: 'Bridge test' };
    const viewport: Viewport = { width: 'device-width', initialScale: 1 };
    const robots: MetadataRoute.Robots = { rules: { userAgent: '*' } };
    const config: NextConfig = { reactStrictMode: true };
    const _acceptsResolving = (
      _m?: ResolvingMetadata,
      _v?: ResolvingViewport
    ) => true;

    expect(metadata.title).toBe('Bridge test');
    expect(viewport.initialScale).toBe(1);
    expect(robots.rules).toBeDefined();
    expect(config.reactStrictMode).toBe(true);
    expect(_acceptsResolving()).toBe(true);
  });

  it('exposes server-only redirect/notFound controls from rsc/navigation without client hooks', () => {
    expect(RedirectType).toEqual({ push: 'push', replace: 'replace' });
    expect(() => redirect('/login')).toThrow();
    try {
      redirect('/login');
    } catch (thrown) {
      expect(isRedirect(thrown)).toBe(true);
    }
    try {
      permanentRedirect('/new-home');
    } catch (thrown) {
      expect(isRedirect(thrown)).toBe(true);
    }
    try {
      notFound();
    } catch (thrown) {
      expect(isNotFound(thrown)).toBe(true);
    }
    expect(() => unstable_rethrow(new Error('regular error'))).not.toThrow();
  });
});
