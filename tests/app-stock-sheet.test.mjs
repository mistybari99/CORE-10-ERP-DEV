// E5 and E6 (#173, #174; Center K-152, ruled 2026-12-25): goods used at a site, waste, a count and its differences on the screens S10, S11, B24 and B27
// (Center D-05). Throwaway synthetic database only; the restricted application login. Everything a person does goes through the production
// route. Checked here:
//   * the sheet: opened, registered and used once, by a command of its own kind; each step sent again replays;
//   * the places and stock accounts of exactly one site, with the units a quantity may be given in; at a site never what the books hold;
//   * goods used: one movement a line; never more than is there; the purpose is the site itself;
//   * waste: two reviews of exactly these goods, with a ceiling; an approval that is too low, of other goods or missing posts nothing;
//   * a count is blind: who counts sees which lines differ, never by how much; the root sees the books, the difference and its worth;
//   * a difference is booked once, after two reviews, never by the person who counted, and not when goods moved since;
//   * the movements name an issue, a waste and a count difference; an issue is taken back with its own sheet; the ledger balances;
//   * what was asked for and not finished is on the page again, with its whole document, and is gone once its sheet or line is used;
//   * every read: the Owner, the exact grant, and nobody else; another tenant; HELD without the live synthetic marker; refusals write nothing.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import test from 'node:test';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {moneyFixtures, ROUTE_MEMBERS} from '../ui/tests/lib-ui-money.mjs';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';
import {validIssueLines,validCountLines} from '../src/ops-stock.ts';
import {isUuid} from '../src/contract.ts';

const GROUPS=[['stock_places','b04_transfer',['open_stock_sheet','register_stock_sheet','b04_issue_stock','b04_record_count']],
  ['stock_places','b04_stock',['request_waste_approval','b04_record_disposition']],['stock_counts','b04_transfer',['request_count_approval','b04_approve_count_adjustment']]];
if (process.argv.length===2) {
  test('Each command is listed only when the read that feeds it is deployed too',async()=>{
    const place={tenant_id:'10000000-0000-4000-8000-000000000001',scope_id:'10000000-0000-4000-8000-000000000002'};
    for(const visibility of ['BUILT','RELEASED_ONLY'])for(const [read,screen,ops] of GROUPS)for(const live of [false,true]){
      const probe=async()=>new Set(['status',...ops,...(live?[read]:[])]);
      const {body}=await createWorkspaceConsoleRoute({visibility,built:probe,released:probe})({method:'POST',path:'/api/v1/workspace/catalog',authorization:'synthetic',body:place});
      for(const op of ops)assert.equal(body.ops[op]!==undefined,live,visibility+op);
      assert.deepEqual(body.screens[screen]?.ops??[],live?ops:[]);
    }
  });
  test('The lines of an issue and of a count are whole, exact and nothing else',()=>{
    const id=randomUUID(),line={line_key:'1',item_id:id,uom_id:id,qty:'1.5'},seen={account_id:id,observed_qty:'0',uom_id:id};
    assert.ok(validIssueLines([line,{...line,line_key:'2'}],isUuid)&&validCountLines([seen,{...seen,account_id:randomUUID(),observed_qty:'2.25'}],isUuid));
    for(const bad of [[],null,{},[null],[[]],Array(1001).fill(line),[line,line],[{...line,lot_id:id}],[{...line,qty:1}],[{...line,qty:'0'}],[{...line,qty:'0.00'}],[{...line,qty:'01'}],[{...line,qty:'-1'}],
      [{...line,qty:'1.1234567890123'}],[{...line,item_id:'x'}],[{...line,uom_id:'x'}],[{...line,line_key:'a b'}]])assert.equal(validIssueLines(bad,isUuid),false,JSON.stringify(bad)?.slice(0,90));
    for(const bad of [[],'x',[seen,seen],[seen,{...seen,account_id:id.toUpperCase()}],[{...seen,observed_qty:0}],[{...seen,observed_qty:''}],[{...seen,observed_qty:'-1'}],[{...seen,serial_ids:[]}],[{...seen,account_id:null}],[{...seen,uom_id:'x'}]])
      assert.equal(validCountLines(bad,isUuid),false,JSON.stringify(bad));
  });
  test('Goods are used, thrown away and counted, through the route',()=>{
    const result=JSON.parse(execFileSync('python3',['-c',String.raw`
import sys, subprocess, tempfile
from pathlib import Path
sys.path.insert(0,'ui/tests')
import run_pg
with tempfile.TemporaryDirectory(prefix='core10-sheet-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_sheet')
        psql(run_pg.migration_sql(Path('migrations')),db='app_sheet')
        subprocess.run(['node','tests/app-stock-sheet.test.mjs',str(sock),'app_sheet'],check=True)
    finally:
        subprocess.run([*run_pg.docker,'stop',cid],check=True,stdout=subprocess.DEVNULL,env=run_pg.env)
`],{encoding:'utf8'}));
    assert.equal(result.sheet,'pass');
  });
} else {
  await exercise(...process.argv.slice(2));
}

