import Foundation

// Validate a decoded EASY App Store provisioning profile.
// Env: EASY_APPLE_TEAM_ID, EASY_BUNDLE_ID. EASY uses no push, App Groups or
// extensions, so the profile must be a plain App Store profile for one app id.
let env = ProcessInfo.processInfo.environment
func require(_ ok: Bool, _ message: String) throws {
    if !ok { throw NSError(domain: "EasySigning", code: 1, userInfo: [NSLocalizedDescriptionKey: message]) }
}
do {
    try require(CommandLine.arguments.count == 2, "Expected a decoded provisioning profile")
    let data = try Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))
    guard let profile = try PropertyListSerialization.propertyList(from: data, format: nil) as? [String: Any],
          let entitlements = profile["Entitlements"] as? [String: Any],
          let expiration = profile["ExpirationDate"] as? Date,
          let team = env["EASY_APPLE_TEAM_ID"], let bundle = env["EASY_BUNDLE_ID"] else {
        throw NSError(domain: "EasySigning", code: 1, userInfo: [NSLocalizedDescriptionKey: "Profile or signing identity is incomplete"])
    }
    try require(expiration > Date(), "Provisioning profile has expired")
    try require(profile["ProvisionedDevices"] == nil, "An App Store profile is required; development and ad hoc profiles are not accepted")
    try require((profile["ProvisionsAllDevices"] as? Bool) != true, "Enterprise profiles cannot be used for TestFlight")
    try require((entitlements["get-task-allow"] as? Bool) != true, "Distribution profiles cannot allow debugging")
    try require((profile["TeamIdentifier"] as? [String]) == [team], "Profile team does not match EASY_APPLE_TEAM_ID")
    try require(entitlements["application-identifier"] as? String == "\(team).\(bundle)", "Profile application id does not match the flavor bundle id")
    try require(UUID(uuidString: profile["UUID"] as? String ?? "") != nil, "Profile UUID is invalid")
    print("Verified EASY App Store provisioning profile for \(bundle).")
} catch {
    FileHandle.standardError.write(Data("\(error.localizedDescription)\n".utf8))
    exit(1)
}
