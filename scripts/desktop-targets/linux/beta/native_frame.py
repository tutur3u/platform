"""Check the X11 client and Openbox decorations separately."""
import re
import time
from functools import cache
from io import BytesIO
from pathlib import Path
from unittest.mock import Mock


def frame_actions(props):
    actions = set(re.findall(r'_NET_WM_ACTION_(\w+)', props))
    assert {'MINIMIZE', 'MAXIMIZE_HORZ', 'MAXIMIZE_VERT', 'CLOSE'} <= actions, 'Missing window actions'
    extents = re.search(r'_NET_FRAME_EXTENTS[^=\n]*= (\d+), (\d+), (\d+), (\d+)', props)
    assert extents and int(extents[3]) >= 12, 'Missing system title bar'
    # Absent Motif hints request the normal WM defaults. With ALL set, the
    # remaining bits are exclusions rather than individual permissions.
    hint = re.search(r'_MOTIF_WM_HINTS[^=\n]*= (.*)', props)
    if hint:
        flags, functions, decorations, *_ = [int(v.strip(), 0) for v in hint[1].split(',')]
        for flag, bits, required in [(1, functions, 8 | 16 | 32), (2, decorations, 8 | 32 | 64)]:
            if flags & flag:
                assert (bits & required) == (0 if bits & 1 else required), 'Restricted frame hints'
    return int(extents[3])


LAYOUT_LIMIT = 1024 * 1024


def check_layout(content):
    if len(content) > LAYOUT_LIMIT:
        raise ValueError('Openbox configuration too large')
    text = content.decode('utf-8')
    active = re.sub(r'<!--(?:(?!--).)*-->', ' ', text, flags=re.S)
    if '<!--' in active or '-->' in active or '<![' in active:
        raise ValueError('Ambiguous Openbox configuration')
    tags = re.findall(r'<\s*/?\s*titleLayout\b', active)
    layout = re.search(r'<titleLayout\s*>([A-Za-z]+)</titleLayout\s*>', active)
    if len(tags) != 2 or not layout or not layout[1].endswith('IMC'):
        raise ValueError('Unexpected Openbox button layout')


def read_layout(open_config):
    with open_config('rb') as config:
        check_layout(config.read(LAYOUT_LIMIT + 1))


@cache
def check_layout_cases():
    good = b'<titleLayout>NLIMC</titleLayout>'
    comment = b'<!--\n' + good + b'\n-->'
    read_layout(lambda mode: BytesIO(comment + good))
    for invalid in (
        b'', good + good, comment, b'<!--' + good, b'NLIMC</titleLayout>',
        b'<titleLayout>NLIMC', good + b'<titleLayout>', good + b'</titleLayout>',
        b'<titleLayout>NL1IMC</titleLayout>', b'<titleLayout>NLMC</titleLayout>',
        good + b'\xff', good.ljust(LAYOUT_LIMIT + 1),
    ):
        try:
            read_layout(lambda mode: BytesIO(invalid))
        except ValueError:
            continue
        raise AssertionError('Invalid Openbox configuration accepted')
    for failure in (FileNotFoundError, PermissionError):
        try:
            read_layout(Mock(side_effect=failure))
        except failure:
            continue
        raise AssertionError('Unavailable Openbox configuration accepted')
    print('Openbox title layout checks passed', flush=True)


