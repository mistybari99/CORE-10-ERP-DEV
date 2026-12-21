// A file stays on the device when opening an intent. Only its SHA-256 goes to the writer.
import {sendAttempt,synthetic} from './app-actions.js';

export const intentRead='evidence_intents', intentWrite='open_evidence_intent';
export function intentReady(catalog) {
  const write=catalog?.ops?.[intentWrite], read=catalog?.ops?.[intentRead];
  return write?.kind==='command' && write.action==='OpenEvidenceIntent' && write.outcome==='SUPPORTED' &&
    read?.kind==='read' && read.outcome==='SUPPORTED' && catalog.screens?.evidence?.ops?.includes(intentWrite) &&
    catalog.ops.my_authority?.kind==='read' && catalog.ops.my_authority.outcome==='SUPPORTED' &&
    catalog.screens.evidence.authority?.includes('OpenEvidenceIntent');
}
const targets=[
  ['RULE_DEFINITION','APPROVAL','approval'], ['RULE_DEFINITION','method_version_ref','method'],
  ['RULE_DEFINITION','account_definition_ref','account'], ['RULE_DEFINITION','formula_ref','formula'],
  ['CAPABILITY_BLUEPRINT',null,'blueprint'], ['OPENING_IMPORT','opening_batch','opening']
];
const instant=x=>typeof x==='string' && /T.*(Z|[+-]\d\d:\d\d)$/.test(x) && Number.isFinite(Date.parse(x));
async function digest(file) {
  const hash=await crypto.subtle.digest('SHA-256',await file.arrayBuffer());
  return Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('');
}
export function evidencePage(ctx) {
  const {el,t,info,ws,r,place,bar,cache,read,post,draw,active,chip,marker,catalog,options,
    asOfRow,uuid,displayName,stamp,groups,attempts,dhakaInstant,num}=ctx;
  const key=[ws.tenant_id,ws.scope_id,r.op].join('/');
  const state=cache.get(key) ?? {scope:ws.scope_id};
  cache.set(key,state);
  const here=()=>active() && cache.get(key)===state;
  const writing=r.op===intentWrite;
  const sheet=(...body)=>[el('div',{className:'ap-shade'},el('section',{className:'ap-sheet'},bar,
    el('div',{className:'ap-form ap-evidence'},el('strong',{text:place}),...body)))];
  const button=(name,onclick)=>el('button',{type:'button',className:'ap-button',text:t(name),onclick});
  if (options.languagePicker) bar.append(options.languagePicker());
  if (!synthetic(marker,ws) || catalog?.ops?.[intentRead]?.outcome!=='SUPPORTED' || (writing && !intentReady(catalog)))
    return sheet(chip('BUILT'),t('ap.evOff'));
  const scope=()=>({...ws,scope_id:state.scope});
  async function load() {
    if (!here() || state.loading || state.busy) return;
    state.loading=true;
    state.error=null;
    try {
      if (!state.places || state.retryPlaces) {
        state.retryPlaces=false;
        const places=new Map([[ws.scope_id,place]]);
        for (const name of ['work_context','grant_places']) {
          if (catalog.ops[name]?.outcome!=='SUPPORTED') continue;
          const body=await read(ws,name).catch(e=>{
            if (e?.failure?.failed!==403) state.retryPlaces=true;
            return null;
          });
          for (const p of body?.rows ?? []) if (p?.kind==='PLACE' && p.scope_kind==='ENTITY' && uuid.test(p.scope_id))
            places.set(p.scope_id,displayName(p.label));
        }
        if (!places.has(state.scope) && state.retryPlaces) throw Error();
        if (!places.has(state.scope)) throw {failure:{failed:403}};
        state.places=places;
      }
      const selected=scope();
      const body=await read(selected,intentRead);
      if (!instant(body.as_of) || typeof body.complete!=='boolean' || !Array.isArray(body.rows) ||
          !body.rows.every(x=>uuid.test(x?.intent_id) && uuid.test(x.scope_id) && instant(x.expires_at) &&
            instant(x.recorded_at) && typeof x.expired==='boolean')) throw Error();
      state.at=new Date(body.as_of);
      state.partial=!body.complete;
      state.rows=body.rows.filter(x=>x.scope_id===state.scope || (!writing && state.scope===ws.scope_id));
      if (writing && !state.done) {
        const grants=await read(selected,'my_authority',{actions:['OpenEvidenceIntent']});
        state.allowed=grants.rows.some(g=>g?.action_key==='OpenEvidenceIntent' && g.allowed===true);
      }
    } catch(e) { state.error=e?.failure?.failed===403?'ap.denied':'ws.err.unavailable'; }
    state.loading=false;
    if (here()) draw();
  }
  const reload=()=>{void load();draw();};
  if (!state.rows && !state.error && !state.loading) void load();
  if (state.busy || state.loading) return sheet(el('p',{role:'status',text:t('ap.loading')}));
  const proof=state.done?info([state.receipt.intent_id,state.receipt.command_receipt_id].join(' · ')):null;
  const field=(name,label,input)=>el('div',{className:'ap-field'},
    el('div',{className:'ap-field-title'},el('label',{for:name,text:t(label)}),info(t(label)+' · '+name)),input);
  const selector=state.done?null:field('scope_id','ap.evScope',el('select',{id:'scope_id',onchange:e=>{
    if (!state.places.has(e.target.value)) return;
    state.scope=e.target.value; state.draft=null; state.refused=null; reload();
  }},Array.from(state.places,([id,name],i)=>el('option',{value:id,selected:id===state.scope,text:num(i+1)+' · '+name}))));
  if (state.error) return sheet(selector,state.done?t('ap.evWait'):null,proof,el('p',{role:'alert',text:t(state.error)}),button('ap.retry',reload));
  const head=[asOfRow(state.at,reload),state.retryPlaces?el('p',{role:'alert',text:t('ws.err.unavailable')}):null,state.partial?el('p',{text:t('ap.list.bound')}):null];
  const rows=state.done?state.rows.filter(row=>row.intent_id===state.receipt.intent_id && row.scope_id===state.scope &&
    row.intent_kind===state.input.intent_kind && row.intent_key===state.input.intent_key &&
    row.target_key===state.input.target_key && row.version_key===state.input.version_key &&
    Date.parse(row.expires_at)===Date.parse(state.input.expires_at)):state.rows;
  const cards=rows.map(row=>{
    const target=targets.find(([kind,key])=>kind===row.intent_kind && (!key || key===row.target_key));
    return el('article',{className:'ap-card ap-intent-result'},
      el('strong',{text:displayName(row.intent_key,'ap.evidence')+' · '+(target?t('ap.ev.'+target[2]):t('ap.evidence'))}),
      el('span',{text:t('ws.field.version')+' '+displayName(row.version_key,'ap.info')}),
      el('span',{text:t('ap.evRecorded')+' · '+stamp(row.recorded_at)}),
      el('span',{text:t(row.expired?'ap.evExpired':'ap.evUntil')+' · '+stamp(row.expires_at)+' · '+t('ap.dhaka')}),
      info([row.intent_key,row.intent_id,row.scope_id,row.target_key,row.version_key].join(' · ')));
  });
  if (state.done) return sheet(...head,...cards,proof,cards.length?button('ap.read.open_evidence_intent',()=>{
    cache.delete(key);draw();
  }):t('ap.evWait'));
  const history=cards.length?cards:[t('ap.empty')];
  if (!writing) return sheet(selector,...head,...history);
  if (!state.allowed) return sheet(selector,...head,el('p',{role:'alert',text:t('ap.denied')}),...history);
  const draft=state.draft ??= {};
  const boxes=groups.map(k=>el('fieldset',{},el('legend',{text:t('ux.formGroup.'+k)})));
  boxes[0].append(selector);
  const input=(name,type='text')=>el('input',{id:name,type,required:true,maxlength:160,value:draft[name]??'',
    oninput:e=>{draft[name]=e.target.value;}});
  const selected=targets.filter(([kind])=>(kind==='OPENING_IMPORT')===(state.scope!==ws.scope_id));
  const target=el('select',{id:'intent_kind',required:true},el('option',{value:'',text:t('ap.choose')}),
    selected.map(([,,name])=>el('option',{value:name,text:t('ap.ev.'+name),selected:draft.kind===name})));
  const fileState=el('span',{role:'status',text:t('ap.choose')});
  const attachment=el('input',{type:'file',id:'target_digest',required:true,
    onchange:e=>{fileState.textContent=e.target.files.length?t('ap.evSelected'):t('ap.choose');}});
  const blueprint=input('target_key');
  const conditional=field('target_key','ap.evBlueprint',blueprint);
  const toggle=()=>{draft.kind=target.value;boxes[2].hidden=blueprint.disabled=target.value!=='blueprint';};
  target.addEventListener('change',toggle);toggle();
  boxes[1].append(field('intent_kind','ap.evType',target),field('intent_key','ap.evName',input('intent_key')),
    field('version_key','ws.field.version',input('version_key')),field('expires_at','ap.evUntil',input('expires_at','datetime-local')),
    el('small',{text:t('ap.dhaka')}),field('target_digest','ap.evSource',el('div',{className:'ap-document'},fileState,attachment)),el('p',{text:t('ap.evPrivate')}));
  boxes[2].append(conditional);
  const alert=el('p',{role:'alert',text:state.refused?t(state.refused):''});
  const form=el('form',{className:'ap-form'},boxes[0],boxes[1],boxes[2],alert,
    el('button',{type:'submit',className:'ap-button',text:t('ap.read.open_evidence_intent'),disabled:options.offline?.()}));
  form.addEventListener('submit',async e=>{
    e.preventDefault();
    const file=attachment.files[0], choice=selected.find(x=>x[2]===target.value), when=dhakaInstant(draft.expires_at);
    if (!here() || !form.isConnected || state.busy || state.loading || state.done || options.offline?.()) return;
    if (!choice || !when || when<=state.at || !draft.intent_key?.trim() || !draft.version_key?.trim() ||
        (!choice[1] && !blueprint.value.trim()) || !file?.size || file.size>1048576) {
      alert.textContent=t('ws.err.invalid_request');return;
    }
    const payload={intent_kind:choice[0],intent_key:draft.intent_key.trim(),target_key:choice[1]??blueprint.value.trim(),
      version_key:draft.version_key.trim(),expires_at:when.toISOString().replace('.000Z','Z')};
    const selectedScope=scope();
    state.busy=true;draw();
    try { payload.target_digest=await digest(file); }
    catch { state.refused='ws.err.invalid_request'; }
    state.busy=false;
    if (!here() || !payload.target_digest || options.offline?.()) {if (here()) draw();return;}
    state.input=payload;
    const result=await sendAttempt(state,post,intentWrite,selectedScope,payload,attempts);
    if (state.done && state.result==='ap.saved') {
      state.receipt=result.body.receipt;
      state.rows=null;
      state.draft=null;
      cache.delete([ws.tenant_id,ws.scope_id,intentRead].join('/'));
      if (ctx.historyOpen()) draw();
    } else {
      state.done=false;
      state.refused=result?.status===403?'ap.denied':result?.status===422?'ws.err.invalid_request':'ws.err.unavailable';
    }
    if (here()) draw();
  });
  return sheet(chip('LIVE'),...head,form,...history);
}
