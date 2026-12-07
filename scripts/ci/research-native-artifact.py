"""Validate and seal the route-free Research artifact without publishing it.

The Worker's binding inventory (research-worker-bindings.json, Security Desk
SR-4) is exactly ASSETS, the TUTURUUU_NOINDEX var, three provisioned
secret_text bindings the sign-in path reads, and CF_VERSION_METADATA, the
non-secret version_metadata binding the serving-worker build stamp adds after
sealing (so it may never appear in the emitted config). The emitted config may declare
only the emitted two: no service, D1, R2, KV, Queue, Vectorize, AI or Durable
Object binding is admitted (the exact normalizer contract in
apps-native-artifact.py), and the sealer refuses an emitted config that names
a provisioned secret anywhere, so a secret can never ship as a var or value.
"""

import importlib.util
import json
import os
from pathlib import Path

path = Path(__file__).with_name("apps-native-artifact.py")
spec = importlib.util.spec_from_file_location("research_native_artifact_base", path)
artifact = importlib.util.module_from_spec(spec)
spec.loader.exec_module(artifact)
INVENTORY = json.loads(Path(__file__).with_name("research-worker-bindings.json").read_text())
BINDINGS = [(b["name"], b["type"], b["source"]) for b in INVENTORY["bindings"]]
# The exact SR-4 list; widening it needs a Security Desk ACK and edits here.
if INVENTORY["worker"] != "tuturuuu-research" or BINDINGS != [
    ("ASSETS", "assets", "emitted"),
    ("TUTURUUU_NOINDEX", "plain_text", "emitted"),
    ("NEXT_PUBLIC_SUPABASE_URL", "secret_text", "provisioned"),
    ("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "secret_text", "provisioned"),
    ("SUPABASE_SECRET_KEY", "secret_text", "provisioned"),
    ("CF_VERSION_METADATA", "version_metadata", "stamped"),
]:
    raise ValueError("Research binding inventory drift")
PROVISIONED_SECRETS = tuple(name for name, _, source in BINDINGS if source == "provisioned")
# Added only by the serving-worker build stamp after sealing; never emitted.
STAMPED_BINDINGS = tuple(name for name, _, source in BINDINGS if source == "stamped")
EMITTED_VARS = {b["name"]: b["text"] for b in INVENTORY["bindings"] if b["source"] == "emitted" and b["type"] == "plain_text"}

artifact.IDENTITY = {
    **artifact.IDENTITY,
    "name": "tuturuuu-research",
    "compatibility_date": "2026-10-19",
    "compatibility_flags": ["nodejs_compat", "global_fetch_strictly_public"],
    "workers_dev": False,
    "vars": {"TUTURUUU_NOINDEX": "1"},
}
if artifact.IDENTITY["vars"] != EMITTED_VARS:
    raise ValueError("Research emitted vars drift from the binding inventory")
artifact.NORMALIZED_DEFAULTS = {
    **artifact.NORMALIZED_DEFAULTS,
    "topLevelName": "tuturuuu-research",
    "preview_urls": False,
    "services": [],
}
artifact.PUBLIC_FILES = ()
artifact.RECEIPT = "research-native-artifact.json"
base_validate_output = artifact.validate_output


def validate_output(directory, source=None):
    """Refuse a provisioned secret named anywhere in the emitted config."""
    app = Path(directory).resolve()
    pointer = artifact.selected_redirect(app)
    redirect = artifact.read_json(pointer)
    if isinstance(redirect, dict) and isinstance(redirect.get("configPath"), str):
        dist = artifact.contained(app, app / "dist")
        config_path = artifact.emitted_path(dist, (app / artifact.REDIRECT).parent, redirect["configPath"])
        emitted = config_path.read_text() if config_path.is_file() else ""
        for name in PROVISIONED_SECRETS:
            artifact.require(name not in emitted, "provisioned secret named in emitted config: " + name)
        for name in STAMPED_BINDINGS:
            artifact.require(name not in emitted, "stamped binding named in emitted config: " + name)
    return base_validate_output(directory, source)


artifact.validate_output = validate_output

if __name__ == "__main__":
    if "RESEARCH_SOURCE_SHA" in os.environ:
        os.environ["APPS_SOURCE_SHA"] = os.environ["RESEARCH_SOURCE_SHA"]
    else:
        os.environ.pop("APPS_SOURCE_SHA", None)
    artifact.main()
