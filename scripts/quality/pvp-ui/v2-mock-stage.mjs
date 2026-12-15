export let stageControl = null;

export function setStageControl(next) {
  stageControl = next;
}

export async function mountBattleStage(options) {
  const attacks = [];
  const faints = [];
  const syncs = [];
  const banners = [];
  let destroyed = false;
  const pending = { attackResolvers: [], faintResolvers: [] };

  const ctrl = {
    options,
    attacks,
    faints,
    syncs,
    banners,
    get destroyed() {
      return destroyed;
    },
    pending,
    async syncFighter(side, inst, animateSwitchIn, maxHpOverride) {
      syncs.push({
        side,
        uid: inst.uid,
        speciesId: inst.speciesId,
        hp: inst.hp,
        animateSwitchIn: Boolean(animateSwitchIn),
        maxHpOverride,
      });
    },
    async playFaint(side) {
      faints.push(side);
      if (stageControl?.holdFaints) {
        const p = Promise.withResolvers();
        pending.faintResolvers.push(p);
        await p.promise;
      }
    },
    playTurnBanner(label) {
      banners.push(label);
    },
    async playAttack(cue, onImpactApplyHp) {
      const entry = {
        cue,
        applied: false,
        apply: () => {
          if (!entry.applied) {
            entry.applied = true;
            onImpactApplyHp();
          }
        },
      };
      attacks.push(entry);
      if (stageControl?.holdAttacks) {
        const p = Promise.withResolvers();
        pending.attackResolvers.push({ entry, resolve: p.resolve });
        await p.promise;
      } else {
        entry.apply();
      }
    },
    async playCapture() {},
    applyQuality() {},
    getDiagnostics() {
      return { backend: 'mock', playerOptical: { x: 336, y: 380 }, enemyOptical: { x: 944, y: 380 } };
    },
    destroy() {
      destroyed = true;
    },
  };

  stageControl = { ...stageControl, latest: ctrl };
  if (!stageControl?.deferReady) {
    options.onReady({ backend: 'mock' });
  }
  return ctrl;
}
