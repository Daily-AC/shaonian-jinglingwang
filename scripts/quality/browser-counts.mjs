// Only observe the temporary browser that the existing isolated CDP test
// connects to. No changes to the game, player data, test actions or assertions.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const destination = process.env.ISLAND_COVERAGE;
const aggregate = {};
const expression = `JSON.stringify(Object.fromEntries(Object.entries(globalThis.__coverage__ ?? {})
  .map(([name, {hash, s, f, b}]) => [name, {hash, s, f, b}])))`;

function absorb(raw) {
  for (const [path, hits] of Object.entries(JSON.parse(raw))) {
    const prev = aggregate[path];
    if (!prev) {
      aggregate[path] = hits;
      continue;
    }
    if (prev.hash !== hits.hash) throw Error('Page switched builds during coverage: ' + path);
    // A reload resets the browser counters. Retain execution, but do not
    // add cumulative samples from the same page over and over again.
    for (const kind of ['s', 'f']) for (const [id, n] of Object.entries(hits[kind])) {
      prev[kind][id] = Math.max(prev[kind][id], n);
    }
    for (const [id, arms] of Object.entries(hits.b)) arms.forEach((n, index) => {
      prev.b[id][index] = Math.max(prev.b[id][index], n);
    });
  }
}

globalThis.WebSocket = class CoverageSocket extends WebSocket {
  constructor(url, ...args) {
    super(url, ...args);
    if (!/^ws:\/\/127\.0\.0\.1:\d+\/devtools\/page\//.test(String(url))) return;
    const id = 1_900_000_001;
    let busy = false;
    const sample = () => {
      if (busy || this.readyState !== WebSocket.OPEN) return;
      busy = true;
      super.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, returnByValue: true, silent: true } }));
    };
    this.addEventListener('message', ({data}) => {
      if (!data.includes(String(id))) return;
      const reply = JSON.parse(data);
      if (reply.id !== id) return;
      busy = false;
      if (reply.result?.result?.value) absorb(reply.result.result.value);
    });
    this.recordCounters = sample;
    const timer = setInterval(sample, 750);
    timer.unref();
    this.addEventListener('close', () => clearInterval(timer));
  }
  send(data) {
    if (typeof data === 'string' && /Page\.(?:captureScreenshot|reload|navigate)"/.test(data)) this.recordCounters?.();
    super.send(data);
  }
};
process.on('exit', () => {
  if (Object.keys(aggregate).length) {
    writeFileSync(join(destination, 'browser-' + process.pid + '.json'), JSON.stringify(aggregate));
  }
});
