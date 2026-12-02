#!/usr/bin/env python3
"""Restore only authenticated regular files from a sealed Worker archive."""

import argparse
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
MEET_EMPTY_DIRECTORIES = {"dist/worker/.wrangler", "dist/worker/.wrangler/tmp"}
VAULT_WORKER = ".cloudflare/output/v0/workers/default"
VAULT_CONFIGS = {".cloudflare/output/v0/config.json", f"{VAULT_WORKER}/worker.config.json"}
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


def restore(args):
    destination = Path(args.destination).absolute()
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
