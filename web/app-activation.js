// #285. Keep the original held path independent. The verified action uses only current release PASS references.
import {sendAttempt,synthetic} from './app-actions.js';
import {activationRead,activationReady,activationWrite,packRead} from './app-actions.js';
export {activationRead,activationReady,activationWrite};

export function samePreview(plan,fresh,release,proofs) {
  const row=fresh?.rows?.find(x=>x.activation_plan_id===plan.activation_plan_id);
  return row?.state==='PREVIEWED' && row.business_id===plan.business_id && row.profile_version_id===plan.profile_version_id &&
    row.preview_hash===plan.preview_hash && fresh.release_identity_id===release && proofs.length>0 && proofs.length<=100 &&
    proofs.every(id=>fresh.proofs.some(p=>p.evidence_receipt_id===id));
}

// A newer activation can retire this plan between commit, replay and the status read.
export function confirmedPlan(x,state) {
  return x.activation_plan_id===state.input.activation_plan_id &&
      x.activation_plan_id===state.receipt.activation_plan_id && x.business_id===state.plan.business_id &&
      x.profile_version_id===state.plan.profile_version_id && x.release_identity_id===state.release &&
      x.preview_hash===state.input.preview_hash && ['ACTIVE','RETIRED'].includes(state.receipt.state) &&
      (x.state==='RETIRED' || (x.state==='ACTIVE' && state.receipt.state==='ACTIVE')) &&
      Date.parse(x.effective_from)===Date.parse(state.input.effective_from);
}

