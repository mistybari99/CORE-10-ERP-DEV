// #286. Registration has a unique key, but repeating a commit returns conflict.
// After any ambiguous response, read the registry again before allowing another choice.
import {publicationInstant,sendAttempt,synthetic} from './app-actions.js';
import {subjectRead,subjectReady,subjectWrite,subjectGrant as grant} from './app-actions.js';
export {subjectRead,subjectReady,subjectWrite};

export function subjectPage(ctx) {
  const {ws,bar,place,el,info,chip,read,post,active,cache,catalog,marker,options,draw,asOfRow,
    t,label,attempts,writing}=ctx;
  const key=[ws.tenant_id,ws.scope_id,writing].join('/');
  const state=cache.get(key)??{};
  cache.set(key,state);
  const here=()=>active() && state===cache.get(key);
  const button=(key,onclick)=>el('button',{className:'ap-button',type:'button',text:t(key),onclick});
  if (options.languagePicker) bar.append(options.languagePicker());
  const sheet=(...kids)=>[el('div',{className:'ap-shade'},el('section',{className:'ap-sheet'},bar,
    el('div',{className:'ap-form ap-subjects'},el('strong',{text:place}),...kids)))];
  if (!synthetic(marker,ws) || catalog?.ops?.[subjectRead]?.outcome!=='SUPPORTED' || (writing && !subjectReady(catalog)))
    return sheet(chip('BUILT'),t('ap.subjectOff'));
  const title=k=>{
    const op=[catalog.ops,ctx.registry?.operations].flatMap(ops=>Object.entries(ops??{}))
      .find(([name,meta])=>meta.action===k && label('ws.op.'+name,null))?.[0];
    return label('ap.subject.'+k,label('ap.design.'+k,label('ws.op.'+op,null)));
  };
  async function reload() {
    if (!here() || state.loading || state.busy) return;
    state.loading=true;
    state.failed=null;
    try {
      const {rows}=await read(ws,subjectRead);
      if (!Array.isArray(rows) || !rows.every(x=>typeof x?.action_key==='string' &&
        typeof x.registered==='boolean' && ['MONETARY','NONMONETARY'].includes(x.subject_kind) &&
        Number.isFinite(Date.parse(x.as_of)))) throw Error();
      state.rows=rows;
      if (state.selected) {
        const reply=await options.overview?.(ws).catch(()=>null);
        if (reply?.status===200 && Array.isArray(reply.body?.actions)) {
          catalog.approvalOverview=reply.body.actions;
          catalog.approvalFailed=false;
        } else {
          delete catalog.approvalOverview;
          catalog.approvalRequested=false;
          catalog.approvalFailed=true;
        }
      } else if (writing) {
        const grants=await read(ws,'my_authority',{actions:[grant]});
        state.allowed=grants.rows.some(x=>x.action_key===grant && x.allowed===true);
      }
    } catch(e) {state.failed=e?.failure?.failed===403?'ap.denied':'ws.err.unavailable';}
    finally {state.loading=false;if (here()) draw();}
  }
  const refresh=()=>{void reload();draw();};
  if (!state.rows && !state.failed && !state.loading) void reload();
  if (state.loading || state.busy) return sheet(el('p',{role:'status',text:t('ap.loading')}));
  const warning=k=>el('p',{role:'alert',text:t(k)});
  if (state.failed) return sheet(warning(state.failed),button('ap.retry',refresh));
  const rows=state.rows;
  const head=rows.length?asOfRow(new Date(rows[0].as_of),refresh):button('ap.again',refresh);
  const kind=x=>t(x.subject_kind==='MONETARY'?'ap.financial':'ap.nonfinancial');
  const row=x=>el('article',{className:'ap-card'+(x.registered?' ap-registered':'')},
    el('strong',{text:title(x.action_key) || t('ap.task')}),el('span',{text:kind(x)}),
    el('span',{text:t(x.registered?'ap.subjectYes':'ap.subjectNo')}),info(x.action_key));
  if (!writing) return sheet(head,...(rows.length?rows.map(row):[t('ap.empty')]));
  if (!state.allowed) return sheet(head,warning('ap.denied'));
  if (state.selected) {
    const x=rows.find(x=>x.action_key===state.selected.action_key && x.subject_kind===state.selected.subject_kind);
    return sheet(head,x?.registered?row(x):warning(state.failure),
      catalog.approvalFailed?warning('ap.fig.error'):null,
      button('ap.read.register_approval_subject',()=>{cache.delete(key);draw();}));
  }
  const available=rows.filter(x=>!x.registered && title(x.action_key));
  const note=rows.some(x=>!x.registered && !title(x.action_key))?warning('ap.subjectMissing'):null;
  if (!available.length) return sheet(head,note || t('ap.empty'));
  const pick=el('select',{id:'subject',required:true},el('option',{value:'',text:t('ap.choose')}),
    available.map(x=>el('option',{value:x.action_key,text:title(x.action_key)})));
  const details=el('div',{'aria-live':'polite'});
  const choice=()=>available.find(x=>x.action_key===pick.value);
  pick.onchange=()=>details.replaceChildren(...(choice()?[row(choice())]:[]));
  const form=el('form',{className:'ap-form'},el('label',{className:'ap-field'},t('ws.field.action_key'),pick),details,
    el('p',{text:t('ap.subjectNotice')}),
    el('button',{className:'ap-button',type:'submit',text:t('ap.read.register_approval_subject'),disabled:!!options.offline?.()}));
  form.addEventListener('submit',async e=>{
    e.preventDefault();
    if (!here() || state.loading || state.busy || state.selected || !choice() || !form.isConnected || options.offline?.()) return;
    state.selected=choice();
    const attempt=sendAttempt(state,post,subjectWrite,ws,{action_key:state.selected.action_key},attempts);
    draw();
    const reply=await attempt.catch(()=>null);
    state.busy=false;
    state.failure=reply?.status===403?'ap.denied':'ap.subjectUnconfirmed';
    cache.delete([ws.tenant_id,ws.scope_id,false].join('/'));
    if (!here() && ctx.listOpen()) draw();
    state.rows=null;
    if (here()) refresh();
  });
  return sheet(chip('LIVE'),head,note,form);
}

