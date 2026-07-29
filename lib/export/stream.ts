import "server-only";

// A web `ReadableStream` over an async generator of text. The CSV writer is
// pure string production, so this is all the plumbing it needs to become a
// streaming HTTP response; the XLSX writer produces bytes and brings its own
// (see ./xlsx.ts).

export function textStream(
  chunks: AsyncIterable<string>,
  onError?: (error: unknown) => void,
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const iterator = chunks[Symbol.asyncIterator]();

  return new ReadableStream<Uint8Array>({
    // One chunk per `pull`, so the reader's backpressure reaches the database
    // reads behind the generator instead of being buffered away.
    async pull(controller) {
      try {
        const { value, done } = await iterator.next();
        if (done) {
          controller.close();
          return;
        }
        controller.enqueue(encoder.encode(value));
      } catch (error) {
        onError?.(error);
        controller.error(error);
      }
    },
    async cancel(reason) {
      // The user navigated away or hit stop: stop reading pages.
      await iterator.return?.(reason);
    },
  });
}
