import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ALL_SPECIES, SPECIES } from '../../../server/pvp/engineBridge.ts';

test('a duplicate lineage edge and a cycle terminate without losing legal skills or accepting outsiders', async () => {
  // Initialize this isolated test process with a damaged catalog of two related forms.
  const first = {
    ...SPECIES.huoxintu, id: 'test-juvenile', baseStageId: 'test-left', evolvesTo: 'test-evolved',
    megaTo: 'test-evolved', learnset: [{ level: 1, skillId: 'zhuanao' }],
  };
  const second = {
    ...SPECIES.youyalu, id: 'test-evolved', baseStageId: 'test-right', evolvesTo: 'test-juvenile',
    learnset: [{ level: 1, skillId: 'zhuangji' }],
  };
  const size = ALL_SPECIES.length;
  try {
    ALL_SPECIES.push(first, second);
    SPECIES[first.id] = first;
    SPECIES[second.id] = second;
    const { getLegalSkillPool, isLegalDisplaySpecies } = await import('../../../server/pvp/roster.ts');
    assert.deepEqual(getLegalSkillPool(second.id, 5), ['zhuangji', 'zhuanao']);
    assert.equal(isLegalDisplaySpecies(second.id, 'dianmiemie'), false);
    assert.equal(isLegalDisplaySpecies(second.id, first.id), true);
  } finally {
    ALL_SPECIES.length = size;
    delete SPECIES[first.id];
    delete SPECIES[second.id];
  }
});
