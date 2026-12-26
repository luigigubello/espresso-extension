import assert from 'node:assert/strict';
import { test } from 'node:test';
import { firstLines } from '../src/shared/zip.ts';
import { makeZip } from './make-zip.ts';

const text = Array.from({ length: 50_000 }, (_, i) => `${i + 1},site${i + 1}.invalid\r\n`).join('');

/** Sends `data` in small pieces and counts how many were asked for. */
function download(data: Uint8Array, size: number) {
  const state = { sent: 0, cancelled: false };
  const stream = new ReadableStream<Uint8Array>({
    async pull(out) {
      await new Promise((r) => setImmediate(r)); // as from the network
      if (state.sent >= data.length) return out.close();
      out.enqueue(data.subarray(state.sent, state.sent + size));
      state.sent += size;
    },
    cancel: () => void (state.cancelled = true),
  });
  return { state, stream };
}

test('reads the first lines and stops the download', async () => {
  const zip = makeZip(text);
  for (const size of [7, 1000]) {
    const { state, stream } = download(zip, size);
    assert.deepEqual(await firstLines(stream, 3), ['1,site1.invalid', '2,site2.invalid', '3,site3.invalid']);
    await new Promise((r) => setTimeout(r, 100)); // goes back up the pipe
    assert.ok(state.cancelled);
    assert.ok(state.sent < zip.length);
  }
});

test('refuses a file that is cut, too short or not an archive', async () => {
  const zip = makeZip(text);
  await assert.rejects(firstLines(download(zip.subarray(0, zip.length / 2), 1000).stream, 50_000));
  await assert.rejects(firstLines(download(zip, 1000).stream, 50_001));
  await assert.rejects(firstLines(download(Buffer.from(`<!doctype html>${'x'.repeat(100)}`), 1000).stream, 1), /Not a zip/);
});
