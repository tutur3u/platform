#!/usr/bin/env python3
"""Restore only authenticated regular files from a sealed Worker archive."""

import argparse
from contextlib import contextmanager
import hashlib
import io
import json
import os
from pathlib import Path
import re
import stat
import sys
import tarfile


MAX_BYTES = 128 * 1024 * 1024
with Path(__file__).with_name("legacy-worker-artifact-paths.json").open() as policy:
    ARTIFACT_PATHS = json.load(policy)
MEET_EMPTY_DIRECTORIES = frozenset(ARTIFACT_PATHS["meetEmptyDirectories"])
LEGACY_ROOT_CONFIG = re.compile(
    re.escape(ARTIFACT_PATHS["rootConfigStem"]) + r"(?:[.-][\w.-]+)?\.(?:"
    + "|".join(map(re.escape, ARTIFACT_PATHS["rootConfigExtensions"])) + r")$",
    re.IGNORECASE | re.ASCII,
)
VAULT_WORKER = ".cloudflare/output/v1/workers/default"
VAULT_CONFIGS = {".cloudflare/output/v1/config.json", f"{VAULT_WORKER}/worker.config.json"}
VAULT_BUNDLE = f"{VAULT_WORKER}/bundle/"


def verify_vault_paths(files):
    for name in files:
        if name in VAULT_CONFIGS or name == f"{VAULT_BUNDLE}.vite/manifest.json":
            continue
        if not name.startswith(VAULT_BUNDLE):
            raise ValueError("unexpected Vault output file")
        module = name.removeprefix(VAULT_BUNDLE)
        if (
            not re.fullmatch(r"(?:[a-zA-Z0-9_@.-]+/)*[a-zA-Z0-9_@.-]+\.(?:[cm]?js|map|wasm)", module)
            or re.search(r"container|docker|(?:^|[./_-])oci(?:$|[./_-])", module, re.I)
        ):
            raise ValueError("unexpected Vault bundle file")


def snapshot(path):
    flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK
    with os.fdopen(os.open(path, flags), "rb") as source:
        if not stat.S_ISREG(os.fstat(source.fileno()).st_mode):
            raise ValueError("archive must be a regular file")
        content = source.read(MAX_BYTES + 1)
    if len(content) > MAX_BYTES:
        raise ValueError("archive exceeds size limit")
    return content


def digest(content):
    return hashlib.sha256(content).hexdigest()


def read_members(archive, surface):
    files = {}
    directories = set()
    total_size = 0
    for member in archive:
        name = member.name
        parts = name.split("/")
        if any(part in ("", ".", "..") for part in parts) or "\\" in name:
            raise ValueError("unsafe archive member path")
        if name in files or name in directories:
            raise ValueError("duplicate archive member")
        prefixes = ("dist",) if surface == "meet" else (".cloudflare", "output")
        under_prefix = tuple(parts[:len(prefixes)]) == prefixes
        ancestor = tuple(parts) == prefixes[:len(parts)] and member.isdir()
        receipt = surface == "meet" and name == "meet-release.json" and member.isfile()
        if not (under_prefix or ancestor or receipt):
            raise ValueError("unexpected archive member")
        if member.isdir():
            directories.add(name)
        elif member.type in (tarfile.REGTYPE, tarfile.AREGTYPE) and not member.issparse():
            total_size += member.size
            if member.size < 0 or total_size > MAX_BYTES:
                raise ValueError("expanded archive exceeds size limit")
            with archive.extractfile(member) as data:
                files[name] = data.read()
        else:
            raise ValueError("unsupported archive member type")
    parents = {
        "/".join(name.split("/")[:count])
        for name in files
        for count in range(1, len(name.split("/")))
    }
    allowed_empty = MEET_EMPTY_DIRECTORIES if surface == "meet" else set()
    if directories - parents - allowed_empty or parents.intersection(files):
        raise ValueError("unexpected archive directory")
    return files, directories


def verify_meet(files, source):
    receipt = json.loads(files["meet-release.json"])
    observed = {
        name.removeprefix("dist/"): digest(content)
        for name, content in files.items()
        if name != "meet-release.json"
    }
    if (
        not re.fullmatch(r"[0-9a-f]{40}", source)
        or receipt["source"] != source
        or not observed
        or receipt["files"] != observed
    ):
        raise ValueError("Meet artifact does not match its seal")


