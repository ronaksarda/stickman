import { expect, it } from 'vitest';
import { afterWake } from '../electron/wake';

it('"hey stick" and what follows; everything else is not for him', () => {
  expect(afterWake('Hey stick, open WhatsApp and text Mom.')).toBe('open WhatsApp and text Mom.');
  expect(afterWake('Hey, Stick. What is the weather?')).toBe('What is the weather?');
  expect(afterWake('Hey Stik open Spotify')).toBe('open Spotify'); // how speech services often write it
  expect(afterWake('Hey stick!')).toBe('');
  for (const t of ['So I told him to stick with it', 'the stick is broken', 'Hey mate, open WhatsApp', 'okay so the stick is here', '']) expect(afterWake(t), t).toBeNull();
});
