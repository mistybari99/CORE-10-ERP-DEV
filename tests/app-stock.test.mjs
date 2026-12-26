// R1 (#181, Center H-21.4 R1, H-21.5 reads, H-21.15, K-147, K-148; D-05). Throwaway synthetic database only; the restricted application login
// reads. End to end: the private stock engine (116, 120) writes movements, then a signed Owner reads them through the production route and on
// the shipped screens B22 and S06. Checked here:
//   * stock on hand per site equals the engine's movements (the worked moving-average example: 100 for 5000, 100 for 7000, issue 50); each
//     item keeps its own unit; a pair that moved and now holds nothing is a real 0;
//   * the stock value per site equals that site's inventory ledger lines, to the last place, and so does the business total;
//   * K-148: an item costed per site says SITE; an item with one average for the business says BUSINESS_AVERAGE, also where a site holds
//     nothing and its value is not zero;
//   * paging over more than 500 rows: no row lost or doubled, a newer movement does not disturb it, another snapshot is REPORT_CHANGED;
//   * the Owner reads at tenant, entity, business and site scope; a site scope cannot read another site; an outsider, another tenant and a
//     real business of another tenant are refused; no row of any table is written by a read;
//   * staff (R-08), with the held actions promoted in this throwaway database only: goods handling opens quantities, not values; PostJournal
//     opens values, not quantities; RecordCount opens neither (K-152 (6), blind count); each only at the exact scope of its grant;
//   * without the live synthetic marker the answer is HELD.
// Fixture rows that no admitted writer can produce yet (the method version, occurrences, the other tenant's business) are direct synthetic
// rows, as in tests/b04-eng-stock-postgres.mjs; sites, locations and items go through their own commands.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {moneyFixtures, ROUTE_MEMBERS} from '../ui/tests/lib-ui-money.mjs';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';
import {validReport} from '../web/app-main.js';

import test from 'node:test';
import {createRestrictedLifecycle,createRestrictedRootQueries} from '../src/restricted-runtime-postgres.ts';
import {createApp} from '../src/server.ts';
import {execFileSync,spawn} from 'node:child_process';

if (process.argv.length===2) {
  test('The stock reads alone are listed only when deployed, and never list a stock command',async()=>{
    const place={tenant_id:'10000000-0000-4000-8000-000000000001',scope_id:'10000000-0000-4000-8000-000000000002'};
    for(const visibility of ['BUILT','RELEASED_ONLY']){
      const deployed=new Set(['stock_on_hand','b04_issue_stock','b04_confirm_receipt']);   // the held writers exist too
      const probe=async()=>deployed;
      const handle=createWorkspaceConsoleRoute({visibility,built:probe,released:probe});
      const post=op=>handle({method:'POST',path:'/api/v1/workspace/'+op,authorization:'synthetic',body:place});
      const catalog=await post('catalog');
      assert.equal(catalog.status,200);
      assert.equal(catalog.body.ops.stock_on_hand.kind,'read');
      assert.equal(catalog.body.ops.stock_valuation,undefined);
      assert.equal((await post('stock_valuation')).body.reason,'NOT_RELEASED');
      // A read becoming available never enables a stock writer: every stock command stays out of the live set.
      for(const op of Object.keys(catalog.body.ops))assert.ok(!op.startsWith('b04_'),op);
    }
  });
  test('R1 signed Owner reads stock on hand and stock value by site, equal to the engine rows and the ledger',()=>{
    const result=JSON.parse(execFileSync('python3',['-c',String.raw`
import sys, subprocess, tempfile
from pathlib import Path
sys.path.insert(0,'ui/tests')
import run_pg
with tempfile.TemporaryDirectory(prefix='core10-stock-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_stock')
        psql(run_pg.migration_sql(Path('migrations')),db='app_stock')
        subprocess.run(['node','tests/app-stock.test.mjs',str(sock),'app_stock'],check=True)
    finally:
        subprocess.run([*run_pg.docker,'stop',cid],check=True,stdout=subprocess.DEVNULL,env=run_pg.env)
`],{encoding:'utf8'}));
    assert.equal(result.stock,'pass');
  });
} else {
  await exercise(...process.argv.slice(2));
}

