// The PowerShell helper that knows the windows: when it cannot start or dies, only that request fails.
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { expect, it, vi } from 'vitest';

const starts: string[] = [];
vi.mock('electron', () => ({ app: { on: () => undefined } }));
vi.mock('node:child_process', async (orig) => ({
  ...(await orig<typeof import('node:child_process')>()),
  spawn: () => {
    const p = Object.assign(new EventEmitter(), { stdin: Object.assign(new EventEmitter(), { write: () => true }), stdout: new PassThrough(), exitCode: null, killed: false, kill: () => true });
    const how = ['error', 'exit'][starts.length % 2];
    starts.push(how);
    setTimeout(() => p.emit(how, new Error('spawn EPERM')), 5);
    return p;
  },
}));

it('fails the request at once and starts a new helper for the next one', async () => {
  const { runPs } = await import('../electron/tools/ui');
  await expect(runPs('1')).rejects.toThrow('ps-worker-exited');
  await expect(runPs('2')).rejects.toThrow('ps-worker-exited');
  expect(starts).toEqual(['error', 'exit']);
});
