import { describe, expect, test } from 'vitest';
import { parseProfileConfig, renderManifests } from '../src';
import { readTemplates } from '../src/node';
import { gpuNodeConfig, sampleAccessAud } from './helpers/config';

const guard = 'cloudflared-config.yml must route only the node hostname';

async function renderWith(edit: (template: string) => string) {
  const templates = await readTemplates();
  const original = templates['cloudflared-config.yml'];
  const edited = edit(original);
  expect(edited, 'the edit applies to the shipped template').not.toBe(original);
  return () =>
    renderManifests(parseProfileConfig(gpuNodeConfig()), {
      ...templates,
      'cloudflared-config.yml': edited,
    });
}

const accessBlock = `    originRequest:
      access:
        required: true
        teamName: {{access_team_name}}
        audTag:
          - {{access_aud_tag}}
`;

describe('cloudflared post-render guard', () => {
  test('accepts the shipped template', async () => {
    const files = renderManifests(
      parseProfileConfig(gpuNodeConfig()),
      await readTemplates()
    );
    expect(files['cloudflared-config.yml']).toContain(
      `          - ${sampleAccessAud}\n  - service: http_status:404\n`
    );
  });

  test('refuses every template edit that moves, hides, weakens or bypasses origin Access', async () => {
    const edits: [string, (t: string) => string][] = [
      [
        'required: false',
        (t) => t.replace('required: true', 'required: false'),
      ],
      ['required removed', (t) => t.replace('        required: true\n', '')],
      [
        'access block moved under the 404 catch-all',
        (t) =>
          t
            .replace(accessBlock, '')
            .replace(
              '  - service: http_status:404\n',
              `  - service: http_status:404\n${accessBlock}`
            ),
      ],
      [
        'access block hidden in a block scalar',
        (t) =>
          t.replace(
            accessBlock,
            `    notes: |\n${accessBlock.replace(/^/gm, '  ')}`
          ),
      ],
      [
        'access block hidden in a folded scalar',
        (t) =>
          t.replace(
            accessBlock,
            `    notes: >-\n${accessBlock.replace(/^/gm, '  ')}`
          ),
      ],
      [
        'hard-coded foreign AUD',
        (t) => t.replace('{{access_aud_tag}}', 'c'.repeat(64)),
      ],
      [
        'extra AUD beside the profile AUD',
        (t) =>
          t.replace(
            '          - {{access_aud_tag}}\n',
            `          - {{access_aud_tag}}\n          - ${'c'.repeat(64)}\n`
          ),
      ],
      [
        'hard-coded foreign team name',
        (t) => t.replace('{{access_team_name}}', 'other-team'),
      ],
      [
        'extra hostname rule without access',
        (t) =>
          t.replace(
            '  - service: http_status:404\n',
            '  - hostname: open.research.example.com\n    service: http://127.0.0.1:{{port}}\n  - service: http_status:404\n'
          ),
      ],
      [
        'catch-all removed',
        (t) => t.replace('  - service: http_status:404\n', ''),
      ],
      [
        'flow mapping for access',
        (t) =>
          t.replace(
            accessBlock,
            '    originRequest: { access: { required: true } }\n'
          ),
      ],
      [
        'duplicate access key',
        (t) =>
          t.replace(
            accessBlock,
            `${accessBlock}    originRequest:\n      noTLSVerify: true\n`
          ),
      ],
      ['extra top-level key', (t) => `${t}warp-routing:\n  enabled: true\n`],
    ];
    for (const [name, edit] of edits)
      expect(await renderWith(edit), name).toThrow(guard);
  });
});