async function exercise(socketDir,database) {
  const members=['maker','owner','staff',...ROUTE_MEMBERS];
  const H=await uiHarness('r1',[...members,'outsider'],{socketDir,database});
  const {admin,w,bearer,verify,key,P,S}=H;
  try {
    const {A,B}=await H.setup({A:members,B:['outsider']});
    await H.normalMode();
    await H.demoMarker();
    const fixture=moneyFixtures(H,A);
    const {PublishBudget:policy}=await fixture.routeMoney(['PublishBudget']);
    const {business}=await H.profileCatalog(A,'stock');
    const [{entity_id:entity}]=await admin`SELECT entity_id FROM org.business_entity WHERE tenant_id=${A.T} AND business_id=${business}`;
    const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify));
    const call=async(who,op,input,extra={})=>route({method:'POST',path:'/api/v1/workspace/'+op,
      authorization:await bearer(who),body:{tenant_id:A.T,scope_id:A.R,input,...extra}});
    const done=async(who,op,input,tag)=>{
      const r=await call(who,op,input,{idempotency_key:key(tag)});
      assert.equal(r.status,200,op+' '+JSON.stringify(r.body));
      return r.body.receipt;
    };
    for(const action of ['CreateSite','ConfigureLocation','RegisterItem'])await A.grant('owner',action);
    const now=()=>new Date().toISOString();
    // Sites, locations and items through their own commands on the route.
    const site=async code=>(await done('owner','create_site',{business_id:business,site_name:'Synthetic '+code,site_kind:'SHOP',
      site_code:code,effective_from:now()},code)).site_id;
    const location=async(site_id,code)=>(await done('owner','configure_location',{site_id,location_code:code,location_kind:'STORE',
      effective_from:now()},code)).location_id;
    const first=await site('ONE'), second=await site('TWO');
    const shelf=await location(first,'SHELF-1'), back=await location(first,'BACK-1'), other=await location(second,'SHELF-2');
    const unit=(code,dimension,precision)=>admin`SELECT api._publish_synthetic_unit(${A.T}::uuid,${code},${dimension},${precision}::integer) AS id`.then(r=>r[0].id);
    const kg=await unit('kg','MASS',3), pc=await unit('pc','COUNT',0);
    const item=async(name,uom)=>(await done('owner','register_item',{item_name:name,item_kind:'GOODS',base_uom_id:uom},'item')).item_id;
    const flour=await item('Synthetic flour',kg), sugar=await item('Synthetic sugar',kg), tins=await item('Synthetic tins',pc);
    // C-311 SetBusinessItemProfile is HELD on canonical: promoted in this throwaway database only (the 115 IP-15b precedent), then called
    // by a member holding it at the business scope.
    const [{n:profileMigration}]=await admin`SELECT handler_migration n FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile'`;
    await admin`SELECT iam._promote_grantable_action('SetBusinessItemProfile','set_business_item_profile',${profileMigration},'116') FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile' AND state='HELD'`;
    const [{id:businessScope}]=await admin`SELECT id FROM iam.scope_registry WHERE tenant_id=${A.T} AND scope_kind='BUSINESS' AND business_id=${business}`;
    await admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
      VALUES (${randomUUID()},${A.T},1,${A.vf},${A.vf},${A.m.owner},'SetBusinessItemProfile',${businessScope},NULL,NULL,${A.vf},NULL,NULL,'ALLOW')`;
    for(const [item_id,uom] of [[flour,kg],[sugar,kg],[tins,pc]])
      await H.as('owner',tx=>tx`SELECT * FROM api.set_business_item_profile(${S('owner')},${A.T}::uuid,${tx.json({business_id:business,item_id,expected_revision:0,
        effective_from:new Date(Date.now()+500).toISOString(),roles:['RAW_MATERIAL'],can_buy:true,can_sell:false,can_stock:true,can_manufacture:false,
        can_rent:false,can_maintain:false,accounting_class:'INVENTORY',tracking_mode:'BULK',expiry_required:false,valuation_method:'MOVING_AVERAGE',
        negative_stock_allowed:false,stock_uom_id:uom,purchase_uom_id:uom,sales_uom_id:uom})},${key('profile')})`);
    await fixture.period(entity,'2020-01-01','2035-12-31');
    const account=(code,kind)=>admin`SELECT api._publish_synthetic_account(${A.T}::uuid,${entity}::uuid,${code},${kind},NULL::text) AS id`.then(r=>r[0].id);
    const inventory=await account('1300','ASSET'), received=await account('2100','LIABILITY'), cost=await account('5000','EXPENSE');
    const method=randomUUID();
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
      await tx`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
        VALUES (${method},${A.T},'method_version_ref','moving-average/1',${A.R},'v1',${randomUUID()},${'d'.repeat(64)},${randomUUID()},'2025-01-01T00:00:00Z',NULL)`;});
    await new Promise(resolve=>setTimeout(resolve,1500));   // the item profiles take effect half a second after they are set
    const move=async(direction,location_id,item_id,uom_id,qty,value,occurrence=randomUUID(),slot='m1')=>{
      if(slot==='m1')await admin`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
        VALUES (${occurrence},${A.T},1,now(),now(),'inv.movement',${occurrence},${'0'.repeat(64)},${P.owner},now(),now(),'RECORDED')`;
      const request={direction,entity_id:entity,business_id:business,location_id,item_id,qty,uom_id,inventory_account_id:inventory,
        offset_account_id:direction==='RECEIPT'?received:cost,method_version_ref:method,...(direction==='RECEIPT'?{value}:{})};
      const [{r}]=await admin`SELECT api._post_stock_movement(${A.T}::uuid,${occurrence}::uuid,${slot},${policy}::uuid,clock_timestamp(),${admin.json(request)}::jsonb,NULL::uuid) AS r`;
      return r;
    };

    const onHand='stock_on_hand', valuation='stock_valuation';
    const atFirst={business_id:business,site_id:first};
    // Nothing has moved: an honest empty list, not a zero row.
    const empty=await call('maker',onHand,atFirst);
    assert.equal(empty.status,200,JSON.stringify(empty.body));
    assert.deepEqual(empty.body.rows,[]);
    assert.equal(empty.body.complete,true);
    assert.deepEqual((await call('maker',valuation,{business_id:business})).body.rows,[]);

    // The Master worked example at the first site: 100 for 5000 and 100 for 7000, then an issue of 50 takes 3000 and leaves 150 worth 9000.
    await move('RECEIPT',shelf,flour,kg,'100','5000');
    await move('RECEIPT',back,flour,kg,'100','7000');
    const issued=await move('ISSUE',shelf,flour,kg,'50');
    assert.equal(issued.value,'3000');
    // A second site of the same business, another item in another unit, and an item received and fully issued again.
    await move('RECEIPT',other,flour,kg,'10.5','630');
    await move('RECEIPT',shelf,tins,pc,'24','1200');
    await move('RECEIPT',shelf,sugar,kg,'5','250');
    await move('ISSUE',shelf,sugar,kg,'5');

    // A real business of the other tenant.
    const foreign=randomUUID();
    await admin`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key)
      SELECT ${foreign},${B.T},1,now(),now(),'Synthetic neighbour',profile_version_id,'ACTIVE','setup-foreign' FROM org.business WHERE id=${business}`;
    const before=await H.census();
    const site1=await call('maker',onHand,atFirst);
    assert.equal(site1.status,200,JSON.stringify(site1.body));
    assert.equal(validReport(site1.body,{screen:'S06',business,level:'s',site:first},A.T),true);
    assert.equal(site1.body.complete,true);
    assert.ok(Date.parse(site1.body.as_of)>0);
    const rowOf=(body,label,site_id)=>body.rows.filter(r=>r.item_label===label&&(site_id===undefined||r.site_id===site_id));
    assert.deepEqual(site1.body.rows.map(r=>[r.item_label,r.unit,r.quantity,r.site_id,r.site_label]),[
      ['Synthetic flour','kg','150',first,'Synthetic ONE'],
      ['Synthetic sugar','kg','0',first,'Synthetic ONE'],
      ['Synthetic tins','pc','24',first,'Synthetic ONE']]);
    // The business report keeps each site apart; it never adds sites or units together.
    const whole=await call('maker',onHand,{business_id:business});
    assert.equal(whole.status,200,JSON.stringify(whole.body));
    assert.equal(validReport(whole.body,{screen:'B22',business,level:'b'},A.T),true);
    assert.equal(whole.body.rows.length,4);
    assert.equal(rowOf(whole.body,'Synthetic flour',second)[0].quantity,'10.5');
    assert.equal(rowOf(whole.body,'Synthetic flour',first)[0].quantity,'150');
    // Every row equals the engine's own movements for that site, item and unit.
    const truth=await admin`SELECT l.site_id,a.item_id,m.uom_id,trim_scale(sum(CASE WHEN m.to_account_id=a.id THEN m.qty ELSE -m.qty END))::text AS quantity
      FROM inv.movement m JOIN inv.stock_account a ON a.id=coalesce(m.to_account_id,m.from_account_id)
      JOIN org.location l ON l.id=a.location_id WHERE m.tenant_id=${A.T} GROUP BY 1,2,3`;
    assert.equal(truth.length,whole.body.rows.length);
    for(const t of truth){
      const [row]=whole.body.rows.filter(r=>r.site_id===t.site_id&&r.item_id===t.item_id);
      assert.equal(row.quantity,t.quantity);
    }

    // Valuation: what was posted, per site and item. Each site's total equals that site's inventory ledger lines exactly, and so does the business.
    const value=await call('maker',valuation,{business_id:business});
    assert.equal(value.status,200,JSON.stringify(value.body));
    assert.equal(value.body.complete,true);
    assert.ok(value.body.rows.every(r=>r.cost_basis==='SITE'&&r.entity_label==='Synthetic legal name'));
    assert.deepEqual(value.body.rows.map(r=>[r.site_label,r.item_label,r.unit,r.quantity,r.value,r.currency,r.site_id]),[
      ['Synthetic ONE','Synthetic flour','kg','150','9000.00000000','BDT',first],
      ['Synthetic ONE','Synthetic sugar','kg','0','0.00000000','BDT',first],
      ['Synthetic ONE','Synthetic tins','pc','24','1200.00000000','BDT',first],
      ['Synthetic TWO','Synthetic flour','kg','10.5','630.00000000','BDT',second]]);
    const places=text=>BigInt(text.replace('.',''));
    const ledger=await admin`SELECT l.site_id,(sum(l.debit_base)-sum(l.credit_base))::numeric(38,8)::text AS balance FROM fin.journal_line l
      WHERE l.tenant_id=${A.T} AND l.account_id=${inventory} GROUP BY l.site_id`;
    assert.equal(ledger.length,2);
    for(const {site_id,balance} of ledger)
      assert.equal(value.body.rows.filter(r=>r.site_id===site_id).reduce((total,r)=>total+places(r.value),0n),places(balance),site_id);
    assert.equal(value.body.rows.reduce((total,r)=>total+places(r.value),0n),places('10830.00000000'));
    const valueFirst=await call('maker',valuation,atFirst);
    assert.deepEqual(valueFirst.body.rows,value.body.rows.filter(r=>r.site_id===first));

    // Scopes. The Owner reads at the business and at the site scope; a site scope never reads another site.
    const [{id:leaf}]=await admin`SELECT id FROM iam.scope_registry WHERE tenant_id=${A.T} AND site_id=${first} AND scope_kind='SITE'`;
    assert.deepEqual((await call('maker',onHand,atFirst,{scope_id:leaf})).body.rows,site1.body.rows);
    assert.deepEqual((await call('maker',onHand,atFirst,{scope_id:businessScope})).body.rows,site1.body.rows);
    const [{id:entityScope}]=await admin`SELECT id FROM iam.scope_registry WHERE tenant_id=${A.T} AND entity_id=${entity} AND scope_kind='ENTITY'`;
    for(const scope_id of [businessScope,entityScope])
      assert.deepEqual((await call('maker',onHand,{business_id:business},{scope_id})).body.rows,whole.body.rows);
    assert.equal((await call('maker',onHand,{business_id:business,site_id:second},{scope_id:leaf})).status,403);
    assert.equal((await call('maker',onHand,{business_id:business},{scope_id:leaf})).status,403);
    for(const op of [onHand,valuation]){
      const input=atFirst;
      assert.equal((await call('staff',op,input)).status,403);
      assert.equal((await call('owner',op,input)).status,403);       // a member with site and item commands holds no stock action
      assert.equal((await call('outsider',op,input)).status,403);
      assert.equal((await call('maker',op,input,{tenant_id:B.T,scope_id:B.R})).status,403);
      assert.equal((await call('maker',op,{...input,business_id:B.T})).status,403);
      assert.equal((await call('maker',op,{})).status,400);
      assert.equal((await call('maker',op,{...input,page:2147483648})).status,400);
      assert.equal((await call('maker',op,{...input,page:1})).status,400);       // a later page names the snapshot of the first
      assert.equal((await call('maker',op,{...input,snapshot:'0'.repeat(64)})).status,400);
      const {as_of,snapshot}=(await call('maker',op,input)).body;
      assert.deepEqual((await call('maker',op,{...input,as_of,snapshot,page:1})).body.rows,[]);
      assert.equal((await call('maker',op,{...input,as_of,snapshot:'0'.repeat(64)})).body.reason,'REPORT_CHANGED');
      assert.equal((await call('maker',op,{...input,business_id:foreign})).status,403);
    }
    // Standing at the exact business or site scope is not enough: without a stock action there, a member is refused.
    for(const who of ['staff','owner']){
      assert.equal((await call(who,onHand,atFirst,{scope_id:leaf})).status,403);
      assert.equal((await call(who,onHand,{business_id:business},{scope_id:businessScope})).status,403);
      assert.equal((await call(who,valuation,{business_id:business},{scope_id:businessScope})).status,403);
    }
    // The other tenant's Owner sees none of this stock in its own workspace.
    assert.equal((await call('outsider',onHand,{business_id:business},{tenant_id:B.T,scope_id:B.R})).status,403);
    // Reads write nothing.
    assert.deepEqual(H.delta(before,await H.census()),{});

    await verifyStockScreens(H,business,first);

    // R-08, with the held actions promoted in this throwaway database only (112). Each member holds one action at one scope.
    for(const [action,handler] of [['IssueStock','issue_stock'],['RecordCount','record_count'],['PostJournal','post_journal']]){
      const [{m,held}]=await admin`SELECT handler_migration AS m,state='HELD' AS held FROM iam.grantable_action WHERE action_key=${action}`;
      // an engine later in the chain may have opened it already
      if(held)await admin`SELECT iam._promote_grantable_action(${action},${handler},${m},'128')`;
    }
    const grantAt=(who,action,scope)=>admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
      VALUES (${randomUUID()},${A.T},1,${A.vf},${A.vf},${A.m[who]},${action},${scope},NULL,NULL,${A.vf},NULL,NULL,'ALLOW')`;
    const status=async(who,op,input,scope_id)=>(await call(who,op,input,{scope_id})).status;
    const entire={business_id:business};
    await grantAt('staff','RecordCount',businessScope);
    await grantAt('staff','RecordCount',leaf);
    for(const op of [onHand,valuation])for(const [input,scope] of [[entire,businessScope],[atFirst,leaf]])assert.equal(await status('staff',op,input,scope),403);
    await grantAt('staff','IssueStock',businessScope);
    assert.deepEqual((await call('staff',onHand,entire,{scope_id:businessScope})).body.rows,whole.body.rows);
    for(const [op,input,scope] of [[valuation,entire,businessScope],[onHand,atFirst,businessScope],[onHand,atFirst,leaf],[onHand,entire,A.R],[onHand,entire,entityScope]])
      assert.equal(await status('staff',op,input,scope),403,op+scope);
    await grantAt('owner','PostJournal',leaf);
    assert.deepEqual((await call('owner',valuation,atFirst,{scope_id:leaf})).body.rows,valueFirst.body.rows);
    for(const [op,input,scope] of [[onHand,atFirst,leaf],[valuation,entire,leaf],[valuation,{...entire,site_id:second},leaf],[valuation,atFirst,businessScope],[valuation,atFirst,A.R]])
      assert.equal(await status('owner',op,input,scope),403,op+scope);

    // K-148. One average for the whole business: 100 for 5000 at the first site, 100 for 7000 at the second, then 100 issued at the first.
    // The first site holds nothing and its books stand at -1000: the read shows exactly that and says it is the business average.
    const profile=(item_id,uom,over,expected_revision=0)=>H.as('owner',tx=>tx`SELECT * FROM api.set_business_item_profile(${S('owner')},${A.T}::uuid,${tx.json({business_id:business,item_id,expected_revision,
      effective_from:new Date(Date.now()+200).toISOString(),roles:['RAW_MATERIAL'],can_buy:true,can_sell:false,can_stock:true,can_manufacture:false,
      can_rent:false,can_maintain:false,accounting_class:'INVENTORY',tracking_mode:'BULK',expiry_required:false,valuation_method:'MOVING_AVERAGE',
      negative_stock_allowed:false,stock_uom_id:uom,purchase_uom_id:uom,sales_uom_id:uom,...over})},${key('profile')})`);
    const salt=await item('Synthetic salt',kg);
    for(const [op,input] of [['trial_balance',atFirst],['journals',entire]])assert.ok((await call('maker',op,input)).body.rows.every(r=>!('cost_basis' in r)),op);
    await profile(salt,kg,{});
    await new Promise(resolve=>setTimeout(resolve,400));
    await profile(salt,kg,{stock_cost_per_site:false},1);
    // another business of the same owner keeps one average for its flour; that says nothing about the flour here
    const [{id:cousin}]=await admin`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key)
      SELECT gen_random_uuid(),tenant_id,1,now(),now(),'Synthetic cousin',profile_version_id,'ACTIVE','setup-cousin' FROM org.business WHERE id=${business} RETURNING id`;
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
      await tx`INSERT INTO mdm.business_item_profile SELECT (jsonb_populate_record(p,jsonb_build_object('id',gen_random_uuid(),'business_id',${cousin}::text,'command_receipt_id',gen_random_uuid(),'stock_cost_per_site',false))).*
        FROM mdm.business_item_profile p WHERE p.tenant_id=${A.T} AND p.business_id=${business} AND p.item_id=${flour}`;});
    // 501 more rows for paging, each item with one movement, all through the item and profile commands and the engine.
    const many=501;
    await H.as('owner',tx=>tx`SELECT count(*) FROM generate_series(1,${many}) n, LATERAL api.register_item(${S('owner')},${A.T}::uuid,
      jsonb_build_object('item_name','Bulk '||lpad(n::text,4,'0'),'item_kind','GOODS','base_uom_id',${kg}::text),'bulk-item-'||n) r`);
    const bulk=(await admin`SELECT id FROM mdm.item WHERE tenant_id=${A.T} AND name LIKE 'Bulk %' ORDER BY name`).map(r=>r.id);
    assert.equal(bulk.length,many);
    // The start lies well ahead: all of them are written in one transaction, and a slow machine must not reach it before the last one.
    const live=new Date(Date.now()+20000).toISOString();
    await H.as('owner',tx=>tx`SELECT count(*) FROM unnest(${bulk}::uuid[]) WITH ORDINALITY i(id,n),
      LATERAL api.set_business_item_profile(${S('owner')},${A.T}::uuid,jsonb_build_object('business_id',${business}::text,'item_id',i.id,'expected_revision',0,
        'effective_from',${live}::text,'roles',jsonb_build_array('RAW_MATERIAL'),'can_buy',true,'can_sell',false,'can_stock',true,'can_manufacture',false,
        'can_rent',false,'can_maintain',false,'accounting_class','INVENTORY','tracking_mode','BULK','expiry_required',false,'valuation_method','MOVING_AVERAGE',
        'negative_stock_allowed',false,'stock_uom_id',${kg}::text,'purchase_uom_id',${kg}::text,'sales_uom_id',${kg}::text),'bulk-profile-'||i.n) r`);
    while((await admin`SELECT clock_timestamp()<=${live}::timestamptz AS early`)[0].early)await new Promise(resolve=>setTimeout(resolve,200));
    const together=randomUUID();   // one paper, two goods: salt, and flour that is valued per site
    await move('RECEIPT',shelf,salt,kg,'100','5000',together);await move('RECEIPT',shelf,flour,kg,'1','60',together,'m2');
    await move('RECEIPT',other,salt,kg,'100','7000');
    await move('ISSUE',shelf,salt,kg,'100');
    const shared=await call('maker',valuation,entire);
    assert.deepEqual(rowOf(shared.body,'Synthetic salt').map(r=>[r.site_id,r.quantity,r.value,r.cost_basis]),[
      [first,'0','-1000.00000000','BUSINESS_AVERAGE'],[second,'100','7000.00000000','BUSINESS_AVERAGE']]);
    assert.ok(rowOf(shared.body,'Synthetic flour').every(r=>r.cost_basis==='SITE'));
    // The books say the same (180): at one site what the goods are worth and what they cost, never what is owed for them; for the whole business nothing.
    const books=async(op,input)=>{const r=await call('maker',op,input);assert.equal(r.status,200,JSON.stringify(r.body));return r.body.rows.map(x=>[x.site_id,x.account_label,Number(x.debit),Number(x.credit),x.cost_basis]);};
    const average='BUSINESS_AVERAGE',none=undefined;
    assert.deepEqual([await books('trial_balance',atFirst),await books('trial_balance',{...entire,site_id:second}),await books('trial_balance',entire)],[
      [[first,'1300',13510+5000,3250+6000,average],[first,'2100',0,13510+5000,none],[first,'5000',3250+6000,0,average]],
      [[second,'1300',630+7000,0,average],[second,'2100',0,630+7000,none]],
      [[null,'1300',26140,9250,none],[null,'2100',0,26140,none],[null,'5000',9250,0,none]]]);
    const entries=(await books('journals',entire)).filter(x=>x[4]===average);
    assert.deepEqual(entries.map(x=>[x[0],x[1],x[2],x[3]]).sort(),[[first,'1300',5000,0],[first,'1300',0,6000],[first,'5000',6000,0],[second,'1300',7000,0]].sort(),'only the lines of these goods, not of the flour beside them');

    await admin`WITH o AS (INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
        SELECT i.id,${A.T},1,now(),now(),'inv.movement',i.id,${'0'.repeat(64)},${P.owner},now(),now(),'RECORDED' FROM mdm.item i WHERE i.tenant_id=${A.T} AND i.name LIKE 'Bulk %' RETURNING id) SELECT count(*) FROM o`;
    // four sessions, short transactions: the engine takes about 0.1 s per posting and every item is its own pool
    const post=ids=>admin`SELECT count(api._post_stock_movement(${A.T}::uuid,i.id,'m1',${policy}::uuid,clock_timestamp(),${admin.json({direction:'RECEIPT',entity_id:entity,business_id:business,
        location_id:shelf,qty:'1',uom_id:kg,inventory_account_id:inventory,offset_account_id:received,method_version_ref:method,value:'2'})}::jsonb||jsonb_build_object('item_id',i.id),NULL::uuid))
      FROM unnest(${ids}::uuid[]) i(id)`;
    await Promise.all([0,1,2,3].map(async lane=>{
      const own=bulk.filter((_,n)=>n%4===lane);
      for(let n=0;n<own.length;n+=25)await post(own.slice(n,n+25));
    }));
    for(const op of [onHand,valuation]){
      const one=(await call('maker',op,entire)).body;
      assert.equal(one.rows.length,500);
      assert.equal(one.complete,false);
      assert.equal(one.next_page,1);
      // a newer movement does not disturb the pages already begun
      await move('RECEIPT',shelf,tins,pc,'1','50');
      const pinned={...entire,as_of:one.as_of,snapshot:one.snapshot};
      const two=await call('maker',op,{...pinned,page:1});
      assert.equal(two.status,200,JSON.stringify(two.body));
      assert.equal(two.body.next_page,null);
      assert.equal(two.body.snapshot,one.snapshot);
      const all=[...one.rows,...two.body.rows];
      assert.equal(all.length,many+6);
      assert.equal(new Set(all.map(r=>r.site_id+r.item_id)).size,many+6);
      assert.equal((await call('maker',op,{...pinned,site_id:first})).body.reason,'REPORT_CHANGED');
    }

    // Without the live synthetic marker every row is hidden: HELD, never 'no stock'. A stranger is still refused first.
    await admin.unsafe('ALTER ROLE c10_synthetic_provisioner LOGIN');
    try{
      for(const op of [onHand,valuation]){
        const dead=await call('maker',op,atFirst);
        assert.equal(dead.status,409,JSON.stringify(dead.body));
        assert.equal(dead.body.reason,'SYNTHETIC_CONTEXT_REQUIRED');
        assert.equal((await call('outsider',op,atFirst)).status,403);
      }
    }finally{await admin.unsafe('ALTER ROLE c10_synthetic_provisioner NOLOGIN');}
    console.log(JSON.stringify({stock:'pass',siteRows:3,businessRows:4,valueRows:4}));
  } finally { await w.end(); await admin.end(); }
}

