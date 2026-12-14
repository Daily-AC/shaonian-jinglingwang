#!/usr/bin/env node
/**
 * Release review for this checkout's HEAD. The record preserves the reviewer's
 * statement and the PNGs they saw. It cannot establish independence or playability.
 *
 * write --base <deployed-commit> --reviewer <review-id> --verdict PASS --path <steps> --summary <result> --shot <png> ...
 * write --reviewer <review-id> --verdict VETO --path <steps> --summary <blocker>
 * check --base <deployed-commit>
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { crc32, inflateSync } from 'node:zlib';

const root = fileURLToPath(new URL('../../', import.meta.url));
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const dir = path.resolve(git('rev-parse', '--path-format=absolute', '--git-common-dir'), '../.shots/loop_reports');
const head = git('rev-parse', 'HEAD');
const record = path.join(dir, 'ui-review-' + head.slice(0, 7) + '.json');
const evidence = hash => path.join(dir, 'evidence', hash + '.png');
const digest = data => createHash('sha256').update(data).digest('hex');

function requireThat(ok, message) {
  if (!ok) throw new Error(message);
}

// CDP exports non-interlaced 8-bit RGB/RGBA PNGs. Verify the image data,
// not just the filename, file length, or an eight-byte header.
function readShot(file) {
  requireThat(fs.lstatSync(file).isFile(), 'Expected a regular screenshot file');
  const buf = fs.readFileSync(file);
  requireThat(buf.length > 33 && buf.toString('hex', 0, 8) === '89504e470d0a1a0a', 'Expected a PNG screenshot');
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  const channels = buf[25] === 2 ? 3 : buf[25] === 6 ? 4 : 0;
  requireThat(buf.readUInt32BE(8) === 13 && buf.toString('ascii', 12, 16) === 'IHDR' &&
    width > 0 && height > 0 && buf[24] === 8 && channels && buf.readUIntBE(26, 3) === 0,
    'Expected a non-interlaced RGB/RGBA browser screenshot');
  const parts = [];
  for (let pos = 8; pos + 12 <= buf.length;) {
    const end = pos + 8 + buf.readUInt32BE(pos);
    requireThat(end + 4 <= buf.length && crc32(buf.subarray(pos + 4, end)) === buf.readUInt32BE(end),
      'Truncated or damaged screenshot');
    const type = buf.toString('ascii', pos + 4, pos + 8);
    if (type === 'IDAT') parts.push(buf.subarray(pos + 8, end));
    if (type === 'IEND') {
      requireThat(pos + 12 === buf.length && parts.length, 'Invalid PNG end or missing image data');
      const stride = 1 + width * channels;
      const pixels = inflateSync(Buffer.concat(parts), { maxOutputLength: 256 * 1024 * 1024 });
      requireThat(pixels.length === height * stride, 'Incomplete PNG scanlines');
      for (let row = 0; row < height; row++) requireThat(pixels[row * stride] <= 4, 'Invalid PNG filter');
      return buf;
    }
    pos = end + 4;
  }
  throw new Error('Missing PNG end');
}

function resolveBase(ref) {
  requireThat(ref, 'Specify the verified deployment base with --base');
  const base = git('rev-parse', '--verify', '--end-of-options', ref + '^{commit}');
  requireThat(base !== head, 'Expected the previous deployment, not the candidate itself');
  git('merge-base', '--is-ancestor', base, head);
  return base;
}

function validate(doc, base) {
  requireThat(doc.schemaVersion === 2 && doc.scope === 'maintenance-ui' && doc.head === head,
    'Expected a maintenance UI review of this exact commit');
  const age = Date.now() - Date.parse(doc.createdAt);
  requireThat(age >= 0 && age <= 48 * 3600_000, 'Review missing a valid timestamp, stale or future-dated');
  for (const key of ['reviewer', 'path', 'summary']) {
    requireThat(typeof doc[key] === 'string' && doc[key].trim(), 'Missing review ' + key);
  }
  const reviewer = doc.reviewer.trim();
  requireThat(!/^(author|self|same|agent|reviewer|ui-ux-reviewer|unknown|n\/a)$/i.test(reviewer),
    'Use a traceable independent reviewer ID, not a role name');
  requireThat(['PASS', 'VETO'].includes(doc.verdict), 'Expected PASS or VETO');
  if (doc.verdict === 'PASS') {
    requireThat(doc.base === base, 'Review covers a different baseline');
    const authors = git('log', '--format=%(trailers:key=Agent-Session,valueonly)', base + '..' + head)
      .toLowerCase().split(/\s+/);
    requireThat(!authors.includes(reviewer.toLowerCase()), 'Implementation session cannot approve its own commit');
    requireThat(!git('status', '--porcelain'), 'Review requires a clean checkout');
    requireThat(Array.isArray(doc.screenshots) && doc.screenshots.length, 'Missing screenshot');
  }
}

function write(args) {
  const { values } = parseArgs({ args, options: {
    base: { type: 'string' }, reviewer: { type: 'string' }, verdict: { type: 'string' }, path: { type: 'string' },
    summary: { type: 'string' }, shot: { type: 'string', multiple: true, default: [] },
  } });
  const { shot, base: ref, ...details } = values;
  const base = details.verdict === 'PASS' ? resolveBase(ref) : null;
  // Use immutable copies: preflight regenerates the working screenshot directories.
  const images = shot.map(file => readShot(path.resolve(root, file)));
  const doc = { schemaVersion: 2, scope: 'maintenance-ui', head, base, ...details,
    screenshots: images.map(digest), createdAt: new Date().toISOString() };
  validate(doc, base);
  fs.mkdirSync(path.join(dir, 'evidence'), { recursive: true, mode: 0o700 });
  images.forEach((buf, i) => {
    const dest = evidence(doc.screenshots[i]);
    if (!fs.existsSync(dest)) fs.writeFileSync(dest, buf, { flag: 'wx', mode: 0o600 });
    else requireThat(digest(readShot(dest)) === doc.screenshots[i], 'Stored screenshot changed');
  });
  const temp = record + '.' + process.pid + '.tmp';
  fs.writeFileSync(temp, JSON.stringify(doc, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  fs.renameSync(temp, record);
  console.log('VERDICT_WRITTEN', doc.verdict, head, 'screenshots:', doc.screenshots.length);
}

function check(ref) {
  requireThat(fs.existsSync(record), 'Missing independent maintenance UI review for ' + head);
  const doc = JSON.parse(fs.readFileSync(record, 'utf8'));
  validate(doc, resolveBase(ref));
  requireThat(doc.verdict === 'PASS', 'Reviewer vetoed this release');
  for (const hash of doc.screenshots) {
    requireThat(typeof hash === 'string' && /^[a-f0-9]{64}$/.test(hash), 'Invalid evidence reference');
    requireThat(digest(readShot(evidence(hash))) === hash, 'Screenshot digest mismatch');
  }
  console.log('UI_REVIEW_RECORD_OK', head, 'screenshots:', doc.screenshots.length);
}

try {
  const [cmd, ...args] = process.argv.slice(2);
  if (cmd === 'write') write(args);
  else if (cmd === 'check' && args.length === 2 && args[0] === '--base') check(args[1]);
  else if (cmd === '--help') console.log('See agents/skills/ui-ux-reviewer/SKILL.md for write and check usage.');
  else throw new Error('Usage: record-review-verdict.mjs write <options> | check --base <deployed-commit>');
} catch (err) {
  console.error('UI_REVIEW_REJECTED:', err.message);
  process.exitCode = 1;
}
