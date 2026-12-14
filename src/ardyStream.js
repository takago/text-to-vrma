import { once } from 'node:events';

export function validArdyOptions(body) {
  const { steps, low_latency, stream, seed } = body;
  if ([steps, low_latency, stream, seed].every(v => v === undefined)) return true;
  return body.engine === 'ardy'
    && (steps === undefined || (Number.isInteger(steps) && steps >= 1 && steps <= 10))
    && (seed === undefined || (Number.isInteger(seed) && seed >= 0 && seed <= 0xffffffff))
    && (low_latency === undefined || typeof low_latency === 'boolean')
    && (stream === undefined || typeof stream === 'boolean')
    && !(stream && body.continuous === false);
}

// Do not accumulate the animation here. Await drain before reading the next event.
export function streamWriter(res, corsHeaders, signal) {
  return async event => {
    signal.throwIfAborted();
    if (!res.headersSent) res.writeHead(200, {
      ...corsHeaders, 'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no',
    });
    if (!res.write(JSON.stringify(event) + '\n')) await once(res, 'drain', { signal });
  };
}

export async function readArdyStream(response, emit) {
  const fail = message => { throw Object.assign(new Error(message), { status: 502, code: 'ardy_stream_error' }); };
  let pending = '', frames = 0, total = 0, index = 0;
  for await (const part of response.body.pipeThrough(new TextDecoderStream())) {
    pending += part;
    let end;
    while ((end = pending.indexOf('\n')) >= 0) {
      if (end > 64 * 1024 * 1024) fail('ARDY record too large');
      const line = pending.slice(0, end).trim();
      pending = pending.slice(end + 1);
      if (!line) continue;
      let event;
      try { event = JSON.parse(line); } catch { fail('Invalid ARDY JSON'); }
      if (event?.type === 'error') fail(String(event.error).slice(0, 300));
      if (event?.type === 'meta' && !total && Number.isSafeInteger(event.numFrames)
          && event.numFrames > 0 && Number.isFinite(event.fps) && event.fps > 0) {
        total = event.numFrames;
        await emit(event);
      } else if (event?.type === 'chunk' && total && Array.isArray(event.hips)
          && event.hips.length && frames + event.hips.length <= total && event.tracks) {
        await emit({ ...event, index: index++, startFrame: frames });
        frames += event.hips.length;
      } else if (event?.type === 'final' && total && frames === total && event.spec) {
        return event.spec;
      } else fail('Invalid ARDY event order or frame count');
    }
    if (pending.length > 64 * 1024 * 1024) fail('ARDY record too large');
  }
  fail('ARDY stream ended before final');
}
