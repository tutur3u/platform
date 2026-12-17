// Read what a workspace type-checks and which declarations are unbuilt.

const fs = require('node:fs');
const path = require('node:path');

function readJson(file, fsImpl = fs) {
  try {
    return JSON.parse(fsImpl.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

// Resolve the tsconfig projects a workspace's `type-check` script checks,
// following `bun run <script>` chains such as Calendar's app/worker split.
function typeCheckProjects(workspace, scripts = {}) {
  const projects = [];
  const visit = (name, depth) => {
    const script = scripts[name];
    if (!script || depth > 4) return;
    for (const segment of script.split(/&&|\|\||;/)) {
      const tokens = segment.trim().split(/\s+/).filter(Boolean);
      if (tokens[0] === 'bun') {
        const target = tokens[1] === 'run' ? tokens[2] : tokens[1];
        if (target && scripts[target]) {
          visit(target, depth + 1);
          continue;
        }
      }
      const checker = tokens.some(
        (token) =>
          /(^|\/)(tsc|tsgo)$/.test(token) || token.endsWith('run-tsc-build.js')
      );
      if (!checker) continue;
      const flag = tokens.findIndex((t) => t === '-p' || t === '--project');
      let project = flag >= 0 ? tokens[flag + 1] : null;
      const build = tokens.indexOf('--build');
      if (!project && build >= 0 && tokens[build + 1]?.match(/^[^-]/)) {
        project = tokens[build + 1];
      }
      project ??= 'tsconfig.json';
      if (!project.endsWith('.json')) {
        project = path.posix.join(project, 'tsconfig.json');
      }
      projects.push(path.posix.join(workspace, project));
    }
  };
  visit('type-check', 0);
  return [...new Set(projects)];
}

// Workspace packages whose published types point into an unbuilt `dist`.
function missingDistPackages(root, fsImpl = fs) {
  const missing = new Map();
  const packagesDir = path.join(root, 'packages');
  if (!fsImpl.existsSync(packagesDir)) return missing;
  for (const name of fsImpl.readdirSync(packagesDir)) {
    const manifest = readJson(
      path.join(packagesDir, name, 'package.json'),
      fsImpl
    );
    if (!manifest?.name) continue;
    const rootExport = manifest.exports?.['.'];
    const types =
      manifest.types ??
      manifest.typings ??
      (typeof rootExport === 'object' ? rootExport?.types : null);
    if (typeof types !== 'string' || !/^\.?\/?dist\//.test(types)) continue;
    if (!fsImpl.existsSync(path.join(packagesDir, name, types))) {
      missing.set(manifest.name, `packages/${name}`);
    }
  }
  return missing;
}

module.exports = { missingDistPackages, typeCheckProjects };
