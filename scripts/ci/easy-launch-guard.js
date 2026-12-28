const { isDeepStrictEqual } = require('node:util');

const launch = {
  name: 'Verify iOS release launch',
  id: 'launch',
  env: {
    DEVICE_SHA: '${{ needs.compile-ios.outputs.sha256 }}',
    SIMULATOR_SHA: '${{ needs.compile-simulator.outputs.sha256 }}',
  },
  'working-directory': 'apps/easy-learning-center-react-native',
  'timeout-minutes': 33,
  shell: 'bash',
  run: String.raw`set -o pipefail
# Public artifact. Keep phase timings and fixed outcomes, never raw simulator output.
EASY_BUILD_DIR="$RUNNER_TEMP/easy" bash distribution/launch-release.sh production "$BUILD_NUMBER" 2>&1 |
  awk '
    BEGIN { print "EASY launch started"; fflush() }
    /^EASY launch (shutdown|boot|install|start): [0-9]+s \(exit [0-9]+\)$/ { print; fflush() }
    /^Initial Xcode launch timed out/ { print "Simulator retry"; fflush() }
    /Test [Cc]ase .*testReleaseLaunch.* passed/ { print "Simulator test passed"; fflush() }
    /Test [Cc]ase .*testReleaseLaunch.* failed/ { print "Simulator test failed"; fflush() }
  ' | tee "$RUNNER_TEMP/easy-launch.log"
`,
};

const upload = {
  name: 'Keep iOS launch diagnostics',
  if: 'always()',
  uses: 'actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9',
  with: {
    name: 'easy-ios-launch-${{ github.run_attempt }}',
    path: '${{ runner.temp }}/easy-launch.log',
    'retention-days': 3,
    'if-no-files-found': 'warn',
  },
};

function validLaunch(job) {
  return (
    job['timeout-minutes'] === 40 &&
    isDeepStrictEqual(job.outputs, {
      tested_sha: '${{ steps.launch.outputs.tested_sha }}',
    }) &&
    isDeepStrictEqual(job.steps.slice(-2), [launch, upload])
  );
}

module.exports = { validLaunch };
