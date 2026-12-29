import { getDefaultConfig, type MetroConfig } from 'expo/metro-config';

const config: MetroConfig = getDefaultConfig(import.meta.dirname);
const RELATIVE_JS_IMPORT = /^\.{1,2}\/.*\.js$/;

const metroConfig: MetroConfig = {
  ...config,
  resolver: {
    ...config.resolver,
    // Workspace packages are TypeScript sources that import each other as `./x.js`.
    resolveRequest: (context, moduleName, platform) => {
      const isWorkspaceSource = !context.originModulePath.includes('/node_modules/');
      const target =
        isWorkspaceSource && RELATIVE_JS_IMPORT.test(moduleName)
          ? moduleName.slice(0, -'.js'.length)
          : moduleName;
      return context.resolveRequest(context, target, platform);
    },
  },
};

export default metroConfig;
