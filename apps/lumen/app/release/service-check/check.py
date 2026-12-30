"""Run with a pinned Bun and disposable homes on a native Mac CI host."""
import concurrent.futures
import hashlib
import json
import os
import platform
from pathlib import Path
import re
import shutil
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[2]
HERE = Path(__file__).resolve().parent
TEMP = Path(os.environ['TMPDIR']).resolve()
BUN = shutil.which('bun')
WALL = ['sandbox-exec', '-p', '(version 1)(allow default)(deny network*)(allow network-outbound (remote ip "localhost:*"))(allow network-bind network-inbound (local ip "localhost:*"))']
TARGET = {'arm64': 'darwin-arm64', 'x86_64': 'darwin-x64'}[platform.machine()]
NAME = 'lumen-' + TARGET
COMMIT = os.environ['EXPECTED_SOURCE_COMMIT']


def require(value, stage):
    if not value:
        raise RuntimeError(stage)


def run(args, cwd=ROOT, **extra):
    return subprocess.run(args, cwd=cwd, env={**os.environ, **extra}, stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True, errors='replace', timeout=600)


def coverage(result, files):
    counts = {}
    current = None
    for line in result.stdout.splitlines():
        if line.endswith('.test.ts:'):
            match = [file for file in files if ('/' + line[:-1]).endswith('/' + file)]
            if len(match) != 1 or match[0] in counts:
                return False
            current = match[0]
            counts[current] = 0
        if line.startswith('(pass) '):
            if not current:
                return False
            counts[current] += 1
    total = sum(counts.values())
    return (result.returncode == 0 and set(counts) == set(files) and all(counts.values())
            and re.search(rf'^ *{total} pass$', result.stdout, re.M)
            and re.search(r'^ *0 fail$', result.stdout, re.M)
            and re.search(rf'^Ran {total} tests? across {len(files)} files?\.', result.stdout, re.M)
            and not re.search(r'\(fail\)|^ *[1-9]\d* (?:fail|skip|todo)|Unhandled error', result.stdout, re.M))


def passed(result, stage, files):
    require(coverage(result, files), stage)
    print(stage, len(files), 'files', re.search(r'^ *([1-9]\d*) pass$', result.stdout, re.M)[1], 'passed', flush=True)


def observed(result, test, number, words):
    # Bind the matching test to its own diagnostic, never another failure's stack.
    diagnostic = []
    for line in result.stdout.splitlines():
        if line.startswith(('(pass) ', '(fail) ', '(skip) ')):
            if line.startswith('(fail) ') and words in line and any(
                    re.search(r'\bat .*[/\\]' + re.escape(test) + ':' + number + r':\d+', item)
                    for item in diagnostic):
                return True
            diagnostic.clear()
        else:
            diagnostic.append(line)
    return False


def safe_tail(lines, test, limit=12):
    # Never echo arbitrary values, test titles, source snippets or absolute paths.
    tail = []
    for line in lines:
        frame = re.search(r'\bat .*[/\\]' + re.escape(test) + r':([0-9]{1,6}):([0-9]{1,6})(?!\d)', line)
        if frame:
            tail.append(f'at test:{frame[1]}:{frame[2]}')
        elif re.fullmatch(r' *[0-9]{1,6} (?:pass|fail|skip|todo)', line):
            tail.append(line.strip())
        elif line.startswith(('(fail) ', '(pass) ', '(skip) ')):
            tail.append(line.split(' ', 1)[0])
        elif line.startswith(('Expected:', 'Received:')):
            tail.append(line.split(':', 1)[0] + ': [redacted]')
    return tail[-limit:]


