/* Take the home page's field pictures (public/images/home-field-*.webp) with
   the replay engine. Run it after changing a camera in src/data/homeField.js,
   or the look of the field, grass or sky.

     1. python server/app.py      2. npm run dev
     3. node scripts/render_home_field.mjs [http://localhost:5173] [path to Chrome]

   Needs a development server, which is where the engine is on window.__replay.
   Drives an installed Chrome over its debugging port; nothing to install. */

import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SHOTS, shotSrc } from '../src/data/homeField.js';

const site = process.argv[2] ?? 'http://localhost:5173';
const chromePath = process.argv[3] ?? {
  win32: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  darwin: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
}[process.platform] ?? 'google-chrome';
// Any game with a replay will do: it is only there to get the engine running.
const page = `${site}/live?game=823661&date=2026-09-01&ab=49`;
const DENSITY = 1.5; // image pixels per CSS pixel
const PORT = 9391;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const profile = mkdtempSync(join(tmpdir(), 'home-field-'));
const chrome = spawn(chromePath, ['--headless=new', `--remote-debugging-port=${PORT}`,
  `--user-data-dir=${profile}`, '--no-first-run', '--mute-audio', 'about:blank'], { stdio: 'ignore' });

async function until(what, fn, tries = 120) {
  for (let i = 0; i < tries; i += 1) {
    const got = await fn().catch(() => null);
    if (got) return got;
    await sleep(250);
  }
  throw new Error(`timed out waiting for ${what}`);
}

try {
  const tab = await until('Chrome', async () =>
    (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find((t) => t.type === 'page'));
  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let id = 0;
  const waiting = new Map();
  ws.onmessage = (e) => { const m = JSON.parse(e.data); waiting.get(m.id)?.(m); waiting.delete(m.id); };
  const send = (method, params = {}) => new Promise((resolve) => {
    id += 1;
    waiting.set(id, resolve);
    ws.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expression) => {
    const { result } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description);
    return result.result.value;
  };

  await send('Page.navigate', { url: page });
  await until('the replay engine', () => evaluate('window.__replay?.status().duration > 0 && !!window.__replay.players()'));
  await sleep(2000); // textures

  await evaluate(`(async () => {
    const { createPark, GENERIC } = await import('/src/replay/field/park.js');
    __replay.pause();
    __replay.setPark(createPark(GENERIC));
    __replay.setTrail(false);
    __replay.setStrikeZone(false);
  })()`);

  mkdirSync('public/images', { recursive: true });
  for (const night of [false, true]) {
    for (const shot of SHOTS) {
      const data = await evaluate(`(async () => {
        const e = __replay, { camera: c, renderer: r } = e;
        e.setNight(${night});
        e.seek(0); // before the pitch is thrown: no ball
        await new Promise((ok) => setTimeout(ok, 500));
        e.players().group.visible = false;
        r.setPixelRatio(${DENSITY});
        r.setSize(${shot.width}, ${shot.height}, false);
        c.aspect = ${shot.width / shot.height};
        c.fov = ${shot.fov};
        c.up.set(0, 1, 0);
        c.position.set(${shot.pos});
        c.lookAt(${shot.at});
        c.updateProjectionMatrix();
        c.updateMatrixWorld();
        r.render(e.scene, c);
        return r.domElement.toDataURL('image/webp', 0.82);
      })()`);
      const file = `public${shotSrc(shot, night)}`;
      const bytes = Buffer.from(data.split(',')[1], 'base64');
      writeFileSync(file, bytes);
      console.log(file, `${Math.round(bytes.length / 1024)} KB`);
    }
  }
  ws.close();
} finally {
  chrome.kill();
  await sleep(500);
  try { rmSync(profile, { recursive: true, force: true }); } catch { /* Chrome still letting go of it */ }
}
process.exit(0);
