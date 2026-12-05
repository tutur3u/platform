"""Validate and seal the route-free Research artifact without publishing it.

Research binds static assets only: no service, D1, R2, KV, Queue, Vectorize,
AI or Durable Object binding is admitted. Any emitted binding fails the
exact normalizer contract in apps-native-artifact.py.
"""

import importlib.util
import os
from pathlib import Path

path = Path(__file__).with_name("apps-native-artifact.py")
spec = importlib.util.spec_from_file_location("research_native_artifact_base", path)
artifact = importlib.util.module_from_spec(spec)
spec.loader.exec_module(artifact)
artifact.IDENTITY = {
    **artifact.IDENTITY,
    "name": "tuturuuu-research",
    "compatibility_date": "2026-10-19",
    "compatibility_flags": ["nodejs_compat", "global_fetch_strictly_public"],
    "workers_dev": False,
    "vars": {"TUTURUUU_NOINDEX": "1"},
}
artifact.NORMALIZED_DEFAULTS = {
    **artifact.NORMALIZED_DEFAULTS,
    "topLevelName": "tuturuuu-research",
    "preview_urls": False,
    "services": [],
}
artifact.PUBLIC_FILES = ()
artifact.RECEIPT = "research-native-artifact.json"

if __name__ == "__main__":
    if "RESEARCH_SOURCE_SHA" in os.environ:
        os.environ["APPS_SOURCE_SHA"] = os.environ["RESEARCH_SOURCE_SHA"]
    else:
        os.environ.pop("APPS_SOURCE_SHA", None)
    artifact.main()
