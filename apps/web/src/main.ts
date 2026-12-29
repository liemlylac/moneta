/// <reference types="vite/client" />
import { createWebScreens } from './web-screens.js';
import { createShell, devScreens } from './routes.js';

const app = document.getElementById('app');
if (app === null) throw new Error('missing #app element');

const nav = document.createElement('nav');
const view = document.createElement('main');
const screens = import.meta.env.DEV
  ? createWebScreens(document, view, true, undefined, () =>
      window.confirm('Confirm removal or revocation?'),
    )
  : undefined;
const shell = createShell(import.meta.env.DEV ? devScreens : {}, (text) => {
  view.textContent = text ?? '';
});

for (const name of shell.routes) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = name;
  button.addEventListener('click', () => {
    if (shell.navigate(name)) screens?.show(name);
  });
  nav.append(button);
}

app.replaceChildren(nav, view);
