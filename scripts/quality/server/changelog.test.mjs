import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { loadChangelog, renderUpdatesHtml } from '../../../server/changelog.ts';

function fixture(t) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'island-release-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return (raw, name = 'local.json', second = 100) => {
    const file = join(dir, name);
    fs.writeFileSync(file, typeof raw === 'string' ? raw : JSON.stringify(raw));
    fs.utimesSync(file, second, second);
    return file;
  };
}

test('release documents normalize optional text and skip malformed sections, blank titles and empty items', t => {
  const write = fixture(t);
  const file = write({ baseUrl: 'https://example.invalid/guide///', releases: [
    null, false, 5, { title: 'no version' }, { version: 'v0' }, { version: ' ', title: 'no' }, { version: 'x', title: ' ' },
    { version: ' v2 ', title: ' 开园 ', date: ' 2025-01-01 ', intro: '  一起出发  ',
      summary: ['  A ', 0, '', null, '  ', 'B'], sections: [null, 1, {}, { kind: 'fixed', items: [''] },
        { kind: 'added', items: [' 火 ', 2, '  ', '山'] }, { kind: 'fixed', label: ' ', items: ['修'] },
        { kind: 'something', items: ['新'] }, { kind: 'improved', label: ' 更好 ', items: ['路'] }] },
    { version: 'v1', title: '起点', intro: ' ', date: null },
  ] });
  assert.deepEqual(loadChangelog(file), {
    baseUrl: 'https://example.invalid/guide', latestVersion: 'v2', updatedAt: '2025-01-01', releases: [
      { version: 'v2', title: '开园', date: '2025-01-01', intro: '一起出发', summary: ['A', 'B'], sections: [
        { kind: 'added', label: '新增', items: ['火', '山'] },
        { kind: 'fixed', label: '修复', items: ['修'] },
        { kind: 'improved', label: '优化', items: ['新'] },
        { kind: 'improved', label: '更好', items: ['路'] },
      ] },
      { version: 'v1', title: '起点', intro: undefined, date: '', summary: [], sections: [] },
    ],
  });
  for (const url of ['http://local.invalid/q', 'https://local.invalid/q']) {
    assert.equal(loadChangelog(write({ baseUrl: url + '//' }, url.startsWith('https') ? 'a' : 'b')).baseUrl, url);
  }
});

test('the public page escapes all release fields, shows only the first latest badge and keeps stable anchors', t => {
  const write = fixture(t);
  const fragment = 'A&B<灯>"\'';
  const encoded = 'A&amp;B&lt;灯&gt;&quot;&#39;';
  const file = write({ releases: [
    { version: fragment, date: fragment, title: fragment, intro: fragment, summary: [fragment, 'another'],
      sections: [{ kind: 'fixed', label: fragment, items: [fragment, 'second'] },
        { kind: 'added', items: ['added content'] }] },
    { version: 'older', date: '2025-01-02', title: 'Earlier' },
  ] });
  const page = renderUpdatesHtml(file);
  assert.equal(page, renderUpdatesHtml(file));
  assert.match(page, /^<!doctype html>/);
  assert.match(page, /<html lang="zh-CN">/);
  assert.match(page, /<h1>少年精灵王 · 更新公告<\/h1>/);
  assert.ok(page.includes('<a class="play-btn" href="/">'));
  assert.ok(page.includes('<nav class="ver-nav" aria-label="版本目录">'));
  assert.ok(page.includes('<a class="ver-pill is-latest" href="#' + encoded + '">' + encoded + '<em>最新</em></a>'));
  assert.ok(page.includes('<a class="ver-pill" href="#older">older</a>'));
  assert.ok(page.includes('<article class="card" id="' + encoded + '">'));
  assert.ok(page.includes('<span class="ver-badge is-latest">' + encoded + '</span>'));
  assert.ok(page.includes('<span class="ver-badge">older</span>'));
  assert.equal(page.split('<span class="latest-chip">最新版本</span>').length, 2);
  assert.ok(page.includes('<time class="rel-date" datetime="' + encoded + '">' + encoded + '</time>'));
  assert.ok(page.includes('aria-label="定位到 ' + encoded + '"'));
  assert.ok(page.includes('<h2>' + encoded + '</h2>'));
  assert.ok(page.includes('<p class="intro">' + encoded + '</p>'));
  assert.ok(page.includes('本版速览</div><ul><li>' + encoded + '</li><li>another</li></ul>'));
  assert.ok(page.includes('<span class="tag tag-fixed">' + encoded + '</span>'));
  assert.ok(page.includes('<ul class="detail-list"><li>' + encoded + '</li><li>second</li></ul>'));
  assert.equal(page.includes(fragment), false);
  assert.ok(page.includes('<em>最新</em></a><a class="ver-pill" href="#older">'));
  assert.ok(page.includes('<li>second</li></ul></div><div class="sec-group">'));
  assert.ok(page.includes('</article>\n<article class="card" id="older">'));
  const [latest, older] = page.split('<article class="card"').slice(1);
  assert.match(latest, /<span class="latest-chip">最新版本<\/span>/);
  assert.match(older, /<span class="ver-badge">older<\/span>\s*<time class="rel-date"/);
  assert.match(older, /<h2>Earlier<\/h2>\s*<\/header>\s*<div class="sections"><\/div>/);
  assert.match(page, /共 2 期更新记录/);
  assert.equal(page.split('<div class="summary-box">').length, 2);
  assert.equal(page.split('<p class="intro">').length, 2);
});