def title_buttons(command, parent, x, y, width, top):
    # The isolated session uses the system Openbox configuration. C is the
    # last of the three right-hand controls. Use its actual mapped rectangle.
    check_layout_cases()
    read_layout(Path('/etc/xdg/openbox/rc.xml').open)
    tree = command('xwininfo', '-id', parent, '-tree').decode(errors='replace')
    buttons = []
    for ident, w, h, left, upper in re.findall(
            r'^\s*(0x[\da-fA-F]+)\s+.*?\s(\d+)x(\d+)[+-]\d+[+-]\d+\s+([+-]\d+)([+-]\d+)\s*$',
            tree, re.M):
        w, h, left, upper = map(int, (w, h, left, upper))
        if not (8 <= w == h <= top and y - top <= upper and upper + h <= y
                and x + width - 4 * top <= left < x + width):
            continue
        if b'Map State: IsViewable' in command('xwininfo', '-id', ident, '-stats'):
            buttons.append((left, upper, w))
    buttons.sort()
    assert len(buttons) == 3 and len({b[1:] for b in buttons}) == 1, 'Missing mapped title controls'
    return [(str(left + size // 2), str(upper + size // 2)) for left, upper, size in buttons]


def client_bounds(info):
    return tuple(int(re.search(label + r':\s+(-?\d+)', info)[1]) for label in
                 ('Absolute upper-left X', 'Absolute upper-left Y', 'Width', 'Height'))


def geometry(command, wid):
    props = command('xprop', '-id', wid, '-f', '_MOTIF_WM_HINTS', '32c',
                    '_NET_FRAME_EXTENTS', '_NET_WM_ALLOWED_ACTIONS', '_MOTIF_WM_HINTS').decode()
    top = frame_actions(props)
    info = command('xwininfo', '-id', wid, '-stats', '-children').decode(errors='replace')
    parent = re.search(r'Parent window id: (0x[\da-fA-F]+)', info)[1]
    bounds = client_bounds(info)
    return bounds, title_buttons(command, parent, *bounds[:3], top)


def click(command, point):
    command('xdotool', 'mousemove', *point, 'click', '1')


def wait_state(command, wid, expected, bounds):
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        props = command('xprop', '-id', wid, '_NET_WM_STATE').decode()
        info = command('xwininfo', '-id', wid, '-stats')
        visible = b'Map State: IsViewable' in info
        hidden = '_NET_WM_STATE_HIDDEN' in props
        axes = sum('_NET_WM_STATE_MAXIMIZED_' + axis in props for axis in ('HORZ', 'VERT'))
        if expected == 'minimized' and hidden and not visible:
            return
        if visible and not hidden:
            # Openbox can map the client before its animation ends.
            current = client_bounds(info.decode(errors='replace'))
            if expected == 'normal' and axes == 0 and current == bounds:
                return
            if expected == 'maximized' and axes == 2 and all(a > b for a, b in zip(current[2:], bounds[2:])):
                return
        time.sleep(0.1)
    raise AssertionError('Window did not become ' + expected)


def exercise_controls(command, wid, bounds, buttons):
    wait_state(command, wid, 'normal', bounds)
    click(command, buttons[0])
    wait_state(command, wid, 'minimized', bounds)
    command('xdotool', 'windowactivate', '--sync', wid)
    wait_state(command, wid, 'normal', bounds)
    restored, buttons = geometry(command, wid)
    assert restored == bounds, 'Minimize did not restore the window'
    click(command, buttons[1])
    wait_state(command, wid, 'maximized', bounds)
    larger, buttons = geometry(command, wid)
    assert larger[2] > bounds[2] and larger[3] > bounds[3], 'Maximize did not enlarge the window'
    click(command, buttons[1])
    wait_state(command, wid, 'normal', bounds)
    restored, buttons = geometry(command, wid)
    assert restored == bounds, 'Maximize did not restore the window'
    print('Minimize, maximize and both restores passed', flush=True)
    return buttons


def inspect_frame(app, windows, command, locate, exercise=False):
    ids = list(windows(app))
    assert len(ids) == 1, 'Expected one visible desktop window'
    wid = ids[0].decode()
    bounds, buttons = geometry(command, wid)
    if exercise:
        buttons = exercise_controls(command, wid, bounds, buttons)
    x, y = bounds[:2]
    close = buttons[-1]
    # The menu is inside the client, below the WM decorations. A word in
    # the document or another window must never count as a menu item.
    deadline = time.monotonic() + 10
    for attempt in range(2):
        if attempt:
            print('Reading the top menu again after repaint', flush=True)
            time.sleep(0.25)
        assert time.monotonic() < deadline, 'Top menu read timed out'
        strip = command('import', '-window', wid, '-crop', '420x32+0+0', '+repage', 'png:-')
        # Both labels must come from the same frame, even during a repaint.
        file, go = [locate(strip, label, True, False, False, {}, deadline)
                    for label in ('File', 'Go')]
        assert time.monotonic() < deadline, 'Top menu read timed out'
        if file and go:
            fx, fy = map(int, file)
            gx, gy = map(int, go)
            if fx < gx and abs(fy - gy) <= 5:
                break
    assert file, 'Missing top menu File'
    assert go, 'Missing top menu Go'
    assert fx < gx and abs(fy - gy) <= 5, 'File and Go must share the top row'
    print('X11 frame actions, mapped minimize/maximize/close and File/Go passed', flush=True)
    return close, (str(x + gx), str(y + gy))


def close_window(command, button):
    if button:
        print('Clicking the Openbox close button', flush=True)
        command('xdotool', 'mousemove', *button, 'click', '1')
    else:
        command('xdotool', 'key', 'alt+F4')


def menus_at(command, go):
    # Native popup menus are separate override-redirect windows on X11.
    gx, gy = map(int, go)
    tree = command('xwininfo', '-root', '-children').decode(errors='replace')
    for wid, w, h, left, top in re.findall(
            r'^\s*(0x[\da-fA-F]+)\s+.*?\s(\d+)x(\d+)[+-]\d+[+-]\d+\s+([+-]\d+)([+-]\d+)\s*$',
            tree, re.M):
        x, y, width, height = map(int, (left, top, w, h))
        if not (x <= gx < x + width and gy - 8 <= y <= gy + 32 and height > 60):
            continue
        info = command('xwininfo', '-id', wid, '-stats')
        if b'Map State: IsViewable' in info and b'Override Redirect State: yes' in info:
            yield wid, (x, y, width, height)


def open_lumen(command, locate, go):
    before = dict(menus_at(command, go))
    click(command, go)
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        time.sleep(0.25)
        menus = {wid: box for wid, box in menus_at(command, go) if wid not in before}
        if not menus:
            continue
        assert len(menus) == 1, 'Ambiguous Go menu'
        wid, (x, y, width, height) = next(iter(menus.items()))
        strip = command('import', '-window', 'root', '-crop', f'{width}x{height}+{x}+{y}', '+repage', 'png:-')
        point = locate(strip, 'Lumen', True, False, False, {}, deadline)
        if point:
            assert dict(menus_at(command, go)).get(wid) == menus[wid], 'Go menu moved'
            click(command, (str(x + int(point[0])), str(y + int(point[1]))))
            print('Selected Lumen inside the newly opened Go menu', flush=True)
            return
    raise AssertionError('No Lumen entry inside the newly opened Go menu')
