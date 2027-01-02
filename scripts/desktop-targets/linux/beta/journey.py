"""Drive the installed app as a desktop user. Keep screenshots in memory."""
import csv
import io
import json
import os
import re
import struct
import subprocess
import sys
import tempfile
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from data_check import check_data
from native_frame import close_window, inspect_frame, open_lumen

APP = '/opt/tuturuuu-desktop/tuturuuu'
PROFILE = Path.home() / 'config' / 'Tuturuuu Desktop'
MARKER = 'Garden Workshop'


def command(*args, data=None):
    env = None
    if args[0] in ('convert', 'tesseract'):
        env = dict(os.environ, OMP_THREAD_LIMIT='1', MAGICK_THREAD_LIMIT='1')
    return subprocess.run(args, input=data, stdout=subprocess.PIPE, env=env,
                          stderr=subprocess.DEVNULL, check=True, timeout=8).stdout


def compact(text):
    return ''.join(text.split())


def warning_pattern(variable):
    name = r'[\W_]*'.join(map(re.escape, variable.split('_')))
    return (r'\bcould not start safely\b.*?\b' + name +
            r'\b.*?\breopen the app\b')


def adjacent(left, right, word_only):
    # Tesseract can leave a gap of almost two glyph heights when it merges
    # several words into one box. Keep split menu words more tightly bound.
    gap = int(right['left']) - int(left['left']) - int(left['width'])
    height = max(int(left['height']), int(right['height']))
    baseline = int(left['top']) + int(left['height']) - int(right['top']) - int(right['height'])
    maximum = height / 2 if word_only else 2 * height
    return -height / 4 <= gap <= maximum and abs(baseline) <= height / 2


def continuation(first, second):
    # A soft wrap keeps its paragraph, left edge and normal line spacing.
    a, b = first[0], second[0]
    if (a['block_num'], a['par_num']) != (b['block_num'], b['par_num']):
        return False
    if int(b['line_num']) != int(a['line_num']) + 1:
        return False
    # Measure the whole line: a lowercase word can start well below its cap height.
    height = max(int(word['height']) for word in first + second)
    bottom = max(int(word['top']) + int(word['height']) for word in first)
    gap = min(int(word['top']) for word in second) - bottom
    return abs(int(a['left']) - int(b['left'])) <= height / 2 and 0 <= gap <= 1.25 * height


def match_lines(lines, pattern, word_only, warning=False, return_text=False):
    expected = re.compile(compact(pattern), re.I)
    # A warning spans lines in one dialog. It is never used for a click.
    if warning:
        words = [word for line in lines for word in line]
        text = ' '.join(word['text'] for word in words)
        if re.search(pattern, text, re.I):
            return words
        # Lost spaces can also erase word boundaries around a variable.
        joined = compact(pattern).replace(r'\b', '')
        return words if re.search(joined, compact(text), re.I) else None

    for line in lines:
        for first, word in enumerate(line):
            text = compact(word['text'])
            if not word_only:
                text = text.lstrip('+')
            if not text:
                continue
            for last in range(first, len(line)):
                if last > first:
                    if not adjacent(line[last - 1], line[last], word_only):
                        break
                    text += compact(line[last]['text'])
                candidate = text if word_only else text.rstrip('.,:!?')
                if word_only and last + 1 < len(line) and adjacent(line[last], line[last + 1], True):
                    continue
                if expected.fullmatch(candidate):
                    return line[first:last + 1]
    # Only read-only notices may span lines. Never produce a click from a wrap.
    if return_text and not word_only:
        rows = list(lines)
        for first, second in zip(rows, rows[1:]):
            if not continuation(first, second):
                continue
            if not all(adjacent(a, b, False) for a, b in zip(first, first[1:])):
                continue
            text = ''.join(compact(word['text']) for word in first)
            for index, word in enumerate(second):
                if index and not adjacent(second[index - 1], word, False):
                    break
                text += compact(word['text'])
                if expected.fullmatch(text.rstrip('.,:!?')):
                    return first + second[:index + 1]
    return None


