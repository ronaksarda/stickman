// The setup page: shows one step at a time and sends what you filled in to electron/onboarding.ts.

import type { CouchApi } from '../electron/preload';
import { renderPrivacy } from './privacy';

const api = (window as unknown as { couch: CouchApi }).couch;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const check = (id: string) => $<HTMLInputElement>(id);

function show(step: number) {
  for (let i = 0; i <= 2; i++) $(`s${i}`).hidden = i !== step;
  const at = $(`s${step}`);
  (at.querySelector<HTMLElement>('button.primary:not([hidden], :disabled)') ?? at.querySelector('input'))?.focus(); // Enter goes on
}

function folderRow(path: string, checked: boolean) {
  const label = document.createElement('label');
  const box = document.createElement('input');
  box.type = 'checkbox';
  box.checked = checked;
  box.value = path;
  label.append(box, ` ${path}`); // text node: never HTML
  $('folders').append(label);
}

renderPrivacy($('privacy'));

$('check').addEventListener('click', () => api.send({ c: 'obCheck' }));
$('install').addEventListener('click', () => api.send({ c: 'obInstall' }));
$('download').addEventListener('click', () => {
  $<HTMLButtonElement>('download').disabled = true;
  $('bar').hidden = false;
  api.send({ c: 'obDownload' });
});
// A key was pasted, but not saved: on a small screen this button hides "Save keys", and the key was gone.
const pasted = () => [...$('keysForm').querySelectorAll<HTMLInputElement>('input')].some((i) => i.value.trim());
$('next0').addEventListener('click', () => (pasted() ? $<HTMLFormElement>('keysForm').requestSubmit() : api.send({ c: 'obPermissions' })));
$('keysForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const keys: Record<string, string> = {};
  for (const i of $('keysForm').querySelectorAll<HTMLInputElement>('input')) {
    const v = i.value.trim();
    if (!v) continue;
    if (!/^[\w\-.]{8,200}$/.test(v)) return void ($('keysErr').textContent = 'That key looks cut off. Please copy it again, without spaces.');
    keys[i.name] = v;
    i.value = ''; // the page never keeps a key
  }
  $('keysErr').textContent = Object.keys(keys).length ? 'Checking...' : 'Please paste a key first.';
  if (Object.keys(keys).length) api.send({ c: 'obKeys', keys });
});
$('addFolder').addEventListener('click', () => api.send({ c: 'obAddFolder' }));
$('save').addEventListener('click', () =>
  api.send({
    c: 'obSave',
    roots: [...$('folders').querySelectorAll<HTMLInputElement>('input:checked')].map((b) => b.value),
    voice: check('voice').checked,
    simHome: check('simHome').checked,
    lanDiscovery: check('lan').checked,
    sendFileNames: check('sendNames').checked,
    sendFileContents: check('sendContents').checked,
    fullControl: check('fullControl').checked,
  }),
);
const tries = [...document.querySelectorAll<HTMLButtonElement>('.try button:not(#back)')];
for (const b of tries) b.addEventListener('click', () => api.send({ c: 'obAnswer', text: b.textContent }));
$('back').addEventListener('click', () => (show(0), $('keysForm').querySelector('input')!.focus()));
$('close').addEventListener('click', () => window.close());

const BRAIN: Record<string, string> = {
  ok: 'All set. My AI runs on this PC, and your files stay here.',
  'not-installed': 'I need an AI to think with. Quickest: paste one free key below. Or run it on this PC with Ollama (3 GB).',
  'not-running': 'Ollama is installed but not running. Please start it, then press Check again.',
  'model-missing': 'Almost there. Ollama runs, only the AI model is missing. The button below gets it.',
  'no-key': 'I need one free key to think. "get one" below opens the page where you make it.',
};

api.on((ev) => {
  if (ev.t === 'obStep') show(ev.step);
  else if (ev.t === 'obBrain') {
    $('brainText').textContent =
      ev.status === 'ok' && ev.provider === 'gemini' ? 'All set. What you ask goes to the AI service of your key. Files go only if you allow it on the next page.' : BRAIN[ev.status];
    $('install').hidden = ev.status !== 'not-installed';
    const dl = $<HTMLButtonElement>('download');
    dl.hidden = ev.status !== 'model-missing';
    dl.disabled = false;
    dl.textContent = `Download ${ev.tag} (${ev.size})`;
    // The brain is not required to finish setup: buttons like dim and pause still work without it.
    $<HTMLButtonElement>('next0').disabled = false;
    $<HTMLButtonElement>('next0').textContent = ev.status === 'ok' ? 'Next' : 'Skip for now';
    if (ev.status === 'ok' && !$('s0').hidden) $('next0').focus();
    for (const b of tries) b.disabled = ev.status !== 'ok';
    $('noBrain').hidden = $('back').hidden = ev.status === 'ok';
    if ($('s2').hidden) return;
    const first = ev.status === 'ok' ? tries[0] : $('back');
    first.focus();
    const { x, y, width, height } = first.getBoundingClientRect();
    api.send({ c: 'tiles', rects: { first: { x, y, width, height } } }); // he comes over and points at it
  } else if (ev.t === 'obProgress') {
    $<HTMLProgressElement>('bar').value = ev.pct;
    $('brainText').textContent = `Downloading the AI... ${ev.pct}%`;
  } else if (ev.t === 'obSettings') {
    $('folders').replaceChildren();
    for (const r of ev.roots) folderRow(r.path, r.checked);
    check('voice').checked = ev.voice;
    check('simHome').checked = ev.simHome;
    check('lan').checked = ev.lanDiscovery;
    check('fullControl').checked = ev.fullControl;
    $('cloudBox').hidden = !ev.cloud; // the cloud toggles exist only when the cloud brain is chosen
    check('sendNames').checked = ev.sendFileNames;
    check('sendContents').checked = ev.sendFileContents;
  } else if (ev.t === 'obFolder') folderRow(ev.path, true);
  else if (ev.t === 'obKeyWrong') $('keysErr').textContent = `The ${ev.names.map((k) => k.split('_')[0]).join(', ')} key didn't work. Please copy it again, all of it. Nothing was saved.`;
  else if (ev.t === 'obKeys') {
    $('keysErr').textContent = '';
    for (const [k, on] of Object.entries(ev.set)) $(`k-${k}`).textContent = on ? '(saved)' : '';
  }
});
