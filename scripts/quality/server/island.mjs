import { randomBytes } from 'node:crypto';
import { localFestival } from '../festival-server/fixture.mjs';

const credentials = ['SNJLW_ADMIN_TOKEN', 'SNJLW_FEEDBACK_BOT_TOKEN', 'SNJLW_DIAG_BOT_TOKEN'];

// Per-file isolated Node test process. Never read environment secrets or use a
// configured server URL. All state belongs to the loopback SQLite instance.
export function clearCredentials() {
  for (const name of credentials) delete process.env[name];
}
clearCredentials();

export async function island(t, { persistent = false, configured = false, telemetrySink = 'sqlite' } = {}) {
  const prevSink = process.env.SNJLW_TELEMETRY_SINK;
  process.env.SNJLW_TELEMETRY_SINK = telemetrySink;
  clearCredentials();
  t.after(() => {
    clearCredentials();
    if (prevSink === undefined) delete process.env.SNJLW_TELEMETRY_SINK;
    else process.env.SNJLW_TELEMETRY_SINK = prevSink;
  });
  const local = await localFestival(t, persistent);
  const url = 'http://127.0.0.1:' + local.http.address().port;
  const admin = randomBytes(18).toString('hex');
  const feedback = randomBytes(18).toString('hex');
  const diag = randomBytes(18).toString('hex');
  const setup = () => {
    process.env.SNJLW_ADMIN_TOKEN = admin;
    process.env.SNJLW_FEEDBACK_BOT_TOKEN = feedback;
    process.env.SNJLW_DIAG_BOT_TOKEN = diag;
  };
  if (configured) setup();
  const access = (secret, header) => ({ authenticated: false, headers: { [header]: secret } });
  return {
    ...local, url, setup,
    guest: { authenticated: false, account: null },
    admin: access(admin, 'x-admin-token'),
    inbox: access(feedback, 'x-bot-token'),
    diagnostic: access(diag, 'x-bot-token'),
    bearer: access('Bearer ' + admin, 'Authorization'),
    botBearer: access('Bearer ' + feedback, 'Authorization'),
  };
}
