import {sendAttempt,synthetic} from './app-actions.js';

export const reactivationRead='business_reactivation',reactivationWrite='set_business_reactivation';
const modes=['REFUSE','SUPERSEDE'];

export function reactivationReady(catalog) {
  const command=catalog?.ops?.[reactivationWrite];
  return command?.kind==='command' && command.action==='ConfigureBusinessReactivation' && command.outcome==='SUPPORTED' &&
    catalog.screens?.reactivation?.ops?.includes(reactivationWrite) &&
    [reactivationRead,'my_authority'].every(k=>catalog.ops[k]?.kind==='read' && catalog.ops[k].outcome==='SUPPORTED');
}

export function matchesSetting(row,receipt,input) {
  return !!receipt?.setting_id && row?.setting_id===receipt.setting_id && row.business_id===input.business_id &&
    row.mode===receipt.mode && row.mode===input.mode && row.expected_seq===input.expected_seq+1 &&
    row.expected_seq===Number(receipt.seq);
}

export function reactivationPage(ctx) {
  const {ws,bar,place,el,info,chip,read,post,active,cache,catalog,marker,options,draw,asOfRow,
    t,num,uuid,stamp,publicName,attempts,r}=ctx;
  const writing=r.op===reactivationWrite;
  const key=[ws.tenant_id,ws.scope_id,r.business,r.op].join('/');
  const state=cache.get(key)??{};
  cache.set(key,state);
  const here=()=>active() && state===cache.get(key);
  if (options.languagePicker) bar.append(options.languagePicker());
  const sheet=(...kids)=>[el('div',{className:'ap-shade'},el('section',{className:'ap-sheet'},bar,
    el('div',{className:'ap-form ap-reactivation'},el('strong',{text:place}),...kids)))];
  const action=catalog?.ops?.[reactivationWrite];
  if (!synthetic(marker,ws) || catalog.ops?.[reactivationRead]?.outcome!=='SUPPORTED' || (writing && !reactivationReady(catalog)))
    return sheet(chip('BUILT'),t('ap.ra.off'));
  const button=(k,onclick)=>el('button',{className:'ap-button',type:'button',text:t(k),onclick});
  const alert=k=>el('p',{role:'alert',text:t(k)});
  async function load() {
    if (!here() || state.loading) return;
    state.loading=true;
    state.error=null;
    try {
      const list=await read(ws,reactivationRead);
      if (!Array.isArray(list.rows) || typeof list.complete!=='boolean' || !Number.isFinite(Date.parse(list.as_of)) ||
          !list.rows.every(x=>uuid.test(x?.business_id) && Number.isSafeInteger(x.expected_seq) &&
            (x.expected_seq===0?x.mode===null && x.setting_id===null:x.expected_seq>0 && modes.includes(x.mode) &&
              uuid.test(x.setting_id) && Number.isFinite(Date.parse(x.recorded_at))))) throw Error();
      state.list=list;
      if (writing && !state.receipt) {
        const grants=await read(ws,'my_authority',{actions:[action.action]});
        state.allowed=grants.rows.some(x=>x.action_key===action.action && x.allowed===true);
      }
    } catch(e) {state.error=e?.failure?.failed===403?'ap.denied':'ws.err.unavailable';}
    finally {state.loading=false;if (here()) draw();}
  }
  async function save() {
    if (!here() || state.loading || state.receipt || options.offline?.()) return;
    const attempt={};
    state.loading=true;
    draw();
    const reply=await sendAttempt(attempt,post,reactivationWrite,ws,state.input,attempts).catch(()=>null);
    state.loading=false;
    if (attempt.result==='ap.saved') {
      state.receipt=reply.body.receipt;
      state.reason='';
      state.unknown=false;
      for (const k of cache.keys()) if (k.startsWith(ws.tenant_id+'/') && k.endsWith('/'+reactivationRead)) cache.delete(k);
      if (!here() && ctx.readOpen()) draw();
    } else if (!reply?.status || reply.status===200 || reply.status>=500 && reply.body?.reason!=='stale_expected_version') {
      state.unknown=true;
      if (here()) draw();
      return;
    } else {
      state.unknown=false;
      state.message=reply.status===403?'ap.denied':'ap.ra.changed';
    }
    state.list=null;
    if (here()) {void load();draw();}
  }
  const refresh=()=>{void load();draw();};
  if (!state.list && !state.loading && !state.error) void load();
  if (state.loading) return sheet(el('p',{role:'status',text:t('ap.loading')}));
  if (state.unknown) return sheet(alert('ap.ra.retry'),button('ap.retry',save));
  if (state.error) return sheet(alert(state.error),button('ap.retry',refresh));
  const list=state.list;
  const rows=list.rows.filter(x=>!r.business || x.business_id===r.business);
  const head=[asOfRow(new Date(list.as_of),refresh),list.complete?null:t('ap.list.bound')];
  const name=x=>publicName(x.business_label)||t('ws.field.business_id');
  const card=x=>el('article',{className:'ap-card ap-rule'},el('strong',{text:name(x)}),
    el('p',{text:t('ap.ra.'+(x.mode??'none'))}),x.recorded_at?el('span',{text:stamp(x.recorded_at)}):null,info(x.setting_id??x.business_id));
  if (state.receipt) {
    const current=rows.find(x=>x.business_id===state.input.business_id);
    const exact=matchesSetting(current,state.receipt,state.input);
    return sheet(...head,exact?el('p',{role:'status',text:t('ap.ra.saved')}):alert('ap.ra.unconfirmed'),
      current?card(current):null,button('ap.read.business_reactivation',()=>{cache.delete(key);draw();}));
  }
  if (!writing) return sheet(...head,...(rows.length?rows.map(card):[t('ap.empty')]));
  if (!state.allowed) return sheet(...head,alert('ap.denied'));
  if (!rows.length) return sheet(...head,t('ap.empty'));
  const group=(key,...kids)=>el('fieldset',{},el('legend',{text:t('ux.formGroup.'+key)}),...kids);
  const field=(id,k,control)=>{
    const note=el('small',{hidden:true,text:t('ap.ra.help.'+id)});
    return el('div',{className:'ap-field'},el('div',{className:'ap-field-title'},el('label',{for:id,text:t(k)}),
      el('button',{type:'button',className:'ap-info',text:'ⓘ','aria-label':t('ap.info')+' · '+t(k),'aria-expanded':'false',
        onclick:e=>{note.hidden=!note.hidden;e.currentTarget.setAttribute('aria-expanded',String(!note.hidden));}})),note,control);
  };
  const selected=rows.find(x=>x.business_id===(r.business??state.business));
  const pick=el('select',{id:'company',required:true},el('option',{value:'',text:t('ap.choose')}),
    rows.map((x,i)=>el('option',{value:x.business_id,text:num(i+1)+' · '+name(x)})));
  pick.value=selected?.business_id??'';
  pick.disabled=!!r.business;
  pick.onchange=()=>{state.business=pick.value;state.reason=state.mode=state.message=null;draw();};
  const mode=el('select',{id:'mode',required:true},el('option',{value:'',text:t('ap.choose')}),
    modes.filter(k=>k!==selected?.mode).map(k=>el('option',{value:k,text:t('ap.ra.'+k)})));
  mode.value=state.mode===selected?.mode?'':state.mode??'';
  mode.onchange=()=>{state.mode=mode.value;};
  const reason=el('textarea',{id:'reason',required:true,maxlength:2000,rows:3,oninput:e=>{state.reason=e.target.value;}});
  reason.value=state.reason??'';
  const error=el('p',{role:'alert',text:state.message?t(state.message):''});
  const form=el('form',{className:'ap-form'},
    group('CONTEXT_READBACK',field('company','ws.field.business_id',pick),selected?card(selected):null),
    group('REQUIRED_INPUT',field('mode','ap.ra.mode',mode),field('reason','ws.field.reason',reason)),
    group('CONDITIONAL_INPUT',t('ap.noneFields')),group('OPTIONAL_DETAILS',t('ap.noneFields')),
    el('p',{text:t('ap.ra.note')}),error,
    el('button',{type:'submit',className:'ap-button',disabled:!selected || !!options.offline?.(),text:t('ap.read.set_business_reactivation')}));
  form.onsubmit=e=>{
    e.preventDefault();
    if (!here() || !form.isConnected || !selected || state.loading || options.offline?.()) return;
    if (!modes.includes(mode.value) || mode.value===selected.mode || !reason.value.trim()) {error.textContent=t('ap.ra.invalid');return;}
    state.input={business_id:selected.business_id,mode:mode.value,expected_seq:selected.expected_seq,reason:reason.value.trim()};
    void save();
  };
  return sheet(chip('LIVE'),...head,form);
}
