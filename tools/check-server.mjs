import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
const args = process.argv.slice(2);
if (args.includes('--help') || args.includes('-h')) {
  console.log('Usage: bash check.sh [--generate]  # optional generation writes test.vrma');
  process.exit(0);
}
if (args.some(arg => arg !== '--generate')) {
  console.error('Unknown argument; use --help.'); process.exit(2);
}
const envFile = fileURLToPath(new URL('../.env', import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);
const token = process.env.TEXT_TO_MOTION_API_TOKEN || '';
const headers = token ? { Authorization: `Bearer ${token}` } : {};
let host = process.env.HOST || '127.0.0.1';
if (host === '0.0.0.0') host = '127.0.0.1';
if (host === '::') host = '::1';
if (host.includes(':') && !host.startsWith('[')) host = `[${host}]`;
const port = process.env.PORT || '8787';
const base = `http://${host}:${port}`;
const ardyUrl = (process.env.ARDY_URL || 'http://127.0.0.1:2337').replace(/\/+$/, '');
async function getHealth(url, extraHeaders = {}) {
  const res = await fetch(url, { headers: extraHeaders, signal: AbortSignal.timeout(5000), redirect: 'error' });
  if (!res.ok) throw new Error(`Health check returned HTTP ${res.status}`);
  return res.json();
}
try {
  const ardy = await getHealth(`${ardyUrl}/health`);
  console.log(`ARDY: ${ardy.status}; device: ${ardy.device || '-'}; translator: ${ardy.translator || '-'}`);
  if (ardy.status !== 'ok') throw new Error('ARDY is loading or failed; see service logs and rerun the check.');
  if (ardy.poseConstraintsSupported !== true) throw new Error('ARDY does not report pose-constraint support.');
  const api = await getHealth(`${base}/health`, headers);
  if (api.status !== 'ok') throw new Error('API health check did not report ok.');
  console.log('Text-to-VRMA API: OK; pose constraints: supported.');
  if (args.includes('--generate')) {
    if (existsSync('test.vrma')) throw new Error('test.vrma already exists; move it before generating a new test.');
    const res = await fetch(`${base}/v1/motions`, {
      method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
      redirect: 'error', signal: AbortSignal.timeout(600000),
      body: JSON.stringify({ prompt: 'Cross both arms in front of the chest while smiling.', engine: 'ardy', planner: 'none', format: 'vrma', duration: 3, use_jev: false }),
    });
    if (!res.ok) throw new Error(`Generation failed: HTTP ${res.status}`);
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length < 20 || bytes.toString('ascii', 0, 4) !== 'glTF' || bytes.readUInt32LE(4) !== 2 || bytes.readUInt32LE(8) !== bytes.length) throw new Error('API did not return a valid GLB header.');
    await writeFile('test.vrma', bytes, { flag: 'wx' });
    console.log('Saved test.vrma');
  }
} catch (err) {
  console.error(`Check failed: ${err.message}`);
  console.error('Service logs: journalctl --user -u text-to-vrma -n 100 --no-pager');
  process.exitCode = 1;
}