def private_destination(path):
    destination = Path(path).absolute()
    access = destination.lstat()
    if (
        not stat.S_ISDIR(access.st_mode)
        or access.st_uid != os.getuid()
        or stat.S_IMODE(access.st_mode) != 0o700
        or any(destination.iterdir())
    ):
        raise ValueError("destination must be an empty private directory")
    for parent in destination.parents:
        access = parent.lstat()
        if (
            not stat.S_ISDIR(access.st_mode)
            or access.st_uid not in (0, os.getuid())
            or (access.st_mode & 0o022 and not access.st_mode & stat.S_ISVTX)
        ):
            raise ValueError("destination ancestor is not protected")
    return destination


@contextmanager
def directory_at(descriptor, name):
    child = os.open(name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=descriptor)
    try:
        yield child
    finally:
        os.close(child)


@contextmanager
def source_directory(path):
    descriptor = os.open("/", os.O_RDONLY | os.O_DIRECTORY)
    try:
        for part in Path(os.path.abspath(path)).parts[1:]:
            child = os.open(part, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=descriptor)
            os.close(descriptor)
            descriptor = child
        yield descriptor
    finally:
        os.close(descriptor)


def copy_vault_tree(descriptor, destination, remaining):
    destination.mkdir(mode=0o700)
    for name in os.listdir(descriptor):
        entry = os.stat(name, dir_fd=descriptor, follow_symlinks=False)
        output = destination / name
        if stat.S_ISDIR(entry.st_mode):
            with directory_at(descriptor, name) as child:
                remaining = copy_vault_tree(child, output, remaining)
        elif stat.S_ISREG(entry.st_mode):
            flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK
            with os.fdopen(os.open(name, flags, dir_fd=descriptor), "rb") as source:
                opened = os.fstat(source.fileno())
                if not stat.S_ISREG(opened.st_mode) or (
                    opened.st_dev, opened.st_ino
                ) != (entry.st_dev, entry.st_ino):
                    raise ValueError("artifact entry changed")
                data = source.read(remaining + 1)
            remaining -= len(data)
            if remaining < 0:
                raise ValueError("artifact snapshot exceeds size limit")
            with output.open("xb") as handle:
                handle.write(data)
        else:
            raise ValueError("unsupported snapshot entry")
    return remaining


def snapshot_vault(source, destination):
    destination = private_destination(destination)
    with source_directory(source) as root:
        if any(LEGACY_ROOT_CONFIG.fullmatch(name) for name in os.listdir(root)):
            raise ValueError("legacy app config is not admitted")
        with directory_at(root, ".cloudflare") as output:
            copy_vault_tree(output, destination / ".cloudflare", MAX_BYTES)


def restore(args):
    destination = private_destination(args.destination)

    archive = snapshot(args.archive)
    if digest(archive) != args.sha256:
        raise ValueError("archive checksum mismatch")
    with tarfile.open(fileobj=io.BytesIO(archive), mode="r:*", ignore_zeros=True) as tar:
        files, directories = read_members(tar, args.surface)
    if args.surface == "meet":
        verify_meet(files, args.source)
    else:
        verify_vault_paths(files)
    for directory in sorted(directories):
        destination.joinpath(directory).mkdir(parents=True, exist_ok=True)
    for name, content in files.items():
        output = destination.joinpath(name)
        output.parent.mkdir(parents=True, exist_ok=True)
        with output.open("xb") as handle:
            handle.write(content)


def main():
    if len(sys.argv) == 4 and sys.argv[1] == "snapshot-vault":
        os.umask(0o077)
        try:
            snapshot_vault(sys.argv[2], sys.argv[3])
        except (OSError, ValueError, RecursionError):
            sys.exit("Worker snapshot rejected")
        return
    parser = argparse.ArgumentParser()
    parser.add_argument("surface", choices=("meet", "vault"))
    parser.add_argument("archive")
    parser.add_argument("sha256")
    parser.add_argument("destination")
    parser.add_argument("--source", default="")
    args = parser.parse_args()
    os.umask(0o077)
    try:
        restore(args)
    except (KeyError, OSError, TypeError, ValueError, tarfile.TarError):
        sys.exit("Sealed Worker archive rejected")


if __name__ == "__main__":
    main()
