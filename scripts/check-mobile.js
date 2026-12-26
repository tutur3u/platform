#!/usr/bin/env node

/**
 * Mobile Check Runner
 *
 * Runs the React Native workspace type-check and Jest suites.
 *
 * Usage:
 *   node scripts/check-mobile.js [--table] [--timing] [--details]
 *   bun check:mobile [--table] [--timing] [--details]
 *
 * Exit codes:
 *   0 - All critical checks passed
 *   1 - One or more critical checks failed
 */

const { spawn } = require('node:child_process');
const path = require('node:path');

const ROOT_DIR = path.resolve(__dirname, '..');
const useTable = process.argv.includes('--table');
const showTiming = process.argv.includes('--timing');
const showDetails = process.argv.includes('--details');

/**
 * Strip ANSI escape codes from a string
 */
const ESC = String.fromCharCode(27);
const ANSI_REGEX = new RegExp(`${ESC}\\[[0-9;]*m`, 'g');
function stripAnsi(str) {
  return str.replace(ANSI_REGEX, '');
}

/**
 * Calculate the display width of a string
 */
function getDisplayWidth(str) {
  return stripAnsi(str).length;
}

// ANSI color codes
const colors = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  green: '\x1b[32m',
  red: '\x1b[31m',
  yellow: '\x1b[33m',
  cyan: '\x1b[36m',
};

const checks = [
  {
    name: 'type-check',
    command: 'bun',
    args: ['run', 'type-check'],
    parseOutput: () => 'Passed',
  },
  {
    name: 'jest',
    command: 'bun',
    args: ['run', 'test', '--runInBand'],
    parseOutput: () => 'Passed',
  },
];

/**
 * Run a single check and capture output
 */
function runCheck(check, options = {}) {
  return new Promise((resolve) => {
    const startTime = Date.now();
    let stdout = '';
    let stderr = '';
    const spawnImpl = options.spawnImpl ?? spawn;
    const stdoutWriter =
      options.stdoutWriter ?? ((str) => process.stdout.write(str));
    const stderrWriter =
      options.stderrWriter ?? ((str) => process.stderr.write(str));
    const streamOutput =
      options.streamOutput ?? (showDetails || check.name === 'jest');

    const proc = spawnImpl(check.command, check.args, {
      cwd: path.join(ROOT_DIR, 'apps/mobile-react-native'),
      shell: process.platform === 'win32',
      env: {
        ...process.env,
        FORCE_COLOR: '1',
      },
    });

    proc.stdout.on('data', (data) => {
      const str = data.toString();
      stdout += str;
      if (streamOutput) {
        stdoutWriter(str);
      }
    });

    proc.stderr.on('data', (data) => {
      const str = data.toString();
      stderr += str;
      if (streamOutput) {
        stderrWriter(str);
      }
    });

    proc.on('close', (code) => {
      const duration = Date.now() - startTime;
      const success = code === 0;
      const combinedOutput = `${stdout}${stderr}`;

      if (!streamOutput && !success && combinedOutput) {
        stderrWriter(
          combinedOutput.endsWith('\n') ? combinedOutput : `${combinedOutput}\n`
        );
      }

      resolve({
        name: check.name,
        success,
        exitCode: code,
        stdout,
        stderr,
        duration,
        status: success ? check.parseOutput(combinedOutput) : 'Failed',
      });
    });

    proc.on('error', (err) => {
      resolve({
        name: check.name,
        success: false,
        stdout,
        stderr: err.message,
        duration: Date.now() - startTime,
        status: 'Error',
      });
    });
  });
}

/**
 * Format duration in human-readable form
 */
function formatDuration(ms) {
  if (ms < 1000) return `${ms}ms`;
  const seconds = (ms / 1000).toFixed(1);
  if (ms < 60000) return `${seconds}s`;
  const minutes = Math.floor(ms / 60000);
  const remainingSeconds = ((ms % 60000) / 1000).toFixed(0);
  return `${minutes}m ${remainingSeconds}s`;
}

/**
 * Create a horizontal line for the table
 */
function createLine(leftChar, midChar, rightChar, colWidths) {
  const segments = colWidths.map((w) => '─'.repeat(w + 2));
  return leftChar + segments.join(midChar) + rightChar;
}

/**
 * Create a table row
 */
