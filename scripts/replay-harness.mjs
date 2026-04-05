import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { appendFile, rm } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const repoRoot = resolve(new URL('..', import.meta.url).pathname);
const distDir = join(repoRoot, 'dist');
const artifactRoot = join(repoRoot, 'tmp', 'replay-artifacts');
const runDir = join(artifactRoot, new Date().toISOString().replaceAll(':', '-'));
const chromePath = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const durationMs = Number(process.env.HARNESS_DURATION_MS || 20000);
const attachOnly = /^(1|true|yes)$/i.test(process.env.HARNESS_ATTACH_ONLY || '');
const cdpPort = Number(process.env.CDP_PORT || 9222);
const cdpHost = process.env.CDP_HOST || '127.0.0.1';
const cdpBrowserWsUrl = process.env.CDP_BROWSER_WS_URL || '';
const profileDir = attachOnly ? null : mkdtempSync(join(tmpdir(), 'smart-blocker-replay-'));
const replayUrls = process.argv.slice(2).length
  ? process.argv.slice(2)
  : ['https://www.wikipedia.org/', 'https://www.youtube.com/'];

if (!existsSync(distDir)) {
  console.error(`dist directory not found at ${distDir}. Run npm run build first.`);
  process.exit(1);
}

mkdirSync(runDir, { recursive: true });

const chromeArgs = [
  `--user-data-dir=${profileDir}`,
  '--remote-debugging-port=0',
  '--no-first-run',
  '--no-default-browser-check',
  `--disable-extensions-except=${distDir}`,
  `--load-extension=${distDir}`,
  'about:blank',
];

const runMeta = {
  startedAt: new Date().toISOString(),
  chromePath,
  distDir,
  profileDir,
  durationMs,
  replayUrls,
  transport: 'websocket',
  attachOnly,
  cdpHost,
  cdpPort,
  cdpBrowserWsUrl,
};

writeFileSync(join(runDir, 'run.json'), JSON.stringify(runMeta, null, 2));

console.log(attachOnly ? 'Attaching replay harness to existing Chrome CDP instance' : 'Launching replay harness with Chrome debugger WebSocket');
console.log(JSON.stringify(runMeta, null, 2));

function launchChrome() {
  const chromeProcess = spawn(chromePath, chromeArgs, {
    stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'],
  });

  chromeProcess.stderr.on('data', async (chunk) => {
    await appendJsonl('chrome-stderr.jsonl', {
      ts: new Date().toISOString(),
      message: chunk.toString(),
    });
  });

  chromeProcess.on('error', async (error) => {
    await appendJsonl('harness-errors.jsonl', {
      ts: new Date().toISOString(),
      phase: 'chrome_spawn',
      message: error.message || String(error),
    });
  });

  chromeProcess.on('exit', async (code, signal) => {
    await appendJsonl('harness-events.jsonl', {
      ts: new Date().toISOString(),
      kind: 'chrome_exit',
      code,
      signal,
    });
  });

  return chromeProcess;
}

async function createLaunchedWebSocketConnection(activeProfileDir) {
  const browserWsUrl = await waitForBrowserWsUrl(activeProfileDir);
  const connection = new WebSocketConnection(browserWsUrl);
  await connection.ready;
  await connection.send('Browser.getVersion', {}, null, 3000);
  return connection;
}

async function createWebSocketConnection() {
  const browserWsUrl = cdpBrowserWsUrl || await fetchBrowserWsUrl();
  const connection = new WebSocketConnection(browserWsUrl);
  await connection.ready;
  await connection.send('Browser.getVersion', {}, null, 3000);
  return connection;
}

async function fetchBrowserWsUrl() {
  const response = await fetch(`http://${cdpHost}:${cdpPort}/json/version`);
  if (!response.ok) {
    throw new Error(`Failed to fetch CDP version from http://${cdpHost}:${cdpPort}/json/version: ${response.status}`);
  }
  const json = await response.json();
  if (!json.webSocketDebuggerUrl) {
    throw new Error(`CDP version response from http://${cdpHost}:${cdpPort}/json/version did not include webSocketDebuggerUrl`);
  }
  return json.webSocketDebuggerUrl;
}

