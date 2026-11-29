import { parse } from '@babel/parser';
import { parse as parseToml } from 'smol-toml';
import { parseJsonc } from './cf-worker-parity.mjs';
import { WORKER_CONFIG_PATH } from './worker-config-path.cjs';

export const WORKER_CONFIG_FILE = WORKER_CONFIG_PATH;

const ORIGIN_FLAGS = [
  ['workers_dev', 'workersDev'],
  ['preview_urls', 'previewUrls'],
];

const UNKNOWN = Symbol('computed value');

function staticValue(node) {
  switch (node?.type) {
    case 'StringLiteral':
    case 'BooleanLiteral':
      return node.value;
    case 'TemplateLiteral':
      return node.expressions.length ? UNKNOWN : node.quasis[0].value.cooked;
    case 'ArrayExpression':
      return node.elements.map(staticValue);
    case 'ObjectExpression':
      return Object.fromEntries(
        node.properties.flatMap((property) => {
          if (property.type === 'SpreadElement') {
            const options =
              property.argument.type === 'ConditionalExpression'
                ? [property.argument.consequent, property.argument.alternate]
                : [property.argument];
            return options.flatMap((option) => {
              const value = staticValue(option);
              if (value === UNKNOWN) return [[UNKNOWN, UNKNOWN]];
              return Reflect.ownKeys(value).map((key) => [key, UNKNOWN]);
            });
          }
          return [
            [
              property.computed
                ? staticValue(property.key)
                : (property.key?.name ?? property.key?.value ?? UNKNOWN),
              staticValue(property.value),
            ],
          ];
        })
      );
    default:
      return UNKNOWN;
  }
}

function envServiceBindings(node, isMap = true) {
  switch (node?.type) {
    case 'ObjectExpression':
      return node.properties.flatMap((property) =>
        property.type === 'SpreadElement'
          ? envServiceBindings(property.argument)
          : envServiceBindings(property.value, false)
      );
    case 'ConditionalExpression':
      return [node.consequent, node.alternate].flatMap((branch) =>
        envServiceBindings(branch, isMap)
      );
    case 'LogicalExpression':
      return [
        ...(node.operator === '&&' ? [] : envServiceBindings(node.left, isMap)),
        ...envServiceBindings(node.right, isMap),
      ];
    case 'TSAsExpression':
    case 'TSSatisfiesExpression':
    case 'TSNonNullExpression':
      return envServiceBindings(node.expression, isMap);
    case 'BooleanLiteral':
    case 'NullLiteral':
      return [];
    case 'CallExpression': {
      if (isMap) return [{ service: UNKNOWN }];
      const method = node.callee.property?.name ?? node.callee.property?.value;
      const target = staticValue(node.arguments[0]);
      if (method === 'worker') return [{ service: target?.worker ?? UNKNOWN }];
      if (method === 'service') return [{ service: target }];
      return [];
    }
    default:
      return isMap || node?.type === 'Identifier' ? [{ service: UNKNOWN }] : [];
  }
}

function workerObjects(node, candidates) {
  if (!node || typeof node !== 'object') return;
  if (node.type === 'ObjectExpression') {
    const config = staticValue(node);
    const cfServices = node.properties.flatMap(({ key, value }) =>
      (key?.name ?? key?.value) === 'env' ? envServiceBindings(value) : []
    );
    if (cfServices.length && config.services === undefined) {
      config.services = cfServices;
    } else if (cfServices.length && Array.isArray(config.services)) {
      config.services.push(...cfServices);
    }
    // A spread or computed key can overwrite a literal flag at runtime.
    if (config.services !== undefined && Object.hasOwn(config, UNKNOWN)) {
      for (const [snake] of ORIGIN_FLAGS) config[snake] = UNKNOWN;
    }
    candidates.push(config);
  }
  for (const child of Object.values(node)) {
    if (Array.isArray(child)) {
      for (const entry of child) workerObjects(entry, candidates);
    } else if (child?.type) {
      workerObjects(child, candidates);
    }
  }
}

function configEnvironments(config) {
  return [
    config,
    ...Object.values(config.env ?? {}).flatMap(configEnvironments),
  ];
}

function hasProductionService(services) {
  if (services === undefined) return false;
  if (!Array.isArray(services)) return true;
  return services.some(
    (binding) =>
      typeof binding?.service !== 'string' ||
      binding.service.startsWith('tuturuuu-')
  );
}

export function productionOriginViolations(file, source) {
  const candidates = [];
  if (file.endsWith('.ts')) {
    workerObjects(
      parse(source, { sourceType: 'module', plugins: ['typescript'] }),
      candidates
    );
  } else {
    candidates.push(
      ...configEnvironments(
        file.endsWith('.toml') ? parseToml(source) : parseJsonc(source)
      )
    );
  }

  return candidates.flatMap((config) => {
    if (!hasProductionService(config.services)) return [];
    return ORIGIN_FLAGS.flatMap(([snake, camel]) => {
      const keys = [snake, camel].filter((key) => Object.hasOwn(config, key));
      if (!keys.length) return [`${snake} is unset`];
      return keys
        .filter((key) => config[key] !== false)
        .map((key) => `${snake} is ${String(config[key])}`);
    });
  });
}
