import {sendAttempt,synthetic} from './app-actions.js';

export const scenarioRead='scenario_runs',scenarioWrite='run_scenario';
export const impactRead='impact_previews',impactWrite='create_impact_preview';
export const trackingRead='tracking_versions',trackingWrite='enable_tracking_synthetic';
const modes=['UNTRACKED','OPTIONAL','REQUIRED'], dimensions=['LOT','EXPIRY','SERIAL','BATCH'];
const facts=['yes','no','unknown'];

export function scenarioInput(dimension,base,trial,cases) {
  if (!dimensions.includes(dimension) || !modes.includes(base) || !modes.includes(trial) ||
      !cases.length || cases.length>1000 || !cases.every(c=>facts.includes(c.mandatory) && facts.includes(c.evidence))) return null;
  const value=k=>k==='unknown'?null:k==='yes';
  return JSON.stringify({dimension,base:{dimension,mode:base},trial:{dimension,mode:trial},
    cases:cases.map((c,i)=>({case_id:String(i+1),dimension,mandatory:value(c.mandatory),complete_evidence:value(c.evidence)}))});
}

export function comparableRun(x) {
  return ['AVAILABLE','PARTIAL'].includes(x?.coverage) &&
    [x.comparable,x.changed,x.unknown].every(n=>Number.isSafeInteger(n) && n>=0) &&
    x.comparable>0 && x.changed<=x.comparable && (x.unknown===0)===(x.coverage==='AVAILABLE');
}

// 126 omits proposed payloads. Bind only our own confirmed inputs to server previews.
export function trackingInput(scope,preview,target,history) {
  if (!target || !preview || preview.scope_id!==scope || preview.run_id!==target.run_id ||
      preview.coverage_state!=='COMPLETE' || preview.expired!==false ||
      !Array.isArray(history?.rows) || typeof history.complete!=='boolean' ||
      !(Date.parse(preview.expires_at)>Date.parse(history.as_of)) ||
      !(Date.parse(target.effective_from)>Date.parse(history.as_of)) ||
      !dimensions.includes(target.dimension) || !modes.includes(target.mode)) return null;
  const versions=history.rows.filter(x=>x.scope_id===scope && x.dimension===target.dimension);
  if ((!versions.length && !history.complete) ||
      !versions.every(x=>Number.isSafeInteger(x.version) && x.version>0)) return null;
  const expected_version=Math.max(0,...versions.map(x=>x.version));
  const {policy_version_id,dimension,mode,effective_from}=target;
  return {policy_version_id,dimension,mode,effective_from,expected_version};
}

// 122 returns the same order as 083 (created_at DESC, id). A run is not part of
// the target hash. A newer partial result must also hide the older complete one.
export function trackingChoices(rows,scope,lookup,versions) {
  const seen=new Set(), choices=[];
  for (const x of rows) {
    const i=lookup(x.preview_id);
    if (!i || x.scope_id!==scope || x.expired!==false || x.run_id!==i.run_id) continue;
    const key=JSON.stringify([i.policy_version_id,i.dimension,i.mode,i.effective_from]);
    if (seen.has(key)) continue;
    seen.add(key);
    const input=trackingInput(scope,x,i,versions);
    if (input) choices.push([x,input]);
  }
  return choices;
}

export function appliedVersion(x,scope,id,input) {
  return x.scope_id===scope && x.tracking_version_id===id && x.dimension===input.dimension &&
    x.mode===input.mode && x.policy_version_id===input.policy_version_id &&
    Date.parse(x.effective_from)===Date.parse(input.effective_from) && x.version===input.expected_version+1;
}

