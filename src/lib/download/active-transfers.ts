/** Downloads outside the video list, and the search for a source before one can start. */
let count = 0;
const listeners = new Set<() => void>();

function change(by: number): void {
  count += by;
  listeners.forEach((listener) => listener());
}

/** Counts as a running download until the job ends, so Android keeps Harbor going for it. */
export function trackTransfer<T>(job: Promise<T>): Promise<T> {
  change(1);
  return job.finally(() => change(-1));
}

export const transfersRunning = () => count > 0;

export function subscribeTransfers(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
