// Reads the beginning of a zip archive with one text file, while it downloads.

const HEADER = 30;

/**
 * The first `count` lines of the first file. The rest is neither unpacked nor
 * downloaded. Throws if there are fewer.
 */
export async function firstLines(zip: ReadableStream<Uint8Array>, count: number): Promise<string[]> {
  const reader = zip
    .pipeThrough(withoutHeader())
    .pipeThrough(new DecompressionStream('deflate-raw') as ReadableWritablePair<Uint8Array, Uint8Array>)
    .getReader();
  const decoder = new TextDecoder();
  const lines: string[] = [];
  let rest = '';
  while (lines.length < count) {
    const { done, value } = await reader.read();
    if (done) throw new Error('The file is too short');
    const parts = (rest + decoder.decode(value, { stream: true })).split(/\r?\n/);
    rest = parts.pop()!;
    for (const line of parts) lines.push(line);
  }
  await reader.cancel();
  return lines.slice(0, count);
}

/** Leaves the compressed data: what follows it is never reached. */
function withoutHeader(): TransformStream<Uint8Array, Uint8Array> {
  let head: Uint8Array | null = new Uint8Array();
  return new TransformStream({
    transform(chunk, out) {
      if (!head) return out.enqueue(chunk);
      const all: Uint8Array = new Uint8Array(head.length + chunk.length);
      all.set(head);
      all.set(chunk, head.length);
      head = all;
      if (all.length < HEADER) return;
      const view = new DataView(all.buffer);
      if (view.getUint32(0, true) !== 0x04034b50 || view.getUint16(8, true) !== 8) throw new Error('Not a zip archive');
      const start = HEADER + view.getUint16(26, true) + view.getUint16(28, true);
      if (all.length <= start) return;
      head = null;
      out.enqueue(all.subarray(start));
    },
  });
}
