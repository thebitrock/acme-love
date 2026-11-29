#!/usr/bin/env node
// Fetch every preset ACME directory and fail if one is not a valid directory.
// Run after `npm run build:prod`. Discontinued presets (kept only for API
// compatibility until 3.0) are skipped.
import { provider } from '../dist/index.js';

const DISCONTINUED = new Set(['buypass']);
const failures = [];

for (const [name, envs] of Object.entries(provider)) {
  if (DISCONTINUED.has(name)) continue;
  for (const [env, { directoryUrl }] of Object.entries(envs)) {
    try {
      const res = await fetch(directoryUrl, { signal: AbortSignal.timeout(15_000) });
      const body = res.ok ? await res.json() : null;
      const ok = res.ok && typeof body?.newNonce === 'string' && typeof body?.newOrder === 'string';
      console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}/${env} ${res.status} ${directoryUrl}`);
      if (!ok) failures.push(`${name}/${env}`);
    } catch (error) {
      console.log(`FAIL ${name}/${env} ${error.message} ${directoryUrl}`);
      failures.push(`${name}/${env}`);
    }
  }
}

if (failures.length > 0) {
  console.error(`Preset directories not reachable: ${failures.join(', ')}`);
  process.exit(1);
}
