import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { forgetLearned, goalKey, initLearn, learnedSummary, learnFrom, mayRetry, recall, recordRun } from '../electron/learn';

const dir = mkdtempSync(join(tmpdir(), 'stick-learn-'));
const file = join(dir, 'learned.json');
afterAll(() => rmSync(dir, { recursive: true, force: true }));
beforeEach(() => {
  forgetLearned();
  initLearn(dir);
});

describe('recipes', () => {
  it('remembers what worked and offers it for a similar request, also after a restart', () => {
    recordRun('message Mom on WhatsApp saying I am late', ['open WhatsApp', 'click "Mom"'], true);
    initLearn(dir);
    expect(recall('message Dad on WhatsApp: dinner?').recipe).toEqual(['open WhatsApp', 'click "Mom"']);
    expect(recall('what is the weather').recipe).toEqual([]);
  });

  it('never stores the message itself', () => {
    recordRun('text Mom on WhatsApp saying the code is 4411', ['open WhatsApp'], true);
    recordRun('tell the group: party at mine', [], false, 'no group');
    expect(readFileSync(file, 'utf8')).not.toMatch(/4411|party/);
    expect(goalKey('write a note in OneNote')).toBe('write a note in onenote');
  });

  it('drops a recipe that fails as often as it works, and takes the new way', () => {
    recordRun('mute the zoom call', ['click "Mute"'], true);
    recordRun('mute the zoom call', [], false, 'button moved');
    expect(recall('mute the zoom call')).toMatchObject({ recipe: [], failures: ['button moved'] });
    recordRun('mute the zoom call', ['press Alt+A'], true);
    expect(recall('mute the zoom call')).toMatchObject({ recipe: ['press Alt+A'], failures: [] });
  });
});

describe('corrections', () => {
  it('keeps general rules for every request', () => {
    expect(learnFrom('From now on, open links in Edge', null)).toEqual({ done: true });
    expect(learnFrom('always use my work account', null)).toEqual({ done: true });
    expect(recall('anything at all').lessons).toEqual(['From now on, open links in Edge', 'always use my work account']);
  });

  it('ties a correction to the last request, and still lets it run as a request', () => {
    expect(learnFrom('no, I meant Ana Lee', 'message Mom on WhatsApp')).toEqual({ done: false });
    expect(recall('message Mom on WhatsApp').lessons[0]).toContain('I meant Ana Lee');
    expect(recall('dim the screen').lessons).toEqual([]);
    expect(learnFrom("that's wrong", 'message Mom on WhatsApp')).toEqual({ done: true });
  });

  it('leaves ordinary talk alone', () => {
    for (const t of ['never mind', 'no problem', 'no thanks', 'no worries', 'open notepad', 'play never gonna give you up', 'note that down']) expect(learnFrom(t, 'open notepad'), t).toBeNull();
    expect(learnFrom('no, the other one', null)).toBeNull();
  });
});

it('survives a damaged file, shows what it knows, and forgets on request', () => {
  writeFileSync(file, '{"recipes": 5');
  initLearn(dir);
  expect(learnedSummary()).toContain('Nothing yet');
  recordRun('open my inbox', ['open Gmail'], true);
  expect(learnedSummary()).toContain('open my inbox: open Gmail');
  forgetLearned();
  expect(existsSync(file)).toBe(false);
  expect(recall('open my inbox').recipe).toEqual([]);
});

it('the text of a message never lands in the file', () => {
  for (const [said, kept] of [
    ["Text Mom on WhatsApp that I'll be late", 'text mom on whatsapp'],
    ['hey couch, text Mom the door code is 4417', 'text mom'],
    ['Mail Priya that the slides are late', 'mail priya'],
    ['send a message to Roy I quit', 'send a message to roy'],
    ['open calculator and work out 12 times 34', 'open calculator and work out 12 times 34'],
  ])
    expect(goalKey(said)).toBe(kept);
});

it('a command that worked is kept whole, but not when a message can be in it', () => {
  forgetLearned();
  const cmd = `run ${'Add-Type System.Drawing; '.repeat(20)}`;
  recordRun('make a QR code picture', [cmd], true);
  expect(recall('make a QR code picture for my site').recipe).toEqual([cmd]);
  expect(learnedSummary().length).toBeLessThan(cmd.length);
  recordRun('text Mom that the exam went badly', [`run ./send.ps1 ${'x'.repeat(40)} the exam went badly`], true);
  expect(JSON.stringify(recall('text Mom'))).not.toContain('exam');
});

it('tries again only when nothing was pressed or sent', () => {
  expect(mayRetry('make a chart', ['run New-Item a.txt'], 'No library.')).toBe(true);
  expect(mayRetry('make a chart', ['open Excel', 'click "Insert"'], 'Lost.')).toBe(false);
  expect(mayRetry('clean up', ["run Recycle 'a'"], 'Lost.')).toBe(false);
  expect(mayRetry('note milk', ['run Add-Content list.txt milk'], 'Lost.')).toBe(false); // it would stand there twice
  expect(mayRetry('text Mom hi', [], 'Not found.')).toBe(false);
  expect(mayRetry('call Ana', [], 'Did you mean Ana Lee?')).toBe(false);
});

it('does not learn from "save that" or from wandering around', () => {
  forgetLearned();
  recordRun('save that in a file', ['run Set-Content a.txt old'], true);
  recordRun('find the coldest city', Array(12).fill('click "Next"'), true);
  expect(recall('save that in a file').recipe).toEqual([]);
  expect(recall('find the coldest city').recipe).toEqual([]);
});

it('knows the same wish in other words, and is not fooled by "on my desktop"', () => {
  forgetLearned();
  recordRun('make a chart of the revenue in sales.csv', ['run chart'], true);
  recordRun('make a happy melody file on my desktop', ['run beep'], true);
  expect(recall('draw a graph of the expenses').recipe).toEqual(['run chart']);
  expect(recall('create a sad tune').recipe).toEqual(['run beep']);
  expect(recall('make a PDF file on my desktop').recipe).toEqual([]);
});
