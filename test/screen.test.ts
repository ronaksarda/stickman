// A picture of the screen, with Windows and Electron as stand-ins.
import { expect, it, vi } from 'vitest';

const pic = { isEmpty: () => false, getSize: () => ({ width: 10, height: 10 }), toBitmap: () => Buffer.alloc(400), toJPEG: () => Buffer.from('jpeg'), resize: () => pic, toDataURL: () => '' };
const d = { id: 1, size: { width: 10, height: 10 }, scaleFactor: 1, bounds: { x: 0, y: 0, width: 10, height: 10 } };
vi.mock('electron', () => ({
  app: { getPath: () => '.', on: () => undefined },
  screen: { getAllDisplays: () => [d], dipToScreenRect: (_w: unknown, r: object) => r },
  nativeImage: { createFromBitmap: () => pic },
  desktopCapturer: { getSources: async () => (takes(), [{ display_id: '1', thumbnail: pic }]) },
}));
let wins: { hwnd: number; hidden?: string; min?: boolean }[] = [];
let takes = () => undefined as void;
vi.mock('../electron/tools/ui', async (orig) => ({ ...(await orig<object>()), stack: async () => wins, secretBoxes: async () => [] }));
vi.mock('../electron/tools/ring', async (orig) => ({ ...(await orig<object>()), clearRing: () => undefined }));
const { captureScreen } = await import('../electron/tools/screen');
const { rt } = await import('../electron/tools/rt');
rt.hideFromShots = () => undefined;

it('no picture when a private window opened after the check', async () => {
  wins = [{ hwnd: 1, hidden: 'private' }];
  expect((await captureScreen(d as never)).jpeg.toString()).toBe('jpeg');
  takes = () => void (wins = [...wins, { hwnd: 2, hidden: 'bank' }]);
  await expect(captureScreen(d as never)).rejects.toThrow('private');
});

it('a doubt about a window is about the window, not about him', async () => {
  const { onlyLooks } = await import('../electron/policy');
  const { known } = await import('../electron/known');
  for (const t of ['Is this safe?', 'is this a scam?', 'Is that a virus?', 'is this email real?', 'should I call this number?', 'Is this safe to click?', 'hey stick, is it a trick?', 'can I trust this?']) expect([onlyLooks(t), known(t)], t).toEqual([true, null]);
  for (const t of ['is this song real good for a party playlist, play it', 'should I pay my rent early?', 'are you safe?', 'is it Monday?', 'must I buy this for Mom?']) expect(onlyLooks(t), t).toBe(false);
});