export function scenarioPage(ctx) {
  const {ws,bar,place,el,info,chip,read,post,active,cache,marker,options,draw,asOfRow,
    t,num,uuid,stamp,publicName,attempts,op}=ctx;
  const {business,targets}=ctx;
  const cacheKey=name=>[ws.tenant_id,ws.scope_id,business,name].join('/');
  const targetKey=id=>[ws.tenant_id,state.scope,id].join('/');
  const key=cacheKey(op);
  const state=cache.get(key)??{};
  cache.set(key,state);
  const here=()=>active() && state===cache.get(key);
  const impact=op===impactWrite || op===impactRead;
  const tracking=op===trackingRead || op===trackingWrite;
  const writing=op===scenarioWrite || op===impactWrite || op===trackingWrite;
  const history=tracking?trackingRead:impact?impactRead:scenarioRead;
  if (options.languagePicker) bar.append(options.languagePicker());
  const sheet=(...kids)=>[el('div',{className:'ap-shade'},el('section',{className:'ap-sheet'},bar,
    el('div',{className:'ap-form ap-scenarios'},el('strong',{text:place}),...kids)))];
  const button=(k,onclick)=>el('button',{className:'ap-button',type:'button',text:t(k),onclick});
  const warning=k=>el('p',{role:'alert',text:t(k)});
  const picker=(id,label,items,value,onchange)=>{
    const select=el('select',{id,required:true},el('option',{value:'',text:t('ap.choose')}),
      items.map(([value,text])=>el('option',{value,text})));
    select.value=value??'';
    select.onchange=()=>onchange(select.value);
    return field(id,t(label),select,'ap.sc.help.'+id.split('-')[0]);
  };
  const field=(id,label,control,hint)=>{
    const help=el('small',{className:'ap-infotext',hidden:true,text:t(hint)});
    const toggle=el('button',{type:'button',className:'ap-info','aria-label':t('ap.info')+' · '+label,
      'aria-expanded':'false',text:'ⓘ',onclick:()=>{help.hidden=!help.hidden;toggle.setAttribute('aria-expanded',String(!help.hidden));}});
    return el('div',{className:'ap-field'},el('div',{className:'ap-field-title'},
      el('label',{for:id,text:label}),toggle),help,control);
  };
  const group=(name,...kids)=>el('fieldset',{},el('legend',{text:t('ux.formGroup.'+name)}),...kids);
  const menu=(id,label,values,object,field)=>picker(id,label,values.map(k=>[k,t('ap.sc.'+k)]),object[field],v=>{object[field]=v;});
  if (!synthetic(marker,ws)) return sheet(chip('BUILT'),t('ap.denied'));
  async function load(scope) {
    if (!here() || state.loading) return;
    if (state.scope!==scope || !state.draft) state.draft={cases:[{}]};
    Object.assign(state,{scope,loading:true,error:null,list:null,restored:null});
    try {
      if (!scope) {
        const choices=new Map(business?[]:[[ws.scope_id,place]]);
        const {rows}=await read(ws,'work_context');
        for (const x of rows) if (['CURRENT','PLACE'].includes(x.kind) && uuid.test(x.scope_id) && (!business || x.business_id===business) && x.scope_kind!=='LOCATION') {
          const label=publicName(x.label?.split(' · ')[0]);
          if (label) choices.set(x.scope_id,label);
        }
        state.choices=choices;
        return;
      }
      const target={...ws,scope_id:scope};
      const catalog=await read(target,'catalog');
      if (catalog.ops?.[history]?.outcome!=='SUPPORTED' || (writing && catalog.ops?.[tracking?impactRead:scenarioRead]?.outcome!=='SUPPORTED')) {state.error='ap.denied';return;}
      if (writing) {
        const action=catalog.ops[op];
        if (action?.kind!=='command' || action.outcome!=='SUPPORTED' || action.action!==(tracking?'EnableTracking':impact?'CreateImpactPreview':'RunScenario') ||
            !catalog.screens?.[tracking?'tracking_history':impact?'impact':'scenarios']?.ops?.includes(op) || catalog.ops.my_authority?.outcome!=='SUPPORTED') {
          state.error='ap.sc.off';return;
        }
        const grants=await read(target,'my_authority',{actions:[action.action]});
        if (!grants.rows.some(g=>g.action_key===action.action && g.allowed===true)) {state.error='ap.denied';return;}
      }
      const list=await read(target,history);
      if (tracking) {
        if (!Array.isArray(list.rows) || typeof list.complete!=='boolean' || !Number.isFinite(Date.parse(list.as_of))) throw Error();
        if (writing) {
          const previews=await read(target,impactRead);
          if (!Array.isArray(previews.rows) || typeof previews.complete!=='boolean') throw Error();
          state.previews=previews;
          const op=catalog.ops.preview_targets;
          if (op?.kind==='read' && op.outcome==='SUPPORTED') {
            const details=await read(target,'preview_targets');
            if (!Array.isArray(details.rows) || typeof details.complete!=='boolean' ||
                !Number.isFinite(Date.parse(details.as_of))) throw Error();
            state.restored=details;
          }
        }
        state.list=list;
        return;
      }
      if (impact) {
        if (!Array.isArray(list.rows) || !Array.isArray(list.policies) || typeof list.complete!=='boolean' ||
            !Number.isFinite(Date.parse(list.as_of))) throw Error();
        if (writing) {
          const runs=await read(target,scenarioRead);
          if (!Array.isArray(runs.rows) || typeof runs.complete!=='boolean') throw Error();
          state.runs=runs.rows.filter(x=>x.scope_id===scope && uuid.test(x.run_id) && Number.isFinite(Date.parse(x.recorded_at)));
          list.complete=list.complete && runs.complete;
        }
        state.list=list;
        return;
      }
      if (!Array.isArray(list.rows) || !Array.isArray(list.models) || typeof list.complete!=='boolean' ||
          !Number.isFinite(Date.parse(list.as_of))) throw Error();
      if (!list.models.some(m=>m.formula_version_id===state.draft.model && Number.isFinite(Date.parse(m.effective_from))))
        delete state.draft.model;
      state.list=list;
    } catch(e) {state.error=e?.failure?.failed===403?'ap.denied':'ws.err.unavailable';}
    finally {state.loading=false;if (here()) draw();}
  }
  const refresh=()=>{void load(state.scope);draw();};
  async function submit() {
    if (!here() || !state.pending || state.loading || options.offline?.()) return;
    const pending=state.pending, target={...ws,scope_id:state.scope};
    state.loading=true;
    draw();
    try {
      if (!pending.receipt) {
        if (tracking && !pending.sent) {
          const versions=await read(target,trackingRead);
          const fresh=await read(target,impactRead);
          const check=trackingChoices(fresh.rows.filter(validPreview),state.scope,id=>targets.get(targetKey(id)),versions)
            .find(([x])=>x.preview_id===pending.previewId)?.[1];
          if (!here() || options.offline?.() || !check || JSON.stringify(check)!==JSON.stringify(pending.input)) {
            pending.error='ap.sc.changed';return;
          }
        }
        pending.sent=true;
        const attempt={};
        const reply=await sendAttempt(attempt,post,op,target,pending.input,attempts);
        if (attempt.result!=='ap.saved') {
          pending.error=tracking && reply?.body?.reason==='stale_expected_version'?'ap.sc.changed':reply?.status===403?'ap.denied':!reply?.status || reply.status>=500 || reply.status===200?'ap.sc.retry':'ap.sc.invalid';
          return;
        }
        pending.receipt=reply.body.receipt;
        cache.delete(cacheKey(history));
        const dependent=cache.get(cacheKey(impact?trackingWrite:impactWrite));
        if (!tracking && dependent && !dependent.pending) dependent.stale=true;
        if (!here() && ctx.historyOpen()) draw();
      }
      const list=await read(target,history);
      const {receipt:r,input}=pending;
      if (tracking) {
        pending.row=list.rows.find(x=>uuid.test(r.tracking_version_id) && uuid.test(x.preview_id) &&
          appliedVersion(x,state.scope,r.tracking_version_id,input));
        if (!pending.row) pending.error='ap.sc.wait';
        else for (const [key,i] of targets) {
          if (key.startsWith(targetKey('')) && i.dimension===input.dimension && i.mode===input.mode &&
              i.policy_version_id===input.policy_version_id && i.effective_from===input.effective_from) targets.delete(key);
        }
        return;
      }
      if (impact) {
        pending.row=list.rows.find(x=>validPreview(x) && x.preview_id===r.preview_id && x.run_id===input.run_id);
        if (!pending.row) pending.error='ap.sc.wait';
        else {
          targets.set(targetKey(r.preview_id),input);
          const view=cache.get(cacheKey(trackingWrite));
          if (view && !view.pending) view.stale=true;
          if (!here() && ctx.historyOpen()) draw();
        }
        return;
      }
      pending.row=list.rows.find(x=>x.scope_id===state.scope && uuid.test(r.run_id) && x.run_id===r.run_id &&
        x.scenario_key===input.scenario_key && x.formula_version_id===input.formula_version_id && x.coverage===r.coverage &&
        ['changed','unknown','comparable'].every(k=>x[k]===r[k]) && Number.isFinite(Date.parse(x.recorded_at)));
      if (!pending.row) pending.error='ap.sc.wait';
    } catch {pending.error=pending.receipt?'ap.sc.wait':'ap.sc.retry';}
    finally {state.loading=false;if (here()) draw();}
  }
  const validPreview=x=>x.scope_id===state.scope && uuid.test(x.preview_id) && uuid.test(x.run_id) &&
    ['COMPLETE','PARTIAL','UNKNOWN'].includes(x.coverage_state) && typeof x.expired==='boolean' &&
    Number.isFinite(Date.parse(x.created_at)) && Number.isFinite(Date.parse(x.expires_at));
  const preview=x=>el('article',{className:'ap-card ap-impact'},
    el('strong',{text:t('ap.sc.'+x.coverage_state)}),el('span',{text:stamp(x.created_at)}),
    el('span',{text:t(x.expired?'ap.sc.expired':'ap.sc.until')+' · '+stamp(x.expires_at)}),
    el('p',{text:t('ap.sc.note')}),info(x.preview_id));
  const version=x=>el('article',{className:'ap-card ap-tracking'},
    el('strong',{text:t('ap.sc.'+x.dimension)+' · '+t('ap.sc.'+x.mode)}),
    el('span',{text:t('ap.sc.version')+' '+num(x.version)}),
    el('span',{text:t('ws.field.effective_from')+' · '+stamp(x.effective_from)+' · '+t('ap.dhaka')}),
    info(x.tracking_version_id));
  const card=x=>el('article',{className:'ap-card ap-run'},el('strong',{text:stamp(x.recorded_at)}),
    comparableRun(x)?el('p',{text:t('ap.sc.counts',{changed:num(x.changed),known:num(x.comparable),unknown:num(x.unknown)})}):t('ap.sc.none'),
    info(x.run_id));
  if (state.stale && !state.loading && !state.pending) {
    state.stale=false;
    void load(state.scope);
  }
  if (!state.choices && !state.loading && !state.error) void load(null);
  if (state.loading) return sheet(el('p',{role:'status',text:t('ap.loading')}));
  if (!state.choices) return sheet(warning(state.error),button('ap.retry',refresh));
  if (state.pending) {
    const {receipt,row,error}=state.pending;
    const reset=button('ap.read.'+history,()=>{state.pending=null;if (row) state.draft={cases:[{}]};refresh();});
    return sheet(state.choices.get(state.scope),row?(tracking?version(row):impact?preview(row):card(row)):warning(error),
      tracking && row && row.preview_id!==state.pending.previewId?t('ap.sc.serverPreview'):null,
      receipt && !row?info(tracking?receipt.tracking_version_id:impact?receipt.preview_id:receipt.run_id):null,!row && (receipt || error==='ap.sc.retry')?button('ap.retry',submit):null,
      error==='ap.sc.retry'?null:reset);
  }
  if (!state.choices.size) return sheet(warning('ap.denied'),button('ap.retry',refresh));
  const head=[group('CONTEXT_READBACK',picker('scenario-place','ap.currentScope',[...state.choices],state.scope,v=>{void load(v);draw();}))];
  if (!state.scope) return sheet(...head);
  if (!state.list) return sheet(...head,warning(state.error),button('ap.retry',refresh));
  const list=state.list;
  head.push(chip('LIVE'),asOfRow(new Date(list.as_of),refresh),list.complete?null:t('ap.list.bound'));
  if (tracking) {
    if (!writing) {
      const versions=list.rows.filter(x=>x.scope_id===state.scope && dimensions.includes(x.dimension) &&
        modes.includes(x.mode) && Number.isSafeInteger(x.version) && Number.isFinite(Date.parse(x.effective_from)));
      return sheet(...head,...(versions.length?versions.map(version):[t('ap.empty')]));
    }
    const choices=trackingChoices(state.previews.rows.filter(validPreview),state.scope,id=>targets.get(targetKey(id)),list);
    if (!state.previews.complete) head.push(t('ap.list.bound'));
    // A restored preview lacks the exact effective instant. Never put it into
    // the session map used for submission, even when the policy still matches.
    if (state.restored) {
      const byId=new Map(state.previews.rows.filter(validPreview).map(x=>[x.preview_id,x]));
      if (!state.restored.complete) head.push(t('ap.list.bound'));
      for (const x of state.restored.rows) {
        const p=byId.get(x?.preview_id);
        if (!p || p.expired || x.scope_id!==state.scope || x.run_id!==p.run_id ||
            x.coverage_state!==p.coverage_state || x.expires_at!==p.expires_at ||
            !(Date.parse(p.expires_at)>Date.parse(state.restored.as_of)) ||
            !dimensions.includes(x.dimension) || !modes.includes(x.mode) ||
            targets.has(targetKey(p.preview_id))) continue;
        head.push(el('article',{className:'ap-card ap-restored'},
          el('strong',{text:t('ap.sc.'+x.dimension)+' · '+t('ap.sc.'+x.mode)}),
          el('span',{text:t('ap.sc.'+p.coverage_state)}),
          el('span',{text:t('ap.sc.until')+' · '+stamp(p.expires_at)+' · '+t('ap.dhaka')}),
          el('p',{text:t('ap.sc.restoreNote')}),info(p.preview_id)));
      }
    }
    if (!choices.length) return sheet(...head,t('ap.sc.trackingNeed'));
    const choose=id=>choices.find(([x])=>x.preview_id===id);
    const selected=choose(state.draft.preview);
    const form=el('form',{className:'ap-form ap-track-form'},
      group('REQUIRED_INPUT',picker('target','ap.sc.target',choices.map(([x,i])=>[x.preview_id,
        t('ap.sc.'+i.dimension)+' · '+t('ap.sc.'+i.mode)+' · '+stamp(i.effective_from)]),selected?.[0].preview_id,
        value=>{state.draft.preview=value;draw();}),
        selected?el('p',{text:t('ap.sc.until')+' · '+stamp(selected[0].expires_at)+' · '+t('ap.dhaka')}):null),
      group('CONDITIONAL_INPUT',el('small',{text:t('ap.noneFields')})),
      group('OPTIONAL_DETAILS',el('small',{text:t('ap.noneFields')})),
      el('p',{text:t('ap.sc.applyNote')}),
      el('button',{className:'ap-button',type:'submit',text:t('ap.read.enable_tracking_synthetic'),disabled:!selected || !!options.offline?.()}));
    form.onsubmit=e=>{
      e.preventDefault();
      if (!here() || !form.isConnected || !selected || state.loading || state.pending || options.offline?.()) return;
      state.pending={input:selected[1],previewId:selected[0].preview_id};
      void submit();
    };
    return sheet(...head,form);
  }
  if (impact) {
    const previews=list.rows.filter(validPreview);
    if (!writing) return sheet(...head,...(previews.length?previews.map(preview):[t('ap.empty')]));
    const runs=state.runs, d=state.draft;
    const policies=list.policies.filter(p=>uuid.test(p.policy_version_id) && Number.isFinite(Date.parse(p.effective_from)));
    if (!runs.length || !policies.length) return sheet(...head,t('ap.sc.need'));
    const at=el('input',{id:'impact-time',type:'datetime-local',required:true,value:d.at,oninput:e=>{d.at=e.target.value;}});
    const error=el('p',{role:'alert'});
    const form=el('form',{className:'ap-form ap-impact-form'},
      group('REQUIRED_INPUT',
        picker('comparison','ap.sc.comparison',runs.map((x,i)=>[x.run_id,num(i+1)+' · '+stamp(x.recorded_at)]),d.run,v=>{d.run=v;}),
        picker('policy','ap.sc.policy',policies.map((x,i)=>[x.policy_version_id,num(i+1)+' · '+stamp(x.effective_from)]),d.policy,v=>{d.policy=v;}),
        menu('dimension','ap.sc.dimension',dimensions,d,'dimension'),menu('trial','ap.sc.trial',modes,d,'trial'),
        field('impact-time',t('ws.field.effective_from')+' · '+t('ap.dhaka'),at,'ap.sc.time')),
      group('CONDITIONAL_INPUT',el('small',{text:t('ap.noneFields')})),
      group('OPTIONAL_DETAILS',el('small',{text:t('ap.noneFields')})),
      el('p',{text:t('ap.sc.note')}),error,
      el('button',{className:'ap-button',type:'submit',text:t('ap.design.CreateImpactPreview'),disabled:!!options.offline?.()}));
    form.onsubmit=e=>{
      e.preventDefault();
      if (!here() || !form.isConnected || state.loading || state.pending || options.offline?.()) return;
      const start=ctx.dhakaInstant(at.value);
      if (!start || +start<=Date.parse(list.as_of) || !runs.some(x=>x.run_id===d.run) ||
          !policies.some(x=>x.policy_version_id===d.policy) || !dimensions.includes(d.dimension) || !modes.includes(d.trial)) {
        error.textContent=t('ap.sc.invalid');return;
      }
      state.pending={input:{run_id:d.run,policy_version_id:d.policy,dimension:d.dimension,mode:d.trial,effective_from:start.toISOString()}};
      void submit();
    };
    return sheet(...head,form);
  }
  const rows=list.rows.filter(x=>x.scope_id===state.scope && uuid.test(x.run_id) && Number.isFinite(Date.parse(x.recorded_at)));
  if (!writing) return sheet(...head,...(rows.length?rows.map(card):[t('ap.empty')]));
  const models=list.models.filter(x=>uuid.test(x.formula_version_id) && Number.isFinite(Date.parse(x.effective_from)));
  if (!models.length) return sheet(...head,t('ap.sc.noModel'));
  const d=state.draft;
  const form=el('form',{className:'ap-form ap-run-form'},
    group('REQUIRED_INPUT',picker('model','ap.sc.model',models.map((x,i)=>[x.formula_version_id,num(i+1)+' · '+stamp(x.effective_from)]),d.model,v=>{d.model=v;}),
    menu('dimension','ap.sc.dimension',dimensions,d,'dimension'),menu('base','ap.sc.base',modes,d,'base'),
    menu('trial','ap.sc.trial',modes,d,'trial'),
    d.cases.map((c,i)=>el('fieldset',{},el('legend',{text:t('ap.sc.case')+' '+num(i+1)}),
      menu('mandatory-'+i,'ap.sc.mandatory',facts,c,'mandatory'),menu('evidence-'+i,'ap.sc.evidence',facts,c,'evidence'),
      d.cases.length>1?button('ap.sc.remove',()=>{d.cases.splice(i,1);draw();}):null))),
    group('CONDITIONAL_INPUT',el('small',{text:t('ap.noneFields')})),
    group('OPTIONAL_DETAILS',d.cases.length<1000?button('ap.sc.add',()=>{d.cases.push({});draw();}):t('ap.noneFields')),
    el('p',{text:t('ap.sc.note')}),el('button',{type:'submit',className:'ap-button',text:t('ap.design.RunScenario'),disabled:!!options.offline?.()}));
  form.onsubmit=e=>{
    e.preventDefault();
    const model_input=scenarioInput(d.dimension,d.base,d.trial,d.cases);
    if (!model_input || !models.some(x=>x.formula_version_id===d.model) || !here() || !form.isConnected ||
        state.pending || state.loading || options.offline?.()) return;
    state.pending={input:{scenario_key:crypto.randomUUID(),formula_version_id:d.model,model_input}};
    void submit();
  };
  return sheet(...head,form);
}