class WebSocketConnection {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.sessionListeners = new Map();
    this.ready = new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error(`Timed out connecting to ${wsUrl}`)), 5000);
      this.ws.addEventListener('open', () => {
        clearTimeout(timeout);
        resolve();
      }, { once: true });
      this.ws.addEventListener('error', (event) => {
        clearTimeout(timeout);
        reject(event.error || new Error(`WebSocket connection failed for ${wsUrl}`));
      }, { once: true });
    });
    this.ws.addEventListener('message', (event) => {
      const payload = JSON.parse(String(event.data));
      this.route(payload);
    });
  }

  async send(method, params = {}, sessionId = null, timeoutMs = 5000) {
    const id = this.nextId++;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;

    const promise = new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Timed out waiting for ${method}`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timeout });
    });

    this.ws.send(JSON.stringify(payload));
    return promise;
  }

  addSessionListener(sessionId, listener) {
    this.sessionListeners.set(sessionId, listener);
  }

  removeSessionListener(sessionId) {
    this.sessionListeners.delete(sessionId);
  }

  route(payload) {
    if ('id' in payload) {
      const pending = this.pending.get(payload.id);
      if (!pending) return;
      this.pending.delete(payload.id);
      clearTimeout(pending.timeout);
      if (payload.error) pending.reject(new Error(payload.error.message || 'CDP error'));
      else pending.resolve(payload.result || {});
      return;
    }

    if (payload.sessionId) {
      const listener = this.sessionListeners.get(payload.sessionId);
      if (listener) listener(payload);
    }
  }

  close() {
    for (const [, pending] of this.pending) {
      clearTimeout(pending.timeout);
      pending.reject(new Error('Connection closed'));
    }
    this.pending.clear();
    try {
      this.ws.close();
    } catch {}
  }
}

async function waitForBrowserWsUrl(activeProfileDir) {
  const activePortPath = join(activeProfileDir, 'DevToolsActivePort');

  let browserPort = null;
  let browserWsPath = null;
  await waitUntil(async () => {
    if (!existsSync(activePortPath)) return false;

    const [portLine, wsPathLine] = readFileSync(activePortPath, 'utf8')
      .split('\n')
      .map(line => line.trim())
      .filter(Boolean);

    if (!portLine || !wsPathLine) return false;
    browserPort = portLine;
    browserWsPath = wsPathLine;
    return true;
  }, 10000, `Timed out waiting for DevToolsActivePort in ${activeProfileDir}`);

  if (!browserPort || !browserWsPath) {
    throw new Error(`DevToolsActivePort in ${activeProfileDir} did not include a browser WebSocket path`);
  }

  return `ws://127.0.0.1:${browserPort}${browserWsPath}`;
}

async function waitForServiceWorkerTarget(connection) {
  let found = null;
  await waitUntil(async () => {
    const result = await connection.send('Target.getTargets');
    found = result.targetInfos?.find(target =>
      target.type === 'service_worker' && target.url.startsWith('chrome-extension://'),
    ) || null;
    return !!found;
  }, 15000, 'Timed out waiting for extension service worker target');
  return found;
}

async function waitForTargetById(connection, targetId) {
  let found = null;
  await waitUntil(async () => {
    const result = await connection.send('Target.getTargets');
    found = result.targetInfos?.find(target => target.targetId === targetId) || null;
    return !!found;
  }, 10000, `Timed out waiting for target ${targetId}`);
  return found;
}

