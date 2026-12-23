export type WidgetMessage =
  | { type: 'token'; token: string }
  | { type: 'failure' };

export type WidgetOptions = {
  siteKey: string;
  theme: 'light' | 'dark';
  size: 'flexible' | 'compact';
  /** Report a failure instead of asking the person to interact. */
  hidden: boolean;
};

const SCRIPT_HOST = 'https://challenges.cloudflare.com';

/** JSON that cannot close the script element it is embedded in. */
const embed = (value: unknown) =>
  JSON.stringify(value).replace(/</g, '\\u003c');

/** The page that renders one Turnstile widget and reports its outcome. */
export function turnstilePage(options: WidgetOptions): string {
  const config = embed({
    sitekey: options.siteKey,
    theme: options.theme,
    size: options.size,
    retry: 'never',
    'refresh-expired': 'never',
  });
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1">
<style>html,body{margin:0;background:transparent;overflow:hidden}#check{display:flex;justify-content:center}</style>
<script>
function report(message) {
  window.ReactNativeWebView.postMessage(JSON.stringify(message));
}
function fail() { report({ type: 'failure' }); return true; }
function start() {
  var config = ${config};
  config.callback = function (token) { report({ type: 'token', token: token }); };
  config['error-callback'] = fail;
  config['expired-callback'] = fail;
  config['timeout-callback'] = fail;
  config['unsupported-callback'] = fail;
  ${options.hidden ? "config['before-interactive-callback'] = fail;" : ''}
  window.turnstile.render('#check', config);
}
</script>
<script src="${SCRIPT_HOST}/turnstile/v0/api.js?render=explicit&onload=start" async defer onerror="fail()"></script>
</head>
<body><div id="check"></div></body>
</html>`;
}

export function parseWidgetMessage(data: string): WidgetMessage | null {
  try {
    const value = JSON.parse(data) as Partial<Record<string, unknown>> | null;
    if (value?.type === 'failure') return { type: 'failure' };
    if (value?.type === 'token' && typeof value.token === 'string') {
      return { type: 'token', token: value.token };
    }
  } catch {
    // Not a widget message.
  }
  return null;
}

const originOf = (url: string) => /^https?:\/\/[^/?#]+/i.exec(url)?.[0];

/** The widget may only load its own page, Cloudflare and blank frames. */
export function isAllowedNavigation(url: string, baseUrl: string): boolean {
  if (url === 'about:blank' || url === 'about:srcdoc') return true;
  const origin = originOf(url)?.toLowerCase();
  return (
    origin !== undefined &&
    (origin === SCRIPT_HOST || origin === originOf(baseUrl)?.toLowerCase())
  );
}
