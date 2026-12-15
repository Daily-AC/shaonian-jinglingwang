// One local heavy task across worktrees. The kernel releases the loopback
// reservation even on a crash. No requests or data are accepted on the port.
import { spawn, execFileSync } from 'node:child_process';
import { createServer } from 'node:net';
import { cpus, loadavg, setPriority, constants } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { once } from 'node:events';

const [kind, command, ...args] = process.argv.slice(2);
if (!['mutation', 'coverage', 'preflight', 'check'].includes(kind) || !command) {
  throw new Error('Expected task kind and command');
}
const lock = createServer(socket => socket.destroy());
try {
  await once(lock.listen({ host: '127.0.0.1', port: 45419, exclusive: true }), 'listening');
} catch (error) {
  console.error('LOCAL_BUSY: cannot reserve the shared test slot. No job started.', error.code);
  process.exit(75);
}
const sample = () => cpus().reduce(([idle, total], { times }) =>
  [idle + times.idle, total + Object.values(times).reduce((a, b) => a + b, 0)], [0, 0]);
const cores = cpus().length;
let previous = sample();
function pressure() {
  const [idle, total] = sample();
  const free = (idle - previous[0]) / (total - previous[1]);
  previous = [idle, total];
  const load = loadavg()[0];
  const memory = process.platform === 'darwin'
    ? Number(execFileSync('/usr/sbin/sysctl', ['-n', 'kern.memorystatus_vm_pressure_level'],
      { timeout: 2000, encoding: 'utf8' }).trim()) : 1;
  return { memory, busy: !(free >= 0.15 && load < cores), idle: Math.round(free * 100), load };
}
await delay(1000);
const initial = pressure();
console.log('LOCAL_BUDGET', kind, initial);
if (initial.busy || initial.memory !== 1) {
  console.error('LOCAL_BUSY: system is under pressure. No job started.');
  process.exit(75);
}
setPriority(process.pid, constants.priority.PRIORITY_LOW);
const child = spawn(command, args, {
  detached: true, stdio: 'inherit',
  env: { ...process.env, SNJLW_GUARD_PID: String(process.pid), GOMAXPROCS: '1',
    RAYON_NUM_THREADS: '1', UV_THREADPOOL_SIZE: '2' },
});
const deadline = performance.now() + (kind === 'preflight' ? 20 : 10) * 60000;
let busy = 0;
let stopped = false;
let cleanup;
let deploying = false;
function signalGroup(signal) {
  // Only the group created by detached spawn above, never a shared shell.
  try { process.kill(-child.pid, signal); }
  catch (error) { if (error.code !== 'ESRCH') throw error; }
}
function stop(reason) {
  if (stopped || deploying) return;
  stopped = true;
  console.error('LOCAL_STOP:', reason, 'No result can be accepted.');
  signalGroup('SIGTERM');
  cleanup = delay(3000).then(() => signalGroup('SIGKILL'));
}
for (const name of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(name, () => stop(name));
// Hold the reservation but never auto-interrupt an in-progress production change.
if (kind === 'preflight') process.on('SIGUSR2', () => { deploying = true; });
const timer = setInterval(() => {
  if (stopped || deploying) return;
  try {
    const state = pressure();
    busy = state.busy ? busy + 1 : 0;
    if (state.memory !== 1 || busy >= 3) stop(state);
    else if (performance.now() >= deadline) stop('time budget exhausted');
  } catch { stop('resource readings unavailable'); }
}, 5000);
try {
  const [code] = await once(child, 'exit');
  process.exitCode = stopped ? 75 : code ?? 1;
} finally {
  clearInterval(timer);
  await cleanup;
  lock.close();
}
