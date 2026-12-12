import { existsSync, readFileSync, writeFileSync, renameSync, chmodSync, unlinkSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { randomBytes } from 'node:crypto';
import { isIP } from 'node:net';
const file = '.env';
const [mode, hostArg = '', portArg = '', ardyArg = ''] = process.argv.slice(2);
function port(value) {
  if (!/^\d{1,5}$/.test(value) || Number(value) < 1 || Number(value) > 65535) throw Error('Port must be an integer from 1 to 65535.');
  return String(Number(value));
}
try {
  const exists = existsSync(file);
  let raw = exists ? readFileSync(file, 'utf8') : '';
  const old = parseEnv(raw);
  const host = hostArg || old.HOST || '127.0.0.1';
  if (!(isIP(host) || host === 'localhost')) throw Error('HOST must be an IPv4/IPv6 address or localhost.');
  const apiPort = port(portArg || old.PORT || '8787');
  const url = new URL(ardyArg ? `http://127.0.0.1:${port(ardyArg)}` : old.ARDY_URL || 'http://127.0.0.1:2337');
  if (url.protocol !== 'http:' || !['127.0.0.1','localhost'].includes(url.hostname) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw Error('Combined startup requires a local HTTP ARDY_URL.');
  const ardyPort = port(url.port || '80');
  if (apiPort === ardyPort) throw Error('API and ARDY ports must differ.');
  if (mode === 'ardy-port') { console.log(ardyPort); }
  else if (mode === 'plan' || mode === 'apply') {
    const changes = {};
    if (!exists || hostArg) changes.HOST = host;
    if (!exists || portArg) changes.PORT = apiPort;
    if (!exists || ardyArg) changes.ARDY_URL = `http://127.0.0.1:${ardyPort}`;
    if (!exists) { changes.TEXT_TO_MOTION_API_TOKEN = randomBytes(32).toString('hex'); changes.JEV_ENABLED = 'false'; }
    if (!['127.0.0.1','localhost','::1'].includes(host) && !(old.TEXT_TO_MOTION_API_TOKEN || changes.TEXT_TO_MOTION_API_TOKEN)) throw Error('External binding requires a nonempty TEXT_TO_MOTION_API_TOKEN in .env.');
    if (mode === 'plan') console.log(`${apiPort} ${ardyPort}`);
    else {
      for (const [key, val] of Object.entries(changes)) {
        const re = new RegExp(`^\\s*(?:export[ \\t]+)?${key}[ \\t]*=.*$`, 'gm');
        // Replace only ordinary single-line settings; verify parsed values below.
        raw = raw.replace(re, '');
        raw += `${raw && !raw.endsWith('\n') ? '\n' : ''}${key}=${val}\n`;
      }
      const next = parseEnv(raw);
      for (const [key, val] of Object.entries({...old, ...changes})) if (next[key] !== val) throw Error('Cannot safely edit .env; adjust settings manually.');
      if (Object.keys(changes).length) {
        const tmp = `.env.tmp-${randomBytes(8).toString('hex')}`;
        try { writeFileSync(tmp, raw, { mode: 0o600, flag: 'wx' }); renameSync(tmp, file); } finally { if (existsSync(tmp)) unlinkSync(tmp); }
      }
      chmodSync(file, 0o600);
      console.log('API configuration ready; existing tokens retained.');
    }
  } else throw Error('Invalid configuration mode.');
} catch (e) { console.error('Configuration error:', e.message); process.exitCode = 1; }
