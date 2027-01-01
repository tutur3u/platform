// The list of recent apps shows no picture of what was open. Android 13 has a
// setting for exactly that. Earlier versions only have the flag that also stops
// screenshots, so it is set only while the app is not in front.
const declaration = 'class MainActivity : ReactActivity() {\n';
const created = '    super.onCreate(null)\n';
const setting = `    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      setRecentsScreenshotEnabled(false)
    }
`;
const callbacks = `  override fun onPause() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
      window.addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE)
    }
    super.onPause()
  }

  override fun onResume() {
    super.onResume()
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
      window.clearFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE)
    }
  }

`;

function useCoveredRecents(source) {
  if (
    source.split(declaration).length !== 2 ||
    source.split(created).length !== 2 ||
    !/^import android\.os\.Build$/m.test(source) ||
    /fun on(?:Pause|Resume)\(|FLAG_SECURE|setRecentsScreenshotEnabled/.test(
      source
    )
  ) {
    throw new Error('Review the main activity before covering recent apps');
  }
  return source
    .replace(declaration, declaration + callbacks)
    .replace(created, created + setting);
}

module.exports = (config) =>
  require('expo/config-plugins').withMainActivity(config, (mod) => {
    if (mod.modResults.language !== 'kt')
      throw new Error('Expected Kotlin main activity');
    mod.modResults.contents = useCoveredRecents(mod.modResults.contents);
    return mod;
  });
module.exports.useCoveredRecents = useCoveredRecents;
