// Browser component tests. Only the transport and rows are synthetic. No API or native success is inferred.
async profile => {
  const {mountWorkspace, SCREENS} = await import('/workspace.js');

  const next = profile === 'EN' ? 'BN' : 'EN';
  const section = document.querySelector('#workspace');
  const app = mountWorkspace(section);
  const id = n => '10000000-0000-4000-8000-' + String(n).padStart(12, '0');
  const response = rows => ({status: 200, body: {rows}});
  const status = response([{environment_kind:'DEMO', synthetic_scope:true, production_allowed:false,
    outbound_allowed:false, operational_activation:false, scope_kind:'TENANT'}]);
  const screens = {}, ops = {};
  for (const s of SCREENS) {
    const actions = [...(s.actions ?? []), ...(s.list?.rowActions ?? []), ...(s.extraLists ?? []).flatMap(l => l.rowActions ?? [])];
    screens[s.id] = {ops: actions.map(a => a.op), authority: s.authority};
    for (const a of actions) ops[a.op] = {kind:'command', outcome:'SUPPORTED'};
  }
  const catalog = {visibility:'ALL', screens, ops};
  const workspaces = [1, 2].map(n => ({name: 'Synthetic ' + n, tenant_id:id(100+n), scope_id:id(200+n)}));
  const tick = () => new Promise(resolve => setTimeout(resolve, 0));
  const check = (ok, reason) => { if (!ok) throw Error(reason); };
  const $ = (sel, root=section) => { const el=root.querySelector(sel); check(el, 'missing ' + sel); return el; };
  const cards = op => [...section.querySelectorAll('details[data-op="'+op+'"]')];
  const field = (card, name) => $('[id$="-'+name+'"]', card);
  const set = (card, name, value) => {
    const input = field(card, name);
    if (input.type === 'checkbox') input.checked = value;
    else input.value = value;
    input.dispatchEvent(new Event(input.matches('select,[type=checkbox]') ? 'change' : 'input', {bubbles:true}));
  };
  const submit = async card => { card.open = true; $('button[type=submit]', card).click(); await tick(); };
  const unit = n => ({kind:'UNIT', id:id(n), code:'u'+n, dimension:'MASS'});
  const company = (n,label='Synthetic Co') => ({kind:'ENTITY', id:id(n), label, currency:'XTS', revision:0});
  const chart = (n,state='CURRENT') => ({kind:'CHART', id:id(n), label:'accounts/'+n, state, accounts:4});
  const approval = (n,period=false) => ({kind:'APPROVAL',id:id(30+n),entity_id:id(n),review_id:id(40+n),state:'APPROVED',
    mine:true,used:false, created_at:'2027-01-01T04:14:0'+n+'Z', ...(period
      ? {action_key:'DefineFiscalPeriod', starts_on:'2027-01-01',ends_on:'2027-01-31'}
      : {action_key:'PublishChartOfAccounts',definition_id:id(10+n),revision:'0',effective_from:'2027-01-01'})});
  const publish = 'b04_publish_chart_of_accounts', ask = 'b04_request_chart_approval', period = 'b04_define_fiscal_period';
  const books = [company(1),chart(11),approval(1)];
  const duplicate = n => ({kind:'CASE',id:id(n),first_origin:'first-'+n,second_origin:'second-'+n,state:'OPEN',can_resolve:true});
  const errors = {};
  let scenario;
  async function start(screen, rows) {
    scenario = {rows, writes:[], reads:0, result:{status:422,body:{code:'refused_invalid'}}};
    await app.setProfile(profile);
    app.connect({workspaces, post: async (op, body) => {
      if (op === 'catalog') return {status:200,body:catalog};
      if (op === 'status') return status;
      if (op === 'my_authority') return response(body.input.actions.map(action_key=>({action_key,allowed:true})));
      if (ops[op]) { scenario.writes.push({op,body}); return scenario.result; }
      scenario.reads++;
      if (scenario.fault === 'timeout') throw Error('synthetic timeout');
      if (scenario.fault) return {status:503,body:{code:'unavailable'}};
      return response(scenario.rows);
    }});
    await tick();
    scenario.reads = 0;
    app.show(screen);
    await tick();
  }
  async function test(key, name, run) {
    errors[key] ??= [];
    try { await run(); } catch (e) { errors[key].push(name+' '+e.message); }
  }
  const fillRequest = card => {
    set(card,'account_definition_ref',id(11)); set(card,'effective_from','2027-01-01');
    set(card,'reason','first'); set(card,'valid_until','2030-01-02T12:00');
  };
  for (const name of ['base_uom_id','from_uom_id','to_uom_id','account_definition_ref']) {
    const isChart = name==='account_definition_ref', item = name==='base_uom_id';
    const screen = isChart ? 'b04_ledger' : item ? 'items' : 'units';
    const op = isChart ? ask : item ? 'register_item' : 'publish_conversion';
    const chosen = isChart ? id(11) : name==='to_uom_id' ? id(2) : id(1);
    for (const mode of isChart ? ['removed','ENDED','FUTURE','current'] : ['removed','current']) {
      await test(isChart ? 'IR-UI-02' : 'IR-UI-01',name+' '+mode, async()=>{
        const rows = isChart ? [...books,chart(12)] : [unit(1),unit(2),unit(3)];
        await start(screen,rows);
        const card = () => cards(op)[0];
        if (isChart) fillRequest(card());
        else if (item) { set(card(),'item_name','draft'); set(card(),'item_kind','GOODS'); set(card(),name,chosen); }
        else {
          set(card(),'from_uom_id',id(1)); set(card(),'to_uom_id',id(2)); set(card(),'numerator','5');
          set(card(),'denominator','3'); set(card(),'rounding','HALF_EVEN');
          $('input[type=radio]',card()).click();
        }
        scenario.rows = mode==='current' ? rows : mode==='removed' ? rows.filter(r=>r.id!==chosen) : rows.map(r=>r.id===chosen?{...r,state:mode}:r);
        app.show(screen);
        check($('button[type=submit]',card()).disabled, 'enabled during refresh');
        await tick();
        await submit(card());
        if (mode!=='current') {
          check(scenario.writes.length===0, 'posted stale ID');
          const select = field(card(),name);
          check(select.selectedOptions[0].disabled, 'stale choice still selectable');
          if (mode==='removed') {
            check(select.value==='' && select.selectedOptions[0].text.includes(chosen), 'missing identity');
            check(![...select.options].some(o=>o.value===chosen),'removed id still present');
          } else check(select.value===chosen, 'lost inactive selection');
          check(document.activeElement===select && select.getAttribute('aria-describedby')===$('[role=alert]',card()).id,'unlinked correction');
          check(field(card(),isChart?'effective_from':item?'item_name':'numerator').value===(isChart?'2027-01-01':item?'draft':'5'),'lost draft');
          await app.setProfile(next);
          set(card(),name,isChart?id(12):id(3));
          await submit(card());
        }
        check(scenario.writes.length===1 && scenario.writes[0].body.input[name]===(mode==='current'?chosen:isChart?id(12):id(3)),'reselection');
      });
    }
  }
  for (const usePeriod of [false,true]) for (const reversed of [false,true]) {
    const op = usePeriod ? period : publish;
    await test('IR-UI-BOOKS-01',op+' '+reversed,async()=>{
      const choices = [approval(1,usePeriod),approval(2,usePeriod)];
      const rows = [company(1),company(2),chart(11),chart(12),...choices];
      await start('b04_ledger',reversed ? rows.reverse() : rows);
      check(cards(op).length===2,'missing matching choices');
      const card = cards(op).find(c=>c.closest('article').textContent.includes(id(2)));
      check(card,'same-name entities indistinguishable');
      const text = card.closest('article').textContent;
      check(text.includes('Synthetic Co') && (usePeriod || text.includes('accounts/12')),'wrong label');
      card.open=true;
      check(document.documentElement.scrollWidth<=innerWidth,'overflow');
      await submit(card);
      const input = scenario.writes[0].body.input;
      const expected = usePeriod ? {entity_id:id(2),starts_on:'2027-01-01',ends_on:'2027-01-31',review_id:id(42)}
        : {entity_id:id(2),account_definition_ref:id(12),revision:0,effective_from:'2027-01-01',review_id:id(42)};
      check(Object.keys(input).length===Object.keys(expected).length && Object.entries(expected).every(([k,v])=>input[k]===v),'wrong approved payload');
    });
    for (const bad of ['missing','blank','ambiguous','missingChart']) {
      if (usePeriod && bad==='missingChart') continue;
      await test('IR-UI-BOOKS-01',op+' '+bad,async()=>{
        const entities = bad==='missing' ? [] : bad==='blank' ? [company(1,' ')] : bad==='ambiguous' ? [company(1),company(1,'Other')] : [company(1)];
        const rows = [...entities,...(bad==='missingChart'?[]:[chart(11)]),approval(1,usePeriod)];
        await start('b04_ledger',reversed ? rows.reverse() : rows);
        check(!cards(op).some(c=>c.querySelector('button[type=submit]:enabled')),'unidentified approval usable');
      });
    }
  }
  for (const op of ['resolve_duplicate',publish]) for (const outcome of ['COMMITTED','REPLAYED','refused']) {
    const dup = op==='resolve_duplicate', screen = dup ? 'duplicates' : 'b04_ledger';
    for (const fault of ['503','timeout','departed','resolved','old-page']) {
      if (outcome==='refused' && fault!=='503') continue;
      await test(dup?'IR-UI-03':'IR-UI-BOOKS-02',outcome+' '+fault,async()=>{
        await start(screen,dup?[duplicate(6),duplicate(7)]:books);
        const card = cards(op)[0];
        if (dup) {set(card,'reason','reviewed');set(card,'confirm',true);}
        if (outcome!=='refused') scenario.result={status:200,body:{status:outcome,receipt:{command_receipt_id:'abcd1234-1234-4000-8000-123456789000',
          audit_seq:82,...(dup?{dedup_case_id:id(6),state:'RESOLVED'}:{account_plan_id:id(81)})}}};
        const previous = scenario.rows;
        scenario.rows = fault==='resolved' ? dup?[{...duplicate(6),state:'RESOLVED'}]:[...books.slice(0,2),{...approval(1),used:true}] : [];
        if (fault==='old-page') scenario.rows=previous;
        if (fault==='503'||fault==='timeout') scenario.fault=fault;
        await submit(card);
        const receipts = () => section.querySelectorAll('.ws-good[data-form^="'+op+':"]');
        if (outcome==='refused') {
          check(!receipts().length && scenario.reads===1 && $('.ws-result.ws-bad'),'false receipt');return;
        }
        const confirmed = () => check(receipts().length===1 && receipts()[0].textContent.includes('abcd1234'),'lost or duplicate receipt');
        confirmed();
        check(scenario.reads===2,'unexpected read count');
        if (fault==='old-page') {
          const row = receipts()[0].closest('article');
          check(!row.querySelector('button[type=submit]'),'completed action offered again');
          check(cards(op).length===(dup?1:0),'wrong sibling action removed');
          await app.setProfile(next); confirmed();
          scenario.rows = dup ? [duplicate(7)] : [];
          $('.ws-retry-read').click(); await tick(); confirmed();
          check(scenario.reads===3 && !section.querySelector('.ws-retry-read'),'stale retry did not settle');
        }
        if (scenario.fault) {
          check(section.querySelectorAll('[role=alert]').length===1,'read error count');
          await app.setProfile(next); confirmed();
          scenario.fault=null;
          $('.ws-retry-read').click(); await tick(); confirmed();
          check(scenario.reads===3,'retry must read once');
        }
        check(scenario.writes.length===1,'repost');
        const change=$('#ws-workspace'); change.value='1'; change.dispatchEvent(new Event('change')); await tick();
        check(!receipts().length && !section.textContent.includes('abcd1234'),'receipt leaked');
      });
    }
  }
  await test('IR-UI-BOOKS-02','previous period page',async()=>{
    await start('b04_ledger',[company(1),company(2),approval(1,true),approval(2,true)]);
    scenario.result={status:200,body:{status:'COMMITTED',receipt:{fiscal_period_id:id(82)}}};
    await submit(cards(period)[0]);
    check(cards(period).length===1 && cards(period)[0].closest('article').textContent.includes(id(2)), 'wrong approval locked');
    check(scenario.writes.length===1 && scenario.writes[0].body.input.entity_id===id(1),'wrong period submission');
  });
  for (const outcome of ['COMMITTED','REPLAYED','refused']) await test('IR-UI-BOOKS-03',outcome,async()=>{
    await start('b04_ledger',[...books,company(2,'Second Co')]);
    const card = () => cards(ask)[0], other = () => cards(ask)[1];
    fillRequest(card());
    let finish;
    scenario.result = new Promise(resolve=>{finish=resolve;});
    await submit(card());
    const locked = () => [...card().querySelectorAll('input,select,textarea')].every(i=>i.disabled) && !!card().querySelector('.ws-result[aria-live]');
    const first = locked();
    await app.setProfile(next);
    const second = locked();
    check(!field(other(),'reason').disabled,'sibling locked');
    set(other(),'reason','second');
    finish(outcome==='refused'?{status:422,body:{code:'refused_invalid'}}:{status:200,body:{status:outcome,receipt:{request_id:id(84)}}});
    await tick();
    check(first && second,'pending draft editable');
    check(field(other(),'reason').value==='second' && scenario.writes.length===1 && scenario.writes[0].body.input.reason==='first','changed draft');
    check(!field(card(),'reason').disabled && field(card(),'reason').value===(outcome==='refused'?'first':''),'wrong completion');
  });
  return errors;
}
