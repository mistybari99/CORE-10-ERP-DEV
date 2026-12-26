// What a shop's first stock is written down with (H-21.38 (1), (5), (6), migration ui_opening_sheet), through the public route on the demo workspace as Protected DEV
// has it. The clerk chooses names from this read and writes a quantity and a value; every code of the document comes from the read, and the list goes through to the
// posted stock with nothing else known. SYNTHETIC data only; what is set up by hand is named where it is done.
import assert from 'node:assert/strict';
import {createHash,randomUUID as uuid} from 'node:crypto';
import test from 'node:test';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';
import {DEMO_KEY,demoWorkspace,registerMethod,withPostgres} from '../ui/tests/lib-ui-money.mjs';

if (process.argv.length===2) test('the first stock of a shop can be written down from the names and codes of one read',()=>{
  assert.deepEqual(withPostgres('tests/app-opening-sheet-read.test.mjs',[]),{ok:true});
});
else await exercise(process.argv[2]);

async function exercise(host) {
  const H=await uiHarness('flow',['registrar','checker','demo_approver','demo_clerk','visitor','stranger'],{socketDir:host,database:'flow'}),{admin,w,verify,bearer,key,P,S}=H;
  const D=await demoWorkspace(host,'flow',S('owner'));
  try {
    await H.setup({});await D.arm();await D.signIn();await D.bootstrap();
    await admin`INSERT INTO auth.users (id,email) VALUES (${S('demo_approver')},'demo-reviewer-a@core10-demo.test'),(${S('demo_clerk')},'demo-staff@core10-demo.test'),
      (${S('registrar')},'demo-supervisor@core10-demo.test'),(${S('checker')},'demo-reviewer-b@core10-demo.test')`;
    await D.apply(D.batch());
    const [{t:T,r:R,p:owner}]=await admin`SELECT t.id t,s.id r,t.bootstrap_principal_id p FROM sas.tenant t JOIN iam.scope_registry s ON s.tenant_id=t.id AND s.scope_kind='TENANT' WHERE t.setup_key=${DEMO_KEY}`;
    P.owner=owner;
    const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify)),now=(ms=0)=>new Date(Date.now()+ms).toISOString(),until=()=>now(3600000),wait=ms=>new Promise(r=>setTimeout(r,ms));
    const call=async(who,op,input={},scope=R,extra={})=>route({method:'POST',path:'/api/v1/workspace/'+op,authorization:await bearer(who),body:{tenant_id:T,scope_id:scope,input,...extra}});
    const send=(who,op,input,scope,k=key(op))=>call(who,op,input,scope,{idempotency_key:k});
    const done=async(who,op,input,scope)=>{const r=await send(who,op,input,scope);assert.equal(r.status,200,who+' '+op+' '+JSON.stringify(r.body));return r.body.receipt;};
    const read=async(who,op,input={},scope=R)=>{const r=await call(who,op,input,scope);assert.equal(r.status,200,who+' '+op+' '+JSON.stringify(r.body));return r.body;};
    const refused=async(r,status,code)=>{const x=await r;assert.equal(x.status,status,JSON.stringify(x.body));if(code)assert.equal(x.body.code,code);};
    const [{entity,leaf,business}]=await admin`SELECT e.id entity,s.id leaf,b.id business FROM org.legal_entity e JOIN iam.scope_registry s ON s.entity_id=e.id AND s.scope_kind='ENTITY'
      JOIN org.business b ON b.tenant_id=e.tenant_id AND b.setup_key=e.setup_key WHERE e.tenant_id=${T} AND e.setup_key='demo-seed/bakery'`;
    const sites=Object.fromEntries((await admin`SELECT s.site_code code,s.id,c.id scope,l.id place,l.kind,l.location_code store,s.name FROM org.site s JOIN iam.scope_registry c ON c.site_id=s.id AND c.scope_kind='SITE'
      JOIN org.location l ON l.site_id=s.id WHERE s.tenant_id=${T}`).map(r=>[r.code,r])),one=sites['DEMO-1'],two=sites['DEMO-2'];
    const items=Object.fromEntries((await admin`SELECT i.name,i.id,i.item_code code,i.base_uom_id uom,u.unit_code unit FROM mdm.item i JOIN mdm.unit u ON u.id=i.base_uom_id WHERE i.tenant_id=${T}`).map(r=>[r.name,r]));
    const [{supplier}]=await admin`SELECT id supplier FROM mdm.party WHERE tenant_id=${T}`;
    const flour=items['ডেমো ময়দা'.normalize('NFC')],egg=items['ডেমো ডিম'.normalize('NFC')];

    const review=async request=>{const r=(await read('demo_approver','reviews')).rows.find(x=>x.id===request);assert.ok(r,'the approver sees the request');
      await done('demo_approver','review_approve',{request_id:request,expected_request_version:Number(r.request_version),review_stage_key:r.stage_key,request_payload_hash:r.request_payload_hash,
        route_version_id:r.route_version_id,stage_assignment_id:r.stage_assignment_id,reason:'কাল্পনিক: মিলিয়ে দেখা হয়েছে'});};

    const give=async(who,action_key,place_id)=>done('owner',place_id?'grant_authority_below_root':'grant_authority',{subject_id:P[who],action_key,...(place_id?{place_id}:{}),valid_from:now(-25),valid_to:now(7200000),effect:'ALLOW',delegable:false});
    const here={business_id:business},sheet=(who='demo_clerk')=>read(who,'opening_sheet',here),good=(s,name)=>s.goods.find(g=>g.item_label===name.normalize('NFC'));
    const fixture=run=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;return run(tx);});
    const COMMANDS=['open_evidence_intent','register_opening_source_evidence','stage_opening_r1'];

    // ======================================================================== what is in it, before anything is registered
    const first=await sheet();
    assert.deepEqual([first.business_id,first.scope_id,first.currency,first.held,first.can,first.accounts],[business,leaf,'BDT','OPENING_METHOD_NOT_REGISTERED',COMMANDS,{stock:'1300',offset:'3100'}]);
    assert.ok(first.business_label&&first.entity_label&&!Number.isNaN(Date.parse(first.as_of))&&first.more_goods===false);
    assert.deepEqual(first.places.map(p=>[p.location_id,p.location_code,p.site_id,p.site_code,p.site_label]).sort(),[one,two].map(s=>[s.place,s.store,s.id,s.code,s.name]).sort());
    // the goods this business keeps in stock now, each with its own unit first
    const kept=await admin`SELECT DISTINCT ON (x.item_id) x.item_id,x.can_stock,x.state,i.item_code,i.name,u.unit_code,u.precision FROM mdm.business_item_profile x JOIN mdm.item i ON i.id=x.item_id
      JOIN mdm.unit u ON u.id=i.base_uom_id WHERE x.business_id=${business} ORDER BY x.item_id,x.revision DESC`,stocked=kept.filter(x=>x.can_stock&&x.state!=='SUSPENDED');
    assert.ok(stocked.length>1);
    assert.deepEqual(first.goods.map(g=>[g.item_id,g.item_code,g.item_label,g.units[0],g.by_lot,g.opened]).sort(),stocked.map(x=>[x.item_id,x.item_code,x.name,{code:x.unit_code,decimals:Number(x.precision)},false,[]]).sort());
    // the Owner reads the same, and is told which of the three he may send
    const his=await sheet('owner');
    assert.deepEqual({...his,as_of:0,can:0},{...first,as_of:0,can:0});
    const rights=new Set((await admin`SELECT g.action_key a FROM iam.authority_grant g JOIN iam.membership m ON m.id=g.membership_id WHERE m.tenant_id=${T} AND m.principal_id=${owner} AND g.revoked_at IS NULL
      AND g.effect='ALLOW' AND (g.valid_to IS NULL OR g.valid_to>now())`).map(r=>r.a));
    assert.deepEqual(his.can,COMMANDS.filter((_,i)=>rights.has(['OpenEvidenceIntent','RegisterOpeningSourceEvidence','StageOpeningR1'][i])));

    // ======================================================================== who may read it
    for(const who of ['demo_approver','registrar','stranger'])await refused(call(who,'opening_sheet',here),403);
    await refused(call('demo_clerk','opening_sheet',here,leaf),403);
    await refused(call('demo_clerk','opening_sheet',{business_id:uuid()}),403);
    await refused(call('demo_clerk','opening_sheet',{}),400);
    await done('owner','add_member',{principal_id:P.visitor});
    const other=await admin.begin(async tx=>{   // FIXTURE: a second business, of another legal entity
      const e=uuid(),b=uuid();
      await tx`SET LOCAL session_replication_role=replica`;
      await tx`INSERT INTO org.legal_entity SELECT (jsonb_populate_record(x,jsonb_build_object('id',${e}::text,'legal_name','Synthetic other company','setup_key','synthetic-other'))).* FROM org.legal_entity x WHERE x.id=${entity}`;
      await tx`INSERT INTO org.business SELECT (jsonb_populate_record(x,jsonb_build_object('id',${b}::text,'name','Synthetic other business','setup_key','synthetic-other'))).* FROM org.business x WHERE x.id=${business}`;
      const [be]=await tx`SELECT string_agg(quote_ident(column_name),',') c FROM information_schema.columns WHERE table_schema='org' AND table_name='business_entity' AND is_generated='NEVER'`;
      await tx.unsafe(`INSERT INTO org.business_entity (${be.c}) SELECT ${be.c} FROM jsonb_populate_record(NULL::org.business_entity,(SELECT to_jsonb(x)-'association_period'||$1::text::jsonb FROM org.business_entity x WHERE x.business_id=$2))`,
        [JSON.stringify({id:uuid(),business_id:b,entity_id:e}),business]);
      await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${uuid()},${T},'ENTITY',${e},${now(-86400000)})`;
      return {e,b};});
    await give('visitor','RegisterOpeningSourceEvidence',leaf);          // one of the three, but not the one that stages
    await refused(call('visitor','opening_sheet',here),403);
    await give('visitor','StageOpeningR1',leaf);
    assert.deepEqual((await sheet('visitor')).can,['register_opening_source_evidence','stage_opening_r1']);
    await refused(call('visitor','opening_sheet',{business_id:other.b}),403);
    // the other company has no accounts for it and no shop: the read says so and gives no code
    const bare=await read('owner','opening_sheet',{business_id:other.b});
    assert.deepEqual([bare.places,bare.accounts,bare.goods],[[],null,[]]);

    // ======================================================================== with the rule registered the way is free
    for(const a of ['RegisterRuleDefinitionEvidence','RecordEvidence','RegisterRuleDefinition'])await give('demo_clerk',a);
    await registerMethod(H,{T,R,who:'demo_clerk',registrar:'registrar',checker:'checker',done,send,read,review});
    assert.equal((await sheet()).held,null);
    assert.equal((await read('owner','opening_sheet',{business_id:other.b})).held,'ACCOUNT_ROLE_UNASSIGNED');
    // an account that is closed, or goods not kept in stock any more, or a shop not open: not offered. FIXTURES: by hand, and put back
    const closed=async(change,back,look)=>{await fixture(change);const s=await sheet();await fixture(back);look(s);};
    await closed(tx=>tx`UPDATE fin.account SET state='CLOSED' WHERE entity_id=${entity} AND account_code='3100'`,tx=>tx`UPDATE fin.account SET state='ACTIVE' WHERE entity_id=${entity} AND account_code='3100'`,
      s=>assert.deepEqual([s.held,s.accounts],['ACCOUNT_ROLE_UNASSIGNED',null])).catch(e=>{throw new Error('account: '+e.message);});
    const eggs=(await admin`SELECT stock_cost_per_site a,can_stock b,state c FROM mdm.business_item_profile WHERE business_id=${business} AND item_id=${egg.id}`)[0];
    const egg_=(a,b,c)=>tx=>tx`UPDATE mdm.business_item_profile SET stock_cost_per_site=${a},can_stock=${b},state=${c},accounting_class=${b?'INVENTORY':'EXPENSE'} WHERE business_id=${business} AND item_id=${egg.id}`;
    for(const [a,b,c] of [[false,false,eggs.c],[eggs.a,eggs.b,'SUSPENDED']])await closed(egg_(a,b,c),egg_(eggs.a,eggs.b,eggs.c),s=>assert.equal(good(s,'ডেমো ডিম'),undefined));
    await closed(tx=>tx`UPDATE mdm.business_item_profile SET tracking_mode='LOT' WHERE business_id=${business} AND item_id=${egg.id}`,tx=>tx`UPDATE mdm.business_item_profile SET tracking_mode='BULK' WHERE business_id=${business} AND item_id=${egg.id}`,
      s=>assert.deepEqual([good(s,'ডেমো ডিম').by_lot,good(s,'ডেমো ময়দা').by_lot],[true,false]));
    // a safe is no place for goods (206), so nobody is asked to open stock in it
    await closed(tx=>tx`UPDATE org.location SET kind='SAFE' WHERE id=${two.place}`,tx=>tx`UPDATE org.location SET kind=${two.kind} WHERE id=${two.place}`,s=>assert.deepEqual(s.places.map(p=>p.location_id),[one.place]));
    const pause=uuid();
    await closed(tx=>tx`INSERT INTO org.site_lifecycle (id,tenant_id,site_id,seq,kind,effective_at,reason,disposition_plan_id,actor_id,authority_decision_id,observed_at,idempotency_key,payload_hash)
        VALUES (${pause},${T},${two.id},1,'PAUSE',now(),'synthetic pause',${uuid()},${owner},${uuid()},now(),${key('pause')},${'0'.repeat(64)})`,
      tx=>tx`DELETE FROM org.site_lifecycle WHERE id=${pause}`,s=>assert.deepEqual(s.places.map(p=>p.site_id),[one.id]));

    // units: its own first, then those with a conversion to it in force: one for all goods and one of its own, not another good's, not one that starts later. FIXTURE: by hand
    const unit=await fixture(async tx=>{const made={};for(const code of ['a.dozen','a.later','a.other','a.tray']){made[code]=uuid();
      await tx`INSERT INTO mdm.unit SELECT (jsonb_populate_record(x,jsonb_build_object('id',${made[code]}::text,'unit_code',${code}::text,'precision',2))).* FROM mdm.unit x WHERE x.id=${egg.uom}`;}
      for(const [code,item,from] of [['a.dozen',null,-1000],['a.tray',egg.id,-1000],['a.other',flour.id,-1000],['a.later',egg.id,86400000]])
        await tx`INSERT INTO mdm.conversion (id,tenant_id,version,created_at,updated_at,from_uom_id,to_uom_id,item_id,numerator,denominator,rounding,effective_from) VALUES (${uuid()},${T},1,now(),now(),${made[code]},${egg.uom},${item},12,1,'EXACT',${now(from)})`;
      return made;});
    assert.deepEqual(good(await sheet(),'ডেমো ডিম').units.map(u=>[u.code,u.decimals]),[[egg.unit,first.goods.find(g=>g.item_id===egg.id).units[0].decimals],['a.dozen',2],['a.tray',2]]);
    await fixture(async tx=>{for(const id of Object.values(unit)){await tx`DELETE FROM mdm.conversion WHERE from_uom_id=${id}`;await tx`DELETE FROM mdm.unit WHERE id=${id}`;}});

    // ======================================================================== the clerk writes it down from what the read gave, and it is posted
    const COLS=[['site','KEY','stock.site_code'],['loc','KEY','stock.location_code'],['item','KEY','stock.item_code'],['uom','KEY','stock.uom_code'],['qty','DECIMAL','stock.qty'],
      ['value','DECIMAL','stock.value'],['inv','KEY','stock.inventory_account_code'],['off','KEY','stock.offset_account_code']],second=t=>t.replace(/\.\d+Z$/,'Z');
    const stage=async rows=>{
      const body=JSON.stringify({schema:'c21.opening-source.synthetic.r1',label:'SYNTHETIC opening stock (NOT OPERATIONAL)',header:COLS.map(([column,kind])=>({column,kind})),rows}),hash=createHash('sha256').update(body).digest('hex');
      const {intent_id}=await done('demo_clerk','open_evidence_intent',{intent_kind:'OPENING_IMPORT',intent_key:key('sheet'),target_key:'opening_batch',version_key:'c21-r1',target_digest:hash,expires_at:second(until())},leaf);
      const {artifact_id}=await done('demo_clerk','register_opening_source_evidence',{intent_id,quarantine_id:uuid(),expected_content_hash:hash,captured_at:second(now(-1000)),source_description:'কাল্পনিক শুরুর মজুত',content_base64:Buffer.from(body).toString('base64')},leaf);
      return (await done('demo_clerk','stage_opening_r1',{artifact_id,source_hash:hash,as_of:now(-200),template_version_id:uuid(),source_timezone:'Asia/Dhaka',blank_policy:'REJECT_REQUIRED_BLANK',
        mappings:COLS.map(([source_column,,target_key])=>({source_column,target_key,required:true}))},leaf)).batch_id;};
    // chosen by name: a shop and goods; written: a quantity and a value. Every code is the read's
    const line=(s,shop,name,qty,value)=>{const p=s.places.find(x=>x.site_label===shop),g=good(s,name);return [p.site_code,p.location_code,g.item_code,g.units[0].code,qty,value,s.accounts.stock,s.accounts.offset];};
    await wait(300);const s=await sheet(),batch_id=await stage([line(s,one.name,'ডেমো ময়দা','100','6000')]);
    const asked=await done('owner','request_opening_approval',{batch_id,valid_until:until()});await review(asked.approval_request_id);
    assert.deepEqual(good(await sheet(),'ডেমো ময়দা').opened,[],'nothing came yet');
    await done('owner','approve_opening',{batch_id,review_receipt_id:(await read('owner','opening_plan',{batch_id})).approval.review_id});
    // where goods came, a first stock is not taken again: at that shop where each shop has its own cost, everywhere where the business has one
    const both=[one,two].sort((a,b)=>a.name<b.name?-1:1).map(x=>x.id),apart=async()=>(await admin`SELECT stock_cost_per_site a FROM mdm.business_item_profile WHERE business_id=${business} AND item_id=${flour.id} ORDER BY revision DESC LIMIT 1`)[0].a;
    const was=await apart(),opened=async()=>good(await sheet(),'ডেমো ময়দা').opened,set=v=>fixture(tx=>tx`UPDATE mdm.business_item_profile SET stock_cost_per_site=${v} WHERE business_id=${business} AND item_id=${flour.id}`);
    await set(true);assert.deepEqual(await opened(),[one.id]);
    await set(false);assert.deepEqual([...await opened()].sort(),[...both].sort());
    // and the engine agrees with what the read says, both ways
    const again=async site=>{const t=await sheet(),b=await stage([line(t,site.name,'ডেমো ময়দা','1','60')]);const r=await send('owner','request_opening_approval',{batch_id:b,valid_until:until()});
      if(r.status!==200)return r.body.reason;await review(r.body.receipt.approval_request_id);
      const e=await send('owner','approve_opening',{batch_id:b,review_receipt_id:(await read('owner','opening_plan',{batch_id:b})).approval.review_id});return e.status===200?'POSTED':e.body.reason;};
    assert.equal(await again(two),'opening_stock_not_first');
    await set(true);assert.equal(await again(one),'opening_stock_not_first');assert.equal(await again(two),'POSTED');
    assert.deepEqual([...await opened()].sort(),[...both].sort());
    // goods of another company's books are not this one's, and goods that went back entirely are as if they never came. FIXTURES: by hand
    await fixture(tx=>tx`UPDATE inv.stock_account SET title_entity_id=${other.e} WHERE item_id=${flour.id}`);assert.deepEqual(await opened(),[]);
    await fixture(tx=>tx`UPDATE inv.stock_account SET title_entity_id=${entity} WHERE item_id=${flour.id}`);
    const copy=(tx,table,change,where)=>tx.unsafe(`SELECT string_agg(quote_ident(column_name),',') AS c FROM information_schema.columns WHERE table_schema||'.'||table_name=$1 AND is_generated='NEVER'`,[table])
      .then(([{c}])=>tx.unsafe(`INSERT INTO ${table} (${c}) SELECT ${c.split(',').map(x=>'z.'+x).join(',')} FROM ${table} x CROSS JOIN LATERAL jsonb_populate_record(NULL::${table},to_jsonb(x)||${change}) z WHERE ${where}`));
    const [{went}]=await admin`SELECT m.id went FROM inv.movement m JOIN inv.stock_account k ON k.id=m.to_account_id WHERE k.item_id=${flour.id} AND k.location_id=${two.place}`;
    await fixture(async tx=>{     // a movement is seen only with its journal (116)
      await copy(tx,'fin.journal',`jsonb_build_object('id',gen_random_uuid(),'original_journal_id',x.id,'effect_slot',x.effect_slot||':reversal')`,`(x.occurrence_id,x.effect_slot)=(SELECT m.occurrence_id,'inv.movement:'||m.movement_slot FROM inv.movement m WHERE m.id='${went}')`);
      await copy(tx,'inv.movement',`jsonb_build_object('id',gen_random_uuid(),'original_movement_id',x.id,'movement_slot',x.movement_slot||':reversal','from_account_id',x.to_account_id,'to_account_id',NULL)`,`x.id='${went}'`);});
    assert.deepEqual(await opened(),[one.id]);
    await set(was);
    assert.deepEqual(good(await sheet(),'ডেমো ডিম').opened,[]);
    process.stdout.write(JSON.stringify({ok:true}));
  } finally {await D.end();await w.end();await admin.end();}
}
