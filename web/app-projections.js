import {sendAttempt,synthetic} from './app-actions.js';
export const projectionRead='read_scoped_projection',projectionWrite='refresh_projection',reportWrite='publish_report',metricWrite='publish_metric_definition';

export function projectionConfirmed(receipt,reply) {
  return !!receipt?.snapshot_id && !!receipt.command_receipt_id &&
    receipt.snapshot_id===reply?.snapshot_id && receipt.coverage_state===reply.coverage_state &&
    receipt.reason_key===reply.reason_key;
}

export function projectionResult(body,scope,key,published) {
  if (!body || typeof scope!=='string' || typeof key!=='string' || body.scope_id!==scope.toLowerCase() ||
      body.projection_key!==key || !Array.isArray(body.rows) || body.next_cursor!==null) return null;
  const state=body.coverage_state,reason=body.reason_key;
  if (!body.rows.length) return state==='UNKNOWN' && ['NO_METRIC_DEFINITION','NO_SNAPSHOT'].includes(reason)
    ? {state,reason} : null;
  const x=body.rows[0];
  if (body.rows.length!==1 || !x || x.coverage_state!==state || typeof x.source_watermark!=='string') return null;
  // 081 uses api._instant (038), microseconds since the Unix epoch, then the sequence.
  const watermark=/^(-?[0-9]{1,19})#[0-9]+$/.exec(x.source_watermark);
  if (!watermark) return null;
  // 081 looks up by key, which may already refer to a different metric. Preserve the
  // fractional part of the publication time through microseconds when comparing.
  const ms=Date.parse(published);
  if (!Number.isFinite(ms)) return null;
  const fraction=published.match(/\.(\d+)/)?.[1]??'';
  const publication=BigInt(Math.floor(ms/1000))*1000000n+BigInt(fraction.padEnd(6,'0').slice(0,6));
  if (BigInt(watermark[1])<publication) return {state:'UNKNOWN',reason:'NO_SNAPSHOT'};
  const at=Number(BigInt(watermark[1])/1000n);
  if (!Number.isFinite(new Date(at).getTime())) return null;
  if (state==='UNKNOWN') return ['TRACKING_MANDATORY_SOURCE_ABSENT','NO_ELIGIBLE_SET'].includes(reason)
    ? {at,state,reason} : null;
  const {covered_count:covered,eligible_count:eligible,unknown_count:missing,coverage_ratio:ratio}=x;
  if (![covered,eligible,missing].every(n=>Number.isSafeInteger(n) && n>=0) ||
      !eligible || covered+missing!==eligible || ratio?.numerator!==covered || ratio.denominator!==eligible ||
      !(missing ? state==='PARTIAL' && reason==='REQUIRED_SOURCE_NOT_COVERED' : state==='COMPLETE' && reason===null)) return null;
  return {at,state,reason,covered,eligible,missing};
}

// Limited readers can discover current publications without publisher grants.
// Do not use the report key alone to attribute a snapshot to this revision.
export function scopedReports(list,scope) {
  if (!Array.isArray(list?.rows) || typeof list.complete!=='boolean' ||
      !Number.isFinite(Date.parse(list.as_of))) throw Error();
  const seen=new Set();
  return list.rows.map((x,i)=>{
    if (x.scope_id!==scope || typeof x.projection_key!=='string' || !x.projection_key ||
        seen.has(x.projection_key) || !Number.isSafeInteger(x.revision) || x.revision<1 ||
        typeof x.dimension!=='string' || typeof x.published_at!=='string' ||
        !Number.isFinite(Date.parse(x.published_at))) throw Error();
    seen.add(x.projection_key);
    return {...x,report_key:x.projection_key,option:String(i+1)};
  });
}

export function currentReport(list,scope,x) {
  if (!Array.isArray(list?.rows)) return false;
  const same=list.rows.filter(r=>r.scope_id===scope && r.report_key===x.report_key);
  return same.some(r=>r.report_definition_id===x.report_definition_id && r.metric_version_id===x.metric_version_id &&
    r.published_at===x.published_at && r.revision===x.revision) && same.every(r=>r.revision<=x.revision);
}

