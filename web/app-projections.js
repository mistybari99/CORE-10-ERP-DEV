import {sendAttempt,synthetic} from './app-actions.js';
export const projectionRead='read_scoped_projection',projectionWrite='refresh_projection';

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

export function currentReport(list,scope,x) {
  if (!Array.isArray(list?.rows)) return false;
  const same=list.rows.filter(r=>r.scope_id===scope && r.report_key===x.report_key);
  return same.some(r=>r.report_definition_id===x.report_definition_id && r.metric_version_id===x.metric_version_id &&
    r.published_at===x.published_at && r.revision===x.revision) && same.every(r=>r.revision<=x.revision);
}

export function projectionPage(ctx) {
  const {ws,bar,place,el,info,chip,read,active,cache,marker,options,draw,asOfRow,t,num,uuid,publicName,stamp}=ctx;
  const {writing,business,post,attempts}=ctx;
  const key=[ws.tenant_id,business,writing].join('/');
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
    Object.assign(state,{loading:true,failed:null,scope,choices:null,selected:null,result:null,live:false,receipt:null,uncertain:false,saved:false});
    try {
      if (!scope) {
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
      if (op?.kind!=='read' || op.action!=='ReadScopedProjection' || op.outcome!=='SUPPORTED') {
        state.failed='ap.denied';return;
      }
      if (writing) {
        const action=cat.ops?.[projectionWrite];
        if (action?.kind!=='command' || action.action!=='RefreshProjection' || action.outcome!=='SUPPORTED' ||
            !cat.screens?.projection?.ops?.includes(projectionWrite) || cat.ops?.my_authority?.outcome!=='SUPPORTED') {
          state.failed='ap.projOff';return;
        }
        const grants=await read(target,'my_authority',{actions:['RefreshProjection']});
        if (!grants.rows.some(g=>g.action_key==='RefreshProjection' && g.allowed===true)) {
          state.failed='ap.denied';return;
        }
      }
      state.live=true;
      if (cat.ops?.report_definitions?.outcome!=='SUPPORTED') {state.failed='ap.projNames';return;}
      const list=await read(target,'report_definitions');
      if (!Array.isArray(list.rows) || typeof list.complete!=='boolean' || !Number.isFinite(Date.parse(list.as_of))) throw Error();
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
    if (submit && (!writing || !state.live || state.receipt || options.offline?.())) return;
    Object.assign(state,{loading:true,selected:x,result:null,failed:null});
    draw();
    try {
      const target={...ws,scope_id:state.scope};
      if (submit) {
        if (!state.uncertain && !currentReport(await read(target,'report_definitions'),state.scope,x)) {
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
      const latest=await read({...ws,scope_id:state.scope},'report_definitions');
      if (!currentReport(latest,state.scope,x)) {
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
  if (!state.scope) return sheet(...head);
  if (state.live) head.push(chip('LIVE'));
  if (!state.choices) return sheet(...head,alert(state.failed),button('ap.retry',refresh));
  head.push(asOfRow(new Date(state.list.as_of),refresh),state.list.complete?null:t('ap.list.bound'));
  if (!state.choices.length) return sheet(...head,t('ap.empty'));
  const title=x=>{
    // The published metric, never the user-defined report key, identifies the dimension.
    const key=state.list.metrics?.find(m=>m.metric_version_id===x.metric_version_id)?.metric_key;
    return t(key==='METRIC_COVERAGE:LOT'?'ap.projLot':key==='METRIC_COVERAGE:EXPIRY'?'ap.projExpiry':
      key==='METRIC_COVERAGE:SERIAL'?'ap.projSerial':'ap.projReport');
  };
  const pick=el('select',{id:'projection-report'},el('option',{value:'',text:t('ap.choose')}),
    state.choices.map((x,i)=>el('option',{value:x.report_definition_id,
      text:num(i+1)+' · '+title(x)+' · '+stamp(x.published_at)+' · '+t('ap.projVersion')+' '+num(x.revision)})));
  pick.value=state.selected?.report_definition_id??'';
  pick.onchange=()=>{
    const x=state.choices.find(x=>x.report_definition_id===pick.value);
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
