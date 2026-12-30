// A shop's running cost that was recorded wrongly is taken back (C10-PURCHASE's 172; Center K-167 (8), K-168 (4)). From the list to the books through the production
// route, as the person who may do so sees it: the reads are 198.
//   * the list says of each cost whether it can be taken back, why not, and into whose drawer the money goes: the one that paid while it runs, else any running one;
//   * another person agrees; whoever recorded it, wrote its voucher or keeps one of the two drawers is told before the vote that theirs does not count;
//   * what changed since the request (the drawer closed, a payment came) is said, and nobody is offered to finish it;
//   * a cost still owed, one the owner paid, and one the bank paid, which needs the bank's own paper (app-expense-moved.test.mjs).
import assert from 'node:assert/strict';
import {createHash, randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import test from 'node:test';
import {PAYMENTS_OPS} from '../src/ops-payments.ts';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {moneyFixtures, ROUTE_MEMBERS} from '../ui/tests/lib-ui-money.mjs';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {CONSOLE_SCREENS, createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';

const OPS=['open_expense_voucher','register_expense_voucher','request_operating_expense_approval','b04_record_operating_expense'];
if (process.argv.length===2) {
  const OPS=['b04_reverse_operating_expense','request_expense_reversal_approval'];
  test('Taking a running cost back is wired: two commands, both behind the list',async()=>{
    for(const op of OPS){assert.deepEqual(PAYMENTS_OPS[op].requiresReads,['operating_expenses'],op);assert.ok(CONSOLE_SCREENS.b04_tenders.ops[op],op);}
    assert.ok(CONSOLE_SCREENS.b04_tenders.authority.includes('ReverseOperatingExpense'));
    const at='2026-12-24T10:00:00Z',U='00000000-0000-4000-8000-000000000001',seen=[];
    const route=createWorkspaceConsoleRoute({visibility:'BUILT',built:async()=>new Set(['status','operating_expenses',...OPS]),command:async x=>{seen.push(x.op??x.operation);return {status:'RECORDED',receipt:{}};}});
    const send=(op,input)=>route({method:'POST',path:'/api/v1/workspace/'+op,authorization:'synthetic',body:{tenant_id:U,scope_id:U,idempotency_key:'k-1',input}});
    for(const [op,more] of [[OPS[0],{}],[OPS[1],{valid_until:at}]]){
      const good={expense_id:U,reason:'Synthetic: typed twice',custodian_id:U,...more};
      for(const bad of [{expense_id:undefined},{expense_id:'x'},{reason:undefined},{reason:5},{reason:' padded'},{custodian_id:'x'},{amount:'1'},{expense_voucher_id:U}]){
        const r=await send(op,JSON.parse(JSON.stringify({...good,...bad})));assert.equal(r.status,400,op+JSON.stringify(bad));}}
    assert.deepEqual(seen,[]);
  });
  test('A running cost is taken back by one person with the agreement of another, through the route',()=>{
    const result=JSON.parse(execFileSync('python3',['-c',String.raw`
import sys, subprocess, tempfile
from pathlib import Path
sys.path.insert(0,'ui/tests')
import run_pg
with tempfile.TemporaryDirectory(prefix='core10-back-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_back')
        psql(run_pg.migration_sql(Path('migrations')),db='app_back')
        subprocess.run(['node','tests/app-expense-back.test.mjs',str(sock),'app_back'],check=True)
    finally:
        subprocess.run([*run_pg.docker,'stop',cid],check=True,stdout=subprocess.DEVNULL,env=run_pg.env)
`],{encoding:'utf8'}));
    assert.equal(result.back,'pass');
  });
} else {
  await exercise(...process.argv.slice(2));
}

async function exercise(socketDir,database) {
  const members=['maker','owner','manager','boss','boss2','till','till2','clerk','bank','nobody',...ROUTE_MEMBERS];
  const H=await uiHarness('eb',[...members,'outsider'],{socketDir,database});
  const {admin,w,bearer,verify,key,S,P}=H;
  try {
    const {A,B}=await H.setup({A:members,B:['outsider']});
    await H.normalMode();
    const fixture=await moneyFixtures(H,A);      // no approval setting is made: an expense goes by the default route (132), one other person
    const entity=await fixture.entity();
    const now=(ms=0)=>new Date(Date.now()+ms).toISOString(),until=()=>now(3600000),wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
    const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify));
    const call=async(who,op,input,scope=A.R,extra={})=>route({method:'POST',path:'/api/v1/workspace/'+op,
      authorization:await bearer(who),body:{tenant_id:A.T,scope_id:scope,input,...extra}});
    const send=(who,op,input,scope,k=key(op))=>call(who,op,input,scope,{idempotency_key:k});
    const done=async(who,op,input,scope,k)=>{const r=await send(who,op,input,scope,k);assert.equal(r.status,200,op+' '+JSON.stringify(r.body));return r.body.receipt;};
    const refused=async(r,status,reason)=>{const x=await r;assert.deepEqual([x.status,x.body.reason],[status,reason],JSON.stringify(x.body));};
    const read=async(who,op,input,scope)=>{const r=await call(who,op,input,scope);assert.equal(r.status,200,op+' '+JSON.stringify(r.body));return r.body;};
    const closed=async(whos,op,input,scope)=>{for(const who of whos)assert.equal((await call(who,op,input,scope)).status,403,who+' '+op);};
    const quiet=async fn=>{const c=await H.census();await fn();const d=H.delta(c,await H.census());
      for(const t of ['fin.expense_reversal','fin.expense_voucher','pay.tender','fin.open_item','ops.evidence_artifact','fin.journal','ops.command_receipt','pol.effect_enforcement','pol.action_request'])
        assert.equal(d[t],undefined,t);};

    // ---- one entity, a business with two shops; who is paid, accounts, an open period
    const grantAt=(who,action,scope)=>admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
      VALUES (${randomUUID()},${A.T},1,${A.vf},${A.vf},${A.m[who]},${action},${scope},NULL,NULL,${A.vf},NULL,NULL,'ALLOW')`;
    const leaf=randomUUID(),profile=randomUUID(),business=randomUUID(),businessScope=randomUUID();
    await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${profile},1,now(),now(),'synthetic-expense',
      ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
        parameters:{profile_key:'synthetic-expense',required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:randomUUID()}})},'READY')`;
    await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${leaf},${A.T},'ENTITY',${entity},now()-interval '1 day')`;
    await admin.begin(async tx=>{
      await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key) VALUES (${business},${A.T},1,now(),now(),'Synthetic bakery',${profile},'ACTIVE','setup-expense')`;
      await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to) VALUES (${randomUUID()},${A.T},1,now(),now(),${business},${entity},'2025-01-01T00:00:00Z',NULL)`;
      await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from,valid_to) VALUES (${businessScope},${A.T},'BUSINESS',${entity},${business},'2025-01-01T00:00:00Z',NULL)`;});
    for(const action of ['CreateSite','ConfigureLocation','RegisterParty'])await A.grant('owner',action);
    const newSite=async code=>{const {site_id:id}=await done('owner','create_site',{business_id:business,site_name:'Synthetic '+code,site_kind:'SHOP',site_code:code,effective_from:now()});
      await done('owner','configure_location',{site_id:id,location_code:'STORE-'+code,location_kind:'STORE',effective_from:now()});
      const [{scope}]=await admin`SELECT id scope FROM iam.scope_registry WHERE tenant_id=${A.T} AND scope_kind='SITE' AND site_id=${id}`,[{place}]=await admin`SELECT id place FROM org.location WHERE tenant_id=${A.T} AND site_id=${id}`;
      return {id,scope,place};};
    const one=await newSite('ONE'),two=await newSite('TWO');
    const landlord=(await done('owner','register_party',{party_name:'Synthetic landlord',role_key:'supplier'})).party_id;
    const guest=(await done('owner','register_party',{party_name:'Synthetic guest',role_key:'customer'})).party_id;
    await fixture.period(entity,'2020-01-01','2035-12-31');
    const account={};
    for(const [code,kind] of [['1010','ASSET'],['1020','ASSET'],['2000','LIABILITY'],['2300','LIABILITY'],['5000','EXPENSE'],['5100','EXPENSE'],['5200','EXPENSE']])
      account[code]=(await admin`SELECT api._publish_synthetic_account(${A.T}::uuid,${entity}::uuid,${code},${kind},NULL::text) AS id`)[0].id;
    await grantAt('owner','SetAccountRole',leaf);
    const role=(role_key,code)=>done('owner','set_account_role',{entity_id:entity,role_key,account_id:account[code],expected_revision:0,effective_from:now(-2000)},leaf);
    await role('COST_OF_GOODS','5000');await role('CASH_ON_HAND','1010');
    await grantAt('manager','RecordOperatingExpense',one.scope);
    // boss takes back and records nothing; boss2 may do so at the other shop only
    await grantAt('boss','ReverseOperatingExpense',one.scope);await A.grant('boss','ReverseOperatingExpense');await grantAt('boss2','ReverseOperatingExpense',two.scope);
    for(const who of ['manager','till','clerk','rev2'])for(const action of ['OpenEvidenceIntent','RegisterExpenseEvidence'])await grantAt(who,action,one.scope);
    for(const who of ['till','till2'])for(const action of ['OpenEvidenceIntent','ManageCashShift','RegisterCashCountEvidence'])if(who!=='till'||action!=='OpenEvidenceIntent')await grantAt(who,action,one.scope);
    for(const who of ['bank','rev2'])for(const action of ['OpenEvidenceIntent','RegisterBankPaymentEvidence'])await grantAt(who,action,leaf);
    for(const who of ['rev1','rev2','till','till2','clerk','manager','boss'])await A.grant(who,'ReviewAction');
    await A.grant('manager','RecordOperatingExpense');await B.grant('outsider','RecordOperatingExpense');await B.grant('outsider','ReverseOperatingExpense');await grantAt('nobody','RegisterItem',one.scope);
    const reviewBy=async(who,request_id)=>{const r=(await read(who,'reviews',{},A.R)).rows.find(x=>x.id===request_id||x.request_id===request_id);assert.ok(r,who+' sees the request');
      return done(who,'review_approve',{request_id,expected_request_version:Number(r.request_version),review_stage_key:r.stage_key,request_payload_hash:r.request_payload_hash,
        route_version_id:r.route_version_id,stage_assignment_id:r.stage_assignment_id,reason:'Synthetic: checked and agreed'},A.R);};
    const balance=async code=>(await admin`SELECT trim_scale(coalesce(sum(debit_base-credit_base),0))::text b FROM fin.journal_line WHERE account_id=${account[code]}`)[0].b;
    const page=(who='boss',scope=A.R,input={})=>read(who,'operating_expenses',input,scope),row=async(id,who)=>(await page(who)).rows.find(x=>x.expense_id===id);
    await role('SUPPLIER_PAYABLE','2000');await role('OWNER_SUSPENSE','2300');

    // ---- drawers: counted, opened and closed by their keepers
    const sha=t=>createHash('sha256').update(t).digest('hex');
    // dated now, or `ago` ms: never ahead of the clock, which a fast machine would still find in the future; the short wait keeps each event after the one before
    const drawer=async(who,action,counted_amount,ago=0)=>{
      await wait(5);
      const count={site_id:one.id,custodian_id:P[who],action,actual_at:now(ago),currency:'XTS',counted_amount};
      const sheet=JSON.stringify({schema:'c201.cash-count-sheet.synthetic.r1',label:'SYNTHETIC cash count sheet (NOT OPERATIONAL)',command:'ManageCashShift',request:count});
      const [{intent_id}]=await H.as(who,tx=>tx`SELECT * FROM api.open_evidence_intent(${S(who)},${A.T}::uuid,${tx.json({scope_id:one.scope,intent_kind:'CASH_COUNT',intent_key:key('cc'),target_key:'cash_count',version_key:'c201-r1',target_digest:sha(sheet),expires_at:until()})}::jsonb,${key('ci')})`);
      const [{artifact_id}]=await H.as(who,tx=>tx`SELECT * FROM api.register_evidence_artifact(${S(who)},${A.T}::uuid,${tx.json({scope_id:one.scope,kind:'CASH_COUNT_SHEET',subject_kind:'CASH_COUNT_INTENT',subject_id:intent_id,quarantined_object_ref:A.T+'/'+randomUUID(),
        expected_content_hash:sha(sheet),captured_at:now(ago-200),source_description:'SYNTHETIC cash count sheet',content_base64:Buffer.from(sheet).toString('base64')})}::jsonb,${key('ca')})`);
      await H.as(who,tx=>tx`SELECT * FROM api.manage_cash_shift(${S(who)},${A.T}::uuid,${tx.json({...count,evidence_id:artifact_id})},${key('cs')})`);};
    // A drawer cannot be opened before its shop, and a shop cannot be opened in the past: let the shop be older than the first drawer's date, also on a fast machine.
    await wait(600);
    await drawer('till','OPEN','500',-300);await drawer('till2','OPEN','300',-200);

    // ---- four costs, one per source
    const spent=(over={})=>({site_id:one.id,expense_account_id:account['5100'],amount:'120.5',currency:'XTS',actual_at:now(-100),paid_from:'CASH',description:'Synthetic rickshaw fare',custodian_id:P.till,...over});
    const record=async(q,writer='clerk')=>{
      const {intent_id}=await done(writer,'open_expense_voucher',{...q,expires_at:until()},one.scope),{artifact_id}=await done(writer,'register_expense_voucher',{intent_id,...q,captured_at:now(-20)},one.scope),cost={...q,voucher_id:artifact_id};
      await reviewBy('rev1',(await done('manager','request_operating_expense_approval',{...cost,valid_until:until()},A.R)).approval_request_id);
      return (await done('manager','b04_record_operating_expense',cost,A.R)).result_id;};
    const without=({custodian_id:_,...q})=>q;
    const fare=await record(spent()),tea=await record(without(spent({paid_from:'OWNER',amount:'30',description:'Synthetic tea'})));
    const rent=await record(without(spent({paid_from:'PAYABLE',amount:'1000',description:'Synthetic rent',party_id:landlord,due_date:'2035-01-31'})));
    const bankId=randomUUID();
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
      const own={id:bankId,tenant_id:A.T,entity_id:entity,account_alias:'MAIN-BANK',currency:'XTS',masked_reference:'***1234',state:'ACTIVE',ledger_account_id:account['1020']};
      const need=(await tx`SELECT attname n, format_type(atttypid,atttypmod) t FROM pg_attribute WHERE attrelid='pay.bank_account'::regclass AND attnum>0 AND NOT attisdropped AND attnotnull AND attgenerated='' AND NOT atthasdef`);
      for(const {n,t} of need)if(own[n]===undefined)own[n]=t==='uuid'?randomUUID():t.startsWith('timestamp')?now(-5000):t==='bigint'?1:'a'.repeat(64);
      await tx`INSERT INTO pay.bank_account ${tx(own)}`;});
    const advised=async(external_ref,amount)=>{const f={bank_account_id:bankId,external_ref,amount,currency:'XTS',actual_at:now(-15)},{intent_id}=await done('bank','open_bank_advice',{...f,expires_at:until()},leaf);
      return {...f,document:(await done('bank','register_bank_advice',{...f,intent_id,captured_at:now(-12)},leaf)).artifact_id};};
    const {document:paper,...byBank}=await advised('TXN-1','80'),power=await record(without(spent({...byBank,paid_from:'BANK',description:'Synthetic electricity bill',bank_evidence_id:paper})));
    assert.deepEqual([await balance('5100'),await balance('1010'),await balance('2000'),await balance('2300'),await balance('1020')],['1230.5','-120.5','-1000','-30','-80']);

    // ======================================================================== the list: what can be taken back, by whom and into whose drawer
    const list=await page();
    const own={custodian_id:P.till,site_label:'Synthetic ONE',opened_at:list.rows.find(x=>x.expense_id===fare).drawer.opened_at,mine:false,part:'MEMBER'};
    const can=rows=>Object.fromEntries(rows.map(x=>[x.expense_id,{why_not:x.take_back.why_not,drawers:x.take_back.drawers}]));
    assert.deepEqual(can(list.rows),{[fare]:{why_not:null,drawers:[own]},[tea]:{why_not:null,drawers:[]},[rent]:{why_not:null,drawers:[]},[power]:{why_not:'BANK_DOCUMENT',drawers:[]}},'while the drawer that paid still runs, only that one');
    assert.deepEqual([list.take_backs,list.rows.every(x=>x.taken_back===null)],[[],true]);
    for(const [who,scope] of [['boss',one.scope],['manager',A.R],['maker',businessScope]])assert.deepEqual(can((await page(who,scope)).rows),can(list.rows),who);
    assert.deepEqual([(await page('clerk',one.scope)).rows,(await page('boss2',two.scope)).rows],[[],[]]);
    await closed(['nobody','outsider'],'operating_expenses',{},A.R);await closed(['boss2'],'operating_expenses',{},A.R);await closed(['boss2'],'operating_expenses',{},one.scope);

    // ======================================================================== the approval
    const back={expense_id:fare,reason:'Synthetic: typed twice',custodian_id:P.till},ask=(q,who='boss')=>send(who,'request_expense_reversal_approval',{...q,valid_until:until()},A.R),undo=(q,who='boss',scope=A.R,k)=>send(who,'b04_reverse_operating_expense',q,scope,k);
    await quiet(async()=>{
      await refused(ask({expense_id:fare,reason:back.reason}),422,'expense_reversal_request_invalid');await refused(ask({...back,expense_id:tea}),422,'expense_reversal_request_invalid');
      await refused(ask({...back,custodian_id:P.till2}),422,'expense_reversal_other_drawer');
      await refused(ask({expense_id:power,reason:back.reason}),422,'expense_reversal_request_invalid');
      await refused(ask({expense_id:power,reason:back.reason,bank_evidence_id:paper}),422,'expense_reversal_bank_evidence_unknown');      // the paper of the payment proves no return
      for(const who of ['manager','boss2','nobody','outsider'])assert.equal((await ask(back,who)).status,403,who);
      await refused(undo(back),409,'APPROVAL_INVALID');for(const who of ['manager','boss2','nobody','outsider'])assert.equal((await undo(back,who)).status,403,who);
    });
    const agreed=async(q,who='rev1')=>{const id=(await ask(q).then(r=>{assert.equal(r.status,200,JSON.stringify(r.body));return r.body.receipt;})).approval_request_id;if(who)await reviewBy(who,id);return id;};
    const first=await agreed(back,null),waiting=async(who='boss',scope=A.R)=>(await page(who,scope)).take_backs,flags=async who=>(await waiting(who)).map(r=>[r.request_id,r.state,r.can_finish,r.vote_not_counted,r.why_not]);
    const [asked]=await waiting();
    assert.deepEqual((({request_id,asked_at,valid_until,...x})=>x)(asked),{state:'SUBMITTED',mine:true,can_finish:false,vote_not_counted:false,why_not:null,expense_id:fare,site_label:'Synthetic ONE',account_code:'5100',account_names:null,
      description:'Synthetic rickshaw fare',amount:'120.5',currency:'XTS',reason:back.reason,custodian_id:P.till,bank_evidence_id:null,bank_return:null,drawer:{site_label:'Synthetic ONE',opened_at:own.opened_at,state:'OPEN',mine:false,part:'MEMBER'}});
    assert.deepEqual([(await waiting('boss',one.scope)).length,(await waiting('boss2',two.scope)).length],[1,0],'the requests of the own shop');
    // the reviewer reads what is taken back and into whose drawer; four people are told before the vote that theirs does not count
    const subject=await read('rev1','review_subject',{request_id:first});
    assert.deepEqual([subject.action_key,subject.amount,subject.currency,subject.document],['ReverseOperatingExpense','120.5','XTS',{expense_voucher_id:fare,reason:back.reason,custodian_id:P.till}]);
    assert.deepEqual(subject.names.map(({actual_at,...n})=>n),[{id:P.till,kind:'DRAWER',label:'Synthetic ONE',opened_at:own.opened_at,state:'OPEN'},
      {id:fare,kind:'EXPENSE',label:'Synthetic rickshaw fare',site_label:'Synthetic ONE',account_code:'5100',account_names:null,paid_from:'CASH',party_label:null,amount:'120.5',currency:'XTS'}]);
    for(const [who,want] of [['rev1',false],['rev2',false],['till',true],['clerk',true],['manager',true],['till2',false]])assert.equal((await read(who,'review_subject',{request_id:first})).involved,want,who);
    await reviewBy('clerk',first);assert.deepEqual(await flags(),[[first,'APPROVED',false,true,null]],'approved, and of no use');
    await quiet(async()=>refused(undo(back),422,'expense_reversal_same_person'));

    // ======================================================================== taken back: the money is in the drawer again and the books say so
    const second=await agreed(back);
    assert.deepEqual((await flags()).find(r=>r[0]===second),[second,'APPROVED',true,false,null]);
    const k=key('undo'),made=await undo(back,'boss',one.scope,k);assert.equal(made.status,200,JSON.stringify(made.body));
    const again=await undo(back,'boss',one.scope,k);assert.deepEqual([again.body.status,again.body.receipt.result_id],['REPLAYED',made.body.receipt.result_id]);
    assert.deepEqual([await balance('5100'),await balance('1010')],['1110','0']);
    const gone=await row(fare);assert.deepEqual([gone.taken_back.reason,gone.take_back,await waiting()],[back.reason,null,[]],'it stays in the list, and both requests leave it');
    await quiet(async()=>refused(ask(back),409,'expense_reversal_already'));

    // ---- still owed: refused while a payment stands on it
    await role('SUPPLIER_ADVANCE',await (async()=>{account['1500']=(await admin`SELECT api._publish_synthetic_account(${A.T}::uuid,${entity}::uuid,'1500','ASSET',NULL::text) AS id`)[0].id;return '1500';})());
    await grantAt('bank','RecordManualBankTender',leaf);await A.grant('bank','RecordManualBankTender');
    const owed={expense_id:rent,reason:'Synthetic: the wrong month'},early=await agreed(owed);assert.deepEqual(await flags(),[[early,'APPROVED',true,false,null]]);
    const [debt]=(await read('bank','supplier_payment_desk',{entity_id:entity,supplier_id:landlord},leaf)).bills;
    const {document,...facts}=await advised('TXN-2','250.75'),payment={...facts,party_id:landlord,evidence_id:document,allocations:[{open_item_id:debt.open_item_id,amount:'250.75'}]};
    await reviewBy('rev1',(await done('bank','request_supplier_payment_approval',{...payment,valid_until:until()})).approval_request_id);await done('bank','b04_record_manual_bank_tender',payment,leaf);
    assert.deepEqual([(await row(rent)).take_back,await flags()],[{why_not:'PAID',drawers:[]},[[early,'APPROVED',false,false,'PAID']]],'a payment came after the approval');
    await quiet(async()=>refused(undo(owed),422,'expense_reversal_is_paid'));
    const [paid]=await admin`SELECT id FROM fin.open_item_allocation WHERE tenant_id=${A.T} AND open_item_id=${debt.open_item_id}`,occ=randomUUID();
    await admin`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (${occ},${A.T},1,now(),now(),'synthetic',${occ},${'a'.repeat(64)},${P.bank},now(),now(),'RECORDED')`;
    await admin`SELECT api._reverse_supplier_payment_allocation(${A.T}::uuid,${occ}::uuid,(SELECT coalesce(j.policy_version_id,j.default_route_id) FROM fin.journal j WHERE j.tenant_id=${A.T} ORDER BY j.created_at LIMIT 1),clock_timestamp(),
      ${admin.json({allocation_id:paid.id,reversal_amount:'250.75',currency:'XTS',reason:'Synthetic: wrong bill',evidence_id:document,review_id:randomUUID(),allocation_kind:'FIN_OPEN_ITEM'})}::jsonb,${admin.json({advance_account_id:account['1500']})}::jsonb)`;
    assert.deepEqual(await flags(),[[early,'APPROVED',true,false,null]],'that payment was taken back, so nothing stands on it');
    const undone=await undo(owed);assert.equal(undone.status,200,JSON.stringify(undone.body));
    const free=await row(rent);assert.deepEqual([free.open,free.taken_back.reason,free.take_back,await balance('2000')],['0',owed.reason,null,'0']);

    // ---- paid by the owner: no drawer is named, in the request and in the names
    const mine={expense_id:tea,reason:'Synthetic: his own tea'},od=await agreed(mine);
    assert.deepEqual((await read('rev1','review_subject',{request_id:od})).names.map(n=>[n.kind,n.paid_from]),[['EXPENSE','OWNER']]);
    const [om]=await waiting();assert.deepEqual([om.drawer,om.custodian_id,om.can_finish],[null,null,true]);
    assert.equal((await undo(mine)).status,200);assert.equal(await balance('2300'),'0');

    // ======================================================================== the drawer changes after the approval
    const cab=await record(spent({amount:'50',description:'Synthetic cab',actual_at:now(-9)})),late={expense_id:cab,reason:'Synthetic: not ours',custodian_id:P.till},stale=await agreed(late);
    assert.deepEqual(await flags(),[[stale,'APPROVED',true,false,null]]);
    await drawer('till','CLOSE','450');const other=(await row(cab)).take_back;
    assert.deepEqual([other.why_not,other.drawers.map(d=>d.custodian_id)],[null,[P.till2]],'the drawer that paid is closed: another running one of the shop takes the money');
    for(const over of [{site_id:two.id},{cash_ledger_account_id:account['1020']}])      // not a drawer of another shop, and not one of another cash account
      await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;
        await tx`UPDATE pay.cash_shift SET ${tx(over)} WHERE tenant_id=${A.T} AND custodian_id=${P.till2}`;
        const [{d}]=await tx`SELECT api._ui_take_back(${A.T}::uuid,${cab}::uuid) d`;assert.deepEqual(d,{why_not:'NO_DRAWER',drawers:[]});throw Object.assign(new Error('undo'),{undo:true});}).catch(e=>{if(!e.undo)throw e;});
    assert.deepEqual(await flags(),[[stale,'APPROVED',false,false,'DRAWER_CHANGED']]);await quiet(async()=>refused(undo(late),422,'expense_reversal_no_shift'));
    await drawer('till','OPEN','450');
    assert.deepEqual([(await row(cab)).take_back.drawers.map(d=>d.custodian_id).sort(),await flags()],[[P.till,P.till2].sort(),[[stale,'APPROVED',false,false,'DRAWER_CHANGED']]],'the same keeper, a new drawer: the approval was for the old one');
    await quiet(async()=>refused(undo(late),409,'APPROVAL_INVALID'));
    await drawer('till','CLOSE','450');await drawer('till2','CLOSE','300');
    assert.deepEqual([(await row(cab)).take_back,(await waiting()).map(r=>r.why_not)],[{why_not:'NO_DRAWER',drawers:[]},['NO_DRAWER']]);
    await drawer('till2','OPEN','300');const next={...late,custodian_id:P.till2},fresh=await agreed(next);
    assert.deepEqual((await flags()).find(r=>r[0]===fresh),[fresh,'APPROVED',true,false,null]);for(const who of ['till','till2'])assert.equal((await read(who,'review_subject',{request_id:fresh})).involved,true,who+': whose drawer paid, whose gets the money');
    // the right at the root lets a person ask; it is carried out at the shop, so the list does not offer it to them
    await A.grant('boss2','ReverseOperatingExpense');const far=(await ask(next,'boss2')).body.receipt.approval_request_id;await reviewBy('rev1',far);
    assert.deepEqual([(await waiting('boss2')).map(r=>[r.request_id,r.state,r.can_finish,r.why_not]),await waiting('boss2',two.scope)],[[[far,'APPROVED',false,null]],[]]);await quiet(async()=>assert.equal((await undo(next,'boss2')).status,403));
    assert.equal((await undo(next)).status,200);assert.deepEqual([await balance('5100'),await balance('1010'),await waiting()],['80','0',[]]);
    console.log(JSON.stringify({back:'pass'}));
  } finally { await w.end(); await admin.end(); }
}
