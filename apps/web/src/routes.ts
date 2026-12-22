export const screenNames = ['server', 'account', 'wallet', 'trust', 'sync'] as const;

export type ScreenName = (typeof screenNames)[number];
export type ScreenFactory<View> = () => View;
export type ScreenRegistry<View> = Readonly<Partial<Record<ScreenName, ScreenFactory<View>>>>;

export interface Shell {
  readonly routes: readonly ScreenName[];
  readonly current: ScreenName | null;
  navigate(name: string): boolean;
}

// Placeholders only; the production build must not contain them.
export const devScreens: ScreenRegistry<string> = {
  server: () => 'moneta-dev-screen:server',
  account: () => 'moneta-dev-screen:account',
  wallet: () => 'moneta-dev-screen:wallet',
  trust: () => 'moneta-dev-screen:trust',
  sync: () => 'moneta-dev-screen:sync-progress',
};

export function createShell<View>(
  registry: ScreenRegistry<View>,
  show: (view: View | null) => void,
): Shell {
  const routes = screenNames.filter((name) => registry[name] !== undefined);
  let current: ScreenName | null = null;
  return {
    routes,
    get current() {
      return current;
    },
    navigate(name) {
      const route = routes.find((candidate) => candidate === name);
      const factory = route === undefined ? undefined : registry[route];
      if (route === undefined || factory === undefined) {
        current = null;
        show(null);
        return false;
      }
      show(factory());
      current = route;
      return true;
    },
  };
}
