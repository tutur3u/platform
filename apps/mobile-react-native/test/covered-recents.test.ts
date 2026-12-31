const { useCoveredRecents } = require('../plugins/with-covered-recents');
const { default: config } = require('../app.config');

const template = `package com.helloworld

import android.os.Build
import android.os.Bundle

class MainActivity : ReactActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    setTheme(R.style.AppTheme);
    super.onCreate(null)
  }
}
`;

test('recent apps show no picture, and screenshots stay possible in the app', () => {
  const result: string = useCoveredRecents(template);
  const [, paused, resumed] = result.split(/override fun on(?:Pause|Resume)/);
  expect(result).toMatch(
    /super\.onCreate\(null\)\s+if \(Build\.VERSION\.SDK_INT >= Build\.VERSION_CODES\.TIRAMISU\) \{\s+setRecentsScreenshotEnabled\(false\)/
  );
  expect(paused).toMatch(/< [\w.]+TIRAMISU[^}]+addFlags\([\w.]+FLAG_SECURE\)/);
  expect(resumed).toMatch(
    /< [\w.]+TIRAMISU[^}]+clearFlags\([\w.]+FLAG_SECURE\)/
  );
  expect(config.plugins).toContain('./plugins/with-covered-recents.js');
});

test.each([
  ['another activity', template.replace('MainActivity', 'OtherActivity')],
  ['another start', template.replace('onCreate(null)', 'onCreate(state)')],
  ['its own pause', template + '  override fun onPause() {}'],
  ['the cover already', useCoveredRecents(template)],
])('stops at %s', (_, source) => {
  expect(() => useCoveredRecents(source)).toThrow('Review the main activity');
});