function createRow(cells, colWidths) {
  const paddedCells = cells.map((cell, i) => {
    const displayWidth = getDisplayWidth(cell);
    const padding = colWidths[i] - displayWidth + 1;
    return ` ${cell}${' '.repeat(Math.max(0, padding))}`;
  });
  return `│${paddedCells.join('│')}│`;
}

/**
 * Print the summary table
 */
function printSummaryTable(results) {
  const allPassed = results.every((r) => r.success);
  const totalDuration = results.reduce((sum, r) => sum + r.duration, 0);

  console.log('\n');

  if (allPassed) {
    console.log(
      `${colors.green}${colors.bold}All mobile checks passed successfully:${colors.reset}`
    );
  } else {
    console.log(
      `${colors.red}${colors.bold}Some mobile checks failed:${colors.reset}`
    );
  }

  if (useTable) {
    // Calculate column widths
    const col1Header = 'Check';
    const col2Header = 'Status';
    const col3Header = 'Details';
    const col4Header = 'Time';
    const col1Width = Math.max(
      col1Header.length,
      ...results.map((r) => r.name.length)
    );
    const col2Width = Math.max(
      col2Header.length,
      ...results.map((r) => {
        const prefix = r.success ? 'PASS' : 'FAIL';
        return getDisplayWidth(prefix);
      })
    );
    const colWidths = [col1Width, col2Width];
    if (showDetails) {
      colWidths.push(
        Math.max(col3Header.length, ...results.map((r) => r.status.length))
      );
    }
    if (showTiming) {
      colWidths.push(
        Math.max(
          col4Header.length,
          ...results.map((r) => formatDuration(r.duration).length)
        )
      );
    }

    // Print table
    console.log(createLine('┌', '┬', '┐', colWidths));
    const headerCells = [
      `${colors.bold}${col1Header}${colors.reset}`,
      `${colors.bold}${col2Header}${colors.reset}`,
    ];
    if (showDetails)
      headerCells.push(`${colors.bold}${col3Header}${colors.reset}`);
    if (showTiming)
      headerCells.push(`${colors.bold}${col4Header}${colors.reset}`);
    console.log(createRow(headerCells, colWidths));
    console.log(createLine('├', '┼', '┤', colWidths));

    for (const result of results) {
      const statusColor = result.success ? colors.green : colors.red;
      const statusLabel = result.success ? 'PASS' : 'FAIL';
      const statusText = `${statusColor}${statusLabel}${colors.reset}`;
      const rowCells = [result.name, statusText];
      if (showDetails) rowCells.push(result.status);
      if (showTiming) {
        rowCells.push(
          `${colors.dim}${formatDuration(result.duration)}${colors.reset}`
        );
      }
      console.log(createRow(rowCells, colWidths));

      if (result !== results[results.length - 1]) {
        console.log(createLine('├', '┼', '┤', colWidths));
      }
    }

    console.log(createLine('└', '┴', '┘', colWidths));
  } else {
    // Concise output for tokenmaxxing
    for (const result of results) {
      const statusLabel = result.success ? 'PASS' : 'FAIL';
      const statusColor = result.success ? colors.green : colors.red;
      let output = `${statusColor}${statusLabel}${colors.reset} ${result.name}`;
      if (showDetails) output += `: ${result.status}`;
      if (showTiming) output += ` (${formatDuration(result.duration)})`;
      console.log(output);
    }
  }

  if (showTiming) {
    console.log(
      `\n${colors.dim}Total time: ${formatDuration(totalDuration)}${colors.reset}`
    );
  }
}

/**
 * Main function
 */
async function main() {
  console.log(
    `${colors.cyan}${colors.bold}Running mobile checks (apps/mobile-react-native/)...${colors.reset}\n`
  );

  const results = [];

  for (const check of checks) {
    if (showDetails) {
      console.log(`${colors.dim}━━━ ${check.name} ━━━${colors.reset}\n`);
    } else {
      console.log(`${colors.dim}━━━ ${check.name} ━━━${colors.reset}`);
    }
    const result = await runCheck(check);
    results.push(result);
    if (showDetails || !result.success) {
      console.log('');
    }
  }

  printSummaryTable(results);

  const allPassed = results.every((r) => r.success);
  process.exit(allPassed ? 0 : 1);
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Unexpected error:', err);
    process.exit(1);
  });
}

module.exports = {
  checks,
  runCheck,
};
