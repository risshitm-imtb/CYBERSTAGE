// Single-prediction queue (design §12): debounced, at most one request in flight, a newer τ replaces a queued one,
// and a response is delivered only if no newer τ was asked for since (stale responses are dropped).
export function latestOnly(run, deliver, { delay = 250, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  let wanted = 0, inflight = false, queued = null, timer = null;
  async function start(job) {
    inflight = true;
    const out = await run(job.arg);
    inflight = false;
    if (job.seq === wanted) deliver(out, job.arg);
    if (queued) { const q = queued; queued = null; start(q); }
  }
  function submit(arg, now = false) {
    const job = { arg, seq: ++wanted };
    clearTimer(timer);
    const go = () => { if (inflight) queued = job; else start(job); };
    if (now) go(); else timer = setTimer(go, delay);
  }
  return { submit, get inflight() { return inflight; }, cancel() { clearTimer(timer); queued = null; wanted++; } };
}
