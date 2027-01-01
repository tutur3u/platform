export function adaptService(edit, version = '0.7.3') {
  edit('src/main/chat/table.ts', ["['0.6.5', '0.7.0']", `['${version}']`]);
  for (const table of ['ai-models', 'lumen-settings']) {
    edit('src/main/' + table + '/table.ts', ["'0.7.0'", `'${version}'`]);
  }
  edit(
    'src/main/lumen/engine.ts',
    [
      'import { spawn, spawnSync }',
      "import { SOURCE } from '../../shared/build.ts';\nimport { isDesktopService } from './desktop-service.ts';\nimport { spawn, spawnSync }",
    ],
    [
      '  pid: number,\n  contract: Contract | undefined,',
      '  pid: number,\n  expectedPort: number,\n  contract: Contract | undefined,',
    ],
    [
      "typeof port !== 'number' || !Number.isInteger(port) || port < 1_024",
      '!Number.isInteger(port) || port !== expectedPort || expectedPort < 49152 || expectedPort > 65535',
    ],
    [
      'connect(home, pid, contract, ended.signal, real)',
      'connect(home, pid, port, contract, ended.signal, real)',
    ],
    [
      "const meta = (await (await ask({ 'x-lumen-token': secret })).json()) as {",
      `const response = await ask({ 'x-lumen-token': secret });
  if (response.status !== 200) throw new Error('Engine authentication failed');
  const meta = (await response.json()) as {`,
    ],
    [
      '  const { version } = meta;',
      `  if (!isDesktopService(meta) || SOURCE.engine !== '${version}' ||
      SOURCE.format !== 23 || contract?.version !== SOURCE.engine ||
      contract.format !== SOURCE.format) throw new Error('Wrong desktop service');
  const version = SOURCE.engine;`,
    ],
    [
      'contract && !fits(contract, meta)',
      '!fits(contract, { ...meta, version })',
    ]
  );
}

export function cleanWindowsEnvironment(edit) {
  edit(
    'src/main/lumen/engine.ts',
    [
      'import { spawn, spawnSync }',
      "import { windowsFolders } from '../system-folders.ts';\nimport { spawn, spawnSync }",
    ],
    [
      String.raw`    for (const [name, value] of Object.entries(given))
      if (value && !isLeftOut(name)) env[name.toUpperCase()] = value;
    env.SYSTEMROOT ??= 'C:\\Windows';`,
      String.raw`    env.SYSTEMROOT = windowsFolders().windows;
    env.WINDIR = env.SYSTEMROOT;
    env.PATH = join(env.SYSTEMROOT, 'System32');`,
    ],
    [
      '    env.TMP = temporary;',
      '    env.TMP = temporary;\n    env.HOME = folder;',
    ]
  );
}
