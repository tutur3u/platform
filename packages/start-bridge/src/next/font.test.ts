import { describe, expect, it } from 'vitest';
import {
  Be_Vietnam_Pro,
  createGoogleFont,
  Geist,
  Geist_Mono,
  Inter,
  Newsreader,
  Noto_Sans,
  Outfit,
} from './font-google';
import localFont from './font-local';

describe('next/font shims', () => {
  it('returns inert Google font objects matching rsc fontModule', () => {
    expect(Inter({ subsets: ['latin'] })).toEqual({
      className: '',
      variable: '',
      style: { fontFamily: 'Inter' },
    });
    expect(Geist_Mono({ variable: '--font-geist-mono' })).toEqual({
      className: '',
      variable: '',
      style: { fontFamily: 'Geist Mono' },
    });
    expect(Be_Vietnam_Pro().style.fontFamily).toBe('Be Vietnam Pro');
    expect(Geist().style.fontFamily).toBe('Geist');
    expect(Newsreader().style.fontFamily).toBe('Newsreader');
    expect(Noto_Sans().style.fontFamily).toBe('Noto Sans');
    expect(Outfit().style.fontFamily).toBe('Outfit');
    expect(createGoogleFont('JetBrains Mono')()).toEqual({
      className: '',
      variable: '',
      style: { fontFamily: 'JetBrains Mono' },
    });
  });

  it('returns an inert localFont object matching rsc fontModule', () => {
    expect(
      localFont({
        src: './fonts/JetBrainsMono-Regular.woff2',
        variable: '--font-programming-mono',
        weight: '400',
        style: 'normal',
        display: 'swap',
      })
    ).toEqual({
      className: '',
      variable: '',
      style: { fontFamily: 'inherit' },
    });
  });
});