test('cache keys distinguish paths, refresh on mtime change and never return another release on read failure', t => {
  const write = fixture(t);
  const doc = version => ({ releases: [{ version, title: version }] });
  const first = write(doc('first'));
  const saved = loadChangelog(first);
  assert.equal(saved.latestVersion, 'first');
  assert.equal(loadChangelog(first), saved);
  assert.match(renderUpdatesHtml(first), /<h2>first<\/h2>/);
  write(doc('new'), 'local.json', 200);
  assert.notEqual(loadChangelog(first), saved);
  assert.match(renderUpdatesHtml(first), /<h2>new<\/h2>/);
  const second = write(doc('other'), 'second.json', 200);
  assert.match(renderUpdatesHtml(second), /<h2>other<\/h2>/);
  for (const [i, fixture] of ['{', 'null', { releases: {} }, { baseUrl: 'ftp://invalid.test', releases: [] }].entries()) {
    const file = write(fixture, 'invalid' + i);
    const result = loadChangelog(file);
    assert.equal(new URL(result.baseUrl).protocol, 'https:');
    assert.equal(result.latestVersion, null);
    assert.equal(result.updatedAt, null);
    assert.deepEqual(result.releases, []);
    const empty = renderUpdatesHtml(file);
    assert.match(empty, /暂时还没有更新公告/);
    assert.match(empty, /<main class="wrap">\s*<section class="card empty">/);
    assert.doesNotMatch(empty, /<nav class="ver-nav"|<article class="card"/);
    assert.match(empty, /共 0 期更新记录/);
  }
});

test('missing files and directories yield an empty public announcement without reading another file', t => {
  const stat = fs.statSync;
  const paths = [];
  const invalidCalls = [];
  t.mock.method(fs, 'statSync', (path, ...args) => {
    if (typeof path !== 'string') invalidCalls.push(typeof path);
    if (String(path).endsWith('/releases/changelog.json')) {
      paths.push(path);
      throw Error('file not mounted');
    }
    return stat(path, ...args);
  });
  const fallback = loadChangelog(tmpdir());
  assert.equal(paths.length, 4);
  assert.equal(new URL(fallback.baseUrl).protocol, 'https:');
  assert.equal(fallback.latestVersion, null);
  assert.equal(fallback.updatedAt, null);
  assert.deepEqual(fallback.releases, []);
  assert.deepEqual(loadChangelog(), fallback);
  assert.match(renderUpdatesHtml(), /暂时还没有更新公告/);
  assert.deepEqual(invalidCalls, []);
});

test('an invalid optional origin cannot hide a valid release or turn a non-URL into a base URL', t => {
  const write = fixture(t);
  const releases = [{ version: 'v3', title: 'Edition' }];
  const fallback = loadChangelog(write({ releases }, 'defaults'));
  for (const [i, baseUrl] of [['https://sample.invalid'], 'prefixhttps://sample.invalid', null, 3].entries()) {
    const actual = loadChangelog(write({ baseUrl, releases }, 'case-' + i));
    assert.deepEqual(actual, fallback);
    assert.equal(actual.latestVersion, 'v3');
  }
});
