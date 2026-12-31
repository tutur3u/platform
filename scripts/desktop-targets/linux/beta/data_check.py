"""Inspect disposable planner and engine files only after the desktop exits."""


def check_data(profile, marker, engine_started):
    signatures = [marker.encode(codec) for codec in ('utf-8', 'utf-16-le', 'utf-16-be')]
    header = b'SQLite format 3'
    planner = profile / 'This Mac'
    databases = list(planner.rglob('mac.db'))
    assert databases and all(db.stat().st_size for db in databases), 'Missing planner database'
    checked = 0
    for name in ('mac.db', 'mac.db-wal', 'mac.db-shm', 'mac.db-journal'):
        for path in planner.rglob(name):
            data = path.read_bytes()
            assert header not in data, 'Readable planner SQLite header'
            assert not any(s in data for s in signatures), 'Readable task in planner data'
            checked += 1
    print('Planner database and remaining sidecars checked:', checked, flush=True)

    # Lumen stores ordinary SQLite in a private directory. The planner's
    # task must not be copied into that separate store.
    root = profile / 'Lumen' / 'data'
    if engine_started:
        assert (root / 'lumen.db').stat().st_size, 'Missing Lumen database'
    files = headers = 0
    for path in root.rglob('*'):
        assert not path.is_symlink(), 'Unexpected link in Lumen data'
        if path.is_file():
            data = path.read_bytes()
            assert not any(s in data for s in signatures), 'Planner task found in Lumen data'
            headers += header in data
            files += 1
    print('Lumen data files:', files, 'readable SQLite headers:', headers, flush=True)