export function projectionPage(ctx) {
  const {ws,bar,place,el,info,chip,read,active,cache,marker,options,draw,asOfRow,t,num,uuid,publicName,stamp}=ctx;
  const {writing,publishing,metricMode,business,post,attempts}=ctx;
  const key=[ws.tenant_id,business,metricMode?'metric':publishing?'publish':writing].join('/');
  const state=cache.get(key)??{};
  cache.set(key,state);
  const here=()=>active() && cache.get(key)===state;
  if (options.languagePicker) bar.append(options.languagePicker());
  const sheet=(...kids)=>[el('div',{className:'ap-shade'},el('section',{className:'ap-sheet'},bar,
    el('div',{className:'ap-form ap-projections'},el('strong',{text:place}),...kids)))];
  if (!synthetic(marker,ws)) return sheet(chip('BUILT'),t('ap.denied'));
  const button=(k,onclick)=>el('button',{className:'ap-button',type:'button',text:t(k),onclick});
  const failure=e=>e?.failure?.failed===403?'ap.denied':'ws.err.unavailable';
  const alert=k=>el('p',{role:'alert',text:t(k)});
  async function load(scope) {
    if (!here() || state.loading) return;
    Object.assign(state,{loading:true,failed:null,scope,choices:null,selected:null,result:null,receipt:null,uncertain:false,saved:false});
    try {
      if (!scope) {
        if (!business && !writing && !publishing && ctx.discover) {
          const list=await read(ws,'projection_choices').catch(e=>{
            if (e?.failure?.failed===403) return null;
            throw e;
          });
          if (list) {
            if (!Array.isArray(list.rows) || typeof list.complete!=='boolean' ||
                !Number.isFinite(Date.parse(list.as_of))) throw Error();
            const places=new Map();
            for (const x of list.rows) {
              const name=x.scope_kind==='TENANT'?place:publicName(x.label);
              if (uuid.test(x.scope_id) && name) places.set(x.scope_id,name);
            }
            state.bound=!list.complete;
            state.places=places;
            return;
          }
        }
        const {rows}=await read(ws,'work_context');
        const places=new Map(business?[]:[[ws.scope_id,place]]);
        for (const x of rows) if (['CURRENT','PLACE'].includes(x.kind) && uuid.test(x.scope_id) &&
            (!business || x.business_id===business) && x.scope_kind!=='LOCATION' && publicName(x.label?.split(' · ')[0]))
          places.set(x.scope_id,publicName(x.label.split(' · ')[0]));
        state.places=places;
        return;
      }
      const target={...ws,scope_id:scope};
      const cat=await read(target,'catalog');
      const op=cat.ops?.[projectionRead];
      if (!publishing && (op?.kind!=='read' || op.action!=='ReadScopedProjection' || op.outcome!=='SUPPORTED')) {
        state.failed='ap.denied';return;
      }
      if (writing || publishing) {
        const write=metricMode?metricWrite:publishing?reportWrite:projectionWrite;
        const grant=metricMode?'PublishMetricDefinition':publishing?'PublishReport':'RefreshProjection';
        const action=cat.ops?.[write];
        if (action?.kind!=='command' || action.action!==grant || action.outcome!=='SUPPORTED' ||
            !cat.screens?.[metricMode?'metric_publication':publishing?'report_publication':'projection']?.ops?.includes(write) || cat.ops?.my_authority?.outcome!=='SUPPORTED') {
          state.failed='ap.projOff';return;
        }
        const grants=await read(target,'my_authority',{actions:[grant]});
        if (!grants.rows.some(g=>g.action_key===grant && g.allowed===true)) {
          state.failed='ap.denied';return;
        }
      }
      const limited=!writing && !publishing && cat.ops?.projection_choices?.kind==='read' &&
        cat.ops.projection_choices.outcome==='SUPPORTED';
      const source=metricMode?'metric_definitions':'report_definitions';
      let list;
      if (cat.ops?.[source]?.outcome==='SUPPORTED') {
        try {list=await read(target,source);}
        catch(e) {if (!limited || e?.failure?.failed!==403) throw e;}
      }
      if (!list && limited) {
        const choices=await read(target,'projection_choices');
        if (Array.isArray(choices.rows) && choices.rows.some(x=>!Number.isFinite(Date.parse(x?.published_at)))) {
          state.failed='ap.projTimeMissing';return;
        }
        state.choices=scopedReports(choices,scope);
        state.list=choices;
        return;
      }
      if (!list) {state.failed='ap.projNames';return;}
      if (!Array.isArray(list.rows) || typeof list.complete!=='boolean' || !Number.isFinite(Date.parse(list.as_of))) throw Error();
      if (metricMode) {
        if (!Array.isArray(list.formulas)) throw Error();
        state.list=list;
        state.choices=list.formulas.filter(f=>uuid.test(f?.formula_definition_id) &&
          Number.isSafeInteger(f.expected_revision) && f.expected_revision>=0 &&
          Number.isFinite(Date.parse(f.effective_from)) && typeof f.metric_key==='string');
        return;
      }
      const reports=new Map();
      for (const x of list.rows) {
        if (x.scope_id!==scope) continue;
        if (!uuid.test(x.report_definition_id) || !Number.isSafeInteger(x.revision) || x.revision<1 ||
            !Number.isFinite(Date.parse(x.published_at)) || typeof x.report_key!=='string' || !x.report_key) throw Error();
        if ((reports.get(x.report_key)?.revision??0)<x.revision) reports.set(x.report_key,x);
      }
      state.list=list;
      state.choices=[...reports.values()];
    } catch(e) {state.failed=failure(e);}
    finally {state.loading=false;if (here()) draw();}
  }
  async function lookup(x,submit=false) {
    if (!here() || state.loading || !state.choices?.includes(x)) return;
    if (x!==state.selected) Object.assign(state,{receipt:null,saved:false,uncertain:false});
    if (submit && (!writing || state.receipt || options.offline?.())) return;
    Object.assign(state,{loading:true,selected:x,result:null,failed:null});
    draw();
    try {
      const target={...ws,scope_id:state.scope};
      if (submit) {
        if (!currentReport(await read(target,'report_definitions'),state.scope,x)) {
          state.choices=null;state.failed='ap.projChanged';return;
        }
        if (!here() || options.offline?.()) {state.failed='ws.err.unavailable';return;}
        const attempt={};
        const sent=await sendAttempt(attempt,post,projectionWrite,target,{projection_key:x.report_key},attempts);
        if (!attempt.done || attempt.result!=='ap.saved') {
          state.uncertain=!sent?.status || sent.status>=500 || sent.status===200;
          state.failed=sent?.status===403?'ap.denied':state.uncertain?'ap.projRetry':'ap.projOff';
          return;
        }
        state.uncertain=false;
        state.receipt=sent.body.receipt;
        // Drop old read-only results for this tenant. No refresh has to run to read the result.
        for (const k of cache.keys()) if (k.startsWith(ws.tenant_id+'/') && k.endsWith('/false')) cache.delete(k);
        if (!here() && ctx.readOpen()) draw();
      }
      const reply=await read(target,projectionRead,{projection_key:x.report_key});
      const latest=await read(target,x.option?'projection_choices':'report_definitions');
      const current=x.option?scopedReports(latest,state.scope).some(r=>r.report_key===x.report_key &&
        r.dimension===x.dimension && r.revision===x.revision && r.published_at===x.published_at)
        :currentReport(latest,state.scope,x);
      if (!current) {
        state.choices=null;
        state.failed='ap.projChanged';
        return;
      }
      state.result=projectionResult(reply,state.scope,x.report_key,x.published_at);
      if (!state.result) throw Error();
      if (state.receipt) state.saved=projectionConfirmed(state.receipt,reply) && state.result.at!==undefined;
    } catch(e) {state.failed=failure(e);}
    finally {state.loading=false;if (here()) draw();}
  }
  const refresh=()=>{void load(state.scope);draw();};
  if (!state.places && !state.loading && !state.failed) void load(null);
  if (state.loading) return sheet(el('p',{role:'status',text:t('ap.loading')}));
  if (!state.places) return sheet(alert(state.failed),button('ap.retry',refresh));
  if (!state.places.size) return sheet(alert('ap.projNames'),button('ap.retry',refresh));
  const scope=el('select',{id:'projection-place'},el('option',{value:'',text:t('ap.choose')}),
    [...state.places].map(([value,text])=>el('option',{value,text,selected:value===state.scope})));
  scope.value=state.scope??'';
  scope.onchange=()=>{void load(scope.value);draw();};
  const head=[el('label',{className:'ap-field'},t('ap.currentScope'),scope)];
  if (state.bound) head.push(t('ap.list.bound'));
  if (!state.scope) return sheet(...head);
  head.push(chip(state.choices?'LIVE':'BUILT'));
  if (!state.choices) return sheet(...head,alert(state.failed),button('ap.retry',refresh));
  head.push(asOfRow(new Date(state.list.as_of),refresh),state.list.complete?null:t('ap.list.bound'));

  const title=x=>{
    // The published metric, never the user-defined report key, identifies the dimension.
    const key=x.option?'METRIC_COVERAGE:'+x.dimension:metricMode?x.metric_key:state.list.metrics?.find(m=>m.metric_version_id===x.metric_version_id)?.metric_key;
    return t(key==='METRIC_COVERAGE:LOT'?'ap.projLot':key==='METRIC_COVERAGE:EXPIRY'?'ap.projExpiry':
      key==='METRIC_COVERAGE:SERIAL'?'ap.projSerial':'ap.projReport');
  };
  if (publishing) return publishPage({ctx,state,here,sheet,head,title,button,refresh,alert});
  if (!state.choices.length) return sheet(...head,t('ap.empty'));
  const pick=el('select',{id:'projection-report'},el('option',{value:'',text:t('ap.choose')}),
    state.choices.map((x,i)=>el('option',{value:x.option??x.report_definition_id,
      text:num(i+1)+' · '+title(x)+' · '+stamp(x.published_at)+' · '+t('ap.projVersion')+' '+num(x.revision)})));
  pick.value=state.selected?.option??state.selected?.report_definition_id??'';
  pick.onchange=()=>{
    const x=state.choices.find(x=>(x.option??x.report_definition_id)===pick.value);
    if (x) void lookup(x);
    else {state.selected=state.failed=state.result=null;draw();}
  };
  head.push(el('label',{className:'ap-field'},t('ap.projReport'),pick));
  if (!state.selected) return sheet(...head);
  const retry=()=>void lookup(state.selected);
  head.push(info(state.selected.report_key));
  if (state.failed) return sheet(...head,alert(state.failed),
    button('ap.retry',state.uncertain?()=>void lookup(state.selected,true):retry));
  if (state.receipt) head.push(el('p',{className:'ap-refresh-result',role:'status',
    text:t(state.saved?'ap.projSaved':'ap.projNewer')}),info(state.receipt.command_receipt_id));
  const x=state.result;
  return sheet(...head,el('article',{className:'ap-card ap-coverage'},
    el('strong',{text:t('ap.proj.'+x.state)}),
    x.state==='UNKNOWN'?t('ap.empty'):el('p',{text:t('ap.projCounts',{a:num(x.covered),b:num(x.eligible),c:num(x.missing)})}),
    x.reason?el('span',{text:t('ap.proj.'+x.reason)}):null,
    x.at!==undefined?asOfRow(new Date(x.at),retry):button('ap.again',retry)),
    writing && !state.receipt?el('form',{className:'ap-refresh',onsubmit:e=>{
      e.preventDefault();
      if (e.currentTarget.isConnected) void lookup(state.selected,true);
    }},el('button',{type:'submit',className:'ap-button',disabled:!!options.offline?.(),text:t('ap.design.RefreshProjection')})):null);
}

