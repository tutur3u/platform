import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { lstatSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { digest, readPlain } from '../driver/release.mjs';

export const DEVICE = 'Contents/Resources/updates/device.node';
export const DEVICE_ID = 'com.tuturuuu.desktop.canary.device';

// Resolve only these Node-API calls in the host. Require the linker to
// resolve the Objective-C runtime and all remaining system dependencies.
const hostImports = [
  '_napi_create_async_work',
  '_napi_create_buffer_copy',
  '_napi_create_error',
  '_napi_create_object',
  '_napi_create_promise',
  '_napi_create_string_utf8',
  '_napi_define_properties',
  '_napi_delete_async_work',
  '_napi_get_cb_info',
  '_napi_get_undefined',
  '_napi_get_value_string_utf8',
  '_napi_queue_async_work',
  '_napi_reject_deferred',
  '_napi_resolve_deferred',
  '_napi_throw_error',
];

// The addon is an arm64 dynamic library. Only Node-API symbols may resolve
// against the host process. All other dependencies must be system libraries.
export function checkDevice(bytes, commands, exports, imports) {
  assert.ok(bytes.length >= 32 && bytes.length <= 32 * 1024 * 1024);
  assert.equal(bytes.readUInt32LE(0), 0xfeedfacf);
  assert.equal(bytes.readUInt32LE(4), 0x0100000c);
  assert.equal(bytes.readUInt32LE(12), 6);
  assert.match(exports, /^_napi_register_module_v1$/mu);
  assert.match(exports, /^_node_api_module_get_api_version_v1$/mu);
  const dynamic = imports
    .split('\n')
    .filter((line) => line.includes('dynamically looked up'));
  assert.ok(dynamic.length);
  for (const line of dynamic) {
    const symbol = line.match(
      /\s(_napi_[a-z0-9_]+) \(dynamically looked up\)$/u
    )?.[1];
    assert.ok(hostImports.includes(symbol));
  }

  const blocks = commands.split(/^Load command \d+\n/mu).slice(1);
  assert.equal(blocks.length, bytes.readUInt32LE(16));
  let id = false;
  let loads = 0;
  for (const block of blocks) {
    const cmd = block.match(/^\s*cmd (LC_\w+)$/mu)?.[1];
    assert.ok(cmd);
    if (cmd === 'LC_RPATH') {
      assert.match(block, /^\s*path \/usr\/lib\/swift \(offset \d+\)$/mu);
    } else if (cmd === 'LC_ID_DYLIB') {
      assert.ok(!id);
      assert.match(block, /^\s*name @rpath\/device\.node \(offset \d+\)$/mu);
      id = true;
    } else if (cmd === 'LC_LOAD_DYLIB' || cmd === 'LC_LOAD_WEAK_DYLIB') {
      const name = block.match(/^\s*name (\S+) \(offset \d+\)$/mu)?.[1];
      assert.ok(name && !name.includes('..'));
      assert.match(
        name,
        /^\/(?:System\/Library\/Frameworks|usr\/lib)\/[\w./+-]+$/u
      );
      loads++;
    } else {
      assert.doesNotMatch(
        cmd,
        /DYLIB|DYLINKER|DYLD_ENVIRONMENT|FVMLIB|PREBOUND/u
      );
    }
  }
  assert.ok(id && loads);
}

function tool(cwd, args) {
  return execFileSync('/usr/bin/xcrun', ['--sdk', 'macosx', ...args], {
    cwd,
    env: { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', LC_ALL: 'C', TMPDIR: cwd },
    timeout: 90_000,
    encoding: 'utf8',
    stdio: 'pipe',
  });
}

export function verifyDeviceInput(path, expected) {
  assert.match(expected, /^[0-9a-f]{64}$/u);
  const bytes = readProgram(path);
  assert.equal(digest(bytes), expected);
  return bytes;
}

export function readProgram(path) {
  const stat = lstatSync(path);
  assert.ok(stat.mode & 0o100 && !(stat.mode & 0o6022));
  return readPlain(path, { oneName: true });
}

export function inspectDevice(path) {
  const bytes = readProgram(path);
  const base = realpathSync(process.env.RUNNER_TEMP);
  checkDevice(
    bytes,
    tool(base, ['otool', '-l', path]),
    tool(base, ['nm', '-gUj', path]),
    tool(base, ['nm', '-mu', path])
  );
  return bytes;
}

// Build from the protected checkout, never from the downloaded app. Node-API
// v8 uses the stable C ABI provided by both setup-node and Electron.
export function buildDevice() {
  assert.equal(process.platform, 'darwin');
  assert.equal(process.arch, 'arm64');
  assert.equal(process.env.GITHUB_JOB, 'canary-sign');
  assert.equal(process.env.GITHUB_REF, 'refs/heads/main');
  assert.equal(process.env.GITHUB_REF_PROTECTED, 'true');
  assert.equal(process.env.CANARY_OWNER_RECEIVER, 'true');
  assert.notEqual(process.env.CANARY_SIGNED_TRIAL, 'true');
  const dir = mkdtempSync(
    join(realpathSync(process.env.RUNNER_TEMP), 'device-')
  );
  try {
    compileDevice(dir);
    return inspectDevice(join(dir, 'device.node'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function compileDevice(dir) {
  const include = join(
    dirname(realpathSync(process.execPath)),
    '../include/node'
  );
  assert.ok(lstatSync(join(include, 'node_api.h')).isFile());
  const here = import.meta.dirname;
  for (const unit of ['Module', 'Binding']) {
    tool(dir, [
      'clang',
      '-arch',
      'arm64',
      '-mmacosx-version-min=13.0',
      '-fobjc-arc',
      '-fvisibility=hidden',
      '-Wall',
      '-Wno-deprecated-declarations',
      '-I',
      include,
      '-c',
      join(here, unit + '.m'),
      '-o',
      unit + '.o',
    ]);
  }
  tool(dir, [
    'swiftc',
    '-target',
    'arm64-apple-macosx13.0',
    '-emit-library',
    '-parse-as-library',
    '-module-name',
    'DeviceMaterial',
    join(here, 'Material.swift'),
    'Module.o',
    'Binding.o',
    '-framework',
    'Foundation',
    '-framework',
    'Security',
    '-lobjc',
    '-Xlinker',
    '-adhoc_codesign',
    ...hostImports.flatMap((symbol) => ['-Xlinker', '-U', '-Xlinker', symbol]),
    '-Xlinker',
    '-install_name',
    '-Xlinker',
    '@rpath/device.node',
    '-o',
    'device.node',
  ]);
}
