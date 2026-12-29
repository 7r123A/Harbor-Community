/** Downloads outside the video list, and the search for a source before one can start. */
let count = 0;
const stops = new Set<() => void>();
const listeners = new Set<() => void>();

function change(by: number): void {
  count += by;
  listeners.forEach((listener) => listener());
}

/** Counts as a running download until the job ends, so Android keeps Harbor going for it. */
export function trackTransfer<T>(job: Promise<T>, stop?: () => void): Promise<T> {
  if (stop) stops.add(stop);
  change(1);
  return job.finally(() => {
    if (stop) stops.delete(stop);
    change(-1);
  });
}

export const stoppableTransfers = () => stops.size > 0;

export const stopTransfers = () => [...stops].forEach((stop) => stop());

export const transfersRunning = () => count > 0;

/** Android keeps the phone awake for 15 minutes at a time, so this must come more often. */
const BEAT_MS = 5 * 60_000;
let beats = 0;
let beatAt = 0;

/** Called for everything that shows a download still moves. One that hangs lets the phone sleep. */
export function bytesCame(): void {
  const now = Date.now();
  if (now - beatAt < BEAT_MS) return;
  beatAt = now;
  beats += 1;
  listeners.forEach((listener) => listener());
}

export const transferBeats = () => beats;

export function subscribeTransfers(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
