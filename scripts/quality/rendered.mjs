// Small, deterministic view snapshots for already exercised, reviewed screens.
// Preserve the relationships between generated React IDs and their references.
// Text, accessibility, artwork paths, inline layout and control states remain
// significant. Keep separate behavior assertions for the player's actions.
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

export function renderDigest(element) {
  assert.ok(element?.outerHTML, 'Expected a rendered element');
  const ids = new Map();
  const markup = element.outerHTML.replace(/_r_[0-9a-v]+_|:r[0-9a-v]+:|«r[0-9a-v]+»/g, id => {
    if (!ids.has(id)) ids.set(id, 'react-' + ids.size);
    return ids.get(id);
  });
  return createHash('sha256').update(markup).digest('hex');
}

export function expectRender(element, expected, caption) {
  assert.equal(renderDigest(element), expected, caption);
}
