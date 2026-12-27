import { createContext, useState } from 'react';
import { Button, Text, View } from 'react-native';
import type { DeviceKeyStore } from '@moneta/crypto';
import type { ScreenId } from '@moneta/sync-core';
import { devRoutes } from './routes.js';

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
  return (
    <DevKeyStore.Provider value={createKeyStore}>
      <View>
        {devRoutes().map(([id, label]) => (
          <Button
            key={id}
            title={label}
            onPress={() => {
              setRoute(id);
            }}
          />
        ))}
        <Text>{'moneta-mobile-dev-screen:' + route}</Text>
      </View>
    </DevKeyStore.Provider>
  );
}
