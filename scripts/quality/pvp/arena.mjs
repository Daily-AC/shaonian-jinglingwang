import { createSideState, resolveBattleStep } from '../../../server/pvp/battleResolver.ts';
import { validateFairBuilds } from '../../../server/pvp/roster.ts';

export const attack = (index = 0, timeout = false) => ({ action: 'skill', index, isTimeoutAuto: timeout });
export const swap = (index = 1) => ({ action: 'switch', index });
export const surrender = { action: 'forfeit', index: 0 };
export const blank = { hp: 0, atk: 0, def: 0, spatk: 0, spdef: 0, spd: 0 };
export function fighter(skills = ['zhuanao'], fields = {}) {
  const base = validateFairBuilds([{ speciesId: 'huoxintu', nature: '平常', evs: blank, skillIds: ['zhuanao'] }]);
  if (!base.ok) throw Error('local test fighter did not pass roster validation');
  return {
    ...base.normalizedParty[0],
    skillIds: [...skills],
    learnedSkillIds: [...skills],
    ...fields,
  };
}
export function arena(left = [fighter()], right = [fighter(['douzhi_angyang'])]) {
  const side = (name, id, party) => createSideState({
    side: name, userId: id, quwanId: 'local-' + id, nickname: id === 1 ? '甲' : '乙', rating: 1000, party,
  });
  return {
    roomId: 'test-room', roomCode: null, mode: 'casual_free', season: 'S0', phase: 'active',
    turn: 1, maxTurns: 200, weather: 'clear', tieToggle: false, startedAt: 100, turnDeadlineAt: 20100,
    p1: side('p1', 1, left), p2: side('p2', 2, right), winnerUserId: null, endReason: null,
  };
}
export function turn(state, a = attack(), b = attack(), random = 0.7) {
  state.p1.pendingAction = a;
  state.p2.pendingAction = b;
  return resolveBattleStep(state, typeof random === 'function' ? random : () => random);
}
