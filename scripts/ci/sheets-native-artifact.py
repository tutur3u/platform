"""Validate and preserve the Sheets native artifact; never deploy.

Reuses the reviewed Apps seal/restore implementation with this app's Worker
identity, public files and source-SHA channel.
"""
import importlib.util
import os
from pathlib import Path

def worker_name():
    profile = os.environ.get("VITE_SHEETS_NATIVE_PROFILE", "staging")
    if profile == "staging":
        return "tuturuuu-sheets-vite-staging"
    if profile == "production":
        return "tuturuuu-sheets"
    raise ValueError("Invalid Sheets deployment profile")


def load():
    worker = worker_name()
    path = Path(__file__).with_name("apps-native-artifact.py")
    spec = importlib.util.spec_from_file_location("sheets_native_artifact_base", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    module.IDENTITY = {
        **module.IDENTITY,
        "name": worker,
        "compatibility_date": "2026-10-12",
        "compatibility_flags": ["nodejs_compat","global_fetch_strictly_public"],
        "workers_dev": False,
    }
    module.NORMALIZED_DEFAULTS = {**module.NORMALIZED_DEFAULTS, "topLevelName": worker}
    module.RECEIPT = "sheets-native-artifact.json"
    module.PUBLIC_FILES = ("robots.txt",)
    return module


def main():
    # The shared CLI reads its exact source from APPS_SOURCE_SHA.
    if "SHEETS_SOURCE_SHA" in os.environ:
        os.environ["APPS_SOURCE_SHA"] = os.environ["SHEETS_SOURCE_SHA"]
    else:
        os.environ.pop("APPS_SOURCE_SHA", None)
    load().main()


if __name__ == "__main__":
    main()
