/**
 * Give queued messages a turn between two model passes.
 *
 * A model pass and the promise chain around it never return to the event loop, so without this a cancel, or the
 * short check of a file name, waits until a long text has been read to the end. A hidden page (the offscreen
 * document) throttles timers to once a second, so a message port is used where there is one.
 */
export function yieldToEventLoop(): Promise<void> {
  if (typeof MessageChannel !== 'function') return new Promise((resolve) => setTimeout(resolve, 0));
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      resolve();
    };
    channel.port2.postMessage(null);
  });
}
