// A UI can also receive a failure without a reason and a successful action
// without a floating badge. Both are part of the component input contract.
export * from '../../../src/engine/core.ts';
export * from '../../../src/v2/runtime/v2SaveKernel.ts';
export const status={ reason:'', muted:false };
export const canUseItemOnPet = () => status.muted ? {ok:true} : {ok:false,reason:status.reason};
export const applyPetItemToV2Save = save => ({ok:true,nextSave:{...save,items:{...save.items,potion_small:0}},message:'已消耗'});
