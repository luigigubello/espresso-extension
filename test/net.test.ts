import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { fetchText, LocalOnlyError } from '../src/background/net.ts';

let settings = {};
Object.assign(globalThis, { chrome: { storage: { local: { get: async () => ({ settings }) } } } });

const server = createServer((req, res) => {
  res.writeHead(200);
  res.write('x'.repeat(100));
  if (req.url !== '/endless') res.end();
});
let base: string;
before(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => {
  server.closeAllConnections();
  server.close();
});

test('the timeout covers the body too', async () => {
  await assert.rejects(fetchText(`${base}/endless`, 200), { name: 'AbortError' });
});

test('only the first bytes of a long body are read', async () => {
  assert.equal(await fetchText(`${base}/`, 5000), 'x'.repeat(100));
  // Enough bytes have arrived, so there is no need to wait for the end.
  assert.equal(await fetchText(`${base}/endless`, 5000, 40), 'x'.repeat(40));
});

test('local only mode refuses every request', async () => {
  settings = { localOnly: true };
  await assert.rejects(fetchText(`${base}/`), LocalOnlyError);
  settings = {};
});
