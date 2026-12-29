import { createContext, lazy, Suspense, useState } from 'react';
import { Button, Text, View } from 'react-native';
import * as Native from 'react-native';

import type { DeviceKeyStore } from '@moneta/crypto';
import type { ScreenId } from '@moneta/sync-core';
import { devRoutes } from './routes.js';

const MobileScreen = lazy(async () => {
  if (__DEV__) return { default: (await import('./mobile-screens.js')).MobileScreen };
  throw new Error('Unavailable');
});
type KeyStoreFactory = () => Promise<DeviceKeyStore>;
export const DevKeyStore = createContext<KeyStoreFactory | null>(null);

export default function App() {
  if (__DEV__) {
    const createKeyStore = async () => {
      const { MemoryKeyStore } = await import('@moneta/crypto');
      return new MemoryKeyStore();
    };
    return <DevShell createKeyStore={createKeyStore} />;
  }
  return null;
}

function DevShell({ createKeyStore }: { createKeyStore: KeyStoreFactory }) {
  const [route, setRoute] = useState<ScreenId>('server');
  const scrollable = 'ScrollView' in Native;
  const routes = [...devRoutes()];
  if (scrollable)
    routes.push(['username', 'username'], ['contacts', 'contacts'], ['members', 'members']);
  const Container = scrollable ? Native.ScrollView : View;
  return (
    <DevKeyStore.Provider value={createKeyStore}>
      <Container>
        <Text>{'moneta-mobile-dev-screen:' + route}</Text>
        {scrollable && (
          <Suspense fallback={null}>
            <MobileScreen screen={route} />
          </Suspense>
        )}
        {routes.map(([id, label]) => (
          <Button
            key={id}
            title={label}
            onPress={() => {
              setRoute(id);
            }}
          />
        ))}
      </Container>
    </DevKeyStore.Provider>
  );
}
