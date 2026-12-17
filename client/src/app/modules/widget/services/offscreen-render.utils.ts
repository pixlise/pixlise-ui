export class RenderCancelledError extends Error {
  constructor() {
    super("Render cancelled");
  }
}

export const sleep = (ms: number): Promise<void> => new Promise<void>(resolve => setTimeout(resolve, ms));

export function throwIfCancelled(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new RenderCancelledError();
  }
}

export async function waitFor<T>(
  getter: () => T | null | undefined,
  timeoutMs: number,
  timeoutMessage: string,
  signal?: AbortSignal,
  pollMs: number = 250
): Promise<T> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    throwIfCancelled(signal);
    const value = getter();
    if (value) {
      return value;
    }
    await sleep(pollMs);
  }
  throw new Error(timeoutMessage);
}

export async function waitForSettled(
  condition: () => boolean,
  settleMs: number,
  timeoutMs: number,
  timeoutMessage: string,
  signal?: AbortSignal,
  pollMs: number = 250
): Promise<void> {
  const start = Date.now();
  let trueSince: number | null = null;

  while (Date.now() - start < timeoutMs) {
    throwIfCancelled(signal);
    if (!condition()) {
      trueSince = null;
    } else {
      trueSince = trueSince ?? Date.now();
      if (Date.now() - trueSince >= settleMs) {
        return;
      }
    }
    await sleep(pollMs);
  }
  throw new Error(timeoutMessage);
}

export async function waitForStableCanvas(
  canvas: HTMLCanvasElement,
  timeoutMs: number,
  signal?: AbortSignal,
  stableChecks: number = 3,
  intervalMs: number = 300
): Promise<void> {
  const sample = document.createElement("canvas");
  sample.width = 64;
  sample.height = 64;
  const ctx = sample.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    return;
  }

  const fingerprint = (): string => {
    ctx.clearRect(0, 0, sample.width, sample.height);
    if (canvas.width > 0 && canvas.height > 0) {
      ctx.drawImage(canvas, 0, 0, sample.width, sample.height);
    }
    const pixels = ctx.getImageData(0, 0, sample.width, sample.height).data;
    let hash = 0;
    for (let i = 0; i < pixels.length; i++) {
      hash = (hash * 31 + pixels[i]) | 0;
    }
    return `${canvas.width}x${canvas.height}:${hash}`;
  };

  try {
    const start = Date.now();
    let last = "";
    let stableCount = 0;
    while (Date.now() - start < timeoutMs && stableCount < stableChecks) {
      throwIfCancelled(signal);
      await sleep(intervalMs);

      const current = fingerprint();
      stableCount = current === last ? stableCount + 1 : 0;
      last = current;
    }
  } finally {
    releaseCanvasMemory(sample);
  }
}

export function canvasToPNGBlob(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise<Blob | null>(resolve => canvas.toBlob(blob => resolve(blob), "image/png"));
}

export function releaseCanvasMemory(canvas: HTMLCanvasElement): void {
  canvas.width = 0;
  canvas.height = 0;
}

export function releaseAllCanvasMemory(root: HTMLElement): void {
  root.querySelectorAll("canvas").forEach(canvas => releaseCanvasMemory(canvas));
}