export function activationPage(ctx) {
  const {ws,r,bar,place,el,info,chip,read,post,active,cache,catalog,marker,options,draw,asOfRow,
    t,label,num,uuid,stamp,publicName,profileName,attempts,clearLists}=ctx;
  const writing=r.op===activationWrite;
  const key=[ws.tenant_id,ws.scope_id,r.business,r.op].join('/');
  const state=cache.get(key)??{};
  cache.set(key,state);
  const here=()=>active() && state===cache.get(key);
  const button=(key,onclick)=>el('button',{className:'ap-button',type:'button',text:t(key),onclick});
  if (options.languagePicker) bar.append(options.languagePicker());
  const sheet=(...kids)=>[el('div',{className:'ap-shade'},el('section',{className:'ap-sheet'},bar,
    el('div',{className:'ap-form ap-activation'},el('strong',{text:place}),...kids)))];
  if (!synthetic(marker,ws) || catalog?.ops?.[activationRead]?.outcome!=='SUPPORTED' || (writing && !activationReady(catalog)))
    return sheet(chip('BUILT'),t('ap.actOff'));
  const lookup=async plan=>{
    const status=await read(ws,activationRead,plan?{activation_plan_id:plan}:{});
    if (!Number.isFinite(Date.parse(status.as_of)) || typeof status.complete!=='boolean' ||
        !(status.release_identity_id===null || uuid.test(status.release_identity_id)) ||
        !Array.isArray(status.proofs) || !status.proofs.every(x=>uuid.test(x?.evidence_receipt_id) && Number.isFinite(Date.parse(x.created_at))) ||
        !Array.isArray(status.rows) || !status.rows.every(x=>uuid.test(x?.activation_plan_id) &&
          uuid.test(x.business_id) && uuid.test(x.profile_version_id) && Number.isFinite(Date.parse(x.created_at)) &&
          ['PREVIEWED','ACTIVE','RETIRED'].includes(x.state))) throw Error();
    return status;
  };
  async function reload() {
    if (!here() || state.busy || state.loading) return;
    state.loading=true;
    state.failed=null;
    state.refusal=null;
    try {
      state.status=await lookup(state.done?state.input.activation_plan_id:null);
      if (!state.done) {
        const profile=await read(ws,'profile').catch(()=>null);
        state.names=new Map((profile?.rows??[]).filter(x=>x?.kind==='BUSINESS').map(x=>[x.id,publicName(x.label)]));
        state.types=new Map((profile?.rows??[]).filter(x=>x?.kind==='PROFILE').map(x=>[x.id,profileName(x.label)]));
        if (writing) {
          const grants=await read(ws,'my_authority',{actions:['ActivateProfile']});
          state.allowed=grants.rows.some(x=>x.action_key==='ActivateProfile' && x.allowed===true);
          if (!profile) throw Error();
        }
      }
    } catch(e) { state.failed=e?.failure?.failed===403?'ap.denied':'ws.err.unavailable'; }
    state.loading=false;
    if (here()) draw();
  }
  async function commit() {
    if (!here() || state.busy || state.done || options.offline?.()) return;
    try {
      const reply=await sendAttempt(state,post,activationWrite,ws,state.input,attempts);
      state.unknown=!reply?.status || reply.status>=500 || (reply.status===200 && !state.done);
      if (state.done && state.result==='ap.saved') {
        state.receipt=reply.body.receipt;
        state.status=null;
        clearLists();
        for (const [k,x] of cache) if (k.startsWith(ws.tenant_id+'/') && x!==state && !x.busy && !x.done && !x.unknown) cache.delete(k);
        if (ctx.activationOpen() && !here()) draw();
      } else {
        state.done=false;
        state.refusal=reply?.status===403?'ap.denied':'ap.actStale';
      }
    } catch {state.unknown=true;}
    finally {if (here() && !state.loading) draw();}
  }
  const refresh=()=>{void reload();draw();};
  if (!state.status && !state.failed && !state.loading) void reload();
  if (state.loading || state.busy) return sheet(el('p',{role:'status',text:t('ap.loading')}));
  if (state.unknown) return sheet(el('p',{role:'alert',text:t('ap.actWait')}),
    button('ap.retry',()=>{void commit();draw();}));
  if (state.failed) return sheet(state.done?t('ap.actWait'):null,el('p',{role:'alert',text:t(state.failed)}),button('ap.retry',refresh));
  const status=state.status;
  const head=[asOfRow(new Date(status.as_of),refresh),status.complete?null:t('ap.list.bound')];
  const rows=status.rows.filter(x=>!r.business || x.business_id===r.business);
  const name=x=>[state.names.get(x.business_id) || t('ap.profilePlan'),state.types.get(x.profile_version_id),stamp(x.created_at)].filter(Boolean).join(' · ');
  const card=x=>el('article',{className:'ap-card ap-activation-row'},el('strong',{text:name(x)}),
    el('span',{text:label('ws.value.'+x.state,t('ap.act.'+x.state))}),
    x.effective_from?el('span',{text:t('ws.field.effective_from')+' · '+stamp(x.effective_from)+' · '+t('ap.dhaka')}):null,
    info([x.activation_plan_id,x.release_identity_id,x.preview_hash].filter(Boolean).join(' · ')));
  if (state.done) {
    const match=rows.find(x=>confirmedPlan(x,state));
    return sheet(...head,match?card(match):t('ap.actWait'),info(state.input.activation_plan_id),
      match?button('ap.read.activation_status',()=>{cache.delete(key);draw();}):null);
  }
  const list=rows.length?rows.map(card):[t('ap.empty')];
  if (!writing) return sheet(...head,...list);
  if (!state.allowed) return sheet(...head,el('p',{role:'alert',text:t('ap.denied')}),...list);
  const plans=rows.filter(x=>x.state==='PREVIEWED' && /^[0-9a-f]{64}$/.test(x.preview_hash) && state.names.get(x.business_id));
  if (!plans.length || !status.release_identity_id || !status.proofs.length)
    return sheet(...head,t('ap.actNeed'),...list);
  const pick=el('select',{id:'plan',required:true},el('option',{value:'',text:t('ap.choose')}),
    plans.map((x,i)=>el('option',{value:x.activation_plan_id,text:num(i+1)+' · '+name(x)})));
  const proof=el('select',{id:'proof',required:true},el('option',{value:'',text:t('ap.choose')}),
    status.proofs.map((x,i)=>el('option',{value:x.evidence_receipt_id,text:num(i+1)+' · '+stamp(x.created_at)})));
  const alert=el('p',{role:'alert',text:state.refusal?t(state.refusal):''});
  const form=el('form',{className:'ap-form'},el('fieldset',{},el('legend',{text:t('ux.formGroup.REQUIRED_INPUT')}),
    el('div',{className:'ap-field'},el('label',{for:'plan',text:t('ap.profilePlan')}),info('activation_plan_id'),pick),
    el('div',{className:'ap-field'},el('label',{for:'proof',text:t('ap.actProof')}),info('proof_ids'),proof)),
    alert,el('button',{type:'submit',className:'ap-button',text:t('ap.read.activate_profile_verified'),disabled:options.offline?.()}));
  form.addEventListener('submit',async e=>{
    e.preventDefault();
    const plan=plans.find(x=>x.activation_plan_id===pick.value);
    const proofs=[proof.value];
    if (!plan || !status.proofs.some(x=>x.evidence_receipt_id===proof.value) || !form.isConnected ||
        !here() || state.loading || state.done || state.busy || options.offline?.()) return;
    state.loading=true;
    draw();
    try {
      const fresh=await lookup(plan.activation_plan_id);
      if (!here() || options.offline?.()) return;
      if (!samePreview(plan,fresh,status.release_identity_id,proofs)) {
        state.refusal='ap.actStale';return;
      }
      const input={activation_plan_id:plan.activation_plan_id,preview_hash:plan.preview_hash,
        proof_ids:proofs,effective_from:new Date(fresh.as_of).toISOString()};
      state.plan=plan;
      state.release=status.release_identity_id;
      state.input=input;
      await commit();
    } catch {state.refusal='ws.err.unavailable';}
    finally {state.loading=false;if (here()) draw();}
  });
  return sheet(chip('LIVE'),...head,form,...list);
}

