"""Render or verify direct-distribution entitlements using Apple plist types."""

import datetime
import hashlib
import plistlib
from pathlib import Path
import re
import sys


BUNDLE = "com.tuturuuu.app.mobile"
GROUPS = "keychain-access-groups"
APP_ID = "com.apple.application-identifier"
TEAM_ID = "com.apple.developer.team-identifier"
MEDIA = {
    "com.apple.security.device.audio-input": True,
    "com.apple.security.device.camera": True,
}


def require(condition):
    if not condition:
        raise ValueError("Invalid Developer ID signing input")


def policy(team):
    require(re.fullmatch("[A-Z0-9]{10}", team))
    identifier = f"{team}.{BUNDLE}"
    return {**MEDIA, GROUPS: [identifier], APP_ID: identifier, TEAM_ID: team}


def verify_profile(profile, expected, fingerprint):
    team = expected[TEAM_ID]
    require(profile.get("ProvisionsAllDevices") is True)
    require("ProvisionedDevices" not in profile)
    require("OSX" in profile["Platform"] and isinstance(profile["Platform"], list))
    require(profile["TeamIdentifier"] == [team])
    require(profile["ApplicationIdentifierPrefix"] == [team])
    require(profile["ExpirationDate"] > datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None))
    grants = profile["Entitlements"]
    require(grants[TEAM_ID] == team and grants[APP_ID] == expected[APP_ID])
    require(grants.get("get-task-allow", False) is False)
    require(grants.get("com.apple.security.get-task-allow", False) is False)
    require(isinstance(grants[GROUPS], list))
    require(expected[APP_ID] in grants[GROUPS] or f"{team}.*" in grants[GROUPS])
    certificates = profile["DeveloperCertificates"]
    require(isinstance(certificates, list) and certificates)
    require(all(isinstance(der, bytes) and der for der in certificates))
    require(re.fullmatch("[A-F0-9]{64}", fingerprint))
    require(any(hashlib.sha256(der).hexdigest().upper() == fingerprint
                for der in certificates))


def main():
    mode, team = sys.argv[1:3]
    expected = policy(team)
    value = plistlib.loads(sys.stdin.buffer.read())
    if mode == "verify":
        require(value == expected and all(value[key] is True for key in MEDIA))
        return
    require(mode == "render")
    fingerprint, info, release = sys.argv[3:]
    require(plistlib.loads(Path(info).read_bytes())["CFBundleIdentifier"] == BUNDLE)
    template = plistlib.loads(Path(release).read_bytes())
    require(template == {
        **MEDIA, GROUPS: ["$(AppIdentifierPrefix)$(PRODUCT_BUNDLE_IDENTIFIER)"]
    })
    require(all(template[key] is True for key in MEDIA))
    verify_profile(value, expected, fingerprint)
    sys.stdout.buffer.write(plistlib.dumps(expected))


if __name__ == "__main__":
    main()