def check_fault(result, label, test, number, words):
    lines = result.stdout.splitlines()
    failures = []
    if result.returncode != 1:
        failures.append(f'exit={result.returncode}')
    if not any(line.startswith('(fail) ') and words in line for line in lines):
        failures.append('missing test name')
    elif not observed(result, test, number, words):
        failures.append(f'missing assertion frame at line {number}')
    for word in ['pass', 'fail']:
        if not any(re.fullmatch(r' *[1-9]\d* ' + word, line) for line in lines):
            failures.append('missing positive ' + word + ' count')
    for pattern in ['timed out', 'Cannot find module', 'Cannot find package', 'Unhandled error', '^SyntaxError:']:
        if re.search(pattern, result.stdout, re.I | re.M):
            failures.append('forbidden ' + pattern)
    if failures:
        tail = '\n'.join(safe_tail(lines, test)) or '[redacted]'
        raise RuntimeError(f"{label}: {', '.join(failures)}\n{tail}")


def evidence_controls():
    with tempfile.TemporaryDirectory(dir=TEMP) as work:
        folder = Path(work)
        sample = folder / 'sample.test.ts'
        sample.write_text("import { test, expect } from 'bun:test';\ntest('sample', () => {\n"
                          "  expect(1).toBe(1);\n  expect(2).toBe(2);\n});\n"
                          "test('passing control', () => { expect(true).toBe(true); });\n")
        result = run([BUN, 'test', './sample.test.ts'], folder)
        require(coverage(result, [sample.name]) and not coverage(result, [sample.name, 'omitted.test.ts']), 'missing file')
        sample.write_text(sample.read_text().replace('toBe(2)', 'toBe(3)'))
        result = run([BUN, 'test', './sample.test.ts'], folder)
        require(result.returncode == 1 and observed(result, sample.name, '4', 'sample')
                and not observed(result, sample.name, '3', 'sample'), 'wrong assertion')
        check_fault(result, 'sample', sample.name, '4', 'sample')
        # A valid frame for a different test cannot rescue the missing one.
        wrong = subprocess.CompletedProcess([], 1, result.stdout + '\nReceived: PRIVATE\n(fail) other PRIVATE\n')
        try:
            check_fault(wrong, 'sample', sample.name, '4', 'other')
        except RuntimeError as error:
            require('sample: missing assertion frame' in str(error) and 'PRIVATE' not in str(error)
                    and str(folder) not in str(error), 'unsafe diagnostic')
        else:
            raise RuntimeError('unrelated assertion accepted')
        print('evidence controls passed', flush=True)


def mutate(row):
    label, test, words, path, before, after, number, assertion = row
    require((ROOT / 'test' / test).read_text().splitlines()[int(number)-1].strip() == assertion
            and 'expect(' in assertion, label)
    with tempfile.TemporaryDirectory(dir=TEMP) as work:
        folder = Path(work)
        for sub in ['src', 'test', 'release']:
            shutil.copytree(ROOT / sub, folder / sub)
        for name in ['package.json', 'tsconfig.json', 'bunfig.toml']:
            shutil.copy2(ROOT / name, folder / name)
        (folder / 'node_modules').symlink_to(ROOT / 'node_modules', target_is_directory=True)
        file = folder / path
        source = file.read_text()
        require(source.count(before) == 1 and before != after, label)
        file.write_text(source.replace(before, after))
        require(file.read_text() != source, label)
        try:
            result = run([*WALL, BUN, 'test', '--timeout', '60000', './test/' + test], folder)
        except subprocess.TimeoutExpired as error:
            lines = (error.stdout or b'').decode(errors='replace').splitlines()
            raise RuntimeError(f'{label}: process timeout\n' + '\n'.join(safe_tail(lines, test))) from None
        check_fault(result, label, test, number, words)
        return label


def contract_controls():
    with tempfile.TemporaryDirectory(dir=TEMP) as work:
        folder = Path(work)
        for sub in ['src', 'release']:
            shutil.copytree(ROOT / sub, folder / sub)
        shutil.copy2(ROOT / 'package.json', folder / 'package.json')
        (folder / 'node_modules').symlink_to(ROOT / 'node_modules', target_is_directory=True)
        metadata = folder / 'src/service-contract.ts'
        source = metadata.read_text()
        require(source.count('writeFormat: 23') == 1, 'contract input')
        metadata.write_text(source.replace('writeFormat: 23', 'writeFormat: 24'))
        code = "import { serviceMain } from './src/desktop-service'; await serviceMain()"
        for stage, argv in [('build', [BUN, 'release/service.ts', NAME]),
                            ('start', [BUN, '--define', 'LUMEN_STANDALONE:true', '-e', code])]:
            result = run(argv, folder)
            require(result.returncode == 1 and 'error: Unsupported service contract' in result.stdout, stage)
            print('contract refused', stage, flush=True)


