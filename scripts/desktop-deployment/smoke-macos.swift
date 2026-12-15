import AppKit
import CoreGraphics
import Darwin

// Window ownership and geometry suffice. Never request screenshots, titles,
// Accessibility access, input automation or permission changes.
func visibleWindow(_ pid: pid_t) -> Bool {
  let options: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
  guard let windows = CGWindowListCopyWindowInfo(options, kCGNullWindowID) as? [[String: Any]]
  else { return false }
  return windows.contains { window in
    guard
      (window[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value == pid,
      (window[kCGWindowLayer as String] as? NSNumber)?.intValue == 0,
      let bounds = window[kCGWindowBounds as String] as? [String: NSNumber],
      let width = bounds["Width"], let height = bounds["Height"],
      let alpha = window[kCGWindowAlpha as String] as? NSNumber
    else { return false }
    return alpha.doubleValue > 0 && width.intValue >= 640 && height.intValue >= 400
  }
}

let environment = ProcessInfo.processInfo.environment
let identifier = "com.tuturuuu.app.mobile"
let installed = FileManager.default.homeDirectoryForCurrentUser
  .appendingPathComponent("Applications/Tuturuuu.app", isDirectory: true)
let executable = installed.appendingPathComponent("Contents/MacOS/Tuturuuu")
let user = getuid()
let attributes = try FileManager.default.attributesOfItem(atPath: installed.path)
guard user != 0, geteuid() == user,
      (attributes[.ownerAccountID] as? NSNumber)?.uint32Value == user,
      environment["GITHUB_ACTIONS"] == "true",
      environment["RUNNER_ENVIRONMENT"] == "github-hosted",
      environment["GITHUB_JOB"] == "macos-smoke",
      environment["GITHUB_EVENT_NAME"] == "workflow_dispatch",
      environment["GITHUB_WORKFLOW_REF"] == "tutur3u/platform/.github/workflows/desktop-beta.yaml@refs/heads/main",
      CommandLine.arguments.count == 2,
      CommandLine.arguments[1] == installed.path,
      installed.resolvingSymlinksInPath().path == installed.path,
      executable.resolvingSymlinksInPath().path == executable.path
else { exit(1) }

func instances() -> [NSRunningApplication] {
  NSRunningApplication.runningApplications(withBundleIdentifier: identifier)
}

func uptime() -> TimeInterval { ProcessInfo.processInfo.systemUptime }

var previous: pid_t?
for _ in 1...2 {
  guard instances().isEmpty else { exit(2) }
  let launched: NSRunningApplication? = await withCheckedContinuation { continuation in
    NSWorkspace.shared.openApplication(
      at: installed, configuration: NSWorkspace.OpenConfiguration()
    ) { application, error in
      continuation.resume(returning: error == nil ? application : nil)
    }
  }
  guard let app = launched else { exit(3) }
  let pid = app.processIdentifier
  var process = proc_bsdinfo()
  let size = Int32(MemoryLayout<proc_bsdinfo>.size)
  guard pid > 0, pid != previous, app.bundleIdentifier == identifier,
        proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &process, size) == size,
        process.pbi_uid == user, process.pbi_ruid == user,
        app.bundleURL?.path == installed.path,
        app.executableURL?.path == executable.path
  else { exit(3) }
  previous = pid
  let deadline = uptime() + 45
  var visibleSince: TimeInterval?
  while true {
    guard !app.isTerminated, instances().map({ $0.processIdentifier }) == [pid]
    else { exit(4) }
    if app.isFinishedLaunching && !app.isHidden && visibleWindow(pid) {
      if visibleSince == nil && app.isActive { visibleSince = uptime() }
      if let start = visibleSince, uptime() - start >= 30 { break }
    } else if visibleSince != nil {
      exit(5)
    }
    guard uptime() < deadline else { exit(6) }
    try await Task.sleep(nanoseconds: 250_000_000)
  }

  // A normal, acknowledged quit is part of the check. Never force a quit.
  guard app.terminate() else { exit(7) }
  let quitDeadline = uptime() + 15
  while !app.isTerminated || !instances().isEmpty {
    guard uptime() < quitDeadline else { exit(8) }
    try await Task.sleep(nanoseconds: 250_000_000)
  }
}
