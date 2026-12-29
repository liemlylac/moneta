import { createLinkOffer, encodeLinkQr, generateRecoveryKey } from '@moneta/crypto';
import { recoveryConfirmationIndexes } from '@moneta/crypto';
import { createFixturePresenter, deviceLabel, historyText, progressText } from '@moneta/sync-core';
import type { ActionName, ScreenId, ScreenModel } from '@moneta/sync-core';
import { z } from 'zod';
import type { ScreenName } from './routes.js';

const groups: Record<ScreenName, readonly ScreenId[]> = {
  server: ['server'],
  account: [
    'signup',
    'login',
    'recoveryDisplay',
    'recoveryConfirm',
    'escrow',
    'restore',
    'linkShow',
    'linkScan',
    'username',
  ],
  wallet: ['wallets', 'transaction', 'invite', 'members'],
  trust: ['contacts', 'sas', 'devices', 'revoke'],
  sync: [],
};

function fixtureData(screen: ScreenId): unknown {
  switch (screen) {
    case 'recoveryDisplay':
      return { words: generateRecoveryKey().split(' ') };
    case 'recoveryConfirm':
      return { positions: recoveryConfirmationIndexes(12).map((index) => index + 1) };
    case 'linkShow':
      return { qr: encodeLinkQr(createLinkOffer('example.org').qr) };
    case 'sas':
      return {
        emoji: ['dog', 'cat', 'moon', 'star', 'tree', 'key', 'gift'],
        digits: ['1234', '4567', '7890'],
      };
    default:
      return undefined;
  }
}

export function createWebScreens(
  dom: Pick<Document, 'createElement'>,
  view: HTMLElement,
  enabled: boolean,
  model: ScreenModel = createFixturePresenter().model,
  confirmAction: (action: ActionName) => boolean = () => false,
) {
  let clear = () => {};
  let generation = 0;
  const node = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '') => {
    const element = dom.createElement(tag);
    element.textContent = text;
    return element;
  };
  const button = (text: string, click: () => void) => {
    const element = node('button', text);
    element.type = 'button';
    element.addEventListener('click', click);
    return element;
  };
  function show(group: ScreenName, screen?: ScreenId, data?: unknown): boolean {
    if (!enabled || !Object.hasOwn(groups, group)) return false;
    const selected = screen ?? groups[group][0];
    if (selected && !groups[group].includes(selected)) return false;
    model.go(
      selected ?? 'server',
      selected ? (data === undefined ? fixtureData(selected) : data) : undefined,
    );
    clear();
    const current = ++generation;
    const label = deviceLabel('software', true, 'web');
    const panel = node('section');
    panel.append(
      node('p', 'Developer simulation — ' + label.level + '. ' + (label.limitation ?? '')),
    );
    for (const name of groups[group]) panel.append(button(name, () => show(group, name)));
    if (!selected) {
      panel.append(node('p', Object.values(progressText(0, 0)).join(' ')));
      view.replaceChildren(panel);
      return true;
    }
    const state = model.view;
    panel.append(node('h2', selected));
    if (state.notice) panel.append(node('p', state.notice));
    if (selected === 'escrow' || selected === 'restore')
      panel.append(node('p', 'Web escrow is simulated. Save the recovery key offline.'));
    if (selected === 'invite') {
      panel.append(node('p', historyText('from-join')), node('p', historyText('all')));
    }
    if (state.data !== undefined) {
      for (const [key, value] of Object.entries(
        z.record(z.string(), z.unknown()).parse(state.data),
      )) {
        panel.append(
          node('h3', key),
          node('pre', typeof value === 'string' ? value : JSON.stringify(value)),
        );
      }
    }
    const form = node('form');
    form.autocomplete = 'off';
    const controls = state.fields.map((field) => {
      const label = node('label', field.name);
      const input = field.choices ? node('select') : node('input');
      if (!field.choices) {
        const text = input as HTMLInputElement;
        text.type = field.kind === 'secret' ? 'password' : 'text';
        text.autocomplete = 'off';
        if (field.kind === 'integer') text.inputMode = 'numeric';
      }
      for (const choice of field.choices ? ['', ...field.choices] : []) {
        const option = node('option', choice);
        option.value = choice;
        input.append(option);
      }
      input.name = field.name;
      input.value = field.kind === 'secret' ? '' : field.value;
      label.append(input);
      form.append(label);
      return { input, field };
    });
    clear = () => {
      for (const { input } of controls) input.value = '';
      panel.replaceChildren();
    };
    const status = node('p');
    const actions = state.actions.map((action) => {
      const submit = node('button', action);
      submit.type = 'submit';
      submit.value = action;
      form.append(submit);
      return submit;
    });
    const cancel = button('Cancel', () => {
      if (generation === current) model.cancel();
    });
    form.append(cancel, status);
    const submit = async (event: SubmitEvent) => {
      event.preventDefault();
      const action = state.actions.find(
        (name) => name === (event.submitter as HTMLButtonElement | null)?.value,
      );
      if (generation !== current || !action || model.view.status === 'busy') return;
      if ((action === 'removeMember' || action === 'revokeDevice') && !confirmAction(action)) {
        status.textContent = 'Confirmation declined';
        return;
      }
      for (const { field, input } of controls) model.set(field.name, input.value);
      for (const input of [...controls.map(({ input }) => input), ...actions])
        input.disabled = true;
      status.textContent = 'Working';
      const result = await model.submit(action);
      if (generation !== current) return;
      for (const { field, input } of controls) {
        input.disabled = false;
        if (field.kind === 'secret' && result.status !== 'invalid') input.value = '';
      }
      for (const input of actions) input.disabled = false;
      status.textContent =
        result.status === 'invalid' ? 'Invalid: ' + result.fields.join(', ') : result.status;
    };
    form.addEventListener('submit', (event) => {
      void submit(event);
    });
    panel.append(form);
    view.replaceChildren(panel);
    return true;
  }
  return { show };
}
