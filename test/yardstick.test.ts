import { expect, it } from 'vitest';
import { SENTENCES, wrongWords } from '../scripts/yardstick-list';

it('twenty sentences, and wrong words are counted fairly', () => {
  expect(SENTENCES).toHaveLength(20);
  expect(wrongWords('Open Discord', 'open discord.')).toEqual({ wrong: 0, words: 2 });
  expect(wrongWords('home by eight', 'Home by 8.')).toEqual({ wrong: 0, words: 3 });
  expect(wrongWords('Text Mom on WhatsApp', 'Text mum WhatsApp now')).toEqual({ wrong: 3, words: 4 });
  expect(wrongWords('Pause', '')).toEqual({ wrong: 1, words: 1 });
});