def check_matching():
    def word(text, x, width):
        return dict(text=text, left=x, width=width, top=10, height=12)

    plus, field = word('+', 0, 8), word('Addatask', 18, 60)
    assert match_lines([[plus, field]], 'Add a task', False) == [field]
    split = [word('Ad d', 0, 20), word('a', 24, 6), word('ta sk', 34, 22)]
    assert match_lines([split], 'Add a task', False) == split
    assert not match_lines([[word('Add a Tack', 0, 62)]], 'Add a task', False)
    assert not match_lines([[word('Add', 0, 20), word('a task', 68, 32)]], 'Add a task', False)
    assert not match_lines([[word('Add', 0, 20)], [word('a task', 24, 32)]], 'Add a task', False)
    greeting = [word('Good', 0, 32), word('afternoon', 36, 64)]
    assert not match_lines([greeting], 'Go', True)
    assert not match_lines([[word('Go', 0, 16), word('od', 17, 15)]], 'Go', True)
    assert not match_lines([[word('Lumenary', 0, 56)]], 'Lumen', True)
    for label in ('Go', 'Lumen'):
        menu = [word(label[0], 4, 8), word(label[1:], 13, 24)]
        assert match_lines([greeting, menu], label, True) == menu

    first = dict(word('Chat needs an AI model', 18, 145), block_num=1, par_num=1, line_num=1)
    second = dict(word('on this computer', 20, 102), top=30, block_num=1, par_num=1, line_num=2)
    notice = 'Chat needs an AI model on this computer'
    rows = [[first], [second]]
    assert match_lines(rows, notice, False, return_text=True) == [first, second]
    assert not match_lines(rows, notice, False)
    for change in (dict(block_num=2), dict(par_num=2), dict(line_num=3),
                   dict(top=52), dict(top=4), dict(left=52)):
        unrelated = [[first], [dict(second, **change)]]
        assert not match_lines(unrelated, notice, False, return_text=True)


def windows(app, details=False):
    if os.environ.get('XDG_SESSION_TYPE') == 'wayland':
        pending = [json.loads(command('swaymsg', '-r', '-t', 'get_tree'))]
        while pending:
            node = pending.pop()
            pending.extend(node.get('nodes', []) + node.get('floating_nodes', []))
            if node.get('pid') == app.pid:
                rect = node['rect']
                brightness = ''
                if details:
                    area = f"{rect['x']},{rect['y']} {rect['width']}x{rect['height']}"
                    image = command('grim', '-g', area, '-')
                    mean = command('convert', 'png:-', '-colorspace', 'Gray', '-format',
                                   '%[fx:mean]', 'info:', data=image)
                    brightness = f' brightness {float(mean):.1%}'
                yield f"{rect['width']}x{rect['height']}{brightness} {node.get('name')}"

    else:
        try:
            ids = command('xdotool', 'search', '--onlyvisible', '--pid', str(app.pid))
        except subprocess.CalledProcessError:
            return
        for wid in ids.splitlines()[:8]:
            if not details:
                yield wid
                continue
            ident = wid.decode()
            title = command('xdotool', 'getwindowname', ident).decode(errors='replace')
            geometry = command('xdotool', 'getwindowgeometry', '--shell', ident).decode()
            size = dict(line.split('=', 1) for line in geometry.splitlines() if '=' in line)
            state = 'unknown'
            try:
                deviation = command('import', '-window', ident, '-colorspace', 'Gray',
                                    '-format', '%[fx:standard_deviation] %[fx:mean]', 'info:')
                spread, mean = map(float, deviation.split())
                state = ('uniform' if spread == 0 else 'nonuniform') + f' brightness {mean:.1%}'
            except (ValueError, subprocess.SubprocessError):
                pass
            yield f"{size['WIDTH']}x{size['HEIGHT']} {state} {title}"


def safe(text):
    text = re.sub(r'[^ -~]|::|##\[', ' ', text)
    text = re.sub(r'(?i)(?:token|password(?! store required)|secret|cookie|authorization|bearer|api.?key).*|\S*@\S*|[A-Za-z0-9_+/=-]{24,}', '[redacted]', text)
    text = re.sub(r'/(?:home|Users)/[^/ ]+', '[home]', text)
    return re.sub(r'\b[A-Za-z_][A-Za-z_0-9]*=\S*', '[redacted]', text)


