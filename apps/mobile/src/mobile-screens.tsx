import { useEffect, useState } from 'react';
import { Button, Text, TextInput, View } from 'react-native';
import {
  createLinkOffer,
  decodeLinkQr,
  encodeLinkQr,
  generateRecoveryKey,
  recoveryConfirmationIndexes,
} from '@moneta/crypto';
import { createFixturePresenter, historyText, ScreenModel } from '@moneta/sync-core';
import type { ActionName, ActionPort, ScreenId } from '@moneta/sync-core';
import { z } from 'zod';
interface Props {
  screen: ScreenId;
  port?: ActionPort;
  data?: unknown;
}
function fixture(screen: ScreenId) {
  switch (screen) {
    case 'linkShow':
      return { qr: encodeLinkQr(createLinkOffer('example.org').qr) };
    case 'recoveryDisplay':
      return { words: generateRecoveryKey().split(' ') };
    case 'recoveryConfirm':
      return { positions: recoveryConfirmationIndexes(12).map((i) => i + 1) };
    case 'sas':
      return {
        emoji: ['🐶', '🐱', '🌙', '⭐', '🌲', '🔑', '🎁'],
        digits: ['1234', '4567', '7890'],
      };
    case 'devices': {
      const deviceId = '01900000-0000-7000-8000-000000000001';
      return { devices: [{ deviceId, securityLevel: 'software' }] };
    }
    default:
      return undefined;
  }
}
export function MobileScreen(props: Props) {
  return __DEV__ ? <Panel key={props.screen} {...props} /> : null;
}
function Panel({ screen, port, data }: Props) {
  const [model] = useState(() => {
    try {
      const presenter = port ? new ScreenModel(port) : createFixturePresenter().model;
      return presenter.go(screen, port ? data : fixture(screen));
    } catch {
      return null;
    }
  });
  useEffect(() => () => model?.cancel(), [model]);
  const [confirm, setConfirm] = useState<ActionName>();
  const [message, setMessage] = useState('');
  const [revision, reset] = useState(0);
  if (!model) return <Text>Screen unavailable</Text>;
  const view = model.view;
  const busy = view.status === 'busy';
  const locked = busy || !!confirm;
  const ask = (name: ActionName) => () => {
    setConfirm(name);
  };
  const approve = (name: ActionName) => () => {
    void submit(name);
  };
  const clear = () => {
    model.go(screen, view.data);
    reset((n) => n + 1);
    setConfirm(undefined);
  };
  const submit = async (action: ActionName) => {
    if (model.view.status === 'busy') return;
    setConfirm(undefined);
    setMessage('Working');
    const result = await model.submit(action);
    if (result.status === 'invalid') setMessage('Invalid: ' + result.fields.join(', '));
    else {
      clear();
      setMessage(result.status);
    }
  };
  return (
    <View>
      <Text>{port ? 'Developer mode' : 'Developer simulation'}</Text>
      <Text>{view.notice}</Text>
      {screen === 'invite' && (
        <Text>
          {historyText('from-join')} {historyText('all')}
        </Text>
      )}
      {Object.entries(z.record(z.string(), z.unknown()).parse(view.data ?? {})).map(
        ([name, value]) => (
          <View key={name}>
            <Text>{name}</Text>
            <Text>{typeof value === 'string' ? value : JSON.stringify(value)}</Text>
          </View>
        ),
      )}
      {view.fields.map(({ name, kind, choices, value }) => (
        <View key={String(revision) + name}>
          <Text>{name}</Text>
          {choices ? (
            choices.map((option) => (
              <Button
                key={option}
                title={option}
                disabled={locked || option === value}
                onPress={() => {
                  model.set(name, option);
                  setMessage(option);
                }}
              />
            ))
          ) : (
            <TextInput
              accessibilityLabel={name}
              secureTextEntry={kind === 'secret'}
              editable={!locked}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="off"
              onChangeText={(input) => {
                if (name === 'qr') {
                  try {
                    decodeLinkQr(z.string().max(2048).parse(input));
                  } catch {
                    model.set(name, '');
                    setMessage('Invalid: qr');
                    return;
                  }
                }
                model.set(name, input);
                setMessage('');
              }}
            />
          )}
        </View>
      ))}
      {view.actions.map((name) => (
        <Button key={name} title={name} disabled={locked} onPress={ask(name)} />
      ))}
      {confirm && <Button title={'Confirm ' + confirm} onPress={approve(confirm)} />}
      <Button
        title="Cancel"
        onPress={() => {
          if (model.view.status === 'busy') model.cancel();
          else {
            clear();
            setMessage('cancelled');
          }
        }}
      />
      <Text>{message}</Text>
    </View>
  );
}
