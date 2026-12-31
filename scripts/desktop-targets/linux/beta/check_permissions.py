"""Check the package tree as the ordinary desktop test user."""
import os
import stat
from pathlib import Path


def check_tree(root):
    pending = [root]
    files = links = 0
    while pending:
        path = pending.pop()
        info = path.lstat()
        assert info.st_uid == 0, 'Unexpected owner in installed tree'
        if stat.S_ISLNK(info.st_mode):
            # A link has no effective mode of its own. Its parent and the
            # resolved target are both checked as members of this tree.
            assert path != root and path.resolve(strict=True).is_relative_to(root), 'External link'
            links += 1
            continue
        assert not (info.st_mode & 0o022) and not os.access(path, os.W_OK), 'Writable package path'
        if stat.S_ISDIR(info.st_mode):
            pending.extend(path.iterdir())
        else:
            assert stat.S_ISREG(info.st_mode), 'Unexpected package file type'
            assert not (info.st_mode & (stat.S_ISUID | stat.S_ISGID)), 'Privileged executable'
            files += 1
    assert files
    print('Installed tree checked, regular files:', files, 'internal links:', links)


if __name__ == '__main__':
    check_tree(Path('/opt/tuturuuu-desktop'))
