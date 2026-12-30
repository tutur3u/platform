// Read the whole application menu of the older version on a hosted test Mac.
// A separator may lack a title. An unreadable menu cannot prove absence.
import AppKit
import ApplicationServices

func read(_ element: AXUIElement, _ attribute: String) -> CFTypeRef {
  var result: CFTypeRef?
  guard AXUIElementCopyAttributeValue(element, attribute as CFString, &result) == .success,
        let value = result else { exit(2) }
  return value
}
func children(_ element: AXUIElement) -> [AXUIElement] {
  guard let items = read(element, "AXChildren") as? [AXUIElement], !items.isEmpty else { exit(2) }
  return items
}
let args = CommandLine.arguments
guard args.count == 4, let pid = Int32(args[1]), pid > 0 else { exit(2) }
let app = AXUIElementCreateApplication(pid)
let bar = read(app, "AXMenuBar") as! AXUIElement
let menus = children(bar).filter { (read($0, "AXTitle") as? String) == args[2] }
guard menus.count == 1 else { exit(2) }
let contents = children(menus[0])
guard contents.count == 1, read(contents[0], "AXRole") as? String == "AXMenu" else { exit(2) }
let titles = children(contents[0]).map { item -> String in
  var value: CFTypeRef?
  switch AXUIElementCopyAttributeValue(item, "AXTitle" as CFString, &value) {
  case .success:
    guard let title = value as? String else { exit(2) }
    return title
  case .noValue, .attributeUnsupported: return ""
  default: exit(2)
  }
}
guard titles.contains("Quit " + args[2]) else { exit(2) }
print(titles.contains(args[3]) ? "offered" : "absent")