async function exercise(socketDir,database) {
  const members=['maker','owner','keeper','counter','counter2','head','nobody',...ROUTE_MEMBERS];
  const H=await uiHarness('sw',[...members,'outsider'],{socketDir,database});
  const {admin,w,bearer,verify,key,P,S}=H;
  try {
    const {A,B}=await H.setup({A:members,B:['outsider']});
    await H.normalMode();
    const fixture=await moneyFixtures(H,A);
    await fixture.routeMoney(['IssueStock','RecordDisposition','ApproveCountAdjustment']);
    await H.as('owner',tx=>tx`SELECT api.register_action(${S('owner')},${A.T}::uuid,${A.R}::uuid,'ReverseStockMovement'::text,'NONMONETARY'::text)`);
    const entity=await fixture.entity(),entity2=await fixture.entity('Synthetic Second Ltd');
    const now=(ms=0)=>new Date(Date.now()+ms).toISOString(),until=()=>now(3600000);
    const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify));
    const call=async(who,op,input,scope=A.R,extra={})=>route({method:'POST',path:'/api/v1/workspace/'+op,
      authorization:await bearer(who),body:{tenant_id:A.T,scope_id:scope,input,...extra}});
    const send=(who,op,input,scope,k=key(op))=>call(who,op,input,scope,{idempotency_key:k});
    const done=async(who,op,input,scope,k)=>{const r=await send(who,op,input,scope,k);assert.equal(r.status,200,op+' '+JSON.stringify(r.body));return r.body.receipt;};
    const refused=async(r,status,reason)=>{const x=await r;assert.deepEqual([x.status,x.body.reason],[status,reason],JSON.stringify(x.body));};
    const read=async(who,op,input,scope)=>{const r=await call(who,op,input,scope);assert.equal(r.status,200,op+' '+JSON.stringify(r.body));return r.body;};
    const closed=async(whos,op,input,scope)=>{for(const who of whos)assert.equal((await call(who,op,input,scope)).status,403,who+' '+op);};
    const quiet=async fn=>{const c=await H.census();await fn();const d=H.delta(c,await H.census());
      for(const t of ['inv.stock_issue','inv.disposition','inv.count_session','inv.count_adjustment','inv.movement','fin.journal','fin.cost_layer','ops.command_receipt','pol.effect_enforcement','pol.action_request'])
        assert.equal(d[t],undefined,t);};

    // ---- fixtures: one entity with a business of two sites, a second business and a second entity; items, supplier, accounts, open period, method
    const grantAt=(who,action,scope)=>admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
      VALUES (${randomUUID()},${A.T},1,${A.vf},${A.vf},${A.m[who]},${action},${scope},NULL,NULL,${A.vf},NULL,NULL,'ALLOW')`;
    const leaf=randomUUID(),leaf2=randomUUID(),profile=randomUUID();
    await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${profile},1,now(),now(),'synthetic-receipt',
      ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
        parameters:{profile_key:'synthetic-receipt',required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:randomUUID()}})},'READY')`;
    for(const [scope,e] of [[leaf,entity],[leaf2,entity2]])
      await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${scope},${A.T},'ENTITY',${e},now()-interval '1 day')`;
    const newBusiness=async(name,e)=>{const id=randomUUID(),scope=randomUUID();
      await admin.begin(async tx=>{
        await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key) VALUES (${id},${A.T},1,now(),now(),${name},${profile},'ACTIVE',${'setup-'+id.slice(0,8)})`;
        await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to) VALUES (${randomUUID()},${A.T},1,now(),now(),${id},${e},'2025-01-01T00:00:00Z',NULL)`;
        await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from,valid_to) VALUES (${scope},${A.T},'BUSINESS',${e},${id},'2025-01-01T00:00:00Z',NULL)`;});
      return {id,scope};};
    const bakery=await newBusiness('Synthetic bakery',entity),cafe=await newBusiness('Synthetic cafe',entity),far=await newBusiness('Synthetic far',entity2);
    for(const action of ['CreateSite','ConfigureLocation','RegisterItem','RegisterParty'])await A.grant('owner',action);
    const newSite=async(b,code)=>{const {site_id:id}=await done('owner','create_site',{business_id:b.id,site_name:'Synthetic '+code,site_kind:'SHOP',site_code:code,effective_from:now()});
      await done('owner','configure_location',{site_id:id,location_code:'STORE-'+code,location_kind:'STORE',effective_from:now()});
      const [{scope}]=await admin`SELECT id scope FROM iam.scope_registry WHERE tenant_id=${A.T} AND scope_kind='SITE' AND site_id=${id}`,[{place}]=await admin`SELECT id place FROM org.location WHERE tenant_id=${A.T} AND site_id=${id}`;
      return {id,scope,place};};
    const one=await newSite(bakery,'ONE'),two=await newSite(bakery,'TWO'),afar=await newSite(far,'FAR'),shop3=await newSite(cafe,'CAF');
    const [{id:kg}]=await admin`SELECT api._publish_synthetic_unit(${A.T}::uuid,'kg','MASS',3) AS id`;
    const items={};
    for(const name of ['Synthetic flour','Synthetic salt','Synthetic sugar'])items[name]=(await done('owner','register_item',{item_name:name,item_kind:'GOODS',base_uom_id:kg})).item_id;
    const [{n}]=await admin`SELECT handler_migration n FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile'`;
    await admin`SELECT iam._promote_grantable_action('SetBusinessItemProfile','set_business_item_profile',${n},'134') FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile' AND state='HELD'`;
    for(const b of [bakery,far,cafe]){await grantAt('owner','SetBusinessItemProfile',b.scope);
      for(const id of Object.values(items))
        await H.as('owner',tx=>tx`SELECT * FROM api.set_business_item_profile(${S('owner')},${A.T}::uuid,${tx.json({business_id:b.id,item_id:id,expected_revision:0,
          effective_from:now(300),roles:['RAW_MATERIAL'],can_buy:true,can_sell:false,can_stock:true,can_manufacture:false,can_rent:false,can_maintain:false,
          accounting_class:'INVENTORY',tracking_mode:'BULK',stock_cost_per_site:id!==items['Synthetic salt'],expiry_required:false,valuation_method:'MOVING_AVERAGE',negative_stock_allowed:false,stock_uom_id:kg,purchase_uom_id:kg,sales_uom_id:kg})},${key('p')})`);}
    await fixture.period(entity,'2020-01-01','2035-12-31');
    const [{id:bag}]=await admin`SELECT api._publish_synthetic_unit(${A.T}::uuid,'bag','COUNT',0) AS id`,[{id:sack}]=await admin`SELECT api._publish_synthetic_unit(${A.T}::uuid,'sack','COUNT',0) AS id`;
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
      for(const [unit,n,item] of [[bag,25,null],[sack,50,items['Synthetic salt']]])
        await tx`INSERT INTO mdm.conversion (id,tenant_id,version,created_at,updated_at,from_uom_id,to_uom_id,numerator,denominator,rounding,effective_from,item_id)
          VALUES (${randomUUID()},${A.T},1,now(),now(),${unit},${kg},${n},1,'HALF_EVEN','2025-01-01T00:00:00Z',${item})`;});
    const account={};
    for(const [code,kind] of [['1300','ASSET'],['2100','LIABILITY'],['5100','EXPENSE'],['5200','EXPENSE'],['5300','EXPENSE']])
      account[code]=(await admin`SELECT api._publish_synthetic_account(${A.T}::uuid,${entity}::uuid,${code},${kind},NULL::text) AS id`)[0].id;
    const method=randomUUID();
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
      await tx`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
        VALUES (${method},${A.T},'method_version_ref','ApproveOpening/1',${A.R},'c10.stock-valuation-method.r1',${randomUUID()},${'d'.repeat(64)},${randomUUID()},'2025-01-01T00:00:00Z',NULL)`;});
    await A.grant('owner','SetAccountRole');await grantAt('owner','SetAccountRole',leaf);
    for(const [role_key,code] of [['INVENTORY','1300'],['COST_OF_GOODS','5100'],['STOCK_WASTE','5200'],['STOCK_COUNT_DIFFERENCE','5300']])
      await done('owner','set_account_role',{entity_id:entity,role_key,account_id:account[code],expected_revision:0,effective_from:now(-2000)},leaf);
    for(const action of ['OpenEvidenceIntent','RegisterStockSheetEvidence'])for(const [who,s] of [['keeper',one],['counter',one],['counter2',two],['head',one]])await grantAt(who,action,s.scope);
    await grantAt('keeper','IssueStock',one.scope);await grantAt('counter','RecordCount',one.scope);await grantAt('counter2','RecordCount',two.scope);await grantAt('head','RecordCount',one.scope);
    for(const action of ['RecordDisposition','ApproveCountAdjustment','ReverseStockMovement'])await A.grant('head',action);
    await A.grant('counter','ApproveCountAdjustment');                                                       // to show that who counted cannot book it
    await grantAt('nobody','RegisterItem',one.scope);
    for(const action of ['RecordDisposition','ApproveCountAdjustment'])await B.grant('outsider',action);
    await new Promise(resolve=>setTimeout(resolve,1200));     // the item profiles are in force
    // goods come in through the engine itself (116, 118); how goods are received is tested in app-goods-receipt
    const policy=(await admin`SELECT x.policy_version_id p FROM pol.effective_approval_settings(${A.T}::uuid,${A.R}::uuid,'IssueStock',clock_timestamp()) x`)[0].p;
    const bring=async(site,item,qty,value,b=bakery)=>{const occ=randomUUID();
      await admin`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
        VALUES (${occ},${A.T},1,now(),now(),'inv.synthetic',${occ},${'0'.repeat(64)},${P.owner},now(),now(),'RECORDED')`;
      await admin`SELECT api._post_stock_movement(${A.T}::uuid,${occ}::uuid,'inv.synthetic:1',${policy}::uuid,clock_timestamp(),${admin.json({direction:'RECEIPT',entity_id:entity,business_id:b.id,
        location_id:site.place,item_id:items[item],qty,uom_id:kg,inventory_account_id:account['1300'],offset_account_id:account['2100'],method_version_ref:method,value})}::jsonb,NULL::uuid)`;};
    await bring(one,'Synthetic flour','100','5000');await bring(one,'Synthetic sugar','10','900');await bring(one,'Synthetic salt','4','80');await bring(two,'Synthetic flour','30','1800');
    await bring(shop3,'Synthetic salt','7','700',cafe);

    const reviewBy=async(who,request_id)=>{const r=(await read(who,'reviews',{},A.R)).rows.find(x=>x.id===request_id||x.request_id===request_id);assert.ok(r,who+' sees the request');
      return send(who,'review_approve',{request_id,expected_request_version:Number(r.request_version),review_stage_key:r.stage_key,request_payload_hash:r.request_payload_hash,
        route_version_id:r.route_version_id,stage_assignment_id:r.stage_assignment_id,reason:'Synthetic: checked and agreed'},A.R);};
    const approve=async id=>{for(const who of ['rev1','rev2'])assert.equal((await reviewBy(who,id)).status,200,who);};
    const here={business_id:bakery.id,site_id:one.id};
    const stock=async()=>Object.fromEntries((await read('maker','stock_on_hand',here)).rows.map(r=>[r.item_label.slice(10),r.quantity]));
    const nothing=rows=>{for(const word of ['quantity','average_cost','books','difference','value_now','discrepancy_id'])assert.equal(JSON.stringify(rows).includes('"'+word+'"'),false,word);};

    // ======================================================================== the sheet, the places
    const sheet=async(who,sheet_kind,sheet_no,s=one)=>{const {intent_id}=await done(who,'open_stock_sheet',{sheet_kind,sheet_no,expires_at:until()},s.scope);
      return (await done(who,'register_stock_sheet',{intent_id,sheet_kind,sheet_no,captured_at:now(-1000)},s.scope)).artifact_id;};
    const ik=key('open'),intent={sheet_kind:'ISSUE',sheet_no:'IS-1',expires_at:until()},opened=await done('keeper','open_stock_sheet',intent,one.scope,ik);
    assert.equal((await send('keeper','open_stock_sheet',intent,one.scope,ik)).body.status,'REPLAYED');
    const rk=key('reg'),paper={intent_id:opened.intent_id,sheet_kind:'ISSUE',sheet_no:'IS-1',captured_at:now(-1000)};
    await quiet(async()=>{
      await refused(send('keeper','register_stock_sheet',{...paper,sheet_no:'IS-2'},one.scope),422,'evidence_intent_digest_mismatch');
      await refused(send('keeper','register_stock_sheet',{...paper,sheet_kind:'WASTE'},one.scope),422,'evidence_intent_digest_mismatch');
      assert.equal((await send('keeper','open_stock_sheet',{...intent,sheet_kind:'TRANSFER_BACK'},one.scope)).status,400);
      assert.equal((await send('keeper','open_stock_sheet',intent,two.scope)).status,403);
    });
    const issueSheet=(await done('keeper','register_stock_sheet',paper,one.scope,rk)).artifact_id;
    assert.equal((await send('keeper','register_stock_sheet',paper,one.scope,rk)).body.status,'REPLAYED');
    const farSheet=await sheet('counter2','COUNT','CT-9',two);
    const at1=await read('keeper','stock_places',{},one.scope);
    assert.deepEqual([at1.sheets.map(x=>[x.sheet_id,x.sheet_no,x.sheet_kind,x.site_label]),at1.places.map(x=>[x.location_id,x.location_code,x.location_kind,x.site_id]),at1.rows,at1.next_after],
      [[[issueSheet,'IS-1','ISSUE','Synthetic ONE']],[[one.place,'STORE-ONE','STORE',one.id]],[],null]);
    const all=await read('head','stock_places',{});
    assert.deepEqual([all.sheets.map(x=>x.sheet_id),all.places.map(x=>x.location_code)],[[farSheet,issueSheet],['STORE-CAF','STORE-FAR','STORE-ONE','STORE-TWO']]);
    assert.deepEqual((await read('maker','stock_places',{},bakery.scope)).places.map(x=>x.location_code),['STORE-ONE','STORE-TWO']);
    assert.deepEqual((await read('maker','stock_places',{},far.scope)).sheets,[]);
    const shelf=await read('counter','stock_places',{location_id:one.place},one.scope);
    assert.deepEqual(shelf.rows.map(x=>[x.item_label,x.base_unit,x.units.map(u=>u.unit)]),
      [['Synthetic flour','kg',['kg','bag']],['Synthetic salt','kg',['kg','bag','sack']],['Synthetic sugar','kg',['kg','bag']]]);
    nothing(shelf);nothing(await read('maker','stock_places',{location_id:one.place},one.scope));nothing(await read('maker','stock_places',{location_id:one.place},bakery.scope));
    assert.deepEqual((await read('head','stock_places',{location_id:one.place})).rows.map(x=>[x.quantity,x.average_cost]),[['100','50'],['4','20'],['10','90']]);
    await quiet(async()=>{
      await refused(call('keeper','stock_places',{location_id:two.place},one.scope),422,'stock_location_unknown');
      await refused(call('maker','stock_places',{location_id:two.place},far.scope),422,'stock_location_unknown');
      await refused(call('keeper','stock_places',{location_id:one.place,after_account_id:randomUUID()},one.scope),422,'stock_account_unknown');
      assert.equal((await call('keeper','stock_places',{after_account_id:shelf.rows[0].account_id},one.scope)).status,422);
      await closed(['nobody','counter2','outsider','rev1'],'stock_places',{},one.scope);
      await closed(['keeper','counter','nobody','outsider','rev1'],'stock_places',{},A.R);
      await closed(['keeper','maker'],'stock_places',{},leaf);
      await grantAt('nobody','IssueStock',bakery.scope);await closed(['nobody'],'stock_places',{},bakery.scope);     // the work is at a site
    });

    // ======================================================================== goods used at the site (S10)
    const flour=items['Synthetic flour'],sugar=items['Synthetic sugar'],salt=items['Synthetic salt'];
    const use={location_id:one.place,purpose_ref:one.id,sheet_id:issueSheet,actual_at:now(-500),lines:[{line_key:'a',item_id:flour,uom_id:bag,qty:'1'},{line_key:'b',item_id:sugar,uom_id:kg,qty:'2.5'}]};
    await new Promise(resolve=>setTimeout(resolve,600));use.actual_at=now(-100);
    await quiet(async()=>{
      for(const bad of [{lines:[]},{lot_id:randomUUID()},{purpose_ref:undefined},{evidence_id:issueSheet}]){const q={...use,...bad};if(!q.purpose_ref)delete q.purpose_ref;
        assert.equal((await send('keeper','b04_issue_stock',q,one.scope)).status,400,JSON.stringify(bad));}
      await refused(send('keeper','b04_issue_stock',{...use,lines:[{line_key:'a',item_id:flour,uom_id:bag,qty:'5'}]},one.scope),422,'stock_negative_not_allowed');
      await refused(send('keeper','b04_issue_stock',{...use,purpose_ref:two.id},one.scope),409,'ISSUE_PURPOSE_HELD');
      for(const who of ['counter','head'])assert.equal((await send(who,'b04_issue_stock',use,one.scope)).status,403,who);
    });
    const uk=key('use');await done('keeper','b04_issue_stock',use,one.scope,uk);
    assert.equal((await send('keeper','b04_issue_stock',use,one.scope,uk)).body.status,'REPLAYED');
    await quiet(async()=>refused(send('keeper','b04_issue_stock',use,one.scope),409,'stock_sheet_already_used'));
    assert.deepEqual(await stock(),{flour:'75',salt:'4',sugar:'7.5'});
    assert.deepEqual((await read('keeper','stock_places',{},one.scope)).sheets,[],'a used sheet is gone from the list');

    // ======================================================================== waste (B27)
    const wasteSheet=await sheet('head','WASTE','WS-1');
    const waste={item_id:sugar,uom_id:kg,location_id:one.place,qty:'1.5',disposition_kind:'DAMAGED',reason:'Synthetic: wet bag',sheet_id:wasteSheet},limited=(q,approved_limit)=>({...q,approved_limit,valid_until:until()});
    await quiet(async()=>{
      await refused(send('head','b04_record_disposition',waste),409,'DISPOSITION_APPROVAL_HELD');
      for(const bad of [{disposition_kind:'STOLEN'},{qty:2},{sheet_id:null},{approved_limit:'x'}])assert.equal((await send('head','request_waste_approval',{...limited(waste,'200'),...bad})).status,400,JSON.stringify(bad));
      for(const limit of ['0','0.00'])assert.equal((await send('head','request_waste_approval',limited(waste,limit))).status,422,limit);
      assert.equal((await send('keeper','request_waste_approval',limited(waste,'200'))).status,403);
    });
    // the first ceiling is lower than the goods are worth (1.5 x 90): the reviewers agreed to less, so nothing is posted
    const low=await done('head','request_waste_approval',limited(waste,'100'));
    assert.deepEqual([low.amount,low.currency,low.action_key,low.state],['100','XTS','RecordDisposition','SUBMITTED']);
    // what was asked for is on the page again after it was closed, with the whole document; nobody at a site sees a ceiling
    const named=(subject,id)=>subject.names.find(n=>n.id===id)??{};
    const asks=async(who='head')=>(await read(who,'stock_places',{})).requests;
    assert.deepEqual((await asks()).map(x=>[x.request_id,x.state,x.mine,x.can_finish,x.approved_limit,x.currency,x.sheet_no,x.site_label,x.location_code,x.item_label,x.unit,x.waste]),
      [[low.approval_request_id,'SUBMITTED',true,false,'100','XTS','WS-1','Synthetic ONE','STORE-ONE','Synthetic sugar','kg',waste]]);
    assert.deepEqual((await read('head','stock_places',{},one.scope)).requests,[],'not even to the person who asked, at a site');
    assert.deepEqual([(await read('keeper','stock_places',{},one.scope)).requests,(await read('maker','stock_places',{},one.scope)).requests],[[],[]]);
    const thrown=await read('rev1','review_subject',{request_id:low.approval_request_id});
    assert.deepEqual([thrown.action_key,thrown.document.qty,thrown.document.reason,thrown.document.disposition_kind,named(thrown,sugar).label,named(thrown,one.place).label.includes('STORE-ONE')],['RecordDisposition','1.5',waste.reason,'DAMAGED','Synthetic sugar',true]);
    await approve(low.approval_request_id);
    await quiet(async()=>refused(send('head','b04_record_disposition',waste),409,'DISPOSITION_ABOVE_APPROVAL_HELD'));
    await approve((await done('head','request_waste_approval',limited(waste,'140.5'))).approval_request_id);
    const [ready]=await asks();assert.deepEqual([ready.approved_limit,ready.can_finish,(await asks()).length],['140.5',true,2]);assert.deepEqual(ready.waste,waste);
    // the Owner reads the page and may vote here, and still cannot record the waste: he does not hold the action
    await A.grant('maker','ReviewAction');assert.deepEqual((await asks('maker')).map(x=>[x.state,x.mine,x.can_finish]),[['APPROVED',false,false],['APPROVED',false,false]]);
    await quiet(async()=>{for(const other of [{qty:'1.4'},{reason:'Synthetic: another reason'},{disposition_kind:'SPOILED'},{item_id:flour}])
      await refused(send('head','b04_record_disposition',{...waste,...other}),409,'DISPOSITION_APPROVAL_HELD');});
    // another request for the same sheet, still waiting: it leads nowhere once the sheet is used
    await done('head','request_waste_approval',limited({...waste,reason:'Synthetic: the same bag, other words'},'140.5'));assert.equal((await asks()).length,3);
    const wk=key('waste');await done('head','b04_record_disposition',ready.waste,A.R,wk);assert.deepEqual(await asks(),[],'a used sheet leaves nothing to finish');
    assert.equal((await send('head','b04_record_disposition',waste,A.R,wk)).body.status,'REPLAYED');
    await quiet(async()=>refused(send('head','request_waste_approval',limited(waste,'200')),409,'stock_sheet_already_used'));
    assert.deepEqual(await stock(),{flour:'75',salt:'4',sugar:'6'});

    // ======================================================================== the count (S11), blind
    const acc=Object.fromEntries(shelf.rows.map(x=>[x.item_label.slice(10),x.account_id])),saw=(name,observed_qty,uom_id=kg)=>({account_id:acc[name],observed_qty,uom_id});
    const count=async(who,no,observations,s=one)=>{const sheet_id=await sheet(who,'COUNT',no,s);await new Promise(resolve=>setTimeout(resolve,50));
      return {location_id:s.place,snapshot_at:now(-10),observations,sheet_id};};
    const first=await count('counter','CT-1',[saw('flour','2',bag),saw('sugar','6'),saw('salt','4.25')]);
    await quiet(async()=>{
      assert.equal((await send('counter','b04_record_count',{...first,observations:[saw('flour','1'),saw('flour','2')]},one.scope)).status,400);
      await refused(send('counter','b04_record_count',{...first,snapshot_at:now(60000)},one.scope),422,'count_moment_in_future');
      assert.equal((await send('keeper','b04_record_count',first,one.scope)).status,403);
      const wrong=await call('counter','stock_counts',{},one.scope);assert.deepEqual(wrong.body.rows,[]);
    });
    const ck=key('count'),{result_id:count1}=await done('counter','b04_record_count',first,one.scope,ck);
    assert.equal((await send('counter','b04_record_count',first,one.scope,ck)).body.status,'REPLAYED');
    const blind=await read('counter','stock_counts',{count_id:count1},one.scope);nothing(blind);
    assert.deepEqual([blind.sheet_no,blind.mine,blind.rows.map(x=>[x.line_no,x.item_label,x.counted,x.unit,x.counted_base,x.base_unit,x.differs])],['CT-1',true,
      [[1,'Synthetic flour','2','bag','50','kg',true],[2,'Synthetic sugar','6','kg','6','kg',false],[3,'Synthetic salt','4.25','kg','4.25','kg',true]]]);
    const known=(who='head')=>read(who,'stock_counts',{count_id:count1});
    const open=await known();
    assert.deepEqual([open.mine,open.rows.map(x=>[x.books,x.difference,x.moved_since,x.value_now,x.adjusted_at,x.discrepancy_id!==null])],
      [false,[['75','-25',false,'1250',null,true],['6',null,null,null,null,false],['4','0.25',false,'5',null,true]]]);
    assert.deepEqual((await known('rev1')).rows,open.rows);assert.deepEqual((await read('maker','stock_counts',{count_id:count1},one.scope)).rows,open.rows);
    const listed=await read('counter','stock_counts',{},one.scope);
    assert.deepEqual([listed.rows.map(x=>[x.count_id,x.sheet_no,x.site_label,x.location_code,x.lines,x.differences,x.open,x.mine]),listed.next_after],[[[count1,'CT-1','Synthetic ONE','STORE-ONE',3,2,2,true]],null]);
    const {result_id:count2}=await done('counter2','b04_record_count',await count('counter2','CT-2',[{account_id:(await read('counter2','stock_places',{location_id:two.place},two.scope)).rows[0].account_id,observed_qty:'30',uom_id:kg}],two),two.scope);
    assert.deepEqual([(await read('head','stock_counts',{})).rows.map(x=>x.count_id),(await read('counter2','stock_counts',{},two.scope)).rows.map(x=>x.count_id),(await read('maker','stock_counts',{},far.scope)).rows],[[count2,count1],[count2],[]]);
    await quiet(async()=>{
      await refused(call('counter','stock_counts',{count_id:count2},one.scope),422,'count_unknown');await refused(call('counter','stock_counts',{after_count_id:count2},one.scope),422,'count_unknown');
      await refused(call('maker','stock_counts',{count_id:count2},far.scope),422,'count_unknown');
      assert.equal((await call('counter','stock_counts',{count_id:count1,after_count_id:count1},one.scope)).status,422);
      await closed(['nobody','keeper','counter2','outsider','rev1'],'stock_counts',{},one.scope);await closed(['nobody','keeper','counter2','outsider'],'stock_counts',{},A.R);await closed(['maker'],'stock_counts',{},leaf);
      await grantAt('nobody','RecordCount',bakery.scope);await closed(['nobody'],'stock_counts',{},bakery.scope);
    });

    // ======================================================================== the differences (B24)
    const [dFlour,,dSalt]=open.rows.map(x=>x.discrepancy_id),both={count_id:count1,discrepancy_ids:[dFlour,dSalt],reason:'Synthetic: counted twice, agreed'};
    await quiet(async()=>{
      await refused(send('head','b04_approve_count_adjustment',both),409,'COUNT_APPROVAL_HELD');
      for(const bad of [{discrepancy_ids:[]},{discrepancy_ids:[dFlour,dFlour]},{discrepancy_ids:[dFlour,dFlour.toUpperCase()]},{review_id:randomUUID()}])assert.equal((await send('head','b04_approve_count_adjustment',{...both,...bad})).status,400,JSON.stringify(bad));
      await refused(send('head','request_count_approval',limited({...both,count_id:count2},'2000')),422,'count_discrepancy_unknown');
      assert.equal((await send('keeper','request_count_approval',limited(both,'2000'))).status,403);
    });
    const little=await done('head','request_count_approval',limited(both,'1254'));await approve(little.approval_request_id);
    await quiet(async()=>refused(send('head','b04_approve_count_adjustment',both),409,'COUNT_ABOVE_APPROVAL_HELD'));
    const enough=await done('head','request_count_approval',limited(both,'1255'));
    assert.deepEqual([enough.amount,enough.action_key],['1255','ApproveCountAdjustment']);
    assert.equal((await reviewBy('rev1',enough.approval_request_id)).status,200);
    await quiet(async()=>refused(send('head','b04_approve_count_adjustment',both),409,'COUNT_ABOVE_APPROVAL_HELD'));     // one of two is not an approval
    assert.equal((await reviewBy('rev2',enough.approval_request_id)).status,200);
    // the reviewer reads what differs and by how much; the page brings the request back, beside the list and beside its own count only
    const differs=await read('rev1','review_subject',{request_id:enough.approval_request_id});
    assert.deepEqual([dSalt,count1].map(x=>[named(differs,x).kind,named(differs,x).label]),[['COUNT_DIFFERENCE','Synthetic salt'],['COUNT','Synthetic ONE / STORE-ONE']]);
    assert.deepEqual([named(differs,dFlour),named(differs,dSalt).difference,named(differs,count1).sheet_no],[{id:dFlour,kind:'COUNT_DIFFERENCE',label:'Synthetic flour',difference:'-25',unit:'kg',counted:'50'},'0.25','CT-1']);
    const pending=async(input={},who='head',scope=A.R)=>(await read(who,'stock_counts',input,scope)).requests,asked=await pending();
    assert.deepEqual(asked.map(x=>[x.request_id,x.can_finish,x.mine,x.approved_limit,x.sheet_no,x.site_label,x.adjustment]),[[enough.approval_request_id,true,true,'1255','CT-1','Synthetic ONE',both],[little.approval_request_id,true,true,'1254','CT-1','Synthetic ONE',both]]);
    assert.deepEqual([(await pending({count_id:count1})).length,await pending({count_id:count2}),await pending({},'counter',one.scope)],[2,[],undefined]);
    // who counted holds the right to adjust and may vote, and the command still refuses him; the Owner does not hold the right
    await A.grant('counter','ReviewAction');
    assert.deepEqual([await pending({},'counter'),await pending({},'maker')].map(l=>l.map(x=>[x.mine,x.can_finish])),[[[false,false],[false,false]],[[false,false],[false,false]]]);
    await quiet(async()=>{
      await refused(send('counter','b04_approve_count_adjustment',both),422,'count_adjustment_by_the_counter');
      await refused(send('head','b04_approve_count_adjustment',{...both,discrepancy_ids:[dFlour]}),409,'COUNT_APPROVAL_HELD');
      await refused(send('head','b04_approve_count_adjustment',{...both,reason:'Another reason'}),409,'COUNT_APPROVAL_HELD');
    });
    // a newer approval of one of the two lines: the adjustment of both still finds its own approval, and afterwards the newer one leads nowhere
    await approve((await done('head','request_count_approval',limited({...both,discrepancy_ids:[dFlour]},'1250'))).approval_request_id);assert.equal((await pending()).length,3);
    const ak=key('adjust');await done('head','b04_approve_count_adjustment',asked[0].adjustment,A.R,ak);assert.deepEqual(await pending(),[]);
    assert.equal((await send('head','b04_approve_count_adjustment',both,A.R,ak)).body.status,'REPLAYED');
    await quiet(async()=>{await refused(send('head','b04_approve_count_adjustment',both),409,'count_discrepancy_already_adjusted');
      await refused(send('head','request_count_approval',limited(both,'1255')),409,'count_discrepancy_already_adjusted');});
    assert.deepEqual(await stock(),{flour:'50',salt:'4.25',sugar:'6'});
    const booked=await known();
    assert.deepEqual(booked.rows.map(x=>[x.difference,x.adjusted_at!==null,x.movement_id!==null,x.moved_since,x.value_now]),[['-25',true,true,null,null],[null,false,false,null,null],['0.25',true,true,null,null]]);
    assert.equal((await read('counter','stock_counts',{},one.scope)).rows[0].open,0);

    // ======================================================================== the movements (B30); an issue is taken back
    const moves=async()=>(await read('head','stock_movements',here)).rows,moved=await moves();
    assert.deepEqual(moved.slice(0,5).map(r=>[r.item_label.slice(10),r.direction,r.quantity,r.source,r.sheet_no,r.waste_kind,r.reason,r.can_reverse,r.counted_after]).sort(),[
      ['flour','OUT','25','COUNT','CT-1',null,both.reason,false,true],['flour','OUT','25','ISSUE','IS-1',null,null,false,true],['salt','IN','0.25','COUNT','CT-1',null,both.reason,false,true],
      ['sugar','OUT','1.5','WASTE','WS-1','DAMAGED',waste.reason,false,true],['sugar','OUT','2.5','ISSUE','IS-1',null,null,false,true]],'the shelf was counted after all of these');
    assert.deepEqual(moved.slice(0,5).map(r=>r.evidence_id===({'IS-1':issueSheet,'WS-1':wasteSheet,'CT-1':first.sheet_id})[r.sheet_no]),Array(5).fill(true));
    // goods that move after a count make it stale: the difference is refused and has to be counted again
    const undoing=m=>({movement_id:m.movement_id,reason:'Synthetic: not used',evidence_id:m.evidence_id}),agreed=async q=>{await approve((await done('head','request_stock_reversal',{...q,valid_until:until()})).request_id);
      return {...q,review_id:(await moves()).find(r=>r.movement_id===q.movement_id).request.review_id};};
    const older=await agreed(undoing(moved.find(r=>r.source==='ISSUE'&&r.item_label==='Synthetic sugar')));
    await quiet(async()=>refused(send('head','b04_reverse_stock_movement',older),409,'STOCK_BEFORE_COUNT_HELD'));
    // what was used after the count can still be taken back, also while a newer count waits for its difference
    const laterSheet=await sheet('keeper','ISSUE','IS-2');await done('keeper','b04_issue_stock',{...use,sheet_id:laterSheet,actual_at:now(),lines:[{line_key:'a',item_id:sugar,uom_id:kg,qty:'0.5'}]},one.scope);
    assert.deepEqual(await stock(),{flour:'50',salt:'4.25',sugar:'5.5'});await new Promise(resolve=>setTimeout(resolve,50));
    const again=await count('counter','CT-3',[saw('sugar','4.5')]),{result_id:count3}=await done('counter','b04_record_count',again,one.scope);
    const line3=async()=>(await read('head','stock_counts',{count_id:count3})).rows[0];assert.equal((await line3()).moved_since,false);
    const third={count_id:count3,discrepancy_ids:[(await line3()).discrepancy_id],reason:'Synthetic: one short'};
    await approve((await done('head','request_count_approval',limited(third,'500'))).approval_request_id);
    const target=(await moves())[0];assert.deepEqual([target.sheet_no,target.can_reverse,target.counted_after],['IS-2',true,false],'a count whose difference is open stops nothing');
    const last=await agreed(undoing(target));
    // K-195 (5): who approved may not approve any more. FIXTURE: the right is ended by hand, and put back
    const right=at=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE iam.authority_grant SET revoked_at=${at} WHERE tenant_id=${A.T} AND action_key='ReviewAction' AND membership_id=${A.m.rev2}`;});
    const stands=async()=>{const {state,review_id}=(await moves()).find(r=>r.movement_id===target.movement_id).request;return [state,typeof review_id];};
    assert.deepEqual(await stands(),['APPROVED','string']);await right(new Date());assert.deepEqual(await stands(),['ASK_AGAIN','object']);await right(null);assert.deepEqual(await stands(),['APPROVED','string']);
    await done('head','b04_reverse_stock_movement',last);
    assert.deepEqual(await stock(),{flour:'50',salt:'4.25',sugar:'6'});
    assert.equal((await line3()).moved_since,true);
    await quiet(async()=>refused(send('head','b04_approve_count_adjustment',third),409,'COUNT_STOCK_MOVED'));
    assert.deepEqual((await read('head','stock_places',{})).sheets.map(x=>[x.sheet_id,x.sheet_no]),[[farSheet,'CT-9']],'only the sheet no command has used');
    // the average cost is the engine's own, after goods went out and came in at other prices, for one cost per site and for one per business
    await bring(one,'Synthetic flour','10','1000');await bring(two,'Synthetic salt','6','240');
    for(const x of (await read('head','stock_places',{location_id:one.place})).rows){
      const [e]=await admin`SELECT trim_scale(round(t.value/t.qty,8))::text a,t.qty::text q FROM api._stock_pool_totals(${A.T}::uuid,${entity}::uuid,${bakery.id}::uuid,${x.item_id}::uuid,${one.id}::uuid) t`;
      assert.equal(x.average_cost,e.a,x.item_label);if(x.item_id===salt)assert.equal(Number(e.q),10.25);}
    const [{d,c}]=await admin`SELECT sum(debit_base)::text d,sum(credit_base)::text c FROM fin.journal_line WHERE tenant_id=${A.T}`;
    assert.equal(d,c);

    // ---- long lists: 1,000 more items on the shelf, 120 more counts, one with 1,000 lines (copies of the real rows)
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
      const copy=(table,from,changes)=>tx.unsafe(`INSERT INTO ${table} SELECT (jsonb_populate_record(x, ${changes})).* FROM ${table} x, bulk b WHERE ${from}`),q=v=>`'${v}'`;
      await tx`CREATE TEMP TABLE bulk ON COMMIT DROP AS SELECT g AS n, gen_random_uuid() AS item, gen_random_uuid() AS account, gen_random_uuid() AS occ, gen_random_uuid() AS move, gen_random_uuid() AS layer, gen_random_uuid() AS session,
        gen_random_uuid() AS note, gen_random_uuid() AS seen, gen_random_uuid() AS snap, gen_random_uuid() AS diff FROM generate_series(1,1000) g`;
      const [{occ,mv}]=await tx`SELECT m.occurrence_id occ,m.id mv FROM inv.movement m WHERE m.tenant_id=${A.T} AND m.to_account_id=${acc.salt} ORDER BY m.created_at LIMIT 1`;
      const [{o,n,x}]=await tx`SELECT o.id o,n.id n,d.id x FROM inv.count_observation o JOIN inv.serial_count_snapshot n ON n.observation_id=o.id JOIN inv.count_discrepancy d ON d.observation_id=o.id WHERE o.parent_id=${count3}`;
      await copy('mdm.item',`x.id=${q(salt)}`,`jsonb_build_object('id',b.item,'name','Synthetic zz same name','item_code','ZZ-'||b.n,'command_receipt_id',b.item)`);
      await copy('inv.stock_account',`x.id=${q(acc.salt)}`,`jsonb_build_object('id',b.account,'item_id',b.item)`);
      await copy('ops.occurrence',`x.id=${q(occ)}`,`jsonb_build_object('id',b.occ,'origin_id',b.occ::text)`);
      await copy('inv.movement',`x.id=${q(mv)}`,`jsonb_build_object('id',b.move,'occurrence_id',b.occ,'to_account_id',b.account)`);
      await copy('fin.cost_layer',`x.movement_id=${q(mv)}`,`jsonb_build_object('id',b.layer,'movement_id',b.move)`);
      await copy('inv.count_session',`x.id=${q(count3)} AND b.n<=120`,`jsonb_build_object('id',b.session,'evidence_id',b.note,'snapshot_at',x.snapshot_at-b.n*interval '1 second'-interval '0.5 milliseconds')`);   // a real count stands on a whole millisecond, so no copy meets one
      const [{big}]=await tx`SELECT session big FROM bulk WHERE n=1`;
      await copy('inv.count_observation',`x.id=${q(o)}`,`jsonb_build_object('id',b.seen,'parent_id',${q(big)},'line_no',b.n,'account_id',b.account)`);
      await copy('inv.serial_count_snapshot',`x.id=${q(n)}`,`jsonb_build_object('id',b.snap,'observation_id',b.seen,'account_id',b.account)`);
      await copy('inv.count_discrepancy',`x.id=${q(x)}`,`jsonb_build_object('id',b.diff,'observation_id',b.seen,'snapshot_id',b.snap,'ordinal',b.n)`);
    });
    for(const [who,scope] of [['counter',one.scope],['head',A.R]]){
      const seen=[];let after,t=Date.now();
      do{const page=await read(who,'stock_places',{location_id:one.place,...(after?{after_account_id:after}:{})},scope);assert.ok(page.rows.length<=200);seen.push(...page.rows.map(r=>r.account_id));after=page.next_after;}while(after);
      assert.deepEqual([seen.length,new Set(seen).size],[1003,1003],who);assert.ok(Date.now()-t<15000,who+' '+(Date.now()-t));
      const p1=await read(who,'stock_counts',{},scope),p2=await read(who,'stock_counts',{after_count_id:p1.next_after},scope);
      assert.deepEqual([p1.rows.length,p2.next_after,new Set([...p1.rows,...p2.rows].map(r=>r.count_id)).size],[100,null,who==='head'?123:122]);
      const big=[...p1.rows,...p2.rows].find(r=>r.lines===1000);t=Date.now();
      assert.equal((await read(who,'stock_counts',{count_id:big.count_id},scope)).rows.length,1000);assert.ok(Date.now()-t<15000,who+' '+(Date.now()-t));
    }

    // ---- the newest 200 are listed, and the page is told when there are more
    const fill=async(id,n)=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
      const plain=async(table,own)=>(await tx`SELECT attname FROM pg_attribute WHERE attrelid=${table}::regclass AND attnum>0 AND NOT attisdropped AND attgenerated=''`).map(c=>c.attname)
        .reduce((a,c)=>({into:[...a.into,c],from:[...a.from,own[c]??'x.'+c]}),{into:[],from:[]});
      const file=await plain('ops.evidence_artifact',{id:'i.id',object_ref:"x.tenant_id||'/'||i.id"}),proof=await plain('ops.artifact_provenance',{id:'i.id',artifact_id:'i.id',producer_receipt_id:'i.id',occurrence_id:'i.id',origin_id:'i.id::text'});
      await tx.unsafe(`CREATE TEMP TABLE copies ON COMMIT DROP AS SELECT gen_random_uuid() AS id FROM generate_series(1,${Number(n)})`);
      await tx.unsafe(`INSERT INTO ops.evidence_artifact (${file.into}) SELECT ${file.from} FROM ops.evidence_artifact x, copies i WHERE x.id='${id}'`);
      await tx.unsafe(`INSERT INTO ops.artifact_provenance (${proof.into}) SELECT ${proof.from} FROM ops.artifact_provenance x, copies i WHERE x.artifact_id='${id}'`);});
    const spare=await sheet('keeper','ISSUE','IS-SPARE'),unused=(await read('keeper','stock_places',{},one.scope)).sheets.length;
    await fill(spare,200-unused);let many=await read('keeper','stock_places',{},one.scope);assert.deepEqual([many.sheets.length,many.more_sheets],[200,false]);
    await fill(spare,1);many=await read('keeper','stock_places',{},one.scope);assert.deepEqual([many.sheets.length,many.more_sheets],[200,true]);

    // ---- without the live synthetic marker
    await admin.unsafe('ALTER ROLE c10_synthetic_provisioner LOGIN');
    try{
      for(const op of ['stock_places','stock_counts']){await refused(call('maker',op,{},A.R),409,'SYNTHETIC_CONTEXT_REQUIRED');await closed(['nobody'],op,{},A.R);}
      for(const [action,q] of [['RecordDisposition',{approved_limit:'1'}],['ApproveCountAdjustment',both]])
        await assert.rejects(()=>H.as('head',tx=>tx`SELECT * FROM api.ui_b04_effect_basis(${S('head')},${A.T}::uuid,${A.R}::uuid,${action},${tx.json(q)})`),/SYNTHETIC_CONTEXT_REQUIRED/);
    }finally{await admin.unsafe('ALTER ROLE c10_synthetic_provisioner NOLOGIN');}
    console.log(JSON.stringify({sheet:'pass'}));
  } finally { await w.end(); await admin.end(); }
}
