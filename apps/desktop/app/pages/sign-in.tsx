import { createHash } from 'node:crypto';
import { join } from 'node:path';
import tailwind from 'bun-plugin-tailwind';
import { renderToStaticMarkup } from 'react-dom/server';
import { SignInForm } from './src/ui/sign-in/form';
import { SIGN_IN_WORDS } from './src/ui/sign-in/words';

const SHEET = join(import.meta.dir, 'src/ui/sign-in/sign-in.css');

async function sheet(): Promise<string> {
  const result = await Bun.build({
    entrypoints: [SHEET],
    minify: true,
    plugins: [tailwind],
  });
  const [file] = result.outputs;
  if (!result.success || !file)
    throw new AggregateError(result.logs, 'The sign-in form has no style');
  const css = (await file.text()).trim();
  // It stands in the page itself, which can load nothing.
  if (/<\/|@import|url\(/i.test(css))
    throw new Error('The style of the sign-in form asks for something else');
  return css;
}

/** The form that signs in, whole, in each language. It has no script. */
export async function signInForms(): Promise<Record<string, string>> {
  const css = await sheet();
  const hash = createHash('sha256').update(css).digest('base64');
  const policy = [
    "default-src 'none'",
    `style-src 'sha256-${hash}'`,
    'font-src data:',
    "form-action 'none'",
    "base-uri 'none'",
  ].join('; ');
  return Object.fromEntries(
    Object.entries(SIGN_IN_WORDS).map(([language, t]) => [
      language,
      `<!doctype html><html lang="${language}"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><title>${t.title}</title><style>${css}</style></head><body>${renderToStaticMarkup(<SignInForm t={t} />)}</body></html>`,
    ])
  );
}
