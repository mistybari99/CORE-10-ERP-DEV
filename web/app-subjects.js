// #286. Registration has a unique key, but repeating a commit returns conflict.
// After any ambiguous response, read the registry again before allowing another choice.
import {sendAttempt,synthetic} from './app-actions.js';
export const subjectRead='approval_subjects',subjectWrite='register_approval_subject';
const grant='approval_settings.register_action';
export function subjectReady(catalog) {
  const c=catalog?.ops?.[subjectWrite];
  return c?.kind==='command' && c.action===grant && c.outcome==='SUPPORTED' &&
    [subjectRead,'my_authority'].every(k=>catalog.ops[k]?.kind==='read' && catalog.ops[k].outcome==='SUPPORTED');
}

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