// The packs of a business. One capability belongs to one pack member, so rows are grouped by business and pack, never merged.
const packStates=['ACTIVE','PAUSED','WITHDRAWN'];
export function packGroups(rows,{business,uuid}) {
  if (!Array.isArray(rows)) throw Error();
  const groups=new Map(), seen=new Set();
  for (const x of rows) {
    if (![x?.assignment_id,x?.business_id,x?.pack_member_id].every(id=>uuid.test(id)) || seen.has(x.assignment_id) ||
        !x.pack_key || !x.action_key || !packStates.includes(x.assignment_state) || !Number.isFinite(Date.parse(x.valid_from)) ||
        !(x.valid_to===null || Number.isFinite(Date.parse(x.valid_to)))) throw Error();
    seen.add(x.assignment_id);
    if (business && x.business_id!==business) continue;
    const key=x.business_id+'/'+x.pack_key;
    if (!groups.has(key)) groups.set(key,{business_id:x.business_id,pack_key:x.pack_key,rows:[]});
    groups.get(key).rows.push(x);
  }
  return [...groups.values()];
}

export function packPage(ctx) {
  const {ws,r,bar,place,el,info,chip,read,active,cache,catalog,options,draw,asOfRow,t,label,num,uuid,stamp,publicName}=ctx;
  const key=[ws.tenant_id,ws.scope_id,r.business,r.op].join('/');
  const state=cache.get(key)??{};
  cache.set(key,state);
  const here=()=>active() && state===cache.get(key);
  if (options.languagePicker) bar.append(options.languagePicker());
  const sheet=(...kids)=>[el('div',{className:'ap-shade'},el('section',{className:'ap-sheet'},bar,
    el('div',{className:'ap-form ap-packs'},el('strong',{text:place}),...kids)))];
  if (catalog?.ops?.[packRead]?.outcome!=='SUPPORTED') return sheet(chip('BUILT'),el('p',{text:t('ap.pack.off')}));
  async function load() {
    if (!here() || state.loading) return;
    state.loading=true;
    state.failed=null;
    try {
      const list=await read(ws,packRead);
      state.groups=packGroups(list.rows,{business:r.business,uuid});
      state.at=new Date();
      // Business names are a help. Without them the list still opens.
      const profile=r.business?null:await read(ws,'profile').catch(()=>null);
      state.names=new Map((profile?.rows??[]).filter(x=>x?.kind==='BUSINESS').map(x=>[x.id,publicName(x.label)]));
    } catch(e) { state.groups=null; state.failed=e?.failure?.failed===403?'ap.denied':'ws.err.unavailable'; }
    state.loading=false;
    if (here()) draw();
  }
  const refresh=()=>{void load();draw();};
  if (!state.groups && !state.failed && !state.loading) void load();
  if (state.loading) return sheet(el('p',{role:'status',text:t('ap.loading')}));
  if (state.failed) return sheet(el('p',{role:'alert',text:t(state.failed)}),
    el('button',{className:'ap-button',type:'button',text:t('ap.retry'),onclick:refresh}));
  const titled=(node,ref)=>el('div',{className:'ap-field-title'},node,info(ref));
  const cards=state.groups.map((g,i)=>el('article',{className:'ap-card ap-pack'},
    titled(el('strong',{text:[state.names.get(g.business_id),publicName(g.pack_key)?.replaceAll('-',' ') || t('ws.value.kind.PACK')+' '+num(i+1)]
      .filter(Boolean).join(' · ')}),g.pack_key),
    g.rows.map(x=>el('div',{className:'ap-pack-feature'},
      titled(el('span',{text:label('ap.design.'+x.action_key,label('ws.moneyStep.'+x.action_key,t('ap.task')))+' · '+t('ws.value.'+x.assignment_state)}),
        x.action_key+' · '+x.assignment_id),
      el('small',{text:[stamp(x.valid_from),x.valid_to?stamp(x.valid_to):null].filter(Boolean).join(' – ')+' · '+t('ap.dhaka')})))));
  return sheet(asOfRow(state.at,refresh),...(cards.length?cards:[el('p',{text:t('ap.empty')}),el('small',{text:t('ap.pack.note')})]));
}