async function attachTargetClient(connection, target, label) {
  const { sessionId } = await connection.send('Target.attachToTarget', {
    targetId: target.targetId,
    flatten: true,
  });

  const logFile = `${label}.jsonl`;
  connection.addSessionListener(sessionId, async (payload) => {
    if (payload.method === 'Runtime.consoleAPICalled') {
      await appendJsonl(logFile, {
        ts: new Date().toISOString(),
        source: 'console',
        targetId: target.targetId,
        targetType: target.type,
        targetUrl: target.url,
        level: payload.params.type,
        args: payload.params.args?.map(formatRemoteObject) || [],
      });
    }

    if (payload.method === 'Log.entryAdded') {
      await appendJsonl(logFile, {
        ts: new Date().toISOString(),
        source: 'log',
        targetId: target.targetId,
        targetType: target.type,
        targetUrl: target.url,
        entry: payload.params.entry,
      });
    }

    if (payload.method === 'Page.loadEventFired') {
      await appendJsonl(logFile, {
        ts: new Date().toISOString(),
        source: 'page',
        targetId: target.targetId,
        targetType: target.type,
        targetUrl: target.url,
        event: 'load',
      });
    }
  });

  await connection.send('Runtime.enable', {}, sessionId);
  await connection.send('Log.enable', {}, sessionId);
  if (target.type === 'page') {
    await connection.send('Page.enable', {}, sessionId);
  }

  await appendJsonl('harness-events.jsonl', {
    ts: new Date().toISOString(),
    kind: 'attached',
    label,
    targetId: target.targetId,
    targetType: target.type,
    targetUrl: target.url,
    sessionId,
  });

  return {
    targetType: target.type,
    async captureFinalState() {
      if (target.type !== 'page') return;

      try {
        const evaluation = await connection.send('Runtime.evaluate', {
          expression: `(() => ({
            href: window.location.href,
            title: document.title,
            readyState: document.readyState,
            overlayPresent: !!document.getElementById('__smart_blocker_review_overlay__'),
            blockedHeading: document.querySelector('h2')?.textContent || null,
            bodyTextPreview: (document.body?.innerText || '').slice(0, 500)
          }))()`,
          returnByValue: true,
        }, sessionId);

        const screenshot = await connection.send('Page.captureScreenshot', {
          format: 'png',
          captureBeyondViewport: true,
        }, sessionId);

        const screenshotPath = join(runDir, `${label}.png`);
        writeFileSync(screenshotPath, Buffer.from(screenshot.data, 'base64'));

        await appendJsonl('final-state.jsonl', {
          ts: new Date().toISOString(),
          label,
          targetId: target.targetId,
          targetUrl: target.url,
          screenshotPath,
          evaluation: evaluation.result?.value || null,
        });
      } catch (error) {
        await appendJsonl('harness-errors.jsonl', {
          ts: new Date().toISOString(),
          label,
          targetId: target.targetId,
          phase: 'captureFinalState',
          message: error.message || String(error),
        });
      }
    },
    async close() {
      connection.removeSessionListener(sessionId);
      await connection.send('Target.detachFromTarget', { sessionId }).catch(() => {});
    },
  };
}

function formatRemoteObject(obj) {
  if (!obj) return null;
  if ('value' in obj) return obj.value;
  if (obj.unserializableValue) return obj.unserializableValue;
  return {
    type: obj.type,
    subtype: obj.subtype,
    description: obj.description,
  };
}

async function appendJsonl(fileName, value) {
  await appendFile(join(runDir, fileName), `${JSON.stringify(value)}\n`);
}

function sanitizeTargetLabel(url) {
  try {
    const parsed = new URL(url);
    return `${parsed.hostname}${parsed.pathname.replaceAll('/', '_')}`.replace(/[^a-zA-Z0-9._-]/g, '_');
  } catch {
    return 'target';
  }
}

async function waitUntil(check, timeoutMs, errorMessage) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    const result = await check();
    if (result) return;
    await sleep(250);
  }
  throw new Error(errorMessage);
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

await main();

async function main() {
  let chrome = null;
  let connection = null;
  const clients = [];

  try {
    if (!attachOnly) {
      chrome = launchChrome();
    }

    connection = attachOnly
      ? await createWebSocketConnection()
      : await createLaunchedWebSocketConnection(profileDir);

    const version = await connection.send('Browser.getVersion');
    await appendJsonl('targets.jsonl', { kind: 'version', data: version });

    const serviceWorkerTarget = await waitForServiceWorkerTarget(connection);
    await appendJsonl('targets.jsonl', { kind: 'service_worker_target', data: serviceWorkerTarget });

    if (serviceWorkerTarget) {
      clients.push(await attachTargetClient(connection, serviceWorkerTarget, 'service-worker'));
    }

    for (const url of replayUrls) {
      const created = await connection.send('Target.createTarget', { url });
      const target = await waitForTargetById(connection, created.targetId);
      await appendJsonl('targets.jsonl', { kind: 'created_page_target', data: target });
      clients.push(await attachTargetClient(connection, target, sanitizeTargetLabel(url)));
    }

    await sleep(durationMs);

    for (const client of clients) {
      if (client.targetType === 'page') {
        await client.captureFinalState();
      }
    }
  } catch (error) {
    console.error(`Harness failed: ${error.message}`);
    await appendJsonl('harness-errors.jsonl', {
      ts: new Date().toISOString(),
      phase: 'top_level',
      message: error.message || String(error),
    });
    process.exitCode = 1;
  } finally {
    for (const client of clients) {
      await client.close();
    }

    if (connection) {
      connection.close();
    }

    if (chrome) {
      chrome.kill('SIGTERM');
      await sleep(500);
    }
    await appendJsonl('harness-events.jsonl', {
      ts: new Date().toISOString(),
      kind: 'harness_complete',
      durationMs,
      runDir,
    });
    if (profileDir) {
      await rm(profileDir, { recursive: true, force: true }).catch(() => {});
    }
  }
}
