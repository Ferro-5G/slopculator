import { connect, createServer } from 'node:net';

const PORT = 47619;
const HELLO = 'slopculator browser turn: ';

/**
 * One browser suite at a time on this machine, whichever checkout or agent started it: two at once starve each other of
 * frames, and checks then time out and get run again. The holder listens on a loopback port; the others connect and wait
 * for the connection to close, which the system does even when the holder crashes, so there is no stale lock to clear.
 *
 * Shard 2 of a suite (E2E_SHARD=2/2) has a port of its own, so shards still run side by side.
 * CI has the machine to itself, and BROWSER_TURN=off skips the wait.
 */
export async function takeTurn(name, { shard = 1, port = PORT + shard - 1 } = {}) {
  if (process.env.CI || process.env.BROWSER_TURN === 'off') return;
  const hello = `${HELLO}${name} in ${process.cwd()} (pid ${process.pid})\n`;
  let told;
  let hangUps = 0;
  for (;;) {
    const refused = await claim(port, hello);
    if (!refused) return;
    const gone = refused === 'EADDRINUSE' && await holderGone(port, (holder) => {
      hangUps = 0;
      if (holder !== told) console.error(`Waiting for ${holder} to finish. BROWSER_TURN=off runs now instead.`);
      told = holder;
    });
    // One hang-up without a greeting is a holder leaving as we arrive. Several in a row are a program that isn't ours.
    if (!gone || ++hangUps > 5) {
      console.error(`Can't queue on port ${port} (${refused}), so running without a turn.`);
      return;
    }
  }
}

/** Resolves to undefined once this process holds the port, or to the reason it can't. */
function claim(port, hello) {
  return new Promise((done) => {
    const server = createServer((socket) => {
      socket.on('error', () => {});
      socket.unref();
      socket.write(hello);
    });
    server.once('error', (e) => done(e.code));
    // Unreferenced, so holding a turn never keeps a finished script alive.
    server.listen({ port, host: '127.0.0.1', exclusive: true }, () => { server.unref(); done(); });
  });
}

/** Resolves to true when the holder's process ends, or to false if whatever has the port isn't one of ours. */
function holderGone(port, onHolder) {
  return new Promise((done) => {
    let text = '';
    let ours = false;
    const socket = connect({ port, host: '127.0.0.1' });
    // A program that isn't ours may never speak, and nothing else would end the wait. A holder greets at once, or as soon
    // as a blocking step such as a proof's transcode is over.
    socket.setTimeout(30_000, () => { if (!ours) { done(false); socket.destroy(); } });
    socket.on('data', (chunk) => {
      text += chunk;
      if (ours || !text.includes('\n')) return;
      if (!text.startsWith(HELLO)) { done(false); socket.destroy(); return; }
      ours = true;
      onHolder(text.slice(HELLO.length, text.indexOf('\n')));
    });
    socket.on('error', () => {});
    // Closed before a greeting means the holder left as we arrived: try for the port again.
    socket.on('close', () => done(true));
  });
}