def describe(app, readings):
    try:
        titles = ' | '.join(windows(app, True))
    except Exception:
        titles = 'unavailable'
    print('Test windows:', safe(titles)[:512] or 'none', flush=True)
    for name, text in readings.items():
        print('Test OCR', name, safe(text)[:1024] or 'none', flush=True)


def focus(app):
    try:
        wid = command('xdotool', 'getwindowfocus').strip().decode()
        title = command('xdotool', 'getwindowname', wid).decode(errors='replace')
        print('Focus after Return:', safe(wid + ' ' + title)[:256], flush=True)
    except (OSError, ValueError, subprocess.SubprocessError):
        print('Focus after Return unavailable', flush=True)
    describe(app, {})


def refusal_state(app):
    data = [name for name in ('This Mac', 'Lumen', 'started', 'Partitions')
            if (PROFILE / name).exists()]
    process_check(app, refusal=True)
    if data:
        raise Unproven('Unexpected data before admission')


# Remove broad backgrounds while retaining small strokes in either polarity.
# Each pass uses the original pixels, never another pass's processed output.
PASSES = (
    ('original', ('-resize', '175%')),
    ('light strokes', ('-colorspace', 'Gray', '-morphology', 'TopHat', 'Rectangle:9x9',
                       '-negate', '-resize', '225%')),
    ('dark strokes', ('-colorspace', 'Gray', '-morphology', 'BottomHat', 'Rectangle:9x9',
                      '-negate', '-resize', '225%')),
    ('fields', ('-resize', '200%', '-threshold', '60%')),
    ('contrast', ('-colorspace', 'Gray', '-resize', '250%', '-contrast-stretch', '0.3%x0.3%')),
)


def read_words(image, mode='11'):
    words = command('tesseract', 'stdin', 'stdout', '--psm', mode, 'tsv', data=image)
    rows = csv.DictReader(io.StringIO(words.decode()), delimiter='\t', quoting=csv.QUOTE_NONE)
    lines = {}
    for row in rows:
        if row['level'] == '5' and row['text'] and row['text'].strip():
            row['text'] = row['text'].strip()
            lines.setdefault((row['block_num'], row['par_num'], row['line_num']), []).append(row)
    return lines.values()


def read_pass(screen, spec, return_text=False):
    name, options = spec
    # Read faint text inside outlined fields as a block, with dark ink.
    if name == 'fields':
        mean = command('convert', 'png:-', '-colorspace', 'Gray', '-format',
                       '%[fx:mean]', 'info:', data=screen)
        polarity = ('-negate',) if float(mean) < 0.5 else ()
        options = ('-colorspace', 'Gray', *polarity, *options)
    image = command('convert', 'png:-', *options, 'png:-', data=screen)
    # Sparse OCR splits wrapped lines into independent blocks. Keep paragraph
    # structure on a second, unthresholded pass for read-only notices.
    block = name == 'fields' or (return_text and name == 'contrast')
    lines = read_words(image, '6' if block else '11')
    return name, lines, struct.unpack_from('>II', image, 16)


