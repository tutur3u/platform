const { isDeepStrictEqual } = require('node:util');

const launch = {
  name: 'Verify iOS release launch',
  id: 'launch',
  env: {
    DEVICE_SHA: '${{ needs.compile-ios.outputs.sha256 }}',
    SIMULATOR_SHA: '${{ needs.compile-simulator.outputs.sha256 }}',
  },
  'working-directory': 'apps/easy-learning-center-react-native',
  'timeout-minutes': 45,
  shell: 'bash',
  run: String.raw`set -o pipefail
# Public artifact. Keep phase timings and fixed outcomes, never raw simulator output.
EASY_BUILD_DIR="$RUNNER_TEMP/easy" bash distribution/launch-release.sh production "$BUILD_NUMBER" 2>&1 |
  awk '
    BEGIN { print "EASY launch started"; fflush() }
    /^EASY launch (shutdown|boot|install|start|stop|remove|test|picture): [0-9]+s \(exit [0-9]+\)$/ { print; fflush() }
    /^EASY launch output left open$/ { print; fflush() }
    /^EASY launch machine: load [0-9.,]+, memory free [0-9]+%, busiest [A-Za-z0-9._-]+ [0-9]+%$/ { print; fflush() }
    /^(Initial Xcode launch timed out|Xcode test stopped answering)/ { print "Simulator retry"; fflush() }
    /Test [Cc]ase .*testReleaseLaunch.* started/ { print "Simulator test started"; fflush() }
    /^ +t = +[0-9.]+s +(Start|Set|Open|Launch|Terminate|Activate|Press|Pressing|Tap|Wait|Waiting|Find|Check|Checking|Tear) / { print "Simulator step", $3, $4; fflush() }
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
    path: '${{ runner.temp }}/easy-launch.log\n${{ runner.temp }}/easy-launch-hang-*.png\n',
    'retention-days': 3,
    'if-no-files-found': 'warn',
  },
};

function validLaunch(job) {
  return (
    job['timeout-minutes'] === 55 &&
    isDeepStrictEqual(job.outputs, {
      tested_sha: '${{ steps.launch.outputs.tested_sha }}',
    }) &&
    isDeepStrictEqual(job.steps.slice(-2), [launch, upload])
  );
}

module.exports = { validLaunch };
