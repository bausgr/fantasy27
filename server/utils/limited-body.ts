import type { IncomingMessage } from 'node:http';

/**
 * Reads a request body of at most `limit` bytes. A longer one is 'too-large': known from the Content-Length before
 * anything is read, or, for a chunked body without one, as soon as the bytes received pass the limit. The rest is then
 * received but thrown away (cutting the connection could lose the answer). 'aborted': the client left before the end.
 */
export function readLimitedBody(req: IncomingMessage, limit: number): Promise<Buffer<ArrayBuffer> | 'too-large' | 'aborted'> {
  if (Number(req.headers['content-length'] ?? 0) > limit) return Promise.resolve('too-large');
  return new Promise((resolve) => {
    let chunks: Buffer[] = [];
    let size = 0;
    const finish = (result: Buffer<ArrayBuffer> | 'too-large' | 'aborted') => {
      req.off('data', onData).off('end', onEnd).off('close', onClose);
      chunks = [];
      resolve(result);
    };
    const onData = (chunk: Buffer) => {
      size += chunk.length;
      if (size <= limit) {
        chunks.push(chunk);
        return;
      }
      finish('too-large');
      req.resume(); // keep receiving without storing
    };
    const onEnd = () => finish(Buffer.concat(chunks));
    const onClose = () => finish('aborted');
    // The error listener stays: a client that leaves later must not raise an unhandled 'error'. 'close' always follows.
    req.on('data', onData).on('end', onEnd).on('close', onClose).on('error', () => undefined);
  });
}
