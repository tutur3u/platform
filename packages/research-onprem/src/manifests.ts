import { checkCloudflaredConfig } from './cloudflared-config';
import { listenPort, type ValidProfile } from './profile';

/** Template files under packages/research-onprem/templates, read by the node entry. */
export const templateFiles = [
  'compose.onprem.yaml',
  'research-model-server.vllm.service',
  'research-model-server.ollama.service',
  'research-model-server.llamacpp.service',
  'research-cloudflared.service',
  'cloudflared-config.yml',
] as const;
export type TemplateFile = (typeof templateFiles)[number];
export type Templates = Readonly<Record<TemplateFile, string>>;

/** Substituted values are validated config fields; nothing else can reach a manifest. */
const safeValue = /^[A-Za-z0-9._:/, -]{0,400}$/;

/**
 * Renders `{{name}}` placeholders and keeps or drops `# {{#flag}}` ...
 * `# {{/flag}}` blocks. A value outside the safe character set, an unknown
 * placeholder or a leftover marker throws, so config text can never inject
 * YAML keys, systemd directives or shell.
 */
export function renderTemplate(
  template: string,
  values: Readonly<Record<string, string | number>>,
  flags: Readonly<Record<string, boolean>> = {}
): string {
  let text = template.replace(
    /^[ \t]*# \{\{#([a-z_]+)\}\}\n([\s\S]*?)^[ \t]*# \{\{\/\1\}\}\n/gm,
    (_, flag: string, body: string) => {
      if (!Object.hasOwn(flags, flag))
        throw new TypeError(`Unknown template block ${flag}`);
      return flags[flag] ? body : '';
    }
  );
  text = text.replace(/\{\{([a-z_]+)\}\}/g, (_, name: string) => {
    if (!Object.hasOwn(values, name))
      throw new TypeError(`Unknown template value ${name}`);
    const value = String(values[name]);
    if (!safeValue.test(value))
      throw new TypeError(`Unsafe template value for ${name}`);
    return value;
  });
  if (/\{\{|\}\}/.test(text.replace(/\$\{[A-Z0-9_]+:\?[^}]*\}/g, '')))
    throw new TypeError('Unrendered template marker');
  return text;
}

function envExample(names: readonly string[]): string {
  return [
    '# Tuturuuu Research credentials, by name. Fill values in a copy with mode 0600;',
    '# never commit it. ttr research reads these names and never prints values.',
    ...names.map((name) => `${name}=`),
    '',
  ].join('\n');
}

/** The manifest files `up --write` emits for a validated profile. */
export function renderManifests(
  profile: ValidProfile,
  templates: Templates
): Record<string, string> {
  const { config, credentials } = profile;
  if (config.profile === 'onprem') {
    const qdrant =
      config.vectors?.kind === 'qdrant' ? config.vectors : undefined;
    const runsPostgres = config.services?.postgres === true;
    const runsQdrant = config.services?.qdrant === true;
    if (runsQdrant && !qdrant?.apiKeyEnv)
      throw new TypeError('services.qdrant needs vectors.apiKeyEnv');
    const names = [
      ...credentials,
      ...(runsPostgres ? ['RESEARCH_PG_PASSWORD'] : []),
    ];
    return {
      'compose.yaml': renderTemplate(
        templates['compose.onprem.yaml'],
        { qdrant_api_key_env: qdrant?.apiKeyEnv ?? 'RESEARCH_QDRANT_API_KEY' },
        { postgres: runsPostgres, qdrant: runsQdrant }
      ),
      'research.env.example': envExample([...new Set(names)].sort()),
    };
  }
  if (config.profile === 'gpu-node' && config.node && config.serve) {
    const { node, serve } = config;
    const port = listenPort(serve.listen);
    const server =
      `research-model-server.${node.server}.service` as TemplateFile;
    const values = {
      node_id: node.id,
      hostname: node.tunnelHostname,
      port,
      model: serve.models[0] ?? '',
      pull_commands: serve.models
        .map((model) => `ollama pull ${model}`)
        .join(', '),
      credentials_file: serve.tunnelCredentialsFile,
      access_team_name: serve.access.teamName,
      access_aud_tag: serve.access.audTag,
    };
    const used = (name: TemplateFile) =>
      renderTemplate(
        templates[name],
        Object.fromEntries(
          Object.entries(values).filter(([key]) =>
            templates[name].includes(`{{${key}}}`)
          )
        )
      );
    const cloudflaredConfig = used('cloudflared-config.yml');
    checkCloudflaredConfig(cloudflaredConfig, {
      nodeId: node.id,
      credentialsFile: serve.tunnelCredentialsFile,
      hostname: node.tunnelHostname,
      port,
      teamName: serve.access.teamName,
      audTag: serve.access.audTag,
    });
    return {
      'research-model-server.service': used(server),
      'research-cloudflared.service': used('research-cloudflared.service'),
      'cloudflared-config.yml': cloudflaredConfig,
      'research.env.example': envExample(credentials),
    };
  }
  return {};
}
