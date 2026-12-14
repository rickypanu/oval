// Metro (the bundler) config.
const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

// three.js 0.187's CommonJS entry (three.cjs, used for require('three'), e.g. by @react-three/fiber/native)
// calls process.emitWarning(), which doesn't exist on Android's Hermes engine: the Ground tab failed to load.
// Always use the ES module build instead (also keeps a single copy of three in the app).
const THREE_ESM = path.join(path.dirname(require.resolve('three')), 'three.module.js');

const upstream = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (moduleName === 'three') return { type: 'sourceFile', filePath: THREE_ESM };
  return upstream ? upstream(context, moduleName, platform) : context.resolveRequest(context, moduleName, platform);
};

module.exports = config;
