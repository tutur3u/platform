"""Validate and preserve the secretless playground artifact; never deploy.

Reuses the reviewed Apps seal/restore implementation with this app's Worker
identity, public files and source-SHA channel.
"""
import importlib.util
import os
import re
from pathlib import Path

PROFILE = os.environ.get("VITE_PLAYGROUND_NATIVE_PROFILE", "staging")
if PROFILE not in ("staging", "production"):
    raise ValueError("Unknown playground native profile")
WORKER = "tuturuuu-playground" if PROFILE == "production" else "tuturuuu-playground-vite-staging"
PUBLIC_FILES = (
    "file.svg",
    "globe.svg",
    "next.svg",
    "robots.txt",
    "vercel.svg",
    "window.svg",
)


def load():
    source_sha = os.environ.get("PLAYGROUND_SOURCE_SHA", "")
    if not re.fullmatch(r"[a-f0-9]{40}", source_sha):
        raise ValueError("Exact PLAYGROUND_SOURCE_SHA required")
    path = Path(__file__).with_name("apps-native-artifact.py")
    spec = importlib.util.spec_from_file_location("playground_native_artifact_base", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    module.IDENTITY = {
        **module.IDENTITY,
        "name": WORKER,
        "vars": {"PLATFORM_BUILD_COMMIT_HASH": source_sha},
        "compatibility_date": "2026-10-12",
        "compatibility_flags": ["nodejs_compat","global_fetch_strictly_public"],
        "workers_dev": False,
        "preview_urls": False,
        # Exact CPU cap from apps/playground/void.config.ts.
        "limits": {"cpu_ms": 50},
    }
    # Exact staff-guard binding (STAFF_GUARD_SERVICE in
    # apps/playground/cloudflare/deployment-profile.mjs). Any other list fails.
    module.NORMALIZED_DEFAULTS = {
        **module.NORMALIZED_DEFAULTS,
        "topLevelName": WORKER,
        "services": [
            {
                "binding": "ABUSE_GUARD",
                "service": "tuturuuu-abuse-guard",
                "entrypoint": "AbuseGuardEntrypoint",
            },
        ],
    }
    module.RECEIPT = "playground-native-artifact.json"
    module.PUBLIC_FILES = PUBLIC_FILES
    return module


def main():
    # The shared CLI reads its exact source from APPS_SOURCE_SHA.
    if "PLAYGROUND_SOURCE_SHA" in os.environ:
        os.environ["APPS_SOURCE_SHA"] = os.environ["PLAYGROUND_SOURCE_SHA"]
    else:
        os.environ.pop("APPS_SOURCE_SHA", None)
    load().main()


if __name__ == "__main__":
    main()
