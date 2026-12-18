// Per SDK call. Only actual model progress extends the deadline.
export function streamIdleGuard(parent?: AbortSignal, ms = 55_000) {
  const controller = new AbortController();
  const signal = parent ? AbortSignal.any([parent, controller.signal]) : controller.signal;
  const timer = setTimeout(() => controller.abort(new Error("model_stream_idle")), ms);
  timer.unref();
  let closed = false;
  return {
    signal,
    timedOut: () => controller.signal.aborted,
    progress() { if (!closed && !signal.aborted) timer.refresh(); },
    close() { closed = true; clearTimeout(timer); },
  };
}
