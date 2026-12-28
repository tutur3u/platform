// Observe one isolated arm64 macOS GitHub-hosted GUI session.
// hosted-ui save|verify|rollback|probe PID ABSOLUTE_APP_PATH TASK_MARKER PRIVATE_EVIDENCE_DIR
// Marker: Apricot followed by a space and 8–32 lowercase hex characters.
// Outer owner pins both artifacts, launches one foreground app at a time,
// validates synthetic storage, watches prompts throughout and checks wait status.
// Invoke after the main window is ready. Never replay a stopped phase.
import AppKit
import ApplicationServices
import Darwin

typealias Element = AXUIElement
let launcher = getppid()
let args = CommandLine.arguments
guard args.count == 6, ["save","verify","rollback","probe"].contains(args[1]),
      let pid = Int32(args[2]), pid > 1, args[3].hasPrefix("/"),
      args[4].range(of: #"\AApricot [0-9a-f]{8,32}\z"#, options: .regularExpression) != nil,
      args[5].hasPrefix("/") else { exit(64) }
let saving = args[1] == "save"
let marker = args[4]
let folder = URL(fileURLWithPath: args[5], isDirectory: true)
var info = stat()
guard folder.resolvingSymlinksInPath().path == args[5],
      lstat(args[5], &info) == 0, info.st_uid == geteuid(),
      info.st_mode & 0o170777 == 0o040700 else { exit(73) }
let fd = open(folder.appendingPathComponent(args[1] + ".events").path,
              O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0o600)
guard fd >= 0 else { exit(73) }
func note(_ event: String) {
    let line = "\(args[1]) \(pid) \(event)\n"
    let count = line.withCString { Darwin.write(fd, $0, line.utf8.count) }
    guard count == line.utf8.count, fsync(fd) == 0 else { exit(74) }
}
func stop(_ reason: String) -> Never {
    note("STOP " + reason)
    exit(1)
}
#if !arch(arm64)
stop("architecture")
#endif
guard ProcessInfo.processInfo.environment["GITHUB_ACTIONS"] == "true",
      ProcessInfo.processInfo.environment["RUNNER_ENVIRONMENT"] == "github-hosted",
      geteuid() != 0 else { stop("runner") }
guard AXIsProcessTrusted() else { stop("accessibility-unavailable") }
let path = URL(fileURLWithPath: args[3], isDirectory: true)
let name = "Tuturuuu (Canary)"
let bundle = "com.tuturuuu.desktop.canary"
guard path.resolvingSymlinksInPath().path == args[3],
      path.lastPathComponent == name + ".app" else { stop("app-path") }

// Directly spawned apps can lack a Launch Services date. Pin the kernel
// birth time as well as the child relationship and executable on every check.
struct Birth: Equatable {
    let seconds: UInt64
    let micros: UInt64
}
guard launcher > 1 else { stop("launcher") }
func sameLauncher(_ observerParent: pid_t, _ appParent: UInt32) -> Bool {
    observerParent == launcher && appParent == UInt32(launcher)
}
func sessionFlag(_ value: Any?, _ expected: Bool) -> Bool {
    guard let number = value as? NSNumber,
          CFGetTypeID(number) == CFBooleanGetTypeID() else { return false }
    return number.boolValue == expected
}
func unlocked(_ lock: Any?, desktop: Bool) -> Bool {
    if let lock { return sessionFlag(lock,false) }
    return desktop
}
func uniqueFront(_ rows: [[String:Any]], _ expected: pid_t) -> Bool {
    let windows = rows.filter { ($0["kCGWindowLayer"] as? Int) == 0 }
    return windows.count == 1 && windows.first?["kCGWindowOwnerPID"] as? Int32 == expected
}
// Only a read may be retried. A wait invalidates every earlier observation.
func boundedRead(valid: () -> Bool, pause: () -> Void, read: () -> AXError) -> AXError? {
    for attempt in 0...2 {
        if attempt > 0 {
            guard valid() else { return nil }
            pause()
            guard valid() else { return nil }
        }
        let status = read()
        if status != .cannotComplete || attempt == 2 {
            if attempt > 0 && !valid() { return nil }
            return status
        }
    }
    return nil
}
func retryControls() {
    for loss in ["focus","child","trust","persistent","recovered"] {
        var focus = true, child = true, trust = true
        var reads = 0, actions = 0
        let result = boundedRead(valid: { focus && child && trust }, pause: {
            focus = loss != "focus"
            child = loss != "child"
            trust = loss != "trust"
        }, read: {
            reads += 1
            return loss == "recovered" && reads == 3 ? .success : .cannotComplete
        })
        if result == .success { actions += 1 }
        guard reads == (loss == "persistent" || loss == "recovered" ? 3 : 1),
              actions == (loss == "recovered" ? 1 : 0) else { stop("retry-control") }
    }
}
if args[1] == "probe" {
    retryControls()
    let one: [String:Any] = ["kCGWindowLayer":0, "kCGWindowOwnerPID":pid]
    guard !unlocked(nil,desktop:false), unlocked(nil,desktop:true),
          !unlocked(true,desktop:true), !unlocked("false",desktop:true),
          !unlocked(NSNumber(value:0),desktop:true), unlocked(false,desktop:false),
          uniqueFront([one],pid), !uniqueFront([one,one],pid),
          !uniqueFront([],pid), !uniqueFront([one],1) else { stop("session-control") }
    guard !sameLauncher(1, 1), !sameLauncher(1, UInt32(launcher)),
          !sameLauncher(launcher, 1) else { stop("reparent-control") }
}
func childBirth() -> Birth {
    var info = proc_bsdinfo()
    let size = Int32(MemoryLayout<proc_bsdinfo>.size)
    guard proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &info, size) == size,
          info.pbi_pid == UInt32(pid), sameLauncher(getppid(), info.pbi_ppid),
          info.pbi_uid == geteuid(), info.pbi_ruid == getuid(),
          info.pbi_start_tvsec > 0 else { stop("child-identity") }
    var bytes = [CChar](repeating: 0, count: 4096)
    let count = bytes.withUnsafeMutableBytes { buffer in
        proc_pidpath(pid, buffer.baseAddress, UInt32(buffer.count))
    }
    guard count > 0, String(cString: bytes) == path.path + "/Contents/MacOS/" + name
    else { stop("child-executable") }
    return Birth(seconds:info.pbi_start_tvsec, micros:info.pbi_start_tvusec)
}
let birth = childBirth()
guard let app = NSRunningApplication(processIdentifier: pid) else { stop("app-registration") }
let started = app.launchDate
guard childBirth() == birth else { stop("child-replaced") }
func sameApp() -> Bool {
    !app.isTerminated && childBirth() == birth && app.launchDate == started &&
        app.bundleIdentifier == bundle && app.bundleURL?.path == path.path &&
        app.executableURL?.path == path.path + "/Contents/MacOS/" + name &&
        NSRunningApplication.runningApplications(withBundleIdentifier: bundle).count == 1
}
if args[1] == "probe" {
    guard sameApp() else { stop("probe-registration") }
    note(started == nil ? "kernel-identity" : "kernel-and-launch-date")
    exit(0)
}
let root = AXUIElementCreateApplication(pid)
let system = AXUIElementCreateSystemWide()
guard AXUIElementSetMessagingTimeout(system, 1) == .success,
      AXUIElementSetMessagingTimeout(root, 1) == .success else { stop("ax-timeout-setup") }
