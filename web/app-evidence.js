// A file stays on the device when opening an intent. Only its SHA-256 goes to the writer.
import {sendAttempt,synthetic} from './app-actions.js';

export const placesRead='evidence_places';
const hasPlaces=catalog=>catalog?.ops?.[placesRead]?.kind==='read' && catalog.ops[placesRead].outcome==='SUPPORTED';
export const intentRead='evidence_intents', intentWrite='open_evidence_intent';
export function intentReady(catalog) {
  const write=catalog?.ops?.[intentWrite], read=catalog?.ops?.[intentRead];
  return write?.kind==='command' && write.action==='OpenEvidenceIntent' && write.outcome==='SUPPORTED' &&
    read?.kind==='read' && read.outcome==='SUPPORTED' && catalog.screens?.evidence?.ops?.includes(intentWrite) &&
    catalog.ops.my_authority?.kind==='read' && catalog.ops.my_authority.outcome==='SUPPORTED' &&
    catalog.screens.evidence.authority?.includes('OpenEvidenceIntent');
}
export const stageRead='opening_staging',stageWrite='stage_opening_r1';
export function stageReady(catalog) {
  const command=catalog?.ops?.[stageWrite],screen=catalog?.screens?.[stageRead];
  return command?.kind==='command' && command.outcome==='SUPPORTED' && command.action==='StageOpeningR1' &&
    screen?.ops?.includes(stageWrite) && screen.authority?.includes('StageOpeningR1') &&
    [stageRead,'my_authority'].every(name=>catalog.ops[name]?.kind==='read' && catalog.ops[name].outcome==='SUPPORTED');
}
export const evidencePairs=[
  {list:'opening_evidence',write:'register_opening_source_evidence',action:'RegisterOpeningSourceEvidence',
    kind:'OPENING_IMPORT',document:'OPENING_SOURCE_DOCUMENT'},
  {list:'rule_evidence',write:'register_rule_definition_evidence',action:'RegisterRuleDefinitionEvidence',
    kind:'RULE_DEFINITION',document:'RULE_DEFINITION_DOCUMENT'}
];
export const evidencePair=op=>evidencePairs.find(x=>x.list===op || x.write===op);
export function artifactReady(catalog,pair) {
  const command=catalog?.ops?.[pair.write], screen=catalog?.screens?.[pair.list];
  return command?.kind==='command' && command.action===pair.action && command.outcome==='SUPPORTED' &&
    screen?.ops?.includes(pair.write) && screen.authority?.includes(pair.action) &&
    [pair.list,pair.kind==='OPENING_IMPORT' && hasPlaces(catalog)?placesRead:intentRead,'my_authority'].every(op=>catalog.ops[op]?.kind==='read' && catalog.ops[op].outcome==='SUPPORTED');
}
const targets=[
  ['RULE_DEFINITION','APPROVAL','approval'], ['RULE_DEFINITION','method_version_ref','method'],
  ['RULE_DEFINITION','account_definition_ref','account'], ['RULE_DEFINITION','formula_ref','formula'],
  ['RULE_DEFINITION','formula_version_ref','formulaVersion'],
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
  const staging=[stageRead,stageWrite].includes(r.op);
  const key=[ws.tenant_id,ws.scope_id,r.op].join('/')+(staging?'/'+(r.business??''):'');
  const state=cache.get(key) ?? {scope:ws.scope_id};
  cache.set(key,state);
  const here=()=>active() && cache.get(key)===state;
  const pair=evidencePair(r.op);
  const writing=staging ? r.op===stageWrite : pair ? r.op===pair.write : r.op===intentWrite;
  const opening=pair?.kind==='OPENING_IMPORT';
  const directory=r.op===placesRead;
  const scoped=hasPlaces(catalog) && !staging;
  const operation=pair?.write ?? intentWrite;
  async function placesAt(selected) {
    const body=await read(selected,placesRead);
    if (!instant(body.as_of) || typeof body.complete!=='boolean' || !Array.isArray(body.rows) ||
        !body.rows.every(p=>uuid.test(p?.scope_id) && Array.isArray(p.ops)) || !Array.isArray(body.opening_intents)) throw Error();
    return body;
  }
  async function candidates(selected) {
    const body=await placesAt(selected);
    if (!body.rows.some(p=>p.scope_id===selected.scope_id && p.ops.includes(operation))) throw {failure:{failed:403}};
    const rows=body.opening_intents.filter(x=>uuid.test(x?.intent_id) && instant(x.expires_at) &&
      Date.parse(x.expires_at)>Date.parse(body.as_of)).map(x=>({...x,scope_id:selected.scope_id,
        intent_kind:'OPENING_IMPORT',target_key:'opening_batch',expired:false}));
    return {...body,rows};
  }
  const sheet=(...body)=>[el('div',{className:'ap-shade'},el('section',{className:'ap-sheet'},bar,
    el('div',{className:'ap-form ap-evidence'},el('strong',{text:place}),...body)))];
  const button=(name,onclick)=>el('button',{type:'button',className:'ap-button',text:t(name),onclick});
  if (options.languagePicker) bar.append(options.languagePicker());
  if (!synthetic(marker,ws) || catalog?.ops?.[directory?placesRead:staging?stageRead:pair?.list ?? intentRead]?.outcome!=='SUPPORTED' ||
      (writing && !(staging?stageReady(catalog):pair?artifactReady(catalog,pair):intentReady(catalog))))
    return sheet(chip('BUILT'),t('ap.evOff'));
  const scope=()=>({...ws,scope_id:state.scope});
  async function load() {
    if (!here() || state.loading || state.busy) return;
    state.loading=true;
    state.error=null;
    try {
      if (directory) {
        const directoryBody=await placesAt(ws);
        state.at=new Date(directoryBody.as_of);
        state.rows=directoryBody.rows;
        state.partial=!directoryBody.complete;
        return;
      }
      if (!state.places || state.retryPlaces || (scoped && !state.done)) {
        state.retryPlaces=false;
        const places=new Map([[ws.scope_id,place]]);
        for (const name of ['work_context','grant_places']) {
          if (catalog.ops[name]?.outcome!=='SUPPORTED') continue;
          const body=await read(ws,name).catch(e=>{
            if (e?.failure?.failed!==403) state.retryPlaces=true;
            return null;
          });
          for (const p of body?.rows ?? []) if (p?.kind==='PLACE' && p.scope_kind==='ENTITY' && uuid.test(p.scope_id) &&
            (!staging || !r.business || (uuid.test(ctx.entity) && ctx.entity===p.entity_id)))
            places.set(p.scope_id,displayName(p.label));
        }
        if (scoped) {
          const allowed=await placesAt(ws).catch(e=>{
            if (e?.failure?.failed!==403) state.retryPlaces=true;
            return null;
          });
          state.placeLimit=allowed && !allowed.complete;
          if (writing) {
            for (const id of places.keys()) if (id!==ws.scope_id) places.delete(id);
          }
          for (const p of allowed?.rows ?? []) if (p.ops.includes(operation)) places.set(p.scope_id,displayName(p.label));
        }
        if (!places.has(state.scope) && state.retryPlaces) throw Error();
        if (!places.has(state.scope)) throw {failure:{failed:403}};
        state.places=places;
      }
      const selected=scope();
      if (scoped && writing && !state.done && selected.scope_id!==ws.scope_id) {
        const selectedCatalog=await read(selected,'catalog');
        if (!hasPlaces(selectedCatalog) || !(pair?artifactReady(selectedCatalog,pair):intentReady(selectedCatalog)))
          throw {failure:{failed:403}};
      }
      if (staging) {
        state.waitForEntity=(writing || r.business) && state.scope===ws.scope_id;
        if (state.waitForEntity) {state.rows=[];return;}
        const report=await read(selected,stageRead,state.done?{artifact_id:state.input.artifact_id}:{});
        if (!instant(report.as_of) || typeof report.complete!=='boolean' || !Array.isArray(report.sources) ||
            !Array.isArray(report.rows) || !report.sources.every(x=>uuid.test(x?.artifact_id) && uuid.test(x.scope_id) &&
              instant(x.created_at)) || !report.rows.every(x=>uuid.test(x?.batch_id) && uuid.test(x.scope_id) &&
              uuid.test(x.artifact_id) && instant(x.as_of) && ['VALIDATED','QUARANTINED'].includes(x.state) &&
              Number.isSafeInteger(x.row_count) && x.row_count>0 && Number.isSafeInteger(x.quarantined_rows) &&
              x.quarantined_rows>=0 && x.quarantined_rows<=x.row_count)) throw Error();
        state.at=new Date(report.as_of);
        state.partial=!report.complete;
        state.sources=report.sources.filter(x=>x.scope_id===state.scope);
        state.rows=report.rows.filter(x=>x.scope_id===state.scope || (!writing && state.scope===ws.scope_id));
        if (writing && !state.done) {
          const grants=await read(selected,'my_authority',{actions:['StageOpeningR1']});
          state.allowed=grants.rows.some(g=>g?.action_key==='StageOpeningR1' && g.allowed===true);
        }
        return;
      }
      if (pair) {
        if (opening && writing && state.scope===ws.scope_id) {
          state.rows=[];state.waitForEntity=true;return;
        }
        state.waitForEntity=false;
        const history=await read(selected,pair.list);
        if (!instant(history.as_of) || typeof history.complete!=='boolean' || !Array.isArray(history.rows) ||
            !history.rows.every(row=>uuid.test(row?.artifact_id) && uuid.test(row.intent_id) &&
              uuid.test(row.scope_id) && row.kind===pair.document && instant(row.registered_at) && instant(row.captured_at) &&
              typeof row.state==='string')) throw Error();
        state.history=history.rows.filter(x=>x.scope_id===state.scope || (!writing && state.scope===ws.scope_id));
        state.at=new Date(history.as_of);
        state.partial=!history.complete;
        if (state.done || !writing) { state.rows=[];return; }
      }
      const delegated=scoped && opening && writing;
      const body=delegated?await candidates(selected):await read(selected,intentRead);
      if (!instant(body.as_of) || typeof body.complete!=='boolean' || !Array.isArray(body.rows) ||
          !body.rows.every(x=>uuid.test(x?.intent_id) && uuid.test(x.scope_id) && instant(x.expires_at) &&
            (delegated || instant(x.recorded_at)) && typeof x.expired==='boolean')) throw Error();
      state.at=new Date(body.as_of);
      state.partial=!body.complete || (pair && state.partial);
      state.rows=body.rows.filter(x=>x.scope_id===state.scope || (!writing && state.scope===ws.scope_id));
      if (writing && !state.done) {
        const action=pair?.action ?? 'OpenEvidenceIntent';
        const grants=await read(selected,'my_authority',{actions:[action]});
        state.allowed=grants.rows.some(g=>g?.action_key===action && g.allowed===true);
      }
    } catch(e) { state.error=e?.failure?.failed===403?'ap.denied':'ws.err.unavailable'; }
    finally {
      state.loading=false;
      if (here()) draw();
    }
  }
  const reload=()=>{void load();draw();};
  if (!state.rows && !state.error && !state.loading) void load();
  if (state.busy || state.loading) return sheet(el('p',{role:'status',text:t('ap.loading')}));
  const proof=state.done?info([staging?state.receipt.batch_id:pair?state.receipt.artifact_id:state.receipt.intent_id,
    staging?state.receipt.validation_receipt_id:state.receipt.command_receipt_id].join(' · ')):null;
  const field=(name,label,input)=>el('div',{className:'ap-field'},
    el('div',{className:'ap-field-title'},el('label',{for:name,text:t(label)}),info(t(label)+' · '+name)),input);
  const selector=state.done || directory || !state.places?null:field('scope_id','ap.evScope',el('select',{id:'scope_id',onchange:e=>{
    if (!state.places.has(e.target.value)) return;
    state.scope=e.target.value; state.draft=null; state.refused=null; reload();
  }},Array.from(state.places,([id,name],i)=>el('option',{value:id,selected:id===state.scope,text:num(i+1)+' · '+name}))));
  if (state.error) return sheet(selector,state.done?t('ap.evWait'):null,proof,el('p',{role:'alert',text:t(state.error)}),button('ap.retry',reload));
  if (state.waitForEntity) return sheet(selector,t('ap.evPickEntity'),button('ap.retry',()=>{state.places=null;reload();}));
  const head=[asOfRow(state.at,reload),state.retryPlaces?el('p',{role:'alert',text:t('ws.err.unavailable')}):null,(state.partial || state.placeLimit)?el('p',{text:t('ap.list.bound')}):null];
  if (directory) return sheet(...head,...(state.rows.length?state.rows.map(p=>el('article',{className:'ap-card'},
    el('strong',{text:displayName(p.label)}),[intentWrite,...evidencePairs.map(x=>x.write)].filter(op=>p.ops.includes(op))
      .map(op=>el('p',{text:t('ap.read.'+op)})),info(p.scope_id))):[t('ap.empty')]));
  if (staging) return stagingPage(ctx,{writing,scope,state,here,selector,field,proof,button,head,sheet,key});
  if (pair) return artifactPage(ctx,{pair,writing,candidates:scoped && opening?candidates:null,scope,state,here,selector,field,proof,button,head,sheet,key});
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

function artifactPage(ctx,view) {
  const {el,t,info,ws,num,draw,chip,displayName,stamp,post,groups,cache,options}=ctx;
  const {pair,writing,scope,state,here,selector,field,proof,button,head,sheet,key}=view;
  const history=state.history.filter(x=>!state.done || (x.artifact_id===state.receipt.artifact_id &&
    x.intent_id===state.sent.intent_id && x.scope_id===state.scope && Date.parse(x.captured_at)===Date.parse(state.sent.captured_at)));
  const cards=history.map(row=>el('article',{className:'ap-card ap-artifact'},
    el('strong',{text:t(row.state==='QUARANTINED'?'ap.evQuarantine':'ap.evidence')}),
    el('span',{text:t('ap.evRecorded')+' · '+stamp(row.registered_at)+' · '+t('ap.dhaka')}),
    info([row.artifact_id,row.intent_id,row.state,row.scope_id].join(' · '))));
  if (state.done) return sheet(...head,...cards,proof,cards.length?button('ap.read.'+pair.write,()=>{
    cache.delete(key);draw();
  }):t('ap.evWait'));
  const list=cards.length?cards:[t('ap.empty')];
  if (!writing) return sheet(selector,...head,...list);
  if (!state.allowed) return sheet(selector,...head,el('p',{role:'alert',text:t('ap.denied')}),...list);
  const intents=state.rows.filter(row=>row.intent_kind===pair.kind && row.expired===false &&
    !state.history.some(item=>item.intent_id===row.intent_id) &&
    (pair.kind==='OPENING_IMPORT'?row.target_key==='opening_batch':['formula_ref','formula_version_ref'].includes(row.target_key)));
  if (!intents.length) return sheet(selector,...head,t('ap.evNone'),...list);
  const draft=state.draft ??= {};
  const select=el('select',{id:'intent_id',required:true,onchange:e=>{draft.id=e.target.value;}},
    el('option',{value:'',text:t('ap.choose')}),intents.map((row,i)=>el('option',{value:row.intent_id,selected:row.intent_id===draft.id,
      text:num(i+1)+' · '+displayName(row.intent_key,'ap.evidence')+' · '+stamp(row.expires_at)})));
  const source=el('textarea',{id:'source_description',required:true,maxlength:4000,text:draft.source??'',
    oninput:e=>{draft.source=e.target.value;}});
  const status=el('span',{role:'status',text:t('ap.choose')});
  const attachment=el('input',{type:'file',id:'document',accept:'.json,application/json',required:true,
    onchange:()=>{status.textContent=attachment.files.length?t('ap.evSelected'):t('ap.choose');}});
  const alert=el('p',{role:'alert',text:state.refused?t(state.refused):''});
  const form=el('form',{className:'ap-form'},el('fieldset',{},el('legend',{text:t('ux.formGroup.'+groups[0])}),selector),
    el('fieldset',{},el('legend',{text:t('ux.formGroup.'+groups[1])}),
      field('intent_id','ap.evPickIntent',select),field('source_description','ap.evDescription',source),
      field('document','ap.evSource',el('div',{className:'ap-document'},status,attachment)),el('p',{text:t('ap.evUpload')})),
    alert,el('button',{type:'submit',className:'ap-button',disabled:options.offline?.(),text:t('ap.read.'+pair.write)}));
  form.addEventListener('submit',async e=>{
    e.preventDefault();
    if (!form.isConnected || !here() || state.busy || state.loading || state.done || options.offline?.()) return;
    const file=attachment.files[0], intent=intents.find(x=>x.intent_id===select.value), description=source.value.trim();
    if (!intent || !description || !file?.size || file.size>1048576) {alert.textContent=t('ws.err.invalid_request');return;}
    const selected=scope();
    state.busy=true;draw();
    try {
      const bytes=new Uint8Array(await file.arrayBuffer());
      const body=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
      if (!body || Array.isArray(body) || typeof body!=='object') throw Error();
      const hash=await digest(file);
      const signature=JSON.stringify([selected.scope_id,intent.intent_id,hash,description]);
      // Retries keep the original object and capture time. Do not retain file bytes in the attempts map.
      const ids=state.identities ??= new Map();
      if (!ids.has(signature)) {
        // Use the server clock at capture, not the time the form was first opened.
        const now=view.candidates?await view.candidates(selected):await ctx.read(selected,intentRead);
        if (!instant(now.as_of) || !now.rows?.some(x=>x.intent_id===intent.intent_id && x.scope_id===selected.scope_id &&
            x.intent_kind===pair.kind && x.expired===false && Date.parse(x.expires_at)>Date.parse(now.as_of))) throw Error();
        ids.set(signature,{quarantine_id:crypto.randomUUID(),
          captured_at:new Date(now.as_of).toISOString().replace(/\.\d+Z$/,'Z')});
      }
      const input={intent_id:intent.intent_id,expected_content_hash:hash,source_description:description,...ids.get(signature)};
      let encoded='';
      for (let i=0;i<bytes.length;i+=8192) encoded+=String.fromCharCode(...bytes.subarray(i,i+8192));
      const content_base64=btoa(encoded);
      if (!here() || options.offline?.()) return;
      state.busy=false;
      const result=await sendAttempt(state,(op,body)=>post(op,{...body,input:{...body.input,content_base64}}),
        pair.write,selected,input,ctx.attempts);
      if (state.done && state.result==='ap.saved') {
        state.receipt=result.body.receipt;
        state.sent={intent_id:input.intent_id,captured_at:input.captured_at};
        state.draft=null;
        state.rows=null;
        ids.clear();
        cache.delete([ws.tenant_id,ws.scope_id,pair.list].join('/'));
        if (ctx.historyOpen(pair.list)) draw();
      } else {
        state.done=false;
        state.refused=result?.status===403?'ap.denied':result?.status===422?'ap.evInvalid':'ws.err.unavailable';
      }
    } catch (e) {
      state.refused=e?.failure ? (e.failure.failed===403?'ap.denied':'ws.err.unavailable') : 'ap.evInvalid';
    }
    finally { state.busy=false;if (here()) draw(); }
  });
  return sheet(chip('LIVE'),...head,form,...list);
}

// Migration 106 validates imported rows. There is no posting, approval or conversion here.
export function openingMappings(header,selection) {
  const dest=new Set(),sources=new Set(),mappings=[];
  for (const [i,{column}] of header.entries()) {
    if (!/^[A-Za-z0-9_.:/-]{1,160}$/.test(column) || sources.has(column)) return null;
    sources.add(column);
    const entry=selection[i];
    if (!entry || entry.to==='skip') continue;
    const key=entry.to==='keep'?column:entry.to;
    if (!key || key.length>145 || dest.has(key)) return null;
    dest.add(key);
    mappings.push({source_column:column,target_key:key,required:entry.required===true});
  }
  return mappings.length && mappings.length<=300?mappings:null;
}
function stagingPage(ctx,view) {
  const {el,t,num,info,cache,ws,displayName,stamp,groups,chip,options,post,draw,attempts,dhakaInstant}=ctx;
  const {state,writing,scope,selector,field,proof,here,sheet,button,head,key}=view;
  const rows=state.done?state.rows.filter(row=>row.batch_id===state.receipt.batch_id &&
    row.artifact_id===state.input.artifact_id && row.state===state.receipt.state &&
    Date.parse(row.as_of)===Date.parse(state.input.as_of)):state.rows;
  const cards=rows.map(row=>el('article',{className:'ap-card ap-stage-result'},
    el('strong',{text:t(row.state==='VALIDATED'?'ap.stageValid':'ap.stageHeld')}),
    el('span',{text:t('ap.stageAsOf')+' · '+stamp(row.as_of)}),
    el('span',{text:t('ap.stageCount')+' · '+num(row.row_count)}),
    el('span',{text:t('ap.stageBlocked')+' · '+num(row.quarantined_rows)}),
    info([row.artifact_id,row.batch_id,row.state].join(' · '))));
  const note=el('p',{text:t('ap.stageNote')});
  if (state.done) return sheet(...head,note,...cards,proof,cards.length?button('ap.read.stage_opening_r1',()=>{
    cache.delete(key);draw();
  }):t('ap.evWait'));
  const history=cards.length?cards:[t('ap.empty')];
  if (!writing) return sheet(selector,...head,note,...history);
  if (!state.allowed) return sheet(selector,...head,el('p',{role:'alert',text:t('ap.denied')}),...history);
  if (!state.sources.length) return sheet(selector,...head,t('ap.empty'),...cards);
  const draft=state.draft ??= {};
  const picker=el('select',{id:'artifact_id',required:true,onchange:e=>{draft.id=e.target.value;}},
    el('option',{value:'',text:t('ap.choose')}),state.sources.map((x,i)=>el('option',{value:x.artifact_id,
      selected:x.artifact_id===draft.id,text:num(i+1)+' · '+stamp(x.created_at)+' · '+t('ap.dhaka')})));
  const when=el('input',{type:'datetime-local',id:'as_of',required:true,value:draft.when??'',
    oninput:e=>{draft.when=e.target.value;}});
  const policy=el('select',{id:'blank_policy',required:true,onchange:e=>{draft.policy=e.target.value;}},
    el('option',{value:'',text:t('ap.choose')}),['UNKNOWN_NOT_ZERO','REJECT_REQUIRED_BLANK'].map((value,i)=>
      el('option',{value,selected:value===draft.policy,text:t(i?'ap.stageRequired':'ap.stageUnknown')})));
  const status=el('span',{role:'status',text:t('ap.choose')});
  const file=el('input',{id:'document',type:'file',accept:'.json,application/json',required:true});
  const mapping=el('fieldset',{hidden:true});
  const alert=el('p',{role:'alert',text:state.refused?t(state.refused):''});
  const submit=el('button',{className:'ap-button',type:'submit',disabled:true,text:t('ap.read.stage_opening_r1')});
  let document;
  file.addEventListener('change',async()=>{
    const source=file.files[0];
    document=null;
    submit.disabled=mapping.hidden=true;
    status.textContent=t('ap.choose');
    try {
      if (!source?.size || source.size>1048576) throw Error();
      const parsed=JSON.parse(await source.text());
      const hash=await digest(source);
      if (!here() || file.files[0]!==source) return;
      const header=parsed.header;
      if (parsed.schema!=='c21.opening-source.synthetic.r1' || !Array.isArray(header) || !header.length ||
          header.length>300 || !header.every(x=>typeof x?.column==='string' && /^[A-Za-z0-9_.:/-]{1,160}$/.test(x.column))) throw Error();
      document={hash,header};
      if (draft.hash!==hash) {
        draft.hash=hash;
        draft.selection=header.map(()=>({to:'',required:false}));
      }
      status.textContent=t('ap.evSelected');
      alert.textContent='';
      mapping.replaceChildren(el('legend',{text:t('ap.stageMap')}),...header.map(({column},i)=>{
        const entry=draft.selection[i];
        const dest=el('select',{id:'map-'+i,required:true,onchange:e=>{entry.to=e.target.value;}},
          el('option',{value:'',text:t('ap.choose')}),
          [['keep','ap.stageKeep'],['item_ref','ap.stageItem'],['party_ref','ap.stageParty'],['skip','ap.stageSkip']].map(([value,k])=>
            el('option',{value,selected:entry.to===value,text:t(k)})));
        return el('div',{className:'ap-field'},el('label',{for:dest.id,text:num(i+1)+' · '+
          displayName(column,'ap.info')}),info(column),dest,
          el('label',{className:'ap-row'},t('ap.stageRequiredField'),
            el('input',{type:'checkbox',checked:entry.required,onchange:e=>{entry.required=e.target.checked;}})));
      }));
      mapping.hidden=false;
      submit.disabled=!!options.offline?.();
    } catch {
      if (file.files[0]===source) alert.textContent=t('ap.stageMapError');
    }
  });
  const form=el('form',{className:'ap-form'},el('fieldset',{},el('legend',{text:t('ux.formGroup.'+groups[0])}),selector,
    field('artifact_id','ap.stageFile',picker)),el('fieldset',{},el('legend',{text:t('ux.formGroup.'+groups[1])}),
    field('as_of','ap.stageAsOf',when),field('blank_policy','ap.stagePolicy',policy),
    field('document','ap.evSource',el('div',{className:'ap-document'},status,file)),el('p',{text:t('ap.evPrivate')})),
    mapping,alert,submit);
  form.addEventListener('submit',async e=>{
    e.preventDefault();
    if (!form.isConnected || !here() || !document || state.loading || state.busy || state.done || options.offline?.()) return;
    const asOf=dhakaInstant(when.value), mappings=openingMappings(document.header,draft.selection);
    if (!mappings || !asOf || !state.sources.some(x=>x.artifact_id===picker.value)) {
      alert.textContent=t('ap.stageMapError');return;
    }
    const template=JSON.stringify([document.hash,policy.value,mappings]);
    const versions=state.versions ??= new Map();
    if (!versions.has(template)) versions.set(template,crypto.randomUUID());
    const input={artifact_id:picker.value,as_of:asOf.toISOString(),source_hash:document.hash,source_timezone:'Asia/Dhaka',
      blank_policy:policy.value,mappings,template_version_id:versions.get(template)};
    state.input=input;
    const pending=sendAttempt(state,post,stageWrite,scope(),input,attempts);
    draw();
    const reply=await pending;
    if (state.done && state.result==='ap.saved') {
      state.receipt=reply.body.receipt;
      state.rows=null;
      state.draft=null;
      for (const k of cache.keys()) if (k.startsWith([ws.tenant_id,ws.scope_id,stageRead,''].join('/'))) cache.delete(k);
      if (ctx.historyOpen(stageRead)) draw();
    } else {
      state.done=false;
      state.refused=reply?.status===403?'ap.denied':reply?.status===422?'ap.evInvalid':'ws.err.unavailable';
    }
    if (here()) draw();
  });
  return sheet(chip('LIVE'),...head,note,form,...history);
}