def service_tests(binary, manifest, digest, record):
    files = ['release/service.test.ts']
    try:
        result = run([BUN, 'test', str(ROOT / files[0])], TEMP, LUMEN_OFFLINE='1')
    except subprocess.TimeoutExpired as error:
        result = subprocess.CompletedProcess([], None, (error.stdout or b'').decode(errors='replace'))
    if not coverage(result, files):
        code = result.returncode
        status = 'timeout' if code is None else f'signal {-code}' if code < 0 else f'exit {code}'
        lines = result.stdout.splitlines()
        # A failure early in the suite can be followed by many passing cases.
        frames = safe_tail([line for line in lines if line.lstrip().startswith('at ')], 'service.test.ts', 10)
        print('service', status, 'frames', frames, flush=True)
        print('\n'.join(safe_tail(lines[-40:], 'service.test.ts', 40)), flush=True)
    require(hashlib.sha256(binary.read_bytes()).hexdigest() == digest and json.loads(manifest.read_text()) == record, 'final bytes')
    passed(result, 'service', files)


def main():
    require(run(['git', 'rev-parse', 'HEAD']).stdout.strip() == COMMIT, 'source')
    require(run([BUN, '--version']).stdout.strip() == '1.4.4', 'runtime')
    refusal = run([*WALL, '/usr/bin/nc', '-v', '-z', '-w', '3', '192.0.2.1', '9'])
    require(refusal.returncode != 0 and 'Operation not permitted' in refusal.stdout, 'network isolation')
    page = '''import { fetchPublicDocument } from "./src/data/url-source";
      await fetchPublicDocument("https://example.com/").then(() => console.log("read"), error => console.log(error.code));'''
    for flag, expected in [('1', 'offline_on'), ('0', 'data_url_failed')]:
        result = run([*WALL, BUN, '-e', page], LUMEN_OFFLINE=flag)
        require(result.returncode == 0 and result.stdout.strip() == expected, 'offline')
    require(run(['node_modules/.bin/tsc', '--noEmit']).returncode == 0, 'types')
    evidence_controls()
    tests = (HERE / 'unit-files.list').read_text().splitlines()
    require(len(set(tests)) == 29 and all((ROOT / test).is_file() for test in tests), 'tests')
    passed(run([*WALL, BUN, 'test', '--timeout', '60000', *['./' + test for test in tests]]), 'unit', tests)
    # This pair includes a positive control via this runner's non-loopback address.
    passed(run([BUN, 'test', '--timeout', '60000', './test/offline.test.ts', './test/missing-database.test.ts']), 'isolation',
           ['test/offline.test.ts', 'test/missing-database.test.ts'])
    rows = [line.split('\t') for line in (HERE / 'faults.tsv').read_text().splitlines()]
    require(len(rows) == len({row[0] for row in rows}) == 36, 'controls')
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(mutate, rows))
    require(results == [row[0] for row in rows], 'control results')
    print('controls', len(results), flush=True)
    contract_controls()
    require(run([BUN, 'release/service.ts', NAME], LUMEN_OFFLINE='1').returncode == 0, 'compile')
    binary = ROOT / 'dist/service' / NAME
    manifest = Path(str(binary) + '.json')
    record = json.loads(manifest.read_text())
    digest = hashlib.sha256(binary.read_bytes()).hexdigest()
    require(record['commit'] == COMMIT and record['target'] == TARGET and record['sha256'] == digest
            and record['size'] == binary.stat().st_size, 'artifact')
    service_tests(binary, manifest, digest, record)
    print('verified', NAME, record['size'], digest, flush=True)


if __name__ == '__main__':
    main()