let deadline = ProcessInfo.processInfo.systemUptime + 50
func attr(_ element: Element, _ key: String) -> CFTypeRef? {
    // Only hard-coded attribute names enter the sealed diagnostic. Never
    // retry a write, submit or quit, or continue after an accessibility denial.
    let target = CFEqual(element,system) ? "system" : CFEqual(element,root) ? "app" : "view"
    let point = "ax-read-" + target + "-" + key
    var result: CFTypeRef?
    let status = boundedRead(valid: {
        AXIsProcessTrusted() && ProcessInfo.processInfo.systemUptime < deadline &&
        sameApp() && app.isActive && NSWorkspace.shared.frontmostApplication?.processIdentifier == pid
    }, pause: {
        RunLoop.current.run(until: Date(timeIntervalSinceNow:0.15))
    }, read: {
        guard AXIsProcessTrusted() else { stop(point + "-untrusted") }
        guard ProcessInfo.processInfo.systemUptime < deadline else { stop(point + "-deadline") }
        result = nil
        return AXUIElementCopyAttributeValue(element,key as CFString,&result)
    })
    guard let status else { stop(point + "-retry-context") }
    switch status {
    case .success: return result
    case .attributeUnsupported, .noValue: return nil
    case .apiDisabled: stop(point + "-disabled")
    case .invalidUIElement: stop(point + "-invalid-element")
    case .illegalArgument: stop(point + "-argument")
    case .notImplemented: stop(point + "-unsupported")
    case .failure: stop(point + "-failure")
    case .cannotComplete: stop(point + "-cannot-complete")
    default: stop(point + "-other")
    }
}
func string(_ element: Element, _ key: String) -> String {
    (attr(element,key) as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
}
func owned(_ element: Element) {
    var owner: pid_t = 0
    guard AXUIElementGetPid(element,&owner) == .success, owner == pid else { stop("foreign-element") }
}
func same(_ value: CFTypeRef?, _ expected: Element) -> Bool {
    guard let value, CFGetTypeID(value) == AXUIElementGetTypeID() else { return false }
    return CFEqual(value,expected)
}
// Read-only evidence before asking the system-wide AX service. No action
// or fallback follows an absent or conflicting focus signal.
func confirmInitialFocus() {
    guard AXIsProcessTrusted(), sameApp(), app.isActive else { stop("initial-identity") }
    note("trusted-active-child")
    guard NSWorkspace.shared.frontmostApplication?.processIdentifier == pid
    else { stop("initial-workspace") }
    note("workspace-frontmost")
    guard let rows = CGWindowListCopyWindowInfo([.optionOnScreenOnly,.excludeDesktopElements],
                                                kCGNullWindowID) as? [[String:Any]],
          let top = rows.first(where: { ($0["kCGWindowLayer"] as? Int) == 0 }),
          top["kCGWindowOwnerPID"] as? Int32 == pid else { stop("initial-window-order") }
    note("window-order-frontmost")
    guard attr(root,"AXFrontmost") as? Bool == true else { stop("initial-ax-frontmost") }
    note("child-ax-frontmost")
    guard let windows = attr(root,"AXWindows") as? [Element], windows.count == 1,
          let first = windows.first else { stop("initial-window-count") }
    owned(first)
    note("child-single-owned-window")
    guard same(attr(root,"AXFocusedWindow"),first) else { stop("initial-focused-window") }
    note("child-focused-window")
    guard same(attr(root,"AXMainWindow"),first) else { stop("initial-main-window") }
    note("child-main-window")
    guard same(attr(system,"AXFocusedApplication"),root) else { stop("initial-system-focus") }
    note("system-focused-application")
}
func session(observingQuit: Bool = false) {
    guard ProcessInfo.processInfo.systemUptime < deadline else { stop("timeout") }
    guard let state = CGSessionCopyCurrentDictionary() as? [String:Any]
    else { stop("session-unavailable") }
    guard state["kCGSSessionUserIDKey"] as? UInt32 == geteuid()
    else { stop("session-user") }
    guard sessionFlag(state["kCGSSessionOnConsoleKey"],true)
    else { stop("session-console") }
    // CGSession.h spells LoginDone with one S after CG, unlike OnConsole.
    guard sessionFlag(state["kCGSessionLoginDoneKey"],true)
    else { stop("session-login") }
    let lock = state["CGSSessionScreenIsLocked"]
    var console = stat()
    guard stat("/dev/console",&console) == 0, console.st_uid == geteuid(),
          CGDisplayIsActive(CGMainDisplayID()) != 0 else { stop("session-display") }
    var confirmed = false
    if lock == nil && !observingQuit {
        // No input without independent focus, window and console ownership.
        guard AXIsProcessTrusted(), sameApp(), app.isActive,
              NSWorkspace.shared.frontmostApplication?.processIdentifier == pid,
              same(attr(system,"AXFocusedApplication"),root),
              let rows = CGWindowListCopyWindowInfo([.optionOnScreenOnly,.excludeDesktopElements],
                      kCGNullWindowID) as? [[String:Any]],
              uniqueFront(rows,pid),
              rows.allSatisfy({ row in
                  guard let owner = row["kCGWindowOwnerName"] as? String else { return false }
                  return !["loginwindow","ScreenSaverEngine","LockScreen"].contains(owner)
              }) else { stop("session-unconfirmed") }
        confirmed = true
    }
    // Quit may already have removed the window. No input is permitted then.
    if !observingQuit || lock != nil {
        guard unlocked(lock,desktop:confirmed) else { stop("session-locked") }
    }
    let agents = ["SecurityAgent","authorizationhost","UserNotificationCenter","CoreServicesUIAgent"]
    guard !NSWorkspace.shared.runningApplications.contains(where: {
        agents.contains($0.executableURL?.lastPathComponent ?? "")
    }) else { stop("possible-system-prompt") }
}
func front() {
    session()
    guard AXIsProcessTrusted(), sameApp(),
          app.isActive, same(attr(system,"AXFocusedApplication"),root)
    else { stop("identity-focus-or-prompt") }
    guard let rows = CGWindowListCopyWindowInfo([.optionOnScreenOnly,.excludeDesktopElements],
                                               kCGNullWindowID) as? [[String:Any]],
          let top = rows.first(where: { ($0["kCGWindowLayer"] as? Int) == 0 }),
          top["kCGWindowOwnerPID"] as? Int32 == pid else { stop("foreign-or-unknown-window") }
}
func window() -> Element {
    front()
    guard let windows = attr(root,"AXWindows") as? [Element], windows.count == 1,
          let w = windows.first, same(attr(root,"AXFocusedWindow"),w),
          string(w,"AXSubrole") == "AXStandardWindow",
          attr(w,"AXModal") as? Bool == false,
          attr(w,"AXMinimized") as? Bool == false else { stop("window-or-prompt") }
    owned(w)
    return w
}
confirmInitialFocus()
let mainWindow = window()
func checkWindow() {
    guard CFEqual(window(),mainWindow) else { stop("window-changed") }
    front()
}
func frame(_ element: Element) -> CGRect? {
    guard let pos = attr(element,"AXPosition"), let size = attr(element,"AXSize"),
          CFGetTypeID(pos) == AXValueGetTypeID(), CFGetTypeID(size) == AXValueGetTypeID()
    else { return nil }
    var point = CGPoint.zero
    var extent = CGSize.zero
    guard AXValueGetValue(pos as! AXValue,.cgPoint,&point),
          AXValueGetValue(size as! AXValue,.cgSize,&extent),
          extent.width > 0, extent.height > 0 else { return nil }
    return CGRect(origin:point,size:extent)
}
func visible(_ element: Element) -> Bool {
    guard let bounds = frame(mainWindow), let rect = frame(element) else { return false }
    return bounds.intersects(rect) && CGDisplayBounds(CGMainDisplayID()).intersects(rect)
}
struct Row {
    let element: Element
    let role: String
    let labels: [String]
    let value: String
    var field: Bool { role == "AXTextField" && labels.contains("Add a task") }
    var empty: Bool { value == "" || value == "Add a task" }
    var task: Bool {
        ["AXStaticText","AXButton","AXCheckBox","AXLink"].contains(role)
        && (labels.contains(marker) || value == marker)
    }
}
func readRows() -> [Row] {
    checkWindow()
    var pending = [mainWindow]
    var rows = [Row]()
    var count = 0
    while let el = pending.popLast() {
        count += 1
        if count > 3000 { stop("tree-limit") }
        if count % 64 == 0 { checkWindow() }
        owned(el)
        let role = string(el,"AXRole")
        let sub = string(el,"AXSubrole")
        if role.isEmpty || ["AXSheet","AXDialog","AXAlert","AXPopover","AXDrawer"].contains(role)
            || ["AXDialog","AXSystemDialog","AXApplicationAlert","AXSecureTextField"].contains(sub)
            || attr(el,"AXModal") as? Bool == true { stop("prompt-or-locked") }
        let labels = ["AXTitle","AXDescription","AXPlaceholderValue"].map { string(el,$0) }
        let value = string(el,"AXValue")
        if (labels + [value]).contains(where: {
            let text = $0.lowercased()
            return text.hasPrefix("unlock") || text.hasPrefix("lock tuturuuu when")
                || text.contains("key on this mac does not fit") || text.contains("is locked") || text.contains("keychain access")
                || text == "sign in to continue"
        }) { stop("lock-or-access-prompt") }
        if attr(el,"AXHidden") as? Bool == true { continue }
        rows.append(Row(element:el,role:role,labels:labels,value:value))
        if let children = attr(el,"AXChildren") {
            guard let list = children as? [Element] else { stop("unknown-children") }
            pending.append(contentsOf:list)
        }
    }
    checkWindow()
    return rows
}
func waitRows(_ predicate: ([Row]) -> Bool) -> [Row] {
    let end = ProcessInfo.processInfo.systemUptime + 8
    repeat {
        let rows = readRows()
        if predicate(rows) { return rows }
        Thread.sleep(forTimeInterval:0.2)
    } while ProcessInfo.processInfo.systemUptime < end
    stop("ui-state-unavailable")
}
func planner(_ rows: [Row]) -> Bool {
    rows.contains { $0.labels.contains("All open tasks") || $0.value == "All open tasks" }
        && rows.filter { $0.field }.count == 1
}
func target(_ row: Row) {
    owned(row.element)
    guard visible(row.element), same(attr(row.element,"AXWindow"),mainWindow),
          attr(row.element,"AXEnabled") as? Bool == true else { stop("target-unavailable") }
    checkWindow()
}
func act(_ row: Row, _ action: String) {
    target(row)
    guard AXUIElementPerformAction(row.element,action as CFString) == .success else { stop("action-refused") }
}
func displayed(_ rows: [Row]) -> Bool {
    planner(rows) && rows.contains { $0.field && $0.empty } && rows.contains { $0.task && visible($0.element) }
}
note("foreground-window-confirmed")
let initial = readRows()
if !planner(initial) {
    let links = initial.filter {
        ["AXButton","AXRadioButton","AXLink"].contains($0.role) && $0.labels.contains("Tasks")
    }
    guard links.count == 1 else { stop("tasks-unavailable") }
    act(links[0],"AXPress")
}
let tasks = waitRows(planner)
if saving {
    guard !tasks.contains(where: { $0.task }), let field = tasks.first(where: { $0.field }),
          field.empty else { stop("nonempty-fixture") }
    var writable = DarwinBoolean(false)
    guard AXUIElementIsAttributeSettable(field.element,"AXValue" as CFString,&writable) == .success,
          writable.boolValue else { stop("field-read-only") }
    target(field)
    guard AXUIElementSetAttributeValue(field.element,"AXValue" as CFString,marker as CFString) == .success
    else { stop("value-refused") }
    let edited = waitRows { planner($0) && $0.contains { $0.field && $0.value == marker } }
    guard let input = edited.first(where: { $0.field }), CFEqual(input.element,field.element)
    else { stop("field-changed") }
    let add = edited.filter { $0.role == "AXButton" && $0.labels.contains("Add") }
    if add.count == 1 {
        act(add[0],"AXPress")
    } else {
        var actions: CFArray?
        guard add.isEmpty, AXUIElementCopyActionNames(input.element,&actions) == .success,
              (actions as? [String])?.contains("AXConfirm") == true else { stop("no-scoped-submit") }
        act(input,"AXConfirm")
    }
    note("submit-once")
}
_ = waitRows(displayed)
Thread.sleep(forTimeInterval:0.5)
guard displayed(readRows()) else { stop("task-not-stable") }
note("marker-matched-outside-empty-field " + marker)
checkWindow()
guard app.terminate() else { stop("normal-quit-refused") }
note("normal-quit-requested-once")
let quitLimit = ProcessInfo.processInfo.systemUptime + 12
while !app.isTerminated {
    session(observingQuit:true)
    if ProcessInfo.processInfo.systemUptime >= quitLimit { stop("quit-timeout-or-prompt") }
    RunLoop.current.run(until: Date(timeIntervalSinceNow:0.1))
}
session(observingQuit:true)
note("terminated-check-outer-exit-status")
