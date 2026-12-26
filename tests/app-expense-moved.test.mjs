// Three ways a shop's running cost is put right after it was recorded, from the list to the books through the production route (reads 203; commands of C10-PURCHASE):
//   * C-326 (201, Center K-198): it goes to another expense account and back; the list says where it stands now; an approval asked before a move no longer holds;
//   * K-199 (202): what a bank account paid is taken back with the bank's own paper of the money that came back, dated by the bank and never before a move;
//   * K-193 (200): the cost of a shop that has closed is found and taken back at its legal entity.
import assert from 'node:assert/strict';
import {createHash, randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import test from 'node:test';
import {PAYMENTS_OPS} from '../src/ops-payments.ts';
import {makeFixtures} from './lib-pg-fixtures.mjs';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {moneyFixtures, ROUTE_MEMBERS} from '../ui/tests/lib-ui-money.mjs';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {CONSOLE_SCREENS, createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';

if (process.argv.length===2) {
  const OPS=['request_expense_move_approval','b04_reclassify_operating_expense','open_bank_return_advice','register_bank_return_advice'];
  test('Moving a running cost and the bank paper of returned money are wired behind the list',async()=>{
    for(const op of OPS){assert.deepEqual(PAYMENTS_OPS[op].requiresReads,['operating_expenses'],op);assert.ok(CONSOLE_SCREENS.b04_tenders.ops[op],op);}
    assert.ok(CONSOLE_SCREENS.b04_tenders.authority.includes('ReclassifyOperatingExpense'));
    const at='2026-12-24T10:00:00Z',U='00000000-0000-4000-8000-000000000001',seen=[];
    const route=createWorkspaceConsoleRoute({visibility:'BUILT',built:async()=>new Set(['status','operating_expenses',...OPS]),command:async x=>{seen.push(x.op??x.operation);return {status:'RECORDED',receipt:{}};}});
    const refuses=async(op,good,bads)=>{for(const bad of bads){const r=await route({method:'POST',path:'/api/v1/workspace/'+op,authorization:'synthetic',
      body:{tenant_id:U,scope_id:U,idempotency_key:'k-1',input:JSON.parse(JSON.stringify({...good,...bad}))}});assert.equal(r.status,400,op+JSON.stringify(bad));}};
    const move={expense_id:U,expense_account_id:U,reason:'Synthetic: wrong account'},paper={bank_account_id:U,external_ref:'TXN-1',amount:'80',currency:'XTS',actual_at:at};
    const wrong=[{expense_id:undefined},{expense_account_id:undefined},{expense_account_id:'5200'},{reason:undefined},{reason:' padded'},{amount:'1'},{expense_voucher_id:U}];
    await refuses(OPS[0],{...move,valid_until:at},[...wrong,{valid_until:undefined}]);await refuses(OPS[1],move,wrong);
    const off=[{bank_account_id:undefined},{external_ref:undefined},{amount:80},{amount:'-1'},{currency:undefined},{actual_at:'yesterday'},{expense_id:U}];
    await refuses(OPS[2],{...paper,expires_at:at},off);await refuses(OPS[3],{...paper,intent_id:U,captured_at:at},[...off,{intent_id:undefined}]);
    assert.deepEqual(seen,[]);
  });
  test('A running cost is moved, taken back with the bank paper, and found after its shop has closed, through the route',()=>{
    const result=JSON.parse(execFileSync('python3',['-c',String.raw`
import sys, subprocess, tempfile
from pathlib import Path
sys.path.insert(0,'ui/tests')
import run_pg
with tempfile.TemporaryDirectory(prefix='core10-move-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_move')
        psql(run_pg.migration_sql(Path('migrations')),db='app_move')
        subprocess.run(['node','tests/app-expense-moved.test.mjs',str(sock),'app_move'],check=True)
    finally:
        subprocess.run([*run_pg.docker,'stop',cid],check=True,stdout=subprocess.DEVNULL,env=run_pg.env)
`],{encoding:'utf8'}));
    assert.equal(result.moved,'pass');
  });
} else {
  await exercise(...process.argv.slice(2));
}

async function exercise(socketDir,database) {
  const members=['mover','booker','maker','owner','manager','boss','boss2','head','elder','till','till2','clerk','bank','nobody',...ROUTE_MEMBERS];
  const H=await uiHarness('em',[...members,'outsider'],{socketDir,database});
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
      for(const t of ['fin.expense_reversal','fin.expense_reclassification','fin.expense_voucher','pay.tender','fin.open_item','ops.evidence_artifact','fin.journal','ops.command_receipt','pol.effect_enforcement','pol.action_request'])
        assert.equal(d[t],undefined,t);};

    // ---- one entity, a business with two shops; who is paid, accounts, an open period
    const grantAt=(who,action,scope)=>admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
      VALUES (${randomUUID()},${A.T},1,${A.vf},${A.vf},${A.m[who]},${action},${scope},NULL,NULL,${A.vf},NULL,NULL,'ALLOW')`;
    const leaf=randomUUID(),profile=randomUUID(),business=randomUUID(),businessScope=randomUUID();
    await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${profile},1,now(),now(),'synthetic-expense',
      ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
        parameters:{profile_key:'synthetic-expense',required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:randomUUID()}})},'READY')`;
    await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${leaf},${A.T},'ENTITY',${entity},now()-interval '1 day')`;
    const entity2=await fixture.entity(),otherLeaf=randomUUID();await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${otherLeaf},${A.T},'ENTITY',${entity2},now()-interval '1 day')`;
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
    await fixture.period(entity,'2020-01-01','2035-12-31');
    const account={};
    for(const [code,kind] of [['1010','ASSET'],['1020','ASSET'],['2000','LIABILITY'],['2300','LIABILITY'],['5000','EXPENSE'],['5100','EXPENSE'],['5200','EXPENSE']])
      account[code]=(await admin`SELECT api._publish_synthetic_account(${A.T}::uuid,${entity}::uuid,${code},${kind},NULL::text) AS id`)[0].id;
    await grantAt('owner','SetAccountRole',leaf);
    const role=(role_key,code)=>done('owner','set_account_role',{entity_id:entity,role_key,account_id:account[code],expected_revision:0,effective_from:now(-2000)},leaf);
    await role('COST_OF_GOODS','5000');await role('CASH_ON_HAND','1010');
    await grantAt('manager','RecordOperatingExpense',one.scope);
    // boss puts right at the shop, head at the legal entity; both may ask. elder has the right at another legal entity, boss2 at the other shop
    for(const action of ['ReverseOperatingExpense','ReclassifyOperatingExpense']){await grantAt('boss',action,one.scope);await grantAt('head',action,leaf);for(const who of ['boss','head'])await A.grant(who,action);
      await grantAt('elder',action,otherLeaf);await grantAt('boss2',action,two.scope);await B.grant('outsider',action);}
    for(const who of ['manager','till','clerk','rev2'])for(const action of ['OpenEvidenceIntent','RegisterExpenseEvidence'])await grantAt(who,action,one.scope);
    for(const who of ['till','till2'])for(const action of ['OpenEvidenceIntent','ManageCashShift','RegisterCashCountEvidence'])if(who!=='till'||action!=='OpenEvidenceIntent')await grantAt(who,action,one.scope);
    for(const who of ['bank','rev2'])for(const action of ['OpenEvidenceIntent','RegisterBankPaymentEvidence'])await grantAt(who,action,leaf);
    for(const who of ['rev1','rev2','till','till2','clerk','manager','boss'])await A.grant(who,'ReviewAction');
    await A.grant('manager','RecordOperatingExpense');await B.grant('outsider','RecordOperatingExpense');await grantAt('nobody','RegisterItem',one.scope);
    const reviewBy=async(who,request_id)=>{const r=(await read(who,'reviews',{},A.R)).rows.find(x=>x.id===request_id||x.request_id===request_id);assert.ok(r,who+' sees the request');
      return done(who,'review_approve',{request_id,expected_request_version:Number(r.request_version),review_stage_key:r.stage_key,request_payload_hash:r.request_payload_hash,
        route_version_id:r.route_version_id,stage_assignment_id:r.stage_assignment_id,reason:'Synthetic: checked and agreed'},A.R);};
    const balance=async code=>(await admin`SELECT trim_scale(coalesce(sum(debit_base-credit_base),0))::text b FROM fin.journal_line WHERE account_id=${account[code]}`)[0].b;
    const page=(who='boss',scope=A.R,input={})=>read(who,'operating_expenses',input,scope),row=async(id,who)=>(await page(who)).rows.find(x=>x.expense_id===id);
    await role('SUPPLIER_PAYABLE','2000');await role('OWNER_SUSPENSE','2300');

    // ---- drawers: counted, opened and closed by their keepers
    const sha=t=>createHash('sha256').update(t).digest('hex');
    const drawer=async(who,action,counted_amount,ago)=>{
      const count={site_id:one.id,custodian_id:P[who],action,actual_at:now(ago),currency:'XTS',counted_amount};
      const sheet=JSON.stringify({schema:'c201.cash-count-sheet.synthetic.r1',label:'SYNTHETIC cash count sheet (NOT OPERATIONAL)',command:'ManageCashShift',request:count});
      const [{intent_id}]=await H.as(who,tx=>tx`SELECT * FROM api.open_evidence_intent(${S(who)},${A.T}::uuid,${tx.json({scope_id:one.scope,intent_kind:'CASH_COUNT',intent_key:key('cc'),target_key:'cash_count',version_key:'c201-r1',target_digest:sha(sheet),expires_at:until()})}::jsonb,${key('ci')})`);
      const [{artifact_id}]=await H.as(who,tx=>tx`SELECT * FROM api.register_evidence_artifact(${S(who)},${A.T}::uuid,${tx.json({scope_id:one.scope,kind:'CASH_COUNT_SHEET',subject_kind:'CASH_COUNT_INTENT',subject_id:intent_id,quarantined_object_ref:A.T+'/'+randomUUID(),
        expected_content_hash:sha(sheet),captured_at:now(ago-200),source_description:'SYNTHETIC cash count sheet',content_base64:Buffer.from(sheet).toString('base64')})}::jsonb,${key('ca')})`);
      await H.as(who,tx=>tx`SELECT * FROM api.manage_cash_shift(${S(who)},${A.T}::uuid,${tx.json({...count,evidence_id:artifact_id})},${key('cs')})`);};
    // A drawer cannot be opened before its shop, and a shop cannot be opened in the past: let the shop be older than the first drawer's date, also on a fast machine.
    await wait(600);
    await drawer('till','OPEN','500',-300);await drawer('till2','OPEN','300',-200);

    // ---- the costs: from a drawer, from the owner, and two of the same amount from the bank
    const spent=(over={})=>({site_id:one.id,expense_account_id:account['5100'],amount:'120.5',currency:'XTS',actual_at:now(-100),paid_from:'CASH',description:'Synthetic rickshaw fare',custodian_id:P.till,...over});
    const record=async(q,writer='clerk')=>{
      const {intent_id}=await done(writer,'open_expense_voucher',{...q,expires_at:until()},one.scope),{artifact_id}=await done(writer,'register_expense_voucher',{intent_id,...q,captured_at:now(-20)},one.scope),cost={...q,voucher_id:artifact_id};
      await reviewBy('rev1',(await done('manager','request_operating_expense_approval',{...cost,valid_until:until()},A.R)).approval_request_id);
      return (await done('manager','b04_record_operating_expense',cost,A.R)).result_id;};
    const without=({custodian_id:_,...q})=>q;
    const fare=await record(spent()),tea=await record(without(spent({paid_from:'OWNER',amount:'30',description:'Synthetic tea'})));
    const live=()=>now(-40),old=new Date(Date.now()-3_600_000),bankId=randomUUID(),bank2=randomUUID();
    for(const [id,account_alias,code] of [[bankId,'MAIN-BANK','1020'],[bank2,'SECOND-BANK','2000']])await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
      const own={id,tenant_id:A.T,entity_id:entity,account_alias,currency:'XTS',masked_reference:'***1234',state:'ACTIVE',ledger_account_id:account[code]};
      const need=(await tx`SELECT attname n, format_type(atttypid,atttypmod) t FROM pg_attribute WHERE attrelid='pay.bank_account'::regclass AND attnum>0 AND NOT attisdropped AND attnotnull AND attgenerated='' AND NOT atthasdef`);
      for(const {n,t} of need)if(own[n]===undefined)own[n]=t==='uuid'?randomUUID():t.startsWith('timestamp')?now(-5000):t==='bigint'?1:'a'.repeat(64);
      await tx`INSERT INTO pay.bank_account ${tx(own)}`;});
    // the bank's paper: of a payment (147) or of money that came back (202)
    const paper=async(kind,external_ref,amount,ago=-15,bank_account_id=bankId)=>{const f={bank_account_id,external_ref,amount,currency:'XTS',actual_at:now(ago)},{intent_id}=await done('bank','open_bank_'+kind,{...f,expires_at:until()},leaf);
      return {...f,bank_evidence_id:(await done('bank','register_bank_'+kind,{...f,intent_id,captured_at:now(-2)},leaf)).artifact_id};};
    const power=await record(without(spent({...await paper('advice','TXN-1','80'),paid_from:'BANK',description:'Synthetic electricity bill'})));
    const water=await record(without(spent({...await paper('advice','TXN-2','80'),paid_from:'BANK',description:'Synthetic water bill'})));
    const books=async()=>Promise.all(['5100','5200','1010','1020','2300'].map(balance));
    assert.deepEqual(await books(),['310.5','0','-120.5','-160','-30']);

    // ======================================================================== the list says where each cost stands and where it may go
    const list=await page(),of=(rows,f)=>Object.fromEntries(rows.map(x=>[x.expense_id,f(x)]));
    assert.deepEqual(of(list.rows,x=>[x.account_code,x.entity_id,x.moves,x.move.why_not,x.site_closed]),of(list.rows,()=>['5100',entity,[],null,false]));
    assert.deepEqual(list.accounts,['5100','5200'].map(account_code=>({entity_id:entity,expense_account_id:account[account_code],account_code,currency:null})),'an account with a role takes no cost');
    assert.deepEqual([list.moves_asked,list.bank_returns],[[],[]]);
    // at the legal entity: whoever may put right there. What the right to record gives, it gives at the root and at the shop, as before
    assert.deepEqual(of((await page('head',leaf)).rows,x=>x.account_code),of(list.rows,x=>x.account_code));
    const spare={...without(spent({paid_from:'OWNER',amount:'7',description:'Synthetic spare'}))},{intent_id:open}=await done('clerk','open_expense_voucher',{...spare,expires_at:until()},one.scope);
    await done('clerk','register_expense_voucher',{...spare,intent_id:open,captured_at:now(-3)},one.scope);assert.equal((await page('head',leaf)).vouchers.length,1);
    const none=await page('elder',otherLeaf);assert.deepEqual([none.rows,none.vouchers,none.accounts,none.bank_returns],[[],[],[],[]],'another legal entity has none of them');
    await refused(call('elder','operating_expenses',{after_expense_id:fare},otherLeaf),422,'expense_unknown');
    // who may only move one opens the list too; the right to record is asked at the root and at the shop, not at the legal entity
    await grantAt('mover','ReclassifyOperatingExpense',one.scope);await grantAt('booker','RecordOperatingExpense',leaf);assert.equal((await page('mover',one.scope)).rows.length,4);await closed(['booker'],'operating_expenses',{},leaf);
    await closed(['boss','boss2','manager','elder','nobody','clerk','bank'],'operating_expenses',{},leaf);await closed(['head','boss'],'operating_expenses',{},businessScope);

    // ======================================================================== C-326: to the right account, with another person's yes
    const over={expense_id:fare,expense_account_id:account['5200'],reason:'Synthetic: this was transport'};
    const askMove=(q,who='boss')=>send(who,'request_expense_move_approval',{...q,valid_until:until()},A.R),move=(q,who='boss',scope=A.R,k)=>send(who,'b04_reclassify_operating_expense',q,scope,k);
    const agreedMove=async(q,who='boss',by='rev1')=>{const r=await askMove(q,who);assert.equal(r.status,200,JSON.stringify(r.body));const id=r.body.receipt.approval_request_id;if(by)await reviewBy(by,id);return id;};
    const asks=async(who='boss',scope=A.R)=>(await page(who,scope)).moves_asked,marks=async who=>(await asks(who)).map(r=>[r.request_id,r.state,r.can_finish,r.vote_not_counted,r.why_not]);
    await quiet(async()=>{
      await refused(askMove({...over,expense_account_id:account['5100']}),422,'expense_reclassification_same_account');await refused(askMove({...over,expense_account_id:account['5000']}),422,'expense_reclassification_account_has_role');
      for(const who of ['manager','boss2','elder','nobody','outsider'])assert.equal((await askMove(over,who)).status,403,who);
      for(const who of ['manager','boss2','elder','nobody','outsider'])assert.equal((await move(over,who)).status,403,who);
      await refused(move(over),409,'APPROVAL_INVALID');
    });
    const first=await agreedMove(over,'boss',null),[asked]=await asks();
    assert.deepEqual((({request_id,asked_at,valid_until,...x})=>x)(asked),{state:'SUBMITTED',mine:true,can_finish:false,vote_not_counted:false,why_not:null,expense_id:fare,site_label:'Synthetic ONE',description:'Synthetic rickshaw fare',
      amount:'120.5',currency:'XTS',reason:over.reason,from_account_code:'5100',to_account_code:'5200',expense_account_id:account['5200']});
    assert.deepEqual([(await asks('boss',one.scope)).length,(await asks('head',leaf)).length,(await asks('boss2',two.scope)).length,(await asks('elder',otherLeaf)).length],[1,0,0,0],'who asked sees it');
    const subject=await read('rev1','review_subject',{request_id:first});
    assert.deepEqual([subject.action_key,subject.amount,subject.names.map(n=>[n.kind,n.label,n.account_code])],['ReclassifyOperatingExpense','120.5',[['ACCOUNT','5200',undefined],['EXPENSE','Synthetic rickshaw fare','5100']]]);
    for(const [who,want] of [['rev1',false],['clerk',true],['manager',true],['till',false],['boss',false]])assert.equal((await read(who,'review_subject',{request_id:first})).involved,want,who);
    await reviewBy('clerk',first);assert.deepEqual(await marks(),[[first,'APPROVED',false,true,null]],'approved, and of no use: that person wrote the voucher');
    await quiet(async()=>refused(move(over),422,'expense_reclassification_same_person'));
    const stale=await agreedMove({...over,reason:'Synthetic: asked twice'}),good=await agreedMove(over);
    assert.deepEqual((await marks()).find(r=>r[0]===good),[good,'APPROVED',true,false,null]);
    const k=key('move'),made=await move(over,'boss',one.scope,k);assert.equal(made.status,200,JSON.stringify(made.body));
    const again=await move(over,'boss',one.scope,k);assert.deepEqual([again.body.status,again.body.receipt.result_id],['REPLAYED',made.body.receipt.result_id]);
    assert.deepEqual(await books(),['190','120.5','-120.5','-160','-30'],'no money moved');
    const there=await row(fare);
    assert.deepEqual([there.account_code,there.expense_account_id,there.moves.map(({at:_,...m})=>m),there.move,there.take_back.why_not],
      ['5200',account['5200'],[{reason:over.reason,from_account_code:'5100',to_account_code:'5200'}],{why_not:null},'MOVED']);
    assert.deepEqual(await marks(),[[stale,'APPROVED',false,false,'MOVED_SINCE']],'an approval asked before the move');
    await quiet(async()=>refused(send('boss','request_expense_reversal_approval',{expense_id:fare,reason:'Synthetic: typed twice',custodian_id:P.till,valid_until:until()},A.R),422,'expense_reversal_moved'));
    // back again, asked by another person: whoever made the move before does not count now
    const home={expense_id:fare,expense_account_id:account['5100'],reason:'Synthetic: it was right'},back=await agreedMove(home,'head',null);
    assert.deepEqual([(await read('boss','review_subject',{request_id:back})).involved,(await read('rev1','review_subject',{request_id:back})).involved,(await read('rev1','review_subject',{request_id:back})).names.map(n=>[n.kind,n.label,n.account_code])],
      [true,false,[['ACCOUNT','5100',undefined],['EXPENSE','Synthetic rickshaw fare','5200']]]);
    await reviewBy('boss',back);assert.deepEqual(await marks('head'),[[back,'APPROVED',false,true,null]]);
    const back2=await agreedMove(home,'head');await quiet(async()=>assert.equal((await move(home,'elder')).status,403));
    const ofHead=async()=>(await marks('head')).find(r=>r[0]===back2);
    assert.deepEqual(await ofHead(),[back2,'APPROVED',false,false,null],'while the shop is open only the right at the shop counts');await quiet(async()=>assert.equal((await move(home,'head')).status,403));
    for(const action of ['ReverseOperatingExpense','ReclassifyOperatingExpense'])await grantAt('head',action,one.scope);assert.deepEqual(await ofHead(),[back2,'APPROVED',true,false,null]);
    assert.equal((await move(home,'head')).status,200);assert.deepEqual(await books(),['310.5','0','-120.5','-160','-30']);
    const again2=await row(fare);assert.deepEqual([again2.account_code,again2.moves.map(m=>m.from_account_code+'>'+m.to_account_code),again2.take_back.why_not],['5100',['5100>5200','5200>5100'],null]);

    // ======================================================================== K-199: the bank gave the money back
    const undo=(q,who='boss',scope=A.R)=>send(who,'b04_reverse_operating_expense',q,scope),agreed=async(q,who='boss',by='rev1')=>{const r=await send(who,'request_expense_reversal_approval',{...q,valid_until:until()},A.R);
      assert.equal(r.status,200,JSON.stringify(r.body));const id=r.body.receipt.approval_request_id;if(by)await reviewBy(by,id);return id;};
    const waiting=async(who='boss',scope=A.R)=>(await page(who,scope)).take_backs,flags=async()=>(await waiting()).map(r=>[r.request_id,r.state,r.can_finish,r.vote_not_counted,r.why_not]);
    const bare={why_not:'BANK_DOCUMENT',drawers:[],bank_returns:[],bank_account_id:bankId,entity_scope_id:leaf};
    assert.deepEqual([(await row(power)).take_back,(await row(water)).take_back],[bare,bare],'what a new paper has to say, and where it is registered');
    await closed(['boss2','elder','outsider'],'operating_expenses',{},leaf);assert.equal((await send('boss','open_bank_return_advice',{bank_account_id:bankId,external_ref:'BACK-0',amount:'80',currency:'XTS',actual_at:now(-1),expires_at:until()},leaf)).status,403);
    const odd=await paper('return_advice','BACK-ODD','79',-5);let see=await page();
    assert.deepEqual([see.rows.find(x=>x.expense_id===power).take_back,see.bank_returns.map(({registered_at:_,...x})=>x)],[bare,[{bank_evidence_id:odd.bank_evidence_id,account_alias:'MAIN-BANK',bank_account_id:bankId,external_ref:'BACK-ODD',amount:'79',currency:'XTS',actual_at:odd.actual_at}]],
      'a paper that fits no cost is seen in the list of papers only');
    await paper('return_advice','BACK-OLD','80',-3_600_000);assert.deepEqual((await row(power)).take_back,bare,'money cannot come back before it was paid');
    // nor the paper of another bank account, nor one that says what was paid
    const other=await paper('return_advice','BACK-OTHER','80',-5,bank2);await paper('advice','TXN-9','80');assert.deepEqual((await row(power)).take_back,bare);
    assert.deepEqual((await page()).bank_returns.map(x=>[x.external_ref,x.account_alias]),[['BACK-OTHER','SECOND-BANK'],['BACK-OLD','MAIN-BANK'],['BACK-ODD','MAIN-BANK']]);
    const [{root}]=await admin`SELECT iam.workspace_owner(${A.T}::uuid) root`,whole=await page(Object.keys(P).find(k=>P[k]===root),businessScope);assert.deepEqual([whole.rows.length,whole.bank_returns],[4,[]],'papers belong to a legal entity');
    await quiet(async()=>refused(send('boss','request_expense_reversal_approval',{expense_id:power,reason:'Synthetic: paid twice',bank_evidence_id:other.bank_evidence_id,valid_until:until()},A.R),422,'expense_reversal_bank_evidence_mismatch'));
    const r1=await paper('return_advice','BACK-1','80',-5),r2=await paper('return_advice','BACK-2','80',-4),fits=r=>({bank_evidence_id:r.bank_evidence_id,external_ref:r.external_ref,came_back_at:r.actual_at}),plain=({registered_at:_,...x})=>x;
    for(const id of [power,water]){const t=(await row(id)).take_back;assert.deepEqual([t.why_not,t.bank_returns.map(plain)],[null,[fits(r1),fits(r2)]]);}
    for(const [who,scope,n] of [['boss',one.scope,5],['head',leaf,5],['elder',otherLeaf,0]])assert.equal((await page(who,scope)).bank_returns.length,n,who);
    const undoPower={expense_id:power,reason:'Synthetic: paid twice',bank_evidence_id:r1.bank_evidence_id},undoWater={expense_id:water,reason:'Synthetic: paid twice',bank_evidence_id:r1.bank_evidence_id};
    await quiet(async()=>{await refused(send('boss','request_expense_reversal_approval',{expense_id:power,reason:'Synthetic: paid twice',valid_until:until()},A.R),422,'expense_reversal_request_invalid');
      await refused(send('boss','request_expense_reversal_approval',{...undoPower,bank_evidence_id:odd.bank_evidence_id,valid_until:until()},A.R),422,'expense_reversal_bank_evidence_mismatch');});
    const yes=await agreed(undoPower,'boss',null),both=await agreed(undoWater);
    const bankView=await read('rev1','review_subject',{request_id:yes});
    assert.deepEqual(bankView.names.filter(n=>n.kind==='DOCUMENT').map(plain),[{id:r1.bank_evidence_id,kind:'DOCUMENT',label:null,document_kind:'BANK_RETURN_ADVICE',external_ref:'BACK-1',came_back_at:r1.actual_at,amount:'80',currency:'XTS'}]);
    await A.grant('bank','ReviewAction');assert.deepEqual([(await read('bank','review_subject',{request_id:yes})).involved,bankView.involved],[true,false],'who registered the paper does not count');
    await reviewBy('rev1',yes);const mine=(await waiting()).find(r=>r.request_id===yes);assert.deepEqual([mine.bank_evidence_id,plain(mine.bank_return),mine.can_finish,mine.drawer],[r1.bank_evidence_id,(({bank_evidence_id:_,...x})=>x)(fits(r1)),true,null]);
    const undone=await undo(undoPower);assert.equal(undone.status,200,JSON.stringify(undone.body));assert.deepEqual(await books(),['230.5','0','-120.5','-80','-30']);
    assert.deepEqual([(await row(power)).take_back,(await row(power)).move,(await row(power)).taken_back.reason],[null,null,'Synthetic: paid twice']);
    see=await page();assert.deepEqual([see.bank_returns.map(x=>x.external_ref).sort(),see.rows.find(x=>x.expense_id===water).take_back.bank_returns.map(plain)],[['BACK-2','BACK-ODD','BACK-OLD','BACK-OTHER'],[fits(r2)]],'a used paper is gone');
    assert.deepEqual(await flags(),[[both,'APPROVED',false,false,'BANK_DOCUMENT_CHANGED']]);await quiet(async()=>refused(undo(undoWater),409,'expense_reversal_bank_reference_used'));
    // moved between accounts after the bank's date: held, and said before anybody asks
    const away={expense_id:water,expense_account_id:account['5200'],reason:'Synthetic: other account'};await agreedMove(away);assert.equal((await move(away)).status,200);
    assert.deepEqual([(await row(water)).take_back.why_not,(await row(water)).take_back.bank_returns],['BANK_MOVED',[]]);
    await quiet(async()=>refused(undo({...undoWater,bank_evidence_id:r2.bank_evidence_id}),409,'EXPENSE_BANK_REVERSAL_MOVED'));
    const back3={...away,expense_account_id:account['5100']};await agreedMove(back3);assert.equal((await move(back3)).status,200);
    assert.deepEqual([(await row(water)).take_back.why_not,(await row(water)).take_back.bank_returns],['BANK_BEFORE_MOVE',[]]);
    await quiet(async()=>refused(undo({...undoWater,bank_evidence_id:r2.bank_evidence_id}),409,'EXPENSE_BANK_REVERSAL_BEFORE_MOVE'));
    const r3=await paper('return_advice','BACK-3','80',-1);assert.deepEqual([(await row(water)).take_back.why_not,(await row(water)).take_back.bank_returns.map(plain)],[null,[fits(r3)]]);

    // ======================================================================== K-193: the shop has closed
    const teaBack={expense_id:tea,reason:'Synthetic: not a cost of the shop'},byShop=await agreed(teaBack),byEntity=await agreed(teaBack,'head');
    const can=async who=>(await waiting(who,who==='head'?leaf:A.R)).filter(r=>r.mine&&r.expense_id===tea).map(r=>[r.request_id,r.can_finish]);
    assert.deepEqual([await can('boss'),await can('head')],[[[byShop,true]],[[byEntity,true]]]);
    await drawer('till','CLOSE','379.5',20);await drawer('till2','CLOSE','300',20);
    await A.grant('owner','CloseSite');const {seedEvidence}=makeFixtures(admin,P.maker),review=await seedEvidence(A.T,A.R,old,{key:'em-review',body:'{"review":true}'}),recon=await seedEvidence(A.T,A.R,old,{key:'em-recon',body:'{"recon":true}'}),[{v}]=await admin`SELECT coalesce(max(seq),0)::int v FROM org.site_lifecycle WHERE site_id=${one.id}`;
    await done('owner','close_site',{site_id:one.id,effective_at:live(),reason:'Synthetic lease ended',review_evidence_id:review.artifact,reconciliation_ids:[recon.artifact],expected_version:v},A.R);
    await closed(['boss'],'operating_expenses',{},one.scope);const shut=await page('head',leaf);
    assert.deepEqual([shut.rows.length,shut.rows.every(x=>x.site_closed),shut.rows.find(x=>x.expense_id===tea).take_back,shut.rows.find(x=>x.expense_id===fare).take_back],[4,true,{why_not:null,drawers:[]},{why_not:'NO_DRAWER',drawers:[]}]);
    assert.deepEqual([await can('boss'),await can('head')],[[[byShop,false]],[[byEntity,true]]],'the right at the shop ended with the shop');
    await quiet(async()=>assert.equal((await undo(teaBack)).status,403));
    const last=await undo(teaBack,'head',leaf);assert.equal(last.status,200,JSON.stringify(last.body));assert.equal(await balance('2300'),'0');
    const shift={expense_id:fare,expense_account_id:account['5200'],reason:'Synthetic: transport after all'},end=await agreedMove(shift,'head');assert.equal((await read('boss','review_subject',{request_id:end})).involved,false,'only the last mover does not count');assert.deepEqual((await asks('head',leaf)).filter(r=>r.request_id===end).map(r=>r.can_finish),[true]);

    // ---- an account that was closed since
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE fin.account SET state='CLOSED' WHERE id=${account['5200']}`;});
    assert.deepEqual([(await asks('head',leaf)).find(r=>r.request_id===end).why_not,(await page('head',leaf)).accounts.map(a=>a.account_code)],['ACCOUNT_CLOSED',['5100']]);
    await quiet(async()=>refused(move(shift,'head',leaf),422,'expense_reclassification_account_invalid'));
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE fin.account SET state='ACTIVE' WHERE id=${account['5200']}`;await tx`UPDATE fin.account SET state='CLOSED' WHERE id=${account['5100']}`;});
    assert.deepEqual((await page('head',leaf)).rows.find(x=>x.expense_id===fare).move,{why_not:'ACCOUNT_CLOSED'});
    console.log(JSON.stringify({moved:'pass'}));
  } finally { await w.end(); await admin.end(); }
}
