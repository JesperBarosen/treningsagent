/** How long Coach waits for the stored chat before it goes on without it. */
export const LATEST_WAIT_MS = 8000;

/** The answer, or an error when it takes too long: a stalled request must not
 *  lock a button or the composer. */
export function inTime<T>(run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error("The chat took too long."));
    }, LATEST_WAIT_MS);
  });
  return Promise.race([run(controller.signal), late]).finally(() => clearTimeout(timer));
}
