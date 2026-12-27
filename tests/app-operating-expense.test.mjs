// A shop's running cost (C-318, C10-PURCHASE's 167; Center K-139, K-167, K-162 (3), K-168 (4)). From the voucher to the books through the production route, as the
// restricted application login, in a throwaway synthetic database. Checked here:
//   * the shop fills in a voucher from one read; the voucher, the approval and the expense say the same thing, and a voucher is one expense;
//   * the four sources: a drawer, a bank account with the bank's own document, still owed, paid by the owner; the accounts agree;
//   * who took part is told that their vote will not count, and an approval with such a vote is not shown as ready;
//   * who may see and do what, at which scope; refusals write nothing; the lists end somewhere and say so; HELD without the live marker.
import assert from 'node:assert/strict';
import {createHash, randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import test from 'node:test';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {moneyFixtures, ROUTE_MEMBERS} from '../ui/tests/lib-ui-money.mjs';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';

const OPS=['open_expense_voucher','register_expense_voucher','request_operating_expense_approval','b04_record_operating_expense'];
if (process.argv.length===2) {
  test('Each command is listed only when the read that feeds it is deployed too',async()=>{
    const place={tenant_id:'10000000-0000-4000-8000-000000000001',scope_id:'10000000-0000-4000-8000-000000000002'};
    for(const visibility of ['BUILT','RELEASED_ONLY'])for(const live of [false,true]){
      const probe=async()=>new Set(['status',...OPS,...(live?['operating_expenses']:[])]);
      const {body}=await createWorkspaceConsoleRoute({visibility,built:probe,released:probe})({method:'POST',path:'/api/v1/workspace/catalog',authorization:'synthetic',body:place});
      for(const op of OPS)assert.equal(body.ops[op]!==undefined,live,visibility+op);
      assert.deepEqual(body.screens.b04_tenders?.ops??[],live?OPS:[]);
    }
  });
  test('A running cost is written down, agreed to by another person and recorded, through the route',()=>{
    const result=JSON.parse(execFileSync('python3',['-c',String.raw`
import sys, subprocess, tempfile
from pathlib import Path
sys.path.insert(0,'ui/tests')
import run_pg
with tempfile.TemporaryDirectory(prefix='core10-expense-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_expense')
        psql(run_pg.migration_sql(Path('migrations')),db='app_expense')
        subprocess.run(['node','tests/app-operating-expense.test.mjs',str(sock),'app_expense'],check=True)
    finally:
        subprocess.run([*run_pg.docker,'stop',cid],check=True,stdout=subprocess.DEVNULL,env=run_pg.env)
`],{encoding:'utf8'}));
    assert.equal(result.expense,'pass');
  });
} else {
  await exercise(...process.argv.slice(2));
}

async function exercise(socketDir,database) {
  const members=['maker','owner','manager','manager2','till','clerk','bank','nobody',...ROUTE_MEMBERS];
  const H=await uiHarness('oe',[...members,'outsider'],{socketDir,database});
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
      for(const t of ['fin.expense_voucher','pay.tender','fin.open_item','ops.evidence_artifact','fin.journal','ops.command_receipt','pol.effect_enforcement','pol.action_request'])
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
    for(const [who,s] of [['manager',one],['manager2',two]])await grantAt(who,'RecordOperatingExpense',s.scope);
    for(const who of ['manager','till','clerk','rev2'])for(const action of ['OpenEvidenceIntent','RegisterExpenseEvidence'])await grantAt(who,action,one.scope);
    for(const action of ['ManageCashShift','RegisterCashCountEvidence'])await grantAt('till',action,one.scope);
    for(const who of ['bank','rev2'])for(const action of ['OpenEvidenceIntent','RegisterBankPaymentEvidence'])await grantAt(who,action,leaf);
    for(const who of ['rev1','rev2','till'])await A.grant(who,'ReviewAction');
    await A.grant('manager','RecordOperatingExpense');await B.grant('outsider','RecordOperatingExpense');await grantAt('nobody','RegisterItem',one.scope);
    const reviewBy=async(who,request_id)=>{const r=(await read(who,'reviews',{},A.R)).rows.find(x=>x.id===request_id||x.request_id===request_id);assert.ok(r,who+' sees the request');
      return done(who,'review_approve',{request_id,expected_request_version:Number(r.request_version),review_stage_key:r.stage_key,request_payload_hash:r.request_payload_hash,
        route_version_id:r.route_version_id,stage_assignment_id:r.stage_assignment_id,reason:'Synthetic: checked and agreed'},A.R);};
    const balance=async code=>(await admin`SELECT trim_scale(coalesce(sum(debit_base-credit_base),0))::text b FROM fin.journal_line WHERE account_id=${account[code]}`)[0].b;
    const page=(who='manager',scope=A.R,input={})=>read(who,'operating_expenses',input,scope);

    // ======================================================================== what a voucher may name
    const start=await page('manager',one.scope),c0=start.choices;
    assert.deepEqual([start.rows,start.vouchers,start.requests,start.next_after,start.more_vouchers],[[],[],[],null,false]);
    assert.deepEqual([c0.site_id,c0.currency,c0.missing_roles,c0.drawers,c0.bank_accounts,c0.bank_documents],[one.id,'XTS',['SUPPLIER_PAYABLE','OWNER_SUSPENSE'],[],[],[]]);
    assert.deepEqual(c0.accounts,[{expense_account_id:account['5100'],account_code:'5100',account_names:null},{expense_account_id:account['5200'],account_code:'5200',account_names:null}],'an account with a role is written by its own commands only');
    assert.deepEqual(c0.parties,[{party_id:landlord,party_label:'Synthetic landlord'}],'somebody who is only a customer is not paid');
    assert.deepEqual([(await page()).choices,(await page('maker',businessScope)).choices],[null,null],'a voucher is written at a shop');
    await role('SUPPLIER_PAYABLE','2000');await role('OWNER_SUSPENSE','2300');
    assert.deepEqual((await page('clerk',one.scope)).choices.missing_roles,[]);
    // a drawer is opened and counted: 500 in it. The page names the drawer and never what it holds
    const sha=t=>createHash('sha256').update(t).digest('hex');
    // A drawer cannot be opened before its shop, and a shop cannot be opened in the past: let the shop be older than the first drawer's date, also on a fast machine.
    await new Promise(resolve=>setTimeout(resolve,600));
    const count={site_id:one.id,custodian_id:P.till,action:'OPEN',actual_at:now(-300),currency:'XTS',counted_amount:'500'};
    const sheet=JSON.stringify({schema:'c201.cash-count-sheet.synthetic.r1',label:'SYNTHETIC cash count sheet (NOT OPERATIONAL)',command:'ManageCashShift',request:count});
    const [{intent_id:ci}]=await H.as('till',tx=>tx`SELECT * FROM api.open_evidence_intent(${S('till')},${A.T}::uuid,${tx.json({scope_id:one.scope,intent_kind:'CASH_COUNT',intent_key:'cc-1',target_key:'cash_count',version_key:'c201-r1',target_digest:sha(sheet),expires_at:until()})}::jsonb,${key('ci')})`);
    const [{artifact_id:ca}]=await H.as('till',tx=>tx`SELECT * FROM api.register_evidence_artifact(${S('till')},${A.T}::uuid,${tx.json({scope_id:one.scope,kind:'CASH_COUNT_SHEET',subject_kind:'CASH_COUNT_INTENT',subject_id:ci,quarantined_object_ref:A.T+'/'+randomUUID(),
      expected_content_hash:sha(sheet),captured_at:now(-500),source_description:'SYNTHETIC cash count sheet',content_base64:Buffer.from(sheet).toString('base64')})}::jsonb,${key('ca')})`);
    await H.as('till',tx=>tx`SELECT * FROM api.manage_cash_shift(${S('till')},${A.T}::uuid,${tx.json({...count,evidence_id:ca})},${key('cs')})`);
    const drawers=(await page('manager',one.scope)).choices.drawers;
    assert.deepEqual([drawers.map(d=>[d.custodian_id,d.mine]),Object.keys(drawers[0]).sort()],[[[P.till,false]],['custodian_id','mine','opened_at','part']]);
    assert.equal((await page('till',one.scope)).choices.drawers[0].mine,true);assert.deepEqual((await page('manager2',two.scope)).choices.drawers,[],'the drawers of the own shop');

    // ======================================================================== the voucher: from the cashier's drawer
    const spent=(over={})=>({site_id:one.id,expense_account_id:account['5100'],amount:'120.5',currency:'XTS',actual_at:now(-100),paid_from:'CASH',description:'Synthetic rickshaw fare',custodian_id:P.till,...over});
    const fare=spent(),opened=await done('manager','open_expense_voucher',{...fare,expires_at:until()},one.scope),document={intent_id:opened.intent_id,...fare,captured_at:now(-50)},dk=key('doc');
    await quiet(async()=>{
      for(const over of [{amount:'120.6'},{description:'Another fare'},{expense_account_id:account['5200']},{party_id:landlord}])await refused(send('manager','register_expense_voucher',{...document,...over},one.scope),422,'evidence_intent_digest_mismatch');
      for(const who of ['manager2','bank','nobody','outsider'])assert.equal((await send(who,'register_expense_voucher',document,one.scope)).status,403,who);
      for(const bad of [{amount:'-5'},{amount:5},{paid_from:'CARD'},{description:''},{actual_at:'today'},{due_date:'31-12-2026'},{site_id:'x'},{evidence_id:randomUUID()}])
        assert.equal((await send('manager','open_expense_voucher',{...fare,...bad,expires_at:until()},one.scope)).status,400,JSON.stringify(bad));
    });
    const voucher=(await done('manager','register_expense_voucher',document,one.scope,dk)).artifact_id,again=await send('manager','register_expense_voucher',document,one.scope,dk);
    assert.deepEqual([again.body.status,again.body.receipt.artifact_id],['REPLAYED',voucher]);
    // a field that belongs to another source is refused by its name when the voucher is registered
    const file=async(who,q,scope=one.scope)=>{const {intent_id}=await done(who,'open_expense_voucher',{...q,expires_at:until()},scope);return done(who,'register_expense_voucher',{intent_id,...q,captured_at:now(-20)},scope).then(r=>({...q,voucher_id:r.artifact_id}));};
    const odd=spent({due_date:'2030-01-01'}),oi=await done('manager','open_expense_voucher',{...odd,expires_at:until()},one.scope);
    await quiet(async()=>refused(send('manager','register_expense_voucher',{intent_id:oi.intent_id,...odd,captured_at:now(-20)},one.scope),422,'expense_voucher_invalid'));
    const shown=(await page()).vouchers;
    assert.deepEqual(shown.map(({registered_at,...v})=>v),[{voucher_id:voucher,mine:true,site_label:'Synthetic ONE',account_code:'5100',account_names:null,party_label:null,account_alias:null,drawer:{site_label:'Synthetic ONE',opened_at:drawers[0].opened_at,state:'OPEN',mine:false,part:'MEMBER'},expense:{...fare,voucher_id:voucher}}]);
    for(const [who,scope] of [['maker',A.R],['maker',businessScope],['manager',one.scope]])assert.deepEqual((await page(who,scope)).vouchers.map(v=>[v.voucher_id,v.mine]),[[voucher,who==='manager']],who);
    assert.deepEqual([(await page('clerk',one.scope)).vouchers,(await page('manager2',two.scope)).vouchers],[[],[]],'who only files vouchers sees the own ones');

    // ======================================================================== the approval, from the page alone
    const from=async id=>(await page()).vouchers.find(v=>v.voucher_id===id).expense,ask=(who,q)=>send(who,'request_operating_expense_approval',{...q,valid_until:until()},A.R);
    const cost=await from(voucher);
    await quiet(async()=>{
      await refused(send('manager','b04_record_operating_expense',cost,A.R),409,'APPROVAL_INVALID');
      for(const [over,status,why] of [[{amount:'120.6'},422,'expense_evidence_mismatch'],[{custodian_id:P.manager},422,'expense_evidence_mismatch'],[{voucher_id:randomUUID()},422,'expense_evidence_unknown'],[{actual_at:now(600000)},422,'expense_in_future']])await refused(ask('manager',{...cost,...over}),status,why);
      for(const who of ['manager2','clerk','till','nobody','outsider']){assert.equal((await ask(who,cost)).status,403,who);assert.equal((await send(who,'b04_record_operating_expense',cost,A.R)).status,403,who);}
    });
    const waiting=async(...a)=>(await page(...a)).requests.map(r=>[r.request_id,r.state,r.mine,r.can_finish,r.vote_not_counted]);
    const {approval_request_id:first}=await done('manager','request_operating_expense_approval',{...cost,valid_until:until()});
    const listed=(await page()).requests;
    assert.deepEqual(listed.map(({request_id,asked_at,valid_until,...r})=>r),[{state:'SUBMITTED',mine:true,can_finish:false,vote_not_counted:false,site_label:'Synthetic ONE',account_code:'5100',account_names:null,party_label:null,account_alias:null,drawer:{site_label:'Synthetic ONE',opened_at:drawers[0].opened_at,state:'OPEN',mine:false,part:'MEMBER'},expense:cost}]);
    assert.deepEqual([await waiting('manager',one.scope),await waiting('manager2',two.scope),await waiting('clerk',one.scope)],[[[first,'SUBMITTED',true,false,false]],[],[]]);
    // rev2 may vote and files vouchers at the shop: the request is on their review page, not on this one
    assert.deepEqual([(await read('rev2','reviews',{},A.R)).rows.some(r=>(r.request_id??r.id)===first),await waiting('rev2',one.scope)],[true,[]]);
    // the reviewer reads it all; the cashier whose drawer pays is told before the vote that it will not count
    const subject=await read('rev1','review_subject',{request_id:first});
    assert.deepEqual([subject.action_key,subject.amount,subject.currency,subject.involved,subject.document],['RecordOperatingExpense','120.5','XTS',false,{...fare,evidence_id:voucher}]);
    assert.deepEqual(subject.names.map(n=>[n.kind,n.label]).sort(),[['ACCOUNT','5100'],['DOCUMENT',null],['DRAWER','Synthetic ONE'],['SITE','Synthetic ONE']]);
    // nobody can read whose id custodian_id is: the drawer is named by its shop and the time it was opened, the same words on the shop's page, never by what it holds
    const named=subject.names.find(n=>n.kind==='DRAWER'),drawer={site_label:'Synthetic ONE',opened_at:drawers[0].opened_at};
    assert.deepEqual([named,(await page()).requests.map(r=>r.drawer)],[{id:P.till,kind:'DRAWER',label:'Synthetic ONE',opened_at:drawer.opened_at,state:'OPEN'},[{...drawer,state:'OPEN',mine:false,part:'MEMBER'}]]);
    assert.deepEqual([(await read('till','review_subject',{request_id:first})).involved,(await read('manager','review_subject',{request_id:first})).involved],[true,true],'the drawer; the voucher');
    // the keeper's newest drawer at the shop the document names: not an earlier one, and not a newer one at another shop
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;
      await tx`INSERT INTO pay.cash_shift SELECT (jsonb_populate_record(c,jsonb_build_object('id',v.id,'occurrence_id',v.id,'site_id',v.site,'opened_at',c.opened_at+v.away))).* FROM pay.cash_shift c,
        (VALUES (${randomUUID()}::uuid,${one.id}::uuid,interval '-1 day'),(${randomUUID()}::uuid,${two.id}::uuid,interval '1 minute')) v(id,site,away) WHERE c.tenant_id=${A.T}`;
      const [{d}]=await tx`SELECT api._ui_drawer(${A.T}::uuid,${one.id}::uuid,${P.till}::uuid) d`;assert.deepEqual(d,{...drawer,state:'OPEN'});throw Object.assign(new Error('undo'),{undo:true});}).catch(e=>{if(!e.undo)throw e;});
    await reviewBy('till',first);
    assert.deepEqual([await waiting(),await waiting('maker')],[[[first,'APPROVED',true,false,true]],[[first,'APPROVED',false,false,true]]],'approved, and of no use');
    await quiet(async()=>refused(send('manager','b04_record_operating_expense',cost,A.R),422,'expense_same_person'));
    const {approval_request_id:second}=await done('manager','request_operating_expense_approval',{...cost,valid_until:until()});await reviewBy('rev1',second);
    assert.deepEqual((await waiting()).filter(r=>r[0]===second),[[second,'APPROVED',true,true,false]]);assert.deepEqual((await waiting('maker')).filter(r=>r[0]===second),[[second,'APPROVED',false,false,false]],'the Owner reads, and may not record');

    // ======================================================================== the expense
    const ready=(await page()).requests.find(r=>r.request_id===second).expense,ek=key('ex');
    await quiet(async()=>{for(const over of [{amount:'120'},{description:'x'},{actual_at:now(-90)}])assert.notEqual((await send('manager','b04_record_operating_expense',{...ready,...over},A.R)).status,200);});
    const made=await done('manager','b04_record_operating_expense',ready,one.scope,ek),same=await send('manager','b04_record_operating_expense',ready,one.scope,ek);
    assert.deepEqual([same.body.status,same.body.receipt.result_id,await balance('5100'),await balance('1010')],['REPLAYED',made.result_id,'120.5','-120.5']);
    const after=await page();assert.deepEqual([after.vouchers,after.requests],[[],[]],'one voucher, one expense; both requests leave the list');
    const row=({recorded_at,journal_id,actual_at,...r})=>{assert.ok(recorded_at&&journal_id&&actual_at);return r;};
    const whose={...drawer,mine:false,part:'MEMBER'};      // 268: whose drawer it is
    const cash={expense_id:made.result_id,site_id:one.id,site_label:'Synthetic ONE',paid_from:'CASH',expense_account_id:account['5100'],account_code:'5100',account_names:null,amount:'120.5',currency:'XTS',description:'Synthetic rickshaw fare',party_id:null,party_label:null,
      custodian_id:P.till,drawer:whose,account_alias:null,external_ref:null,mine:true,entity_id:entity,site_closed:false,moves:[],move:{why_not:null},taken_back:null,take_back:{why_not:null,drawers:[{custodian_id:P.till,...whose}]}};
    assert.deepEqual(after.rows.map(row),[cash]);assert.deepEqual((await page('maker',businessScope)).rows.map(row),[{...cash,mine:false}]);
    assert.deepEqual([(await page('clerk',one.scope)).rows,(await page('manager2',two.scope)).rows],[[],[]]);
    await quiet(async()=>{await refused(ask('manager',cost),409,'expense_voucher_used');await refused(ask('manager',{...cost,voucher_id:voucher}),409,'expense_voucher_used');});

    // ---- more than the drawer holds
    const much=await file('manager',spent({amount:'400',actual_at:now(-10)}));await quiet(async()=>refused(ask('manager',much),422,'expense_not_enough_cash'));

    // ======================================================================== from a bank account, with the bank's own document
    const bankId=randomUUID();
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
      const own={id:bankId,tenant_id:A.T,entity_id:entity,account_alias:'MAIN-BANK',currency:'XTS',masked_reference:'***1234',state:'ACTIVE',ledger_account_id:account['1020']};
      const need=(await tx`SELECT attname n, format_type(atttypid,atttypmod) t FROM pg_attribute WHERE attrelid='pay.bank_account'::regclass AND attnum>0 AND NOT attisdropped AND attnotnull AND attgenerated='' AND NOT atthasdef`);
      for(const {n,t} of need)if(own[n]===undefined)own[n]=t==='uuid'?randomUUID():t.startsWith('timestamp')?now(-5000):t==='bigint'?1:'a'.repeat(64);
      await tx`INSERT INTO pay.bank_account ${tx(own)}`;});
    const paid={bank_account_id:bankId,external_ref:'TXN-9',amount:'80',currency:'XTS',actual_at:now(-80)};
    const bi=(await done('rev2','open_bank_advice',{...paid,expires_at:until()},leaf)).intent_id,advice=(await done('rev2','register_bank_advice',{...paid,intent_id:bi,captured_at:now(-40)},leaf)).artifact_id;
    const cb=(await page('manager',one.scope)).choices;
    assert.deepEqual(cb.bank_accounts,[{bank_account_id:bankId,account_alias:'MAIN-BANK',masked_reference:'***1234',currency:'XTS'}]);
    assert.deepEqual(cb.bank_documents.map(({registered_at,...d})=>d),[{bank_evidence_id:advice,...paid}]);
    assert.deepEqual([(await page('clerk',one.scope)).choices.bank_documents,(await page('rev2',one.scope)).choices.bank_documents.map(d=>d.bank_evidence_id)],[[],[advice]],'who only files vouchers sees the own bank documents');
    const {custodian_id:_,...plain}=spent({...paid,paid_from:'BANK',description:'Synthetic electricity bill',expense_account_id:account['5200'],bank_evidence_id:advice,party_id:landlord});
    const power=await file('clerk',plain);
    assert.deepEqual((await page()).vouchers.filter(v=>v.voucher_id===power.voucher_id).map(v=>[v.mine,v.party_label,v.account_alias]),[[false,'Synthetic landlord','MAIN-BANK']]);
    const agreed=async(q,who='rev1')=>{const {approval_request_id:id}=await done('manager','request_operating_expense_approval',{...q,valid_until:until()});await reviewBy(who,id);return id;};
    const void2=await agreed(power,'rev2');assert.deepEqual((await waiting()).filter(r=>r[0]===void2),[[void2,'APPROVED',true,false,true]],'who registered the bank document');
    await quiet(async()=>refused(send('manager','b04_record_operating_expense',power,A.R),422,'expense_same_person'));
    await agreed(power);await done('manager','b04_record_operating_expense',power,A.R);
    assert.deepEqual([await balance('5200'),await balance('1020')],['80','-80']);
    assert.deepEqual((await page('manager',one.scope)).choices.bank_documents,[],'the bank document is used');
    assert.deepEqual((await page()).rows.map(r=>[r.paid_from,r.account_alias,r.external_ref,r.party_label,r.custodian_id]),[['BANK','MAIN-BANK','TXN-9','Synthetic landlord',null],['CASH',null,null,null,P.till]]);

    // ======================================================================== still owed; paid by the owner
    const {custodian_id:__,...later}=spent({paid_from:'PAYABLE',amount:'1000',description:'Synthetic rent',party_id:landlord,due_date:'2035-01-31',actual_at:now(-70)}),rent=await file('manager',later);
    await agreed(rent);await done('manager','b04_record_operating_expense',rent,A.R);
    assert.deepEqual((await page()).rows.slice(0,1).map(r=>[r.paid_from,r.party_id,r.due_date,r.open,r.amount]),[['PAYABLE',landlord,'2035-01-31','1000','1000']]);
    const {custodian_id:___,...own}=spent({paid_from:'OWNER',amount:'30',description:'\u09a6\u09cb\u0995\u09be\u09a8\u09c7\u09b0 \u099a\u09be',actual_at:now(-60)}),tea=await file('manager',own);
    await agreed(tea);await done('manager','b04_record_operating_expense',tea,A.R);
    assert.deepEqual([await balance('2000'),await balance('2300'),await balance('5100')],['-1000','-30','1150.5']);
    const all=await page();assert.deepEqual([all.rows.length,all.rows[0].description,all.next_after],[4,own.description,null]);

    // ---- what is still owed is named on the payment page, in the report and for a reviewer, though it has no bill number
    const [debt]=(await read('maker','supplier_payment_desk',{entity_id:entity,supplier_id:landlord},leaf)).bills;
    assert.deepEqual([debt.description,debt.bill_number,debt.due_date,debt.open],['Synthetic rent',null,'2035-01-31','1000']);
    for(const op of ['supplier_payables','supplier_bills'])assert.deepEqual((await read('maker',op,{business_id:business},A.R)).rows.map(r=>[r.kind,r.description,r.bill_number,r.supplier_label]),[['BILL','Synthetic rent',null,'Synthetic landlord']],op);
    const label=await admin.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;return tx`SELECT kind,label FROM api._ui_names(${A.T}::uuid,ARRAY[${debt.open_item_id}::uuid],true)`;});
    assert.deepEqual(label.map(x=>[x.kind,x.label]),[['BILL','Synthetic rent']]);

    // ---- money paid ahead that the person who wrote the cost down agreed to never pays that cost, whoever approves its use (168)
    const [{id:adv}]=await admin`SELECT api._publish_synthetic_account(${A.T}::uuid,${entity}::uuid,'1500','ASSET',NULL::text) AS id`;account['1500']=adv;await role('SUPPLIER_ADVANCE','1500');
    for(const action of ['RecordManualBankTender','AllocateOpenItem']){await grantAt('bank',action,leaf);await A.grant('bank',action);}await A.grant('manager','ReviewAction');
    const desk=()=>read('bank','supplier_payment_desk',{entity_id:entity,supplier_id:landlord},leaf);
    assert.deepEqual((await desk()).suppliers,[{supplier_id:landlord,supplier_label:'Synthetic landlord'}],'a customer is not paid ahead');
    const sum={bank_account_id:bankId,external_ref:'TXN-10',amount:'40',currency:'XTS',actual_at:now(-30)},si=(await done('bank','open_bank_advice',{...sum,expires_at:until()},leaf)).intent_id;
    const early={...sum,party_id:landlord,evidence_id:(await done('bank','register_bank_advice',{...sum,intent_id:si,captured_at:now(-20)},leaf)).artifact_id,allocations:[],site_id:one.id};
    await reviewBy('manager',(await done('bank','request_supplier_payment_approval',{...early,valid_until:until()})).approval_request_id);
    const ahead=(await done('bank','b04_record_manual_bank_tender',early,leaf)).result_id,use={open_item_id:debt.open_item_id,tender_id:ahead,amount:'40',currency:'XTS'};
    await reviewBy('rev1',(await done('bank','request_advance_use_approval',{...use,valid_until:until()})).approval_request_id);
    const stuck=await desk();
    assert.deepEqual([stuck.advances.map(a=>[a.tender_id,a.not_for]),stuck.requests.map(r=>[r.state,r.can_finish,r.vote_not_counted,r.payment_not_for_bill])],[[[ahead,[debt.open_item_id]]],[['APPROVED',false,false,true]]]);
    await quiet(async()=>refused(send('bank','b04_allocate_open_item',use,leaf),422,'payment_same_person'));

    // ---- a part of what is owed is paid, and that payment is taken back: both pages say what is still open. Taking back has no public command yet
    const still=async()=>[(await page()).rows.find(r=>r.description==='Synthetic rent').open,(await desk()).bills[0].open];
    const part={bank_account_id:bankId,external_ref:'TXN-11',amount:'250.75',currency:'XTS',actual_at:now(-15)},pi=(await done('bank','open_bank_advice',{...part,expires_at:until()},leaf)).intent_id;
    const some={...part,party_id:landlord,evidence_id:(await done('bank','register_bank_advice',{...part,intent_id:pi,captured_at:now(-12)},leaf)).artifact_id,allocations:[{open_item_id:debt.open_item_id,amount:'250.75'}]};
    await reviewBy('rev1',(await done('bank','request_supplier_payment_approval',{...some,valid_until:until()})).approval_request_id);
    await done('bank','b04_record_manual_bank_tender',some,leaf);assert.deepEqual(await still(),['749.25','749.25']);
    const [paidPart]=await admin`SELECT id FROM fin.open_item_allocation WHERE tenant_id=${A.T} AND open_item_id=${debt.open_item_id}`,occ=randomUUID();
    await admin`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (${occ},${A.T},1,now(),now(),'synthetic',${occ},${'a'.repeat(64)},${P.bank},now(),now(),'RECORDED')`;
    await admin`SELECT api._reverse_supplier_payment_allocation(${A.T}::uuid,${occ}::uuid,(SELECT coalesce(j.policy_version_id,j.default_route_id) FROM fin.journal j WHERE j.tenant_id=${A.T} ORDER BY j.created_at LIMIT 1),clock_timestamp(),
      ${admin.json({allocation_id:paidPart.id,reversal_amount:'250.75',currency:'XTS',reason:'Synthetic: wrong bill',evidence_id:some.evidence_id,review_id:randomUUID(),allocation_kind:'FIN_OPEN_ITEM'})}::jsonb,${admin.json({advance_account_id:account['1500']})}::jsonb)`;
    assert.deepEqual(await still(),['1000','1000']);

    // ---- a hundred expenses are listed, then the next page starts after the last one; the newest 200 vouchers, and the page is told when there are more
    const copies=async(table,where,own,n)=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
      const cols=(await tx`SELECT attname FROM pg_attribute WHERE attrelid=${table}::regclass AND attnum>0 AND NOT attisdropped AND attgenerated=''`).map(c=>c.attname);
      await tx.unsafe(`INSERT INTO ${table} (${cols}) SELECT ${cols.map(c=>own[c]??'x.'+c)} FROM ${table} x, generate_series(1,${Number(n)}) g WHERE ${where}`);});
    const fresh="md5(x.id::text||g||'%')::uuid",id=t=>fresh.replace('%',t);
    const more=n=>copies('fin.expense_voucher',`x.id='${made.result_id}'`,{id:id('a'+n),created_at:"x.created_at-make_interval(secs=>g)",updated_at:"x.created_at-make_interval(secs=>g)",occurrence_id:id('b'+n),evidence_id:id('c'+n),journal_id:id('d'+n),
      tender_id:id('e'+n),request_digest:`encode(sha256((g||'r${n}')::bytea),'hex')`},n);
    await more(96);assert.deepEqual([(await page()).rows.length,(await page()).next_after],[100,null]);
    await more(1);const p1=await page(),p2=await page('manager',A.R,{after_expense_id:p1.next_after});
    assert.deepEqual([p1.rows.length,p1.next_after,p2.rows.length,p2.next_after,new Set([...p1.rows,...p2.rows].map(r=>r.expense_id)).size],[100,p1.rows[99].expense_id,1,null,101]);
    await refused(call('manager','operating_expenses',{after_expense_id:randomUUID()},A.R),422,'expense_unknown');
    await refused(call('manager2','operating_expenses',{after_expense_id:p1.next_after},two.scope),422,'expense_unknown');await refused(call('clerk','operating_expenses',{after_expense_id:p1.next_after},one.scope),422,'expense_unknown');

    // ---- who may read, and the live marker
    await closed(['manager2','clerk','till','bank','nobody','outsider','rev1'],'operating_expenses',{},A.R);await closed(['manager2','bank','nobody','outsider','rev1'],'operating_expenses',{},one.scope);
    await closed(['manager','clerk'],'operating_expenses',{},businessScope);await closed(['manager','clerk','bank'],'operating_expenses',{},leaf);
    // K-193: the Owner finds the costs of a legal entity there too: every real one, not the copies above, which have no journal
    const posted=(await admin`SELECT x.id FROM fin.expense_voucher x JOIN fin.journal j ON j.id=x.journal_id WHERE x.tenant_id=${A.T} AND j.entity_id=${entity} ORDER BY 1`).map(r=>r.id);
    assert.ok(posted.length>2);assert.deepEqual((await page('maker',leaf)).rows.map(r=>r.expense_id).sort(),posted);
    await admin.unsafe('ALTER ROLE c10_synthetic_provisioner LOGIN');
    try{for(const [who,scope] of [['manager',A.R],['maker',businessScope],['clerk',one.scope]])await refused(call(who,'operating_expenses',{},scope),409,'SYNTHETIC_CONTEXT_REQUIRED');
      await closed(['nobody'],'operating_expenses',{},A.R);
      await assert.rejects(()=>H.as('manager',tx=>tx`SELECT * FROM api.ui_b04_effect_basis(${S('manager')},${A.T}::uuid,${A.R}::uuid,'RecordOperatingExpense',${tx.json(cost)}::jsonb)`),/SYNTHETIC_CONTEXT_REQUIRED/);
    }finally{await admin.unsafe('ALTER ROLE c10_synthetic_provisioner NOLOGIN');}
    console.log(JSON.stringify({expense:'pass'}));
  } finally { await w.end(); await admin.end(); }
}
