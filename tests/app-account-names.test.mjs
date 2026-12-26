// K-189 (5), K-191 (7) (Center): the name of an account in three languages, given on the console and shown beside its number wherever a person reads one (241, on the names of 217).
// Throwaway synthetic database only; everything a person does goes through the production route. Checked here:
//   * the page of names: every account with its number, kind, what the books use it for, its name now and before; who may read and who may give a name;
//   * the command: all three languages, the revision, the same request again; what is no name is refused and nothing is written;
//   * the reads: account roles, bank accounts, running costs (list, vouchers, both kinds of requests, choices), the ledger, and what an approver reads;
//   * without a name the reads say so (null) and still give the number; who may read what has not changed.
import assert from 'node:assert/strict';
import {createHash, randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import test from 'node:test';
import {PAYMENTS_OPS} from '../src/ops-payments.ts';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {moneyFixtures, ROUTE_MEMBERS} from '../ui/tests/lib-ui-money.mjs';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {CONSOLE_SCREENS, createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';
import {validAccountNames} from '../src/ops-ledger.ts';

if (process.argv.length===2) {
  test('An account gets its name only where the read of the names is there too',async()=>{
    const place={tenant_id:'10000000-0000-4000-8000-000000000001',scope_id:'10000000-0000-4000-8000-000000000002'};
    for(const live of [false,true]){
      const {body}=await createWorkspaceConsoleRoute({visibility:'BUILT',built:async()=>new Set(['status','set_account_name',...(live?['account_names']:[])])})({method:'POST',path:'/api/v1/workspace/catalog',authorization:'synthetic',body:place});
      assert.deepEqual([body.ops.set_account_name!==undefined,body.screens.account_names?.ops??[]],[live,live?['set_account_name']:[]]);}
  });
  test('A name is three texts, one for each language, and nothing else',()=>{
    const n={BN:'দোকান ভাড়া',EN:'Shop rent',ENG_BNG:'Dokan bhara'};
    assert.ok(validAccountNames(n));
    for(const bad of [null,'Shop rent',[],{},{...n,BN:''},{...n,EN:'  '},{...n,EN:5},{...n,EN:'a\0'},{...n,FR:'Loyer'},{BN:n.BN,EN:n.EN},{...n,EN:'x'.repeat(201)}])assert.equal(validAccountNames(bad),false,JSON.stringify(bad));
  });
  test('Accounts are named and their names are read, through the route',()=>{
    const result=JSON.parse(execFileSync('python3',['-c',String.raw`
import sys, subprocess, tempfile
from pathlib import Path
sys.path.insert(0,'ui/tests')
import run_pg
with tempfile.TemporaryDirectory(prefix='core10-name-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_name')
        psql(run_pg.migration_sql(Path('migrations')),db='app_name')
        subprocess.run(['node','tests/app-account-names.test.mjs',str(sock),'app_name'],check=True)
    finally:
        subprocess.run([*run_pg.docker,'stop',cid],check=True,stdout=subprocess.DEVNULL,env=run_pg.env)
`],{encoding:'utf8'}));
    assert.equal(result.names,'pass');
  });
} else {
  await exercise(...process.argv.slice(2));
}

async function exercise(socketDir,database) {
  const members=['maker','owner','manager','boss','boss2','till','till2','clerk','bank','namer','nobody',...ROUTE_MEMBERS];
  const H=await uiHarness('nm',[...members,'outsider'],{socketDir,database});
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
      for(const t of ['fin.account_name','fin.expense_reversal','fin.expense_voucher','pay.tender','fin.open_item','ops.evidence_artifact','fin.journal','ops.command_receipt','pol.effect_enforcement','pol.action_request'])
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

    // ---- four costs, one per source
    const spent=(over={})=>({site_id:one.id,expense_account_id:account['5100'],amount:'120.5',currency:'XTS',actual_at:now(-100),paid_from:'CASH',description:'Synthetic rickshaw fare',custodian_id:P.till,...over});
    const record=async(q,writer='clerk')=>{
      const {intent_id}=await done(writer,'open_expense_voucher',{...q,expires_at:until()},one.scope),{artifact_id}=await done(writer,'register_expense_voucher',{intent_id,...q,captured_at:now(-20)},one.scope),cost={...q,voucher_id:artifact_id};
      await reviewBy('rev1',(await done('manager','request_operating_expense_approval',{...cost,valid_until:until()},A.R)).approval_request_id);
      return (await done('manager','b04_record_operating_expense',cost,A.R)).result_id;};
    const without=({custodian_id:_,...q})=>q;
    const tea=await record(without(spent({paid_from:'OWNER',amount:'30',description:'Synthetic tea'})));
    const rent=await record(without(spent({paid_from:'PAYABLE',amount:'1000',description:'Synthetic rent',party_id:landlord,due_date:'2035-01-31'})));
    const bankId=randomUUID();
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
      const own={id:bankId,tenant_id:A.T,entity_id:entity,account_alias:'MAIN-BANK',currency:'XTS',masked_reference:'***1234',state:'ACTIVE',ledger_account_id:account['1020']};
      const need=(await tx`SELECT attname n, format_type(atttypid,atttypmod) t FROM pg_attribute WHERE attrelid='pay.bank_account'::regclass AND attnum>0 AND NOT attisdropped AND attnotnull AND attgenerated='' AND NOT atthasdef`);
      for(const {n,t} of need)if(own[n]===undefined)own[n]=t==='uuid'?randomUUID():t.startsWith('timestamp')?now(-5000):t==='bigint'?1:'a'.repeat(64);
      await tx`INSERT INTO pay.bank_account ${tx(own)}`;});
    const advised=async(external_ref,amount)=>{const f={bank_account_id:bankId,external_ref,amount,currency:'XTS',actual_at:now(-15)},{intent_id}=await done('bank','open_bank_advice',{...f,expires_at:until()},leaf);
      return {...f,document:(await done('bank','register_bank_advice',{...f,intent_id,captured_at:now(-12)},leaf)).artifact_id};};

    // ======================================================================== before any name: the number alone, and what the account is for
    await grantAt('namer','SetAccountName',leaf);await B.grant('outsider','SetAccountName');
    const names=(who='namer',scope=leaf,input={entity_id:entity})=>read(who,'account_names',input,scope),of=async code=>(await names()).rows.find(r=>r.account_code===code);
    const first=await names();
    assert.deepEqual(first.rows.map(r=>[r.account_code,r.account_kind,r.used_as,r.bank_accounts]),[['1010','ASSET',['CASH_ON_HAND'],[]],['1020','ASSET',[],['MAIN-BANK']],['2000','LIABILITY',['SUPPLIER_PAYABLE'],[]],
      ['2300','LIABILITY',['OWNER_SUSPENSE'],[]],['5000','EXPENSE',['COST_OF_GOODS'],[]],['5100','EXPENSE',[],[]],['5200','EXPENSE',[],[]]],'nobody has to know a number');
    assert.ok(first.rows.every(r=>r.state==='ACTIVE'&&r.account_names===null&&r.revision===0&&r.history.length===0&&r.account_id===account[r.account_code])&&first.entity_id===entity&&Math.abs(Date.parse(first.as_of)-Date.now())<60000);
    const probe=(who,scope)=>H.as(who,tx=>tx`SELECT api.ui_account_names(${S(who)},${A.T}::uuid,${scope}::uuid,NULL::uuid) r`).then(x=>x[0].r.rows);
    assert.deepEqual(await probe('namer',leaf),[],'the catalog asks without naming a company');await assert.rejects(()=>probe('nobody',leaf),/authority held/);
    assert.deepEqual((await names('maker')).rows.length,7);assert.deepEqual((await names('maker',A.R)).rows.length,7);
    await closed(['manager','nobody','outsider'],'account_names',{entity_id:entity},leaf);await closed(['namer'],'account_names',{entity_id:entity},A.R);
    await closed(['namer','maker'],'account_names',{entity_id:randomUUID()},leaf);await closed(['maker'],'account_names',{entity_id:entity},businessScope);
    assert.deepEqual((await page()).rows.map(r=>[r.account_code,r.account_names]),[['5100',null],['5100',null]]);

    // ======================================================================== the command
    const N=(BN,EN,ENG_BNG)=>({BN,EN,ENG_BNG}),fares=N('যাতায়াত','Travel','Jatayat'),name=(code,names,expected_revision,who='namer',k)=>send(who,'set_account_name',{account_id:account[code],names,expected_revision},leaf,k);
    await quiet(async()=>{
      for(const who of ['manager','maker','nobody','outsider'])assert.equal((await name('5100',fares,0,who)).status,403,who);
      for(const bad of [{BN:'ক',EN:'a'},{...fares,EN:''},'Travel'])assert.equal((await name('5100',bad,0)).status,400);
      assert.equal((await name('5100',{...fares,EN:'a\u202Eb'},0)).status,422);assert.notEqual((await name('5100',fares,1)).status,200,'there is no first name yet');
    });
    const k=key('nm');assert.equal((await name('5100',fares,0,'namer',k)).status,200);assert.equal((await name('5100',fares,0,'namer',k)).body.status,'REPLAYED');
    const travel=N('যাতায়াত খরচ','Travel cost','Jatayat khoroch');assert.equal((await name('5100',travel,1)).status,200);
    const row51=await of('5100');
    assert.deepEqual([row51.account_names,row51.revision,row51.history.map(({named_at,...h})=>h)],[travel,2,[{revision:2,...travel,mine:true},{revision:1,...fares,mine:true}]]);
    assert.deepEqual((await names('maker')).rows.find(r=>r.account_code==='5100').history.map(h=>[h.mine,'named_by' in h]),[[false,false],[false,false]],'whose name it was is not told');
    const other={'1010':N('হাতে নগদ','Cash in hand','Hate nogod'),'1020':N('ব্যাংক','Bank','Bank'),'2000':N('দেনা','Owed to suppliers','Dena')};
    for(const [code,n] of Object.entries(other))assert.equal((await name(code,n,0)).status,200,code);
    await quiet(async()=>assert.equal((await name('5200',{...travel,BN:'অন্য',ENG_BNG:'Onno'},0)).status,409,'one name, one account'));

    // ======================================================================== the reads
    const roles=await read('owner','account_roles',{entity_id:entity},leaf),named=rows=>Object.fromEntries(rows.map(r=>[r.account_code,r.account_names]));
    assert.deepEqual([named(roles.rows),named(roles.accounts)],[{'1010':other['1010'],'2000':other['2000'],'2300':null,'5000':null},{...other,'2300':null,'5000':null,'5100':travel,'5200':null}]);
    // a change that waits for its day, and one that waits for an approval
    await A.grant('owner','SetAccountRole');
    const move={entity_id:entity,role_key:'COST_OF_GOODS',account_id:account['5100'],expected_revision:1,effective_from:now(86400000)};
    const {request_id}=await done('owner','request_account_role_change',{...move,reason:'Synthetic: another account',valid_until:until()},A.R);
    assert.deepEqual((await read('owner','account_roles',{entity_id:entity},leaf)).requests.map(r=>[r.request_id,r.account_code,r.account_names]),[[request_id,'5100',travel]]);
    const subject=async id=>(await read('rev1','review_subject',{request_id:id})).names;
    assert.deepEqual((await subject(request_id)).filter(n=>n.kind==='ACCOUNT').map(n=>[n.label,n.names]),[['5100',travel]],'the approver reads the name');
    await grantAt('owner','RegisterBankAccount',leaf);await A.grant('owner','RegisterBankAccount');
    const banks=async()=>read('owner','bank_accounts',{entity_id:entity},leaf);
    assert.deepEqual([(await banks()).rows.map(r=>[r.account_alias,r.account_names]),named((await banks()).accounts)],[[['MAIN-BANK',other['1020']]],{}]);
    const spare=(await admin`SELECT api._publish_synthetic_account(${A.T}::uuid,${entity}::uuid,'1030','ASSET',NULL::text) AS id`)[0].id;account['1030']=spare;
    const second=N('দ্বিতীয় ব্যাংক','Second bank','Ditiyo bank');assert.equal((await name('1030',second,0)).status,200);
    await done('owner','request_bank_account',{entity_id:entity,account_alias:'second-bank',currency:'XTS',masked_reference:'**** 0002',ledger_account_id:spare,reason:'Synthetic: a second bank',valid_until:until()},A.R);
    assert.deepEqual([(await banks()).requests.map(r=>r.account_names),named((await banks()).accounts)],[[second],{'1030':second}]);

    const list=await page();assert.ok(list.rows.length===2&&list.rows.every(r=>r.account_code==='5100'&&JSON.stringify(r.account_names)===JSON.stringify(list.rows[0].account_names))&&list.rows[0].account_names.EN==='Travel cost');
    const q={...without(spent({paid_from:'OWNER',amount:'7',description:'Synthetic bus'}))},{intent_id}=await done('clerk','open_expense_voucher',{...q,expires_at:until()},one.scope);
    const {artifact_id}=await done('clerk','register_expense_voucher',{intent_id,...q,captured_at:now(-20)},one.scope);
    assert.deepEqual((await page('manager')).vouchers.map(v=>[v.account_code,v.account_names]),[['5100',travel]]);
    assert.deepEqual(named((await page('clerk',one.scope)).choices.accounts),{'5100':travel,'5200':null});
    const cost=(await done('manager','request_operating_expense_approval',{...q,voucher_id:artifact_id,valid_until:until()},A.R)).approval_request_id;
    assert.deepEqual((await page('manager')).requests.map(r=>[r.request_id,r.account_names]),[[cost,travel]]);
    assert.deepEqual((await subject(cost)).filter(n=>n.kind==='ACCOUNT').map(n=>n.names),[travel]);
    const undo=(await done('boss','request_expense_reversal_approval',{expense_id:tea,reason:'Synthetic: typed twice',valid_until:until()},A.R)).approval_request_id;
    assert.deepEqual([(await page()).take_backs.map(r=>[r.request_id,r.account_names]),(await subject(undo)).filter(n=>n.kind==='EXPENSE').map(n=>[n.account_code,n.account_names])],[[[undo,travel]],[['5100',travel]]]);
    const [bankNames]=await admin.begin(async tx=>{await tx`SELECT api._aud_context(${A.T}::uuid)`;return tx`SELECT facts FROM api._ui_names(${A.T}::uuid,ARRAY[${bankId}::uuid],true) WHERE kind='BANK_ACCOUNT'`;});
    assert.deepEqual(bankNames.facts.names,other['1020']);
    for(const report of ['journals','trial_balance']){const rows=(await read('maker',report,{business_id:business})).rows;assert.ok(rows.length>2);
      assert.deepEqual(Object.fromEntries(rows.map(r=>[r.account_label,r.account_names])),{'2000':other['2000'],'2300':null,'5100':travel},report);}

    // ---- a role that changes tomorrow: the account of then has its name, and today it is used for nothing yet
    account['2310']=(await admin`SELECT api._publish_synthetic_account(${A.T}::uuid,${entity}::uuid,'2310','LIABILITY',NULL::text) AS id`)[0].id;
    const later=N('মালিকের নতুন হিসাব','New owner account','Maliker notun hishab');assert.equal((await name('2310',later,0)).status,200);
    const next={...move,role_key:'OWNER_SUSPENSE',account_id:account['2310']};
    await reviewBy('rev1',(await done('owner','request_account_role_change',{...next,reason:'Synthetic: a new account from tomorrow',valid_until:until()},A.R)).request_id);
    const agreed=(await read('owner','account_roles',{entity_id:entity},leaf)).requests.find(r=>r.role_key==='OWNER_SUSPENSE');
    await done('owner','set_account_role',{...next,review_id:agreed.review_id},leaf);
    const changed=(await read('owner','account_roles',{entity_id:entity},leaf)).rows.find(r=>r.role_key==='OWNER_SUSPENSE');
    assert.deepEqual([changed.account_code,changed.account_names,changed.next.account_code,changed.next.account_names],['2300',null,'2310',later]);
    assert.deepEqual([(await of('2310')).used_as,(await of('2300')).used_as],[[],['OWNER_SUSPENSE']]);

    // ---- without the live synthetic marker
    await admin.unsafe('ALTER ROLE c10_synthetic_provisioner LOGIN');
    try{await refused(call('namer','account_names',{entity_id:entity},leaf),409,'SYNTHETIC_CONTEXT_REQUIRED');await closed(['nobody'],'account_names',{entity_id:entity},leaf);
    }finally{await admin.unsafe('ALTER ROLE c10_synthetic_provisioner NOLOGIN');}
    console.log(JSON.stringify({names:'pass'}));
  } finally { await w.end(); await admin.end(); }
}
