try {
  const ardy = await fetch('http://127.0.0.1:2337/health', { signal: AbortSignal.timeout(4000) });
  const info = await ardy.json();
  if (!ardy.ok || info.status !== 'ok' || info.poseConstraintsSupported !== true || info.translator !== 'ready') throw Error('ARDY or translator not ready');
  const api = await fetch('http://127.0.0.1:8787/health', { headers: process.env.MOTION_INTERNAL === '1' ? {} : { Authorization: `Bearer ${process.env.TEXT_TO_MOTION_API_TOKEN}` }, signal: AbortSignal.timeout(4000) });
  if (!api.ok || (await api.json()).status !== 'ok') throw Error('API not ready');
} catch (error) { console.error(error.message); process.exitCode = 1; }