export function publishedReport(list,receipt,input,scope) {
  return list?.rows?.find(x=>x.scope_id===scope && x.report_key===input.report_key &&
    x.report_definition_id===receipt?.report_definition_id && x.metric_version_id===input.metric_version_id &&
    x.revision===input.expected_revision+1 && x.revision===Number(receipt.revision) && Number.isFinite(Date.parse(x.published_at)));
}

export function publishedMetric(list,receipt,input,scope,metricKey) {
  return list?.rows?.find(x=>x.scope_id===scope && x.metric_key===metricKey &&
    x.metric_version_id===receipt?.metric_version_id && x.formula_definition_id===input.formula_definition_id &&
    x.revision===input.expected_revision+1 && x.revision===Number(receipt.revision) && Number.isFinite(Date.parse(x.published_at)));
}

function publishPage({ctx,state,here,sheet,head,title,button,refresh,alert}) {
  const {ws,post,attempts,read,el,info,t,num,uuid,stamp,draw,options,metricMode}=ctx;
  const target={...ws,scope_id:state.scope};
  async function submit() {
    if (!here() || !state.publication || state.loading || options.offline?.()) return;
    const pending=state.publication;
    state.loading=true;
    draw();
    try {
      if (!pending.receipt) {
        const attempt={};
        const reply=await sendAttempt(attempt,post,metricMode?metricWrite:reportWrite,target,pending.input,attempts);
        if (attempt.result!=='ap.saved') {
          pending.error=reply?.status===403?'ap.denied':reply?.status===409?'ap.projChanged':
            !reply?.status || reply.status>=500 || reply.status===200?'ap.projRetry':'ap.projOff';
          return;
        }
        pending.receipt=reply.body.receipt;
        for (const [key,view] of ctx.cache) {
          if (key.startsWith(ws.tenant_id+'/') && !view.publication && !view.loading && !view.uncertain)
            ctx.cache.delete(key);
        }
        if (!here() && ctx.readOpen()) draw();
      }
      const list=await read(target,metricMode?'metric_definitions':'report_definitions');
      pending.row=metricMode?publishedMetric(list,pending.receipt,pending.input,state.scope,pending.metricKey):
        publishedReport(list,pending.receipt,pending.input,state.scope);
      if (!pending.row) pending.error='ap.reportWait';
    } catch {pending.error=pending.receipt?'ap.reportWait':'ap.projRetry';}
    finally {state.loading=false;if (here()) draw();}
  }
  if (state.publication) {
    const {row,receipt,error}=state.publication;
    const reset=()=>{delete state.publication;refresh();};
    const done=button(metricMode?'ap.metricSelect':'ap.projReport',reset);
    if (!row) return sheet(alert(error),receipt?info(metricMode?receipt.metric_version_id:receipt.report_definition_id):null,
      receipt || error==='ap.projRetry'?button('ap.retry',submit):null,error==='ap.projRetry'?null:done);
    return sheet(el('article',{className:'ap-card ap-report-result'},el('strong',{text:t(metricMode?'ap.metricPublished':'ap.reportPublished')}),
      el('span',{text:state.places.get(state.scope)}),el('span',{text:title(row)}),
      el('span',{text:t('ap.projVersion')+' '+num(row.revision)+' · '+stamp(row.published_at)}),
      info([row.report_key??row.metric_key,row.report_definition_id??row.metric_version_id,receipt.command_receipt_id].join(' · '))),done);
  }
  if (metricMode) {
    if (!state.choices.length) return sheet(...head,t('ap.formulaNeed'));
    const formula=el('select',{id:'metric-formula',required:true},el('option',{value:'',text:t('ap.choose')}),
      state.choices.map((x,i)=>el('option',{value:x.formula_definition_id,
        text:num(i+1)+' · '+title(x)+' · '+stamp(x.effective_from)})));
    const selected=()=>state.choices.find(f=>f.formula_definition_id===formula.value);
    const details=el('div',{'aria-live':'polite'});
    formula.onchange=()=>{
      const f=selected();
      details.replaceChildren(...(f?[el('p',{text:t('ap.projVersion')+' '+num(f.expected_revision+1)}),
        info([f.version_key,f.formula_definition_id].join(' · '))]:[]));
    };
    const form=el('form',{className:'ap-form ap-publish-metric'},
      el('label',{className:'ap-field'},t('ap.formulaSelect'),formula),details,
      el('button',{type:'submit',className:'ap-button',text:t('ap.design.PublishMetricDefinition'),disabled:!!options.offline?.()}));
    form.onsubmit=e=>{
      e.preventDefault();
      const f=selected();
      if (!here() || !form.isConnected || !f || state.publication || state.loading || options.offline?.()) return;
      state.publication={input:{formula_definition_id:f.formula_definition_id,expected_revision:f.expected_revision},metricKey:f.metric_key};
      void submit();
    };
    return sheet(...head,form);
  }
  const metrics=(state.list.metrics??[]).filter(m=>m.compatible===true && uuid.test(m.metric_version_id) &&
    Number.isSafeInteger(m.revision) && m.revision>0);
  if (!metrics.length) return sheet(...head,t('ap.metricNeed'));
  const pick=el('select',{id:'report-version',required:true},
    el('option',{value:'',text:t('ap.choose')}),el('option',{value:'new',text:t('ap.reportNew')}),
    state.choices.map((x,i)=>el('option',{value:x.report_definition_id,
      text:num(i+1)+' · '+title(x)+' · '+t('ap.projVersion')+' '+num(x.revision)+' · '+stamp(x.published_at)})));
  const metric=el('select',{id:'report-metric',required:true},el('option',{value:'',text:t('ap.choose')}),
    metrics.map((m,i)=>el('option',{value:m.metric_version_id,
      text:num(i+1)+' · '+title(m)+' · '+t('ap.projVersion')+' '+num(m.revision)})));
  const detail=el('div',{'aria-live':'polite'});
  const prior=()=>state.choices.find(x=>x.report_definition_id===pick.value);
  pick.onchange=()=>detail.replaceChildren(...(prior()?[info(prior().report_key)]:[]));
  const form=el('form',{className:'ap-form ap-publish-report'},
    el('label',{className:'ap-field'},t('ap.projReport'),pick),detail,
    el('label',{className:'ap-field'},t('ap.metricSelect'),metric),
    el('p',{text:t('ap.reportNotice')}),
    el('button',{className:'ap-button',type:'submit',text:t('ap.design.PublishReport'),disabled:!!options.offline?.()}));
  form.onsubmit=e=>{
    e.preventDefault();
    if (!here() || !form.isConnected || state.publication || state.loading || options.offline?.()) return;
    const old=prior();
    if ((!old && pick.value!=='new') || !metrics.some(m=>m.metric_version_id===metric.value)) return;
    // 081 takes a stable key, not a display name. Allocate it once per new report.
    state.publication={input:{report_key:old?.report_key??crypto.randomUUID(),
      metric_version_id:metric.value,expected_revision:old?.revision??0}};
    void submit();
  };
  return sheet(...head,form);
}
