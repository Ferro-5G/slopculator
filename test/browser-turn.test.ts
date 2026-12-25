// scripts/lib/turn.mjs: browser suites from different checkouts take turns on one machine.
import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';

const turn = new URL('../scripts/lib/turn.mjs', import.meta.url).href;
const started: ChildProcess[] = [];
afterEach(() => { for (const child of started.splice(0)) child.kill(); });

/** A script that takes a turn, prints "running", and stays until it is killed. `said` waits for it to print something. */
function suite(name: string, port: number, env: Record<string, string> = {}) {
  const code = `const { takeTurn } = await import(${JSON.stringify(turn)}); await takeTurn(${JSON.stringify(name)}, { port: ${port} }); console.log('running'); process.stdin.resume();`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', code], { env: { ...process.env, CI: '', BROWSER_TURN: '', ...env } });
  started.push(child);
  let out = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (text) => { out += text; child.emit('said'); });
  return { child, get out() { return out; }, async said(text: string) { while (!out.includes(text)) await once(child, 'said'); } };
}

/** A port nothing uses, so the test can't meet a suite that is really running. */
async function freePort(): Promise<number> {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as { port: number };
  await once(server.close(), 'close');
  return port;
}

describe('browser suites on one machine', () => {
  it('a second waits for the first, says for whom, and starts when the first dies', async () => {
    const port = await freePort();
    const first = suite('suite one', port);
    await first.said('running');
    const second = suite('suite two', port);
    await second.said('Waiting for suite one in ');
    expect(second.out).not.toContain('running');
    first.child.kill('SIGKILL');
    await second.said('running');
  });

  it('BROWSER_TURN=off does not wait', async () => {
    const port = await freePort();
    await suite('suite one', port).said('running');
    const second = suite('suite two', port, { BROWSER_TURN: 'off' });
    await second.said('running');
    expect(second.out).not.toContain('Waiting');
  });

  it.each([
    ['says something else', '220 mail.example ready\n'],
    ['hangs up without a word', ''],
  ])('runs anyway when a program that %s has the port', async (_, greeting) => {
    const stranger = createServer((socket) => { socket.on('error', () => {}); socket.end(greeting); }).listen(0, '127.0.0.1');
    await once(stranger, 'listening');
    const only = suite('suite one', (stranger.address() as { port: number }).port);
    await only.said('running');
    expect(only.out).toContain("Can't queue");
    stranger.close();
  });
});
