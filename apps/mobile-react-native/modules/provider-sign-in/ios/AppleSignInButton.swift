import AuthenticationServices
import ExpoModulesCore

/// Apple's own button, so its logo, wording and language follow Apple's rules.
final class AppleSignInButton: ExpoView {
  let onButtonPress = EventDispatcher()

  /// Apple's button takes its colors only when it is created.
  var dark = false {
    didSet { if dark != oldValue { rebuild() } }
  }
  var cornerRadius: Double = 0 {
    didSet { button?.cornerRadius = cornerRadius }
  }
  var enabled = true {
    didSet { button?.isEnabled = enabled }
  }

  private var button: ASAuthorizationAppleIDButton?

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    rebuild()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    button?.frame = bounds
  }

  private func rebuild() {
    button?.removeFromSuperview()
    let button = ASAuthorizationAppleIDButton(type: .continue, style: dark ? .white : .black)
    button.cornerRadius = cornerRadius
    button.isEnabled = enabled
    button.addTarget(self, action: #selector(press), for: .touchUpInside)
    addSubview(button)
    self.button = button
    setNeedsLayout()
  }

  @objc private func press() {
    onButtonPress()
  }
}