// Open the shipped app with a synthetic Owner session. Every POST goes to the production request handler on loopback, including the
// RELEASED_ONLY probe: the stock screens turn live because the read is deployed, with no screen change.
async function verifyStockScreens(H,business,site) {
  const {w,verify,trust}=H;
  const token=await H.token('maker'),subject=H.S('maker');
  const auth={getUser:async jwt=>({data:{user:jwt===token?{id:subject,is_anonymous:false}:null},error:null})};
  const queries={...createRestrictedRootQueries(w),registered:async id=>id===subject&&w.begin(async tx=>{
    await tx`SELECT api.bind_subject(${token})`;
    const [row]=await tx`SELECT api.session_registered(${id}) AS ok`;
    return row.ok;
  })};
  const lifecycle=createRestrictedLifecycle(w,verify,undefined,{bindSubject:true});
  const app=createApp({sql:w,trust,auth,queries,browserAuth:{url:'/auth/v1'}},{
    workspaces:authorization=>lifecycle.workspaces(authorization),
    workspaceConsole:createWorkspaceConsole(w,verify,{visibility:'RELEASED_ONLY'})
  });
  await new Promise((resolve,reject)=>app.once('error',reject).listen(0,'127.0.0.1',resolve));
  try {
    const child=spawn('python3',['-c',String.raw`
import json, os, sys
from playwright.sync_api import sync_playwright, expect
info=json.load(sys.stdin)
origin=info['origin']
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'))
    page=browser.new_page(viewport={'width':390,'height':844})
    page.set_default_timeout(15000)
    page.route('**/*', lambda route: route.continue_() if route.request.url.startswith(origin+'/') else route.abort())
    user=dict(id=info['subject'],aud='authenticated',app_metadata={},user_metadata={},created_at='2026-01-01T00:00:00Z')
    session=dict(access_token=info['token'],token_type='bearer',expires_in=1800,expires_at=4102444800,
                 refresh_token='synthetic-not-used',user=user)
    page.add_init_script("localStorage.setItem('core10.auth."+origin+"/auth/v1',"+json.dumps(json.dumps(session))+");"+
                         "localStorage.setItem('core10.language','BN');")
    page.goto(origin+'/#/o')
    expect(page.locator('.ap-tiles').first).to_be_visible(timeout=15000)
    posts=[]
    page.on('request', lambda request: posts.append(request.url.split('/')[-1]) if request.method=='POST' and '/api/v1/workspace/' in request.url else None)
    for path,sent,quantities in [('b/'+info['business']+'/stock/B22',{'business_id':info['business']},['150','10.5','0','24']),
                                 ('b/'+info['business']+'/s/'+info['site']+'/stock/S06',{'business_id':info['business'],'site_id':info['site']},['150','0','24'])]:
        with page.expect_response(origin+'/api/v1/workspace/stock_on_hand') as observed:
            page.goto(origin+'/#/'+path)
        assert observed.value.status==200
        assert observed.value.request.post_data_json['input']==sent
        assert len(observed.value.json()['rows'])==len(quantities)
        expect(page.locator('.ap-report-row')).to_have_count(len(quantities))
        shown=[n.translate(str.maketrans('০১২৩৪৫৬৭৮৯','0123456789')).split(' ')[0] for n in page.locator('.ap-report-row .ap-stock-balance').all_inner_texts()]
        assert sorted(shown)==sorted(quantities), shown
        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
        body=page.inner_text('#app')
        assert all(x not in body for x in ('stock_on_hand','ui_stock_report',info['business'],info['site'],'UTC'))
    # the screens only read: no stock command is posted from them
    assert all(not op.startswith('b04_') for op in posts), posts
    browser.close()
`],{stdio:['pipe','inherit','inherit']});
    const done=new Promise((resolve,reject)=>{
      child.once('error',reject);
      child.once('exit',code=>code===0?resolve():reject(new Error('Stock browser failed: '+code)));
    });
    child.stdin.end(JSON.stringify({origin:'http://127.0.0.1:'+app.address().port,business,site,token,subject}));
    await done;
  } finally { await new Promise(resolve=>app.close(resolve)); }
}