def locate(screen, pattern, word_only, warning, return_text, readings, deadline):
    # PNG IHDR dimensions account for rounding on displays of any size.
    width, height = struct.unpack_from('>II', screen, 16)
    # Keep the cheap first pass. Run fallback pairs on the same pixels,
    # with one thread per tool and deterministic match priority.
    with ThreadPoolExecutor(max_workers=2) as pool:
        for group in (PASSES[:1], PASSES[1:3], PASSES[3:]):
            if time.monotonic() >= deadline:
                break
            for name, lines, (w, h) in pool.map(lambda spec: read_pass(screen, spec, return_text), group):
                readings[name] = ' | '.join(' '.join(word['text'] for word in line) for line in lines)
                matched = match_lines(lines, pattern, word_only, warning, return_text)
                if not matched:
                    continue
                if warning:
                    return True
                if return_text:
                    return ' '.join(word['text'] for word in matched)
                word = matched[len(matched) // 2]
                return [str(round((int(word[k]) + int(word[s]) / 2) * scale))
                        for k, s, scale in [('left', 'width', width / w), ('top', 'height', height / h)]]
    return None


def find(app, pattern, label, word_only=False, return_text=False, warning=False):
    fallback_logged = False
    capture_logged = False
    readings = {}
    deadline = time.monotonic() + 40
    while time.monotonic() < deadline:
        if app.poll() is not None:
            describe(app, readings)
            raise RuntimeError('Window exited before ' + label)
        owned = []
        if warning or app.first_window is None:
            try:
                owned = list(windows(app))
            except (OSError, ValueError, subprocess.SubprocessError):
                pass
            if owned and app.first_window is None:
                app.first_window = time.monotonic() - app.launched
                print(f'First window observed at {app.first_window:.2f}s', flush=True)
        if warning and not owned and not fallback_logged:
            print('no window with this process number; checking the screen', flush=True)
            fallback_logged = True
        # Match each dialog independently. Never combine words across windows.
        captured = False
        for wid in (owned if warning and os.environ.get('XDG_SESSION_TYPE') != 'wayland' else []) + ['root']:
            if wid == 'root' and captured:
                break
            if time.monotonic() >= deadline:
                break
            try:
                screen = (command('grim', '-') if os.environ.get('XDG_SESSION_TYPE') == 'wayland'
                          else command('import', '-window', wid, 'png:-'))
                latest = {}
                result = locate(screen, pattern, word_only, warning, return_text, latest, deadline)
                if len(latest) >= len(readings):
                    readings = latest
                if result is not None:
                    return result
            except subprocess.SubprocessError:
                if wid == 'root':
                    raise
                if not capture_logged:
                    print('Could not capture or read an app window; trying remaining windows before the screen', flush=True)
                    capture_logged = True
                continue
            captured = True
        time.sleep(0.4)
    describe(app, readings)
    raise RuntimeError('Did not see ' + label)


def check_engine(app, go):
    open_lumen(command, locate, go)
    time.sleep(0.5)
    note = PROFILE / 'Lumen' / 'data' / 'lumen.pid'
    expected = Path(APP).parent / 'resources/lumen/lumen'
    deadline = time.monotonic() + 40
    while time.monotonic() < deadline and app.poll() is None:
        if note.exists():
            info = json.loads(note.read_text())
            assert info['open'] is False
            pid = info['pid']
            assert type(pid) is int and pid > 1
            folder = PROFILE / 'Lumen'
            allowed = {
                'HOME': str(folder),
                'LUMEN_HOME': str(folder / 'data'),
                'TMPDIR': str(folder / 'tmp'),
                'LUMEN_OFFLINE': '0',
                'LUMEN_KEYCHAIN': 'off',
                'PATH': '/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin',
                'LANG': 'C.UTF-8',
            }
            for guardian in (False, True):
                proc = Path('/proc') / str(pid)
                app.observed.add(identity(proc)[0])
                assert (proc / 'exe').resolve(strict=True) == expected
                if guardian:
                    allowed['BUN_BE_BUN'] = '1'
                entries = (proc / 'environ').read_bytes().rstrip(b'\0').split(b'\0')
                actual = dict(item.decode().split('=', 1) for item in entries)
                if actual != allowed or len(entries) != len(allowed):
                    raise RuntimeError('Unexpected engine environment')
                pid = int((proc / 'stat').read_text().rsplit(') ', 1)[1].split()[1])
            assert pid == app.pid
            find(app, 'Ask a question', 'private chat field')
            needs = r'Chat needs an A[Il1|] model on this computer'
            for attempt in range(2):
                point = find(app, 'Choose a model', 'private model menu')
                command('xdotool', 'mousemove', *point, 'click', '1')
                time.sleep(0.5)
                command('xdotool', 'key', 'Escape')
                if attempt == 0:
                    notice = find(app, needs + '|No model is set up for Chat',
                                  'model lookup', return_text=True)
                    if not re.fullmatch(compact(needs), compact(notice).rstrip(".,:!?"), re.I):
                        continue
                break
            find(app, needs, 'empty model list', return_text=True)
            find(app, 'Show how', 'setup action outside the model menu')
            find(app, 'No chats yet', 'Lumen chat')
            command('xdotool', 'key', 'ctrl+comma')
            point = find(app, r'A[Il1|] models and keys', 'Settings models tab')
            command('xdotool', 'mousemove', *point, 'click', '1')
            find(app, 'Ollama|OpenAI|Local models|Add a model|Choose a model', 'models panel')
            point = find(app, 'Projects', 'Settings projects tab', word_only=True)
            command('xdotool', 'mousemove', *point, 'click', '1')
            find(app, 'Opens with Tuturuuu|No projects yet', 'projects response', return_text=True)
            print('Bundled engine, settings and projects passed', flush=True)
            return
        time.sleep(0.4)
    raise RuntimeError('Chat did not start the bundled engine')


class Unproven(RuntimeError):
    """Keep process details out of the test log."""


def arguments(raw):
    # Chromium may overwrite argv with a space-joined process title, padded
    # with NULs. Preserve spaces within actual NUL-delimited arguments.
    raw = raw.rstrip(b'\0')
    if not raw.strip():
        raise Unproven('Empty live command line')
    if b'\0' in raw:
        args = raw.split(b'\0')
        for arg in args:
            if re.search(rb'\s', arg) and re.search(
                    rb'(?:^|\s)--(?:type=|(?:no-sandbox|disable-seccomp-filter-sandbox)(?=$|=|\s))', arg):
                raise Unproven('Ambiguous mixed process title')
        return 'argv', args
    return ('title' if b' ' in raw else 'single'), raw.split()


def ended(path):
    try:
        path.stat()
    except FileNotFoundError:
        return True
    return False


def identity(proc):
    # Field 22 is the start tick. The name in parentheses can contain spaces and ')'.
    fields = (proc / 'stat').read_bytes().rsplit(b') ', 1)[1].split()
    return (int(proc.name), int(fields[19])), fields[0]


def account_processes(observed, counts, before=None):
    tracked = {pid for pid, _ in observed}
    snapshot = set()
    for proc in Path('/proc').iterdir():
        if not proc.name.isdecimal():
            continue
        try:
            if int(proc.name) not in tracked and proc.stat().st_uid != os.getuid():
                continue
            key, state = identity(proc)
            if state in (b'Z', b'X'):
                counts['ended'] += 1
            elif before is None:
                snapshot.add(key)
            elif key in observed:
                counts['tracked'] += 1
            elif key in before:
                counts['preexisting'] += 1
            else:
                target = os.readlink(proc / 'exe')
                if identity(proc)[0] != key:
                    raise ProcessLookupError('Process changed during exit scan')
                counts['installed' if target.startswith('/opt/tuturuuu-desktop/') else 'elsewhere'] += 1
        except (FileNotFoundError, ProcessLookupError):
            if not ended(proc) and identity(proc)[1] not in (b'Z', b'X'):
                raise
            counts['ended'] += 1
    return snapshot


def check_exit(app, before, limit=5):
    start = time.monotonic()
    while True:
        counts = Counter()
        try:
            account_processes(app.observed, counts, before)
        except (OSError, ValueError, IndexError):
            counts['unreadable'] += 1
        finally:
            elapsed = time.monotonic() - start
            print(f'Exit scan {elapsed:.2f}s of {limit}s:', dict(counts), flush=True)
        if not (counts['tracked'] or counts['installed'] or counts['unreadable']):
            return
        if elapsed >= limit:
            raise Unproven('Exit inspection incomplete' if counts['unreadable'] else 'Processes survived desktop exit')
        time.sleep(min(0.5, limit - elapsed))


def descendants(app, counts):
    # Check descendants of this launch only. Chromium forks through a zygote.
    pending = [app.pid]
    seen = set()
    while pending:
        pid = pending.pop()
        if pid in seen:
            continue
        seen.add(pid)
        proc = Path('/proc') / str(pid)
        try:
            app.observed.add(identity(proc)[0])
            for task in (proc / 'task').iterdir():
                try:
                    pending.extend(map(int, (task / 'children').read_text().split()))
                except (FileNotFoundError, ProcessLookupError):
                    if not ended(task):
                        raise
                    counts['ended threads'] += 1
            raw = (proc / 'cmdline').read_bytes()
            status = dict(line.split(b':', 1) for line in (proc / 'status').read_bytes().splitlines())
            if status[b'State'].split()[0] in (b'Z', b'X'):
                counts['ended processes'] += 1
                continue
        except (FileNotFoundError, ProcessLookupError):
            if not ended(proc):
                raise
            counts['ended processes'] += 1
            continue
        yield raw, status
    if app.poll() is not None:
        raise Unproven('Desktop exited during process inspection')


def inspect_processes(processes, counts, refusal):
    renderers = 0
    # Only print known categories. A title may contain arbitrary user text.
    known = {b'renderer', b'zygote', b'utility', b'gpu-process', b'broker', b'crashpad-handler'}
    desktop_depth = None
    for raw, status in processes:
        form, args = arguments(raw)
        types = [arg[7:] for arg in args if arg.startswith(b'--type=')]
        kind = next((value.decode() for value in types if value in known), 'other' if types else 'main')
        counts[f'{kind}/{form}'] += 1
        if len(types) > 1:
            raise Unproven('Ambiguous process type')
        if any(arg.partition(b'=')[0] in (b'--no-sandbox', b'--disable-seccomp-filter-sandbox')
               for arg in args):
            raise Unproven('Forbidden sandbox switch')
        if desktop_depth is None:
            # The first entry is the parent. A runner can itself be namespaced.
            if types:
                raise Unproven('Desktop process not observed')
            desktop_depth = len(status[b'NSpid'].split())
            if not desktop_depth:
                raise Unproven('Desktop namespace missing')
        if refusal and (args[0] == b'/opt/tuturuuu-desktop/resources/lumen/lumen'
                        or b'renderer' in types):
            raise Unproven('Process started despite refusal')
        if b'renderer' in types:
            if (int(status[b'NoNewPrivs']) != 1 or int(status[b'Seccomp']) != 2
                    or len(status[b'NSpid'].split()) <= desktop_depth):
                raise Unproven('Renderer sandbox missing')
            renderers += 1
    if desktop_depth is None:
        raise Unproven('Desktop process not observed')
    return renderers


def process_check(app, refusal=False):
    counts = Counter()
    try:
        renderers = inspect_processes(descendants(app, counts), counts, refusal)
        if not refusal and not renderers:
            raise Unproven('No sandboxed Chromium renderer observed')
    except (OSError, KeyError, IndexError, ValueError):
        raise Unproven('Live process inspection incomplete') from None
    finally:
        print('Process counts:', dict(counts), flush=True)


def check_process_reader():
    from contextlib import redirect_stdout
    from unittest import TestCase
    from unittest.mock import Mock, patch
    rejects = TestCase().assertRaisesRegex

    good = {b'NoNewPrivs': b'1', b'Seccomp': b'2', b'NSpid': b'21 2'}
    for separator in (b'\0', b' '):
        def fake(*args):
            return separator.join((b'desktop', *args)) + b'\0\0', good

        main = (fake(b'--test')[0], {**good, b'NSpid': b'20'})
        renderer = fake(b'--type=renderer')
        assert inspect_processes([main, renderer], Counter(), False) == 1
        assert not inspect_processes([main, fake(b'--type=renderer-helper')], Counter(), True)
        for proc, refusal, reason in [
            ((renderer[0], {**good, b'Seccomp': b'0'}), False, 'Renderer sandbox missing'),
            (renderer, True, 'Process started despite refusal'),
            (fake(b'--no-sandbox'), False, 'Forbidden sandbox switch'),
            (fake(b'--type=utility', b'--disable-seccomp-filter-sandbox'), False, 'Forbidden sandbox switch'),
        ]:
            with rejects(Unproven, '^' + reason + '$'):
                inspect_processes([main, proc], Counter(), refusal)
    with redirect_stdout(io.StringIO()), patch.dict(globals(), descendants=Mock(return_value=[main])):
        with rejects(Unproven, 'No sandboxed Chromium renderer observed'):
            process_check(None)
        descendants.side_effect = PermissionError()
        for refusal in (False, True):
            with rejects(Unproven, 'Live process inspection incomplete'):
                process_check(None, refusal)
    print('Synthetic process checks passed for argv, joined titles, unreadable and absent renderers', flush=True)


def check(mode):
    env = os.environ.copy()
    assert not any(name.upper().startswith('BUN_') for name in env)
    rejected = mode in ('BUN_OPTIONS', 'BUN_INSPECT_PRELOAD', 'BUN_BE_BUN', 'BUN_INSTALL_CACHE_DIR')
    bun_dir = Path.home() / 'bun-install'
    marker = bun_dir / 'loaded'
    if mode == 'reopen':
        bun_dir.mkdir()
        preload = bun_dir / 'marker.js'
        preload.write_text(f"import {{writeFileSync}} from 'node:fs'; writeFileSync({json.dumps(str(marker))}, 'loaded');")
        (bun_dir / 'bunfig.toml').write_text(f'preload = [{json.dumps(str(preload))}]\n')
        env['BUN_INSTALL'] = str(bun_dir)
    if rejected:
        env[mode] = '1'
    try:
        before = account_processes((), Counter())
    except (OSError, ValueError, IndexError):
        raise Unproven('Process baseline incomplete') from None
    launched = time.monotonic()
    with tempfile.TemporaryFile(dir=Path.home()) as errors, subprocess.Popen(
            [APP], env=env, stdout=subprocess.DEVNULL, stderr=errors) as app:
        app.observed = set()
        app.launched = launched
        app.first_window = None
        try:
            if rejected or mode == 'missing':
                try:
                    if rejected:
                        find(app, warning_pattern(mode), 'runtime variable warning ' + mode, warning=True)
                    else:
                        find(app, 'Password store required', 'password store warning', warning=True)
                finally:
                    refusal_state(app)
                command('xdotool', 'key', 'Return')
                try:
                    assert app.wait(timeout=15) == (1 if rejected else 0)
                except subprocess.TimeoutExpired:
                    focus(app)
                    raise
                check_exit(app, before)
                for path in ['This Mac', 'Lumen', 'started', 'Partitions']:
                    assert not (PROFILE / path).exists(), 'Unexpected user data before admission'
                return
            if mode == 'wayland':
                assert 'DISPLAY' not in env and env['XDG_SESSION_TYPE'] == 'wayland'
                find(app, 'Start on this computer', 'native Wayland first start')
                process_check(app)
                result = json.loads(command('swaymsg', '-r', f'[pid={app.pid}] kill'))
                assert result and all(item['success'] for item in result)
                assert app.wait(timeout=20) == 0
                check_exit(app, before)
                return
            if mode == 'create':
                point = find(app, 'Start on this computer', 'offline start')
                command('xdotool', 'mousemove', *point, 'click', '1')
                point = find(app, 'Add a task', 'task field')
                command('xdotool', 'mousemove', *point, 'click', '1')
                command('xdotool', 'type', '--delay', '40', MARKER)
                command('xdotool', 'key', 'Return')
            find(app, MARKER, 'saved task')
            process_check(app)
            close, go = inspect_frame(app, windows, command, locate, mode == 'create')
            engine_started = mode == 'reopen' and os.environ['PLANNER_ENGINE'] != 'none'
            if engine_started:
                check_engine(app, go)
                process_check(app)
            close_window(command, close if mode == 'create' else None)
            assert app.wait(timeout=20) == 0
            check_exit(app, before)
            if mode == 'reopen':
                assert not marker.exists(), 'Unexpected Bun configuration loaded'
                print('BUN_INSTALL accepted without loading test preload', flush=True)
            check_data(PROFILE, MARKER, engine_started)
        except Unproven as error:
            print('Process checks not proven', flush=True)
            raise error from None
        except Exception:
            if app.first_window is None:
                print('No window matched the process number', flush=True)
            offset = max(0, os.fstat(errors.fileno()).st_size - 8192)
            stderr = os.pread(errors.fileno(), 8192, offset).decode(errors='replace')
            print('Test stderr:', safe(stderr)[-1024:] or 'none', flush=True)
            raise
        finally:
            if app.poll() is None:
                app.kill()


check_matching()
check_process_reader()
for step in (['create', 'reopen'] if sys.argv[1] == 'available' else [sys.argv[1]]):
    started = time.monotonic()
    try:
        check(step)
    finally:
        print(f'Linux {step} elapsed {time.monotonic() - started:.2f}s', flush=True)
    label = 'real missing keyring' if step == 'missing' else step
    if step.startswith('BUN_') or step == 'missing':
        print('Provisional refusal only, requires normal renderer proof:', label, flush=True)
    else:
        print('Linux desktop proof passed', label, flush=True)
if sys.argv[1] == 'available':
    print('Normal renderer proof passed for the preceding refusal checks', flush=True)
