#!/usr/bin/env python3
"""Takes finished packs into Lumen: sample-packs.py [--list-only] FOLDER VERSION ID=SHA256 [ID=SHA256 ...]

FOLDER holds <id>.zip and <id>.json for each pack. Copies each zip to src/samples/packs and writes the manifest there,
with the number of files, sizes and checksums worked out here. With --list-only no zip is copied: Lumen then downloads
a pack when somebody presses its button. The order of the IDs is the order in Lumen, and packs
that are not named leave. test/sample-packs.test.ts then checks what is inside."""
import collections, hashlib, json, pathlib, re, sys, zipfile

FIELDS = ['format', 'id', 'name', 'story', 'notice', 'inside', 'questions', 'preview']
target = pathlib.Path(__file__).resolve().parent.parent / 'src/samples/packs'

def pack(folder, version, name, wanted):
    data = (folder / f'{name}.zip').read_bytes()
    digest = hashlib.sha256(data).hexdigest()
    if digest != wanted:
        sys.exit(f'{name}: the zip has another checksum, {digest}')
    given = json.loads((folder / f'{name}.json').read_text(encoding='utf-8'))
    if given.get('id') != name or given.get('format') != 1:
        sys.exit(f'{name}: the description is for another pack or format')
    unknown = set(given) - set(FIELDS)
    if unknown:
        sys.exit(f'{name}: unknown fields {sorted(unknown)}')
    with zipfile.ZipFile(folder / f'{name}.zip') as archive:
        files = [item for item in archive.infolist() if not item.is_dir()]
    types = collections.Counter(item.filename.rsplit('.', 1)[-1].lower() for item in files)
    return data, {**{key: given[key] for key in FIELDS if key in given}, 'version': version, 'files': dict(sorted(types.items())),
                  'bytes': len(data), 'unpacked': sum(item.file_size for item in files), 'sha256': digest}

given = [item for item in sys.argv[1:] if item != '--list-only']
if len(given) < 3 or not re.fullmatch(r'\d{1,4}(\.\d{1,4}){0,2}', given[1]):
    sys.exit(__doc__)
folder, version = pathlib.Path(given[0]), given[1]
found = [pack(folder, version, *item.split('=', 1)) for item in given[2:]]
for old in target.glob('*.zip'):
    old.unlink()
for data, about in found:
    if '--list-only' not in sys.argv:
        (target / f"{about['id']}.zip").write_bytes(data)
    print(about['id'], sum(about['files'].values()), 'files', about['bytes'], 'bytes', about['sha256'])
(target / 'manifest.json').write_text(json.dumps({'format': 1, 'packs': [about for _, about in found]}, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
print('together', sum(len(data) for data, _ in found), 'bytes')
