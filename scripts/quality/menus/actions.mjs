import { act } from '../dom.mjs';
import { button } from './kit.mjs';

export const settle = (label, parent) => act(async () => { button(label, parent).click(); });

// Run the actual API adapter against an in-memory response. Only the parent
// bridge may install an online save, so the component must not debit locally.
export function actions(b, ...results) {
  const calls = [];
  const errors = [];
  const slot = { slotIndex:1, expectedVersion:3 };
  b.transport.mock.mockImplementation(async (url, init) => {
    calls.push([url, init.method, JSON.parse(init.body)]);
    const result = await results.shift();
    if (!result) return Response.json({ error:'VERSION_CONFLICT' }, { status:409 });
    return Response.json({
      ok:true, slotIndex:slot.slotIndex, version:slot.expectedVersion + 1,
      updatedAt:new Date().toISOString(), save:b.save, result,
    });
  });
  const bridge = {
    enabled:true,
    async run(request) {
      try {
        return await request(slot);
      } catch (err) {
        if (err.code !== 'VERSION_CONFLICT') throw err;
        errors.push(err.code);
        return null;
      }
    },
  };
  return { calls, errors, slot, bridge };
}