// The connector's APPROVED rows are scoped to the caller and exclude consumed requests.
// Do not infer eligibility from party, configuration or generic review permissions.
export function publicationPage(ctx) {
  const {r,ws,place,catalog,bar,el,t,label,opLabel,opState,chip,info,asOfRow,link,draw,
    publicName,num,stamp,digits,uuid:UUID,dhakaInstant,offline,key,cache,marker,here,current,
    activeOp,readPart,actionFacts,revisions,takeDraft,clearLists,post,attempts}=ctx;
  const source = 'master_attributes', request = 'request_attribute_publication', publish = 'publish_master_attribute';
  const asking = r.op===request, listing = r.op===source;
  const ready = () => synthetic(marker(),ws) &&
    catalog?.ops?.[source]?.kind==='read' && opState(catalog,source)==='LIVE' && opState(catalog,r.op)==='LIVE';
  const title = opLabel(r.op);
  const wrap = (...kids) => [el('div',{className:'ap-shade'},el('section',{className:'ap-sheet','aria-label':title},bar,
    el('div',{className:'ap-form'},el('strong',{text:place}),...kids)))];
  if (!ready()) return wrap(chip('BUILT'),el('p',{className:'ap-note',text:t('ap.masterOff')}),
    el('button',{type:'button',className:'ap-button ap-held-control',disabled:true,text:title+' · '+t('ws.outcome.HELD')}));
  const state = cache.get(key) ?? {};
  cache.set(key,state);
  const clock = () => state.now?.() ?? NaN;
  async function reload() {
    if (!here() || state.loading || state.busy || !ready()) return;
    state.loading=true;
    state.now=null;
    state.part=await readPart(ws,source,date=>{
      const time=Date.parse(date), start=performance.now();
      if (Number.isFinite(time)) state.now=()=>time+performance.now()-start;
    });
    if (!current()) return;
    const grants=!state.done ? await actionFacts(ws,catalog,['PublishMasterAttribute']) : null;
    if (!current()) return;
    const grant=grants?.rows?.[0];
    state.permissionFailed=!grant;
    state.allowed=grant?.allowed===true &&
      (grant.fact===undefined || ['ROOT_ALLOW_FACT','SCOPED_ALLOW_FACT','DELEGATED_ALLOW_FACT'].includes(grant.fact)) &&
      (grant.valid_to==null ||
      (publicationInstant(grant.valid_to)!==null && Date.parse(grant.valid_to)>grants.now?.()));
    if (!state.allowed || [401,403].includes(state.part.failed)) {
      delete state.draft;
      takeDraft();
    }
    state.at=new Date();
    state.loading=false;
    if (here()) draw();
  }
  if (!state.part && !state.loading) void reload();
  if (state.loading || state.busy) return wrap(el('p',{role:'status',text:t('ap.loading')}));
  const refreshButton = el('button',{className:'ap-button',type:'button',text:t('ap.retry'),onclick:reload});
  const receipt = state.receipt;
  const proof = receipt ? info([receipt.command_receipt_id,receipt.subject_ref,receipt.request_id].filter(Boolean).join(' · ')) : null;
  if (state.part.failed!==undefined) return wrap(receipt ? t('ap.masterWait') : null,proof,
    el('p',{role:'alert',text:t(state.part.failed===403?'ap.denied':'ws.err.unavailable')}),refreshButton);
  const rows = state.part.rows.filter(row=>row && row.scope_id===ws.scope_id &&
    (row.tenant_id===undefined || row.tenant_id===ws.tenant_id) && UUID.test(row.attribute_schema_id) && UUID.test(row.id) && row.action_key==='PublishMasterAttribute' &&
    ['mdm.party','mdm.item_variant'].includes(row.subject_kind) && typeof row.attribute_key==='string' &&
    row.attribute_key.trim() && publicationInstant(row.effective_from)!==null);
  const schemaFor = row=>rows.find(s=>s.state==='SCHEMA' && s.kind==='SCHEMA' && s.attribute_schema_id===row.attribute_schema_id &&
    s.attribute_key===row.attribute_key && s.subject_kind===row.subject_kind);
  const versions = rows.filter(row=>row.state==='ACTIVE' && row.kind==='VERSION' && /^[1-9]\d*$/.test(row.version));
  const eligible = row=>{
    const schema=schemaFor(row);
    return row.state==='APPROVED' && row.kind==='APPROVAL' && row.mine===true && row.used===false && schema && UUID.test(row.review_id) && Date.parse(row.effective_from)>clock() &&
      publicationInstant(row.effective_from)>=publicationInstant(schema.effective_from);
  };
  const choices = rows.filter(row=>asking ? row.state==='SCHEMA' && row.kind==='SCHEMA' : eligible(row));
  const name = row => publicName(row.attribute_key.replace(/[._]+/g,' ')) || t('ap.masterField');
  const kind = row => t(row.subject_kind==='mdm.party'?'ap.masterParty':'ap.masterItem');
  const when = row => stamp(row.effective_from);
  const card = row => el('article',{className:'ap-card ap-publication'},
    el('strong',{text:name(row)+' · '+kind(row)}),
    row.state==='ACTIVE' ? el('p',{text:t('ws.field.version')+' '+digits(row.version)+' · '+t('ws.value.ACTIVE')}) : null,
    el('p',{text:t('ap.masterWhen')+' · '+when(row)+' · '+t('ap.dhaka')}),
    info([row.attribute_key,row.attribute_schema_id,row.review_id,row.subject_kind,row.scope_id].filter(Boolean).join(' · ')));
  const results = [el('h3',{text:t('ap.masterResults')}),...(versions.length?versions.map(card):[t('ap.empty')])];
  if (listing) return wrap(asOfRow(state.at,reload),[request,publish].filter(op=>state.allowed && opState(catalog,op)==='LIVE')
    .map(op=>link({...r,op},'ap-button',opLabel(op))),...results);
  if (state.done) {
    if (asking) return wrap(el('section',{role:'status',className:'ap-publication-result'},
      el('h3',{text:label('ws.value.'+receipt?.state,t('ap.saved'))}),el('p',{text:t('ap.masterSoon')}),proof),
      link({...r,op:source},'ap-button',t('ap.masterPage')),
      el('button',{className:'ap-button',type:'button',text:t('ap.masterRequest'),onclick:()=>{ cache.delete(key); draw(); }}));
    const match = versions.find(v=>v.id===receipt?.subject_ref && v.attribute_schema_id===state.input.attribute_schema_id &&
      v.subject_kind===state.input.subject_kind && v.attribute_key===state.attributeKey &&
      publicationInstant(v.effective_from)===publicationInstant(state.input.effective_from));
    return wrap(el('section',{role:'status',className:'ap-publication-result'},
      el('h3',{text:t(match?'ap.masterResults':'ap.masterWait')}),match ? card(match) : null,proof),
      asOfRow(state.at,reload),match ? el('button',{className:'ap-button',type:'button',text:t('ap.masterSelect'),
        onclick:()=>{ cache.delete(key); draw(); }}) : null);
  }
  if (!state.allowed) return wrap(el('p',{role:'alert',text:t(state.permissionFailed?'ws.err.unavailable':'ap.denied')}),refreshButton,...results);
  if (!Number.isFinite(clock())) return wrap(t('ws.err.unavailable'),refreshButton);
  const pickLabel=t(asking?'ap.masterChoose':'ap.masterSelect');
  const pick = el('select',{required:true,'aria-label':pickLabel},
    el('option',{value:'',text:t('ap.choose')}),choices.map((row,i)=>el('option',{value:String(i),
      text:num(i+1)+' · '+name(row)+' · '+kind(row)+' · '+when(row)})));
  const checked = el('div'), warning=el('p',{role:'alert',hidden:true});
  const submit = el('button',{className:'ap-button',type:'submit',disabled:true,text:title});
  const field = (name,type) => el('label',{className:'ap-field'},t('ws.field.'+name)+(type==='text'?'':' · '+t('ap.dhaka')),
    el('input',{type,name,required:true}),info(name));
  const form = el('form',{className:'ap-publication-form'},el('label',{className:'ap-field'},pickLabel,pick),
    checked,asking ? [field('effective_from','datetime-local'),field('reason','text'),field('valid_until','datetime-local')] : null,
    warning,submit);
  const update = () => {
    const row = choices[pick.value];
    checked.replaceChildren(...(row ? [card(row),asking ? null : el('p',{text:t('ap.masterReview')})].filter(Boolean) : []));
    submit.disabled = !row || !!offline() || !!state.busy || !!state.loading;
  };
  if (asking) {
    const saved=takeDraft();
    if (saved) {
      if (rows.length===state.part.rows.length && saved.revision===revisions({schemas:state.part.rows}) &&
          (!saved.draft.schema || choices.some(row=>row.id===saved.draft.schema))) state.draft=saved.draft;
    }
    const draft=state.draft ??= {};
    for (const input of form.querySelectorAll('input')) {
      input.value=draft[input.name] ?? '';
      input.addEventListener('input',()=>{ draft[input.name]=input.value; });
    }
    const selected=choices.findIndex(row=>row.id===draft.schema);
    if (selected>=0) pick.value=String(selected);
    pick.addEventListener('change',()=>{ draft.schema=choices[pick.value]?.id; });
    update();
  }
  pick.addEventListener('change',update);
  form.addEventListener('connectivity',update);
  form.addEventListener('submit',async e=>{
    e.preventDefault();
    const row = choices[pick.value];
    if (!row || submit.disabled || !form.isConnected || cache.get(key)!==state || !here() || !ready() || state.loading || state.busy || state.done || offline()) return;
    const {attribute_schema_id,subject_kind,scope_id,effective_from,review_id} = row;
    const error = message=>{ warning.hidden=false; warning.textContent=t(message); };
    const input={attribute_schema_id,subject_kind,scope_id,effective_from};
    if (asking) {
      const fields=new FormData(form);
      const start=dhakaInstant(fields.get('effective_from')), end=dhakaInstant(fields.get('valid_until'));
      if (!start || !end || start.getTime()<=clock() || end.getTime()<=clock() ||
          publicationInstant(start.toISOString())<publicationInstant(effective_from)) return error('ap.masterBounds');
      const reason=fields.get('reason').trim();
      if (!reason) return error('ws.err.invalid_request');
      Object.assign(input,{effective_from:start.toISOString(),valid_until:end.toISOString(),reason});
    } else {
      if (!eligible(row)) return error('ap.masterExpired');
      input.review_id=review_id;
    }
    state.input=input;
    state.attributeKey=row.attribute_key;
    pick.disabled=submit.disabled=true;
    const reply=await sendAttempt(state,post,r.op,ws,input,attempts);
    if (!current()) return;
    if (state.done && state.result==='ap.saved') {
      state.receipt=reply.body.receipt;
      delete state.draft;
      clearLists();
      for (const [other,entry] of cache) if (entry!==state && !entry.busy && !entry.done) cache.delete(other);
      if (!asking) state.part=null;
    } else {
      state.done=false;
      state.refused=reply?.status===403?'ap.denied':'ws.err.unavailable';
    }
    if (here() || (state.done && [source,request,publish].includes(activeOp()))) draw();
  });
  return wrap(chip('LIVE'),asOfRow(state.at,reload),
    state.refused ? el('p',{role:'alert',text:t(state.refused)}) : null,
    choices.length ? form : el('p',{className:'ap-note',text:t(asking?'ap.masterNoSchema':'ap.masterNone')}),...results);
}
