// Videos from the results page of YouTube, and questions about today that the AI must not answer from memory.
import { expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => '.', on: () => undefined }, screen: {}, shell: {}, clipboard: {}, BrowserWindow: class {} }));

it('reads the videos of a results page, and nothing from another page', async () => {
  const { videosIn } = await import('../electron/tools/media');
  const video = (id: string, title: string) => `{"videoRenderer":{"videoId":"${id}","title":{"runs":[{"text":"${title}"}]},"longBylineText":{"runs":[{"text":"Lofi Girl"}]},"lengthText":{"accessibility":{},"simpleText":"1:02:03"}}}`;
  const all = videosIn(`<script>var ytInitialData = [${video('jfKfPfyJRdk', 'lofi \\"beats\\" \\u0026 rain')},${video('short', 'no real id')},${video('abcdefghijk', 'second')}]</script>`);
  expect(all.map((v) => v.title)).toEqual(['lofi "beats" & rain', 'second']);
  expect(all[0]).toMatchObject({ videoId: 'jfKfPfyJRdk', channel: 'Lofi Girl', length: '1:02:03', link: 'https://www.youtube.com/watch?v=jfKfPfyJRdk' });
  expect(videosIn('<html>Before you continue to YouTube</html>')).toEqual([]);
});

it('what is new today is looked up, not remembered', async () => {
  const { FRESH } = await import('../electron/policy');
  for (const t of ['What is the newest stable version of Node.js?', 'who won the match', 'price of gold in India', 'who is the current president of France']) expect(FRESH.test(t), t).toBe(true);
  for (const t of ['Who wrote Harry Potter?', 'How do plants grow?', 'What is the capital of France?']) expect(FRESH.test(t), t).toBe(false);
});
