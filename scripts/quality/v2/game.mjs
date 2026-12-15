import { createElement as h, useState } from 'react';
import { act, click, mount, one, prepare, unmount } from './support.mjs';
import { createV2ActiveSave } from '../../../src/v2/runtime/v2SaveKernel.ts';

export const by = (key,id) => one('[data-v2-' + key + '="' + id + '"]');
export const pick = (key,id) => click(by(key,id));
export function preview(t, tweak, seed = 3409) {
  const q = prepare(t);
  let n=seed;
  // Keep demo personalities, encounter rolls and reward labels reproducible.
  const random = t.mock.method(Math,'random',() => {
    n = (Math.imul(1664525,n) + 1013904223) >>> 0;
    return n / 4294967296;
  });
  let save=createV2ActiveSave();
  if (tweak) tweak(save);
  const original=structuredClone(save);
  const writes=[], callbacks=[];
  const report=message=>{q.action('toast')(message);};
  const ui={...q,random,original,writes,callbacks,delayed:false};
  let apply;
  function commit(change,base=save) {
    const next=change(base);
    if(next!==base)writes.push(next);
    save=next;
    apply(next);
    return next;
  }
  const props={onToast:report,onClose:q.action('close'),
    onUpdateSave:change=>{
      if (ui.delayed) callbacks.push(change);
      else commit(change);
    }};
  const draw=(View,extra={})=>{
    function Session(opts){
      const [current,update]=useState(save);
      apply=update;
      return h(View,{...props,...opts,save:current});
    }
    return mount(Session,extra);
  };
  const edit=change=>act(()=>{
    const draft=structuredClone(save);change(draft);save=draft;apply(draft);
  });
  return Object.assign(ui,{draw,edit,read:()=>save,props,refresh:()=>edit(()=>{}),
    settle:(base=save)=>act(()=>{commit(callbacks.shift(),base);}),
    notices:()=>q.calls('toast').map(([msg])=>msg),close:unmount});
}
