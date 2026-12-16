// SPDX-License-Identifier: GPL-2.0-only
import { mount } from 'svelte';
import App from './ui/App.svelte';
import { registerServiceWorker } from './pwa/register';
import { listenForLaunches } from './ui/library/launch';
import './ui/app.css';

const target = document.getElementById('app');
if (!target) throw new Error('#app element missing');

mount(App, { target });
// A file opened with the installed app goes to the library's import.
listenForLaunches(() => {
  if (location.hash && location.hash !== '#/' && location.hash !== '#/library')
    location.hash = '#/';
});

if (import.meta.env.PROD) {
  // Offline support is an enhancement: the app works without it (e.g. private windows, tests).
  registerServiceWorker().catch((error: unknown) => {
    console.warn('Service worker not registered:', error);
  });
}
