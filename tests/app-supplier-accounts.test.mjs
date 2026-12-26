// R3 (#183, Center H-21.4 R3, H-21.5 reads, H-21.15; D-05). Throwaway synthetic database only; the restricted application login reads through the
// production route. The bills, payments and reversals are made by the real private writers of W2 (143) and W3 (144). SIMULATED in this database
// only: orders, receipts and the bank account are direct synthetic rows; app-supplier-payment walks the same way through the public commands. Checked here:
//   * a bill per site with what was paid and what is left; OPEN, PARTIAL, CLEARED; a bill over two sites is two rows;
//   * payables: only what still stands; an advance is its own row and is never taken off a bill;
//   * payments: a part per bill and site, the rest as an advance, a reversal by link; the bill it paid is open again;
//   * per site: the open bills equal the payable account, the money paid equals the bank account, to the last place;
//   * paging over 500 rows (copies of one real bill, written directly) tied to a snapshot; a payment made meanwhile does not disturb it; REPORT_CHANGED;
//   * a second legal entity and a second business each show only their own bills;
//   * the Owner at tenant, entity, business and site scope; staff (R-08) with one promoted finance action at its exact scope; a member without
//     one, an outsider and another tenant refused; no read writes a row; HELD without the live marker.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import test from 'node:test';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {moneyFixtures, ROUTE_MEMBERS} from '../ui/tests/lib-ui-money.mjs';
import {makeFixtures} from './lib-pg-fixtures.mjs';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';

if (process.argv.length===2) {
  test('R3 supplier bills, payables and payments equal the open items, the payable account and the bank account',()=>{
    const result=JSON.parse(execFileSync('python3',['-c',String.raw`
import sys, subprocess, tempfile
from pathlib import Path
sys.path.insert(0,'ui/tests')
import run_pg
with tempfile.TemporaryDirectory(prefix='core10-supplier-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_supplier')
        psql(run_pg.migration_sql(Path('migrations')),db='app_supplier')
        subprocess.run(['node','tests/app-supplier-accounts.test.mjs',str(sock),'app_supplier'],check=True)
    finally:
        subprocess.run([*run_pg.docker,'stop',cid],check=True,stdout=subprocess.DEVNULL,env=run_pg.env)
`],{encoding:'utf8'}));
    assert.equal(result.supplier,'pass');
  });
} else {
  await exercise(...process.argv.slice(2));
}

async function exercise(socketDir,database) {
  const members=['maker','owner','staff','clerk',...ROUTE_MEMBERS];
  const H=await uiHarness('r3',[...members,'outsider'],{socketDir,database});
  const {admin,w,bearer,verify,key,P,S}=H;
  try {
    const {A,B}=await H.setup({A:members,B:['outsider']});
    await H.normalMode();
    const fixture=moneyFixtures(H,A);
    const {PostJournal:policy}=await fixture.routeMoney(['PostJournal']);
    const entity=await fixture.entity();
    const now=()=>new Date().toISOString();
    const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify));
    const call=async(who,op,input,extra={})=>route({method:'POST',path:'/api/v1/workspace/'+op,
      authorization:await bearer(who),body:{tenant_id:A.T,scope_id:A.R,input,...extra}});
    const done=async(who,op,input)=>{const r=await call(who,op,input,{idempotency_key:key(op)});assert.equal(r.status,200,op+' '+JSON.stringify(r.body));return r.body.receipt;};
    const {seedEvidence}=makeFixtures(admin,P.maker);
    const evidence=async()=>(await seedEvidence(A.T,A.R,A.vf,{key:key('ev'),body:JSON.stringify({synthetic:randomUUID()})})).artifact;

    // ---- one business of the entity with two sites, an item, a supplier, accounts and an open period
    const grantAt=(who,action,scope)=>admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
      VALUES (${randomUUID()},${A.T},1,${A.vf},${A.vf},${A.m[who]},${action},${scope},NULL,NULL,${A.vf},NULL,NULL,'ALLOW')`;
    const business=randomUUID(),businessScope=randomUUID(),entityScope=randomUUID(),profile=randomUUID();
    await admin.begin(async tx=>{
      await tx`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${profile},1,now(),now(),'synthetic-supplier',
        ${tx.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
          parameters:{profile_key:'synthetic-supplier',required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:randomUUID()}})},'READY')`;
      await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${entityScope},${A.T},'ENTITY',${entity},now()-interval '1 day')`;
      await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key)
        VALUES (${business},${A.T},1,now(),now(),'Synthetic bakery',${profile},'ACTIVE','setup-supplier')`;
      await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to)
        VALUES (${randomUUID()},${A.T},1,now(),now(),${business},${entity},'2025-01-01T00:00:00Z',NULL)`;
      await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from,valid_to) VALUES (${businessScope},${A.T},'BUSINESS',${entity},${business},'2025-01-01T00:00:00Z',NULL)`;
    });
    for(const action of ['CreateSite','ConfigureLocation','RegisterItem','RegisterParty'])await A.grant('owner',action);
    const site=async code=>{const id=(await done('owner','create_site',{business_id:business,site_name:'Synthetic '+code,site_kind:'SHOP',site_code:code,effective_from:now()})).site_id;
      return {id,shelf:(await done('owner','configure_location',{site_id:id,location_code:'SHELF-'+code,location_kind:'STORE',effective_from:now()})).location_id};};
    const one=await site('ONE'), two=await site('TWO');
    const [{id:kg}]=await admin`SELECT api._publish_synthetic_unit(${A.T}::uuid,'kg','MASS',3) AS id`;
    const flour=(await done('owner','register_item',{item_name:'Synthetic flour',item_kind:'GOODS',base_uom_id:kg})).item_id;
    const party=async party_name=>(await done('owner','register_party',{party_name,role_key:'supplier'})).party_id;
    const mills=await party('Synthetic Mills'), traders=await party('Synthetic Traders');
    for(const [action,handler] of [['SetBusinessItemProfile','set_business_item_profile'],['PostJournal','post_journal']]){
      const [{m,state}]=await admin`SELECT handler_migration AS m, state FROM iam.grantable_action WHERE action_key=${action}`;
      if(state==='HELD')await admin`SELECT iam._promote_grantable_action(${action},${handler},${m},'142')`;
    }
    await grantAt('owner','SetBusinessItemProfile',businessScope);
    await H.as('owner',tx=>tx`SELECT * FROM api.set_business_item_profile(${S('owner')},${A.T}::uuid,${tx.json({business_id:business,item_id:flour,expected_revision:0,
      effective_from:new Date(Date.now()+200).toISOString(),roles:['RAW_MATERIAL'],can_buy:true,can_sell:false,can_stock:true,can_manufacture:false,can_rent:false,can_maintain:false,
      accounting_class:'INVENTORY',tracking_mode:'BULK',expiry_required:false,valuation_method:'MOVING_AVERAGE',negative_stock_allowed:false,stock_uom_id:kg,purchase_uom_id:kg,sales_uom_id:kg})},${key('p')})`);
    await fixture.period(entity,'2020-01-01','2035-12-31');
    const account=(code,kind)=>admin`SELECT api._publish_synthetic_account(${A.T}::uuid,${entity}::uuid,${code},${kind},NULL::text) AS id`.then(r=>r[0].id);
    const inventory=await account('1300','ASSET'),grni=await account('2100','LIABILITY'),payable=await account('2000','LIABILITY'),bankLedger=await account('1000','ASSET'),advance=await account('1500','ASSET');
    const method=randomUUID();
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
      await tx`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
        VALUES (${method},${A.T},'method_version_ref','moving-average/1',${A.R},'v1',${randomUUID()},${'d'.repeat(64)},${randomUUID()},'2025-01-01T00:00:00Z',NULL)`;});
    for(const t of ['pur.purchase_order','pur.purchase_line','pur.receipt_evidence','pur.receipt_line'])
      await admin.unsafe(`ALTER TABLE ${t} DROP CONSTRAINT IF EXISTS ${t.split('.')[1]}_unadmitted`);
    const bank=randomUUID(),paper=await evidence();
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;       // its producer (147) is tested in app-supplier-payment
      await tx`INSERT INTO pay.bank_account (id,tenant_id,entity_id,account_alias,currency,masked_reference,state,ledger_account_id)
        VALUES (${bank},${A.T},${entity},'synthetic-bank','XTS','****0001','ACTIVE',${bankLedger})`;});
    await new Promise(resolve=>setTimeout(resolve,700));

    // ---- order, receipt and stock at the given sites, then the bill through the W2 writer
    const occ=async()=>{const id=randomUUID();await admin`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (${id},${A.T},1,now(),now(),'pur.synthetic',${id},${'0'.repeat(64)},${P.owner},now(),now(),'RECORDED')`;return id;};
    const DUE=new Date(Date.now()+30*86400000).toISOString().slice(0,10),TODAY=now().slice(0,10);
    const bill=async(number,supplier,parts)=>{       // parts: [site, kg]; 60 a kilogram
      const po=randomUUID(),line=randomUUID(),receipt=randomUUID(),got=await occ(),qty=parts.reduce((n,[,q])=>n+q,0),rows=[];
      // the engine's own writers (135, 137) are tested in app-goods-receipt; here the rows only stand there for the bill
      await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
        await tx`INSERT INTO pur.purchase_order (id,tenant_id,version,created_at,updated_at,supplier_id,entity_id,order_code,currency,approved_limit,state)
        VALUES (${po},${A.T},1,now(),now(),${supplier},${entity},${'PO-'+number},'XTS','1000000','PART_RECEIVED')`;
        await tx`INSERT INTO pur.purchase_line (id,tenant_id,version,created_at,updated_at,po_id,line_no,item_id,description,qty,uom_id,unit_price)
        VALUES (${line},${A.T},1,now(),now(),${po},1,${flour},'Synthetic order line',${qty},${kg},'60')`;
        await tx`INSERT INTO pur.receipt_evidence (id,tenant_id,version,created_at,updated_at,po_id,occurrence_id,actual_at,evidence_ref,state)
        VALUES (${receipt},${A.T},1,clock_timestamp(),clock_timestamp(),${po},${got},clock_timestamp(),${randomUUID()},'RECORDED')`;
        for(const [n,[place,q]] of parts.entries()){
          const id=randomUUID();rows.push({receipt_line_id:id,quantity:String(q),uom_id:kg});
          await tx`INSERT INTO pur.receipt_line (id,tenant_id,parent_id,line_no,po_line_id,qty_received,uom_id,lot_code,inspection_ref,location_id,condition,base_qty)
            VALUES (${id},${A.T},${receipt},${n+1},${line},${q},${kg},NULL,NULL,${place.shelf},'ACCEPTED',${q})`;
        }});
      for(const [n,[place,q]] of parts.entries()){
        await admin`SELECT api._post_stock_movement(${A.T}::uuid,${got}::uuid,${'pur.receipt_line:'+(n+1)},${policy}::uuid,clock_timestamp(),${admin.json({direction:'RECEIPT',entity_id:entity,business_id:business,
          location_id:place.shelf,item_id:flour,qty:String(q),uom_id:kg,inventory_account_id:inventory,offset_account_id:grni,method_version_ref:method,value:String(q*60)})}::jsonb,NULL::uuid)`;
      }
      const [{r}]=await admin`SELECT api._post_supplier_invoice_match(${A.T}::uuid,${await occ()}::uuid,${policy}::uuid,clock_timestamp(),${admin.json({po_id:po,supplier_id:supplier,invoice_number:number,
        invoice_date:TODAY,currency:'XTS',receipt_ids:[receipt],invoice_lines:[{po_line_id:line,qty:String(qty),unit_price:'60',tax_amount:'0',receipt_allocations:rows}]})}::jsonb,
        ${admin.json({payable_account_id:payable,due_date:DUE})}::jsonb) AS r`;
      assert.equal(r.state,'MATCHED',JSON.stringify(r));
      return Object.fromEntries(r.open_items.map(i=>[i.site_id,i.open_item_id]));
    };
    const pay=async(reference,supplier,pairs,amount,spare=one)=>{const [{r}]=await admin`SELECT api._post_supplier_payment(${A.T}::uuid,${await occ()}::uuid,${policy}::uuid,
        ${admin.json({bank_account_id:bank,party_id:supplier,amount,currency:'XTS',direction:'OUTFLOW',actual_at:new Date(Date.now()-1).toISOString(),external_ref:reference,evidence_id:paper})}::jsonb,
        ${admin.json(pairs.map(([open_item_id,a])=>({open_item_id,amount:a})))}::jsonb,
        ${admin.json({bank_ledger_account_id:bankLedger,...(Number(amount)>pairs.reduce((n,[,a])=>n+Number(a),0)?{advance_account_id:advance,business_id:business,site_id:spare.id}:{})})}::jsonb) AS r`;return r;};

    const [bills,payables,payments]=['supplier_bills','supplier_payables','supplier_payments'];
    const entire={business_id:business}, atOne={business_id:business,site_id:one.id};
    const read=async(op,input=entire,who='maker',scope_id=A.R)=>{const r=await call(who,op,input,{scope_id});assert.equal(r.status,200,op+JSON.stringify(r.body));return r.body;};
    for(const op of [bills,payables,payments])assert.deepEqual([(await read(op)).rows,(await read(op)).complete],[[],true]);

    // ---- a bill of 600 over two sites (240 + 360), one of 300, one of another supplier; a payment of 700 on the first two; a reversal
    const first=await bill('INV-1',mills,[[one,4],[two,6]]);
    const second=await bill('INV-2',mills,[[one,5]]);
    const last=(await bill('T-9',traders,[[two,1]]))[two.id];
    const paid=await pay('BANK-1',mills,[[first[one.id],'240'],[first[two.id],'100'],[second[one.id],'300']],'700');
    const z=n=>n.toFixed(8);
    const shape=b=>b.rows.map(r=>[r.kind,r.supplier_label,r.bill_number,r.site_label,r.amount,r.paid,r.open,r.state]);
    const T=['Synthetic ONE','Synthetic TWO'],byKey=(x,y)=>JSON.stringify(x)<JSON.stringify(y)?-1:1;
    assert.deepEqual(shape(await read(bills)).sort(byKey),[
      ['BILL','Synthetic Mills','INV-1',T[0],z(240),z(240),z(0),'CLEARED'],['BILL','Synthetic Mills','INV-1',T[1],z(360),z(100),z(260),'PARTIAL'],
      ['BILL','Synthetic Mills','INV-2',T[0],z(300),z(300),z(0),'CLEARED'],['BILL','Synthetic Traders','T-9',T[1],z(60),z(0),z(60),'OPEN']]);
    const owed=await read(payables);
    assert.deepEqual(shape(owed).sort(byKey),[['ADVANCE','Synthetic Mills',null,T[0],z(60),z(0),z(60),'OPEN'],
      ['BILL','Synthetic Mills','INV-1',T[1],z(360),z(100),z(260),'PARTIAL'],['BILL','Synthetic Traders','T-9',T[1],z(60),z(0),z(60),'OPEN']]);
    const inv1=owed.rows.find(r=>r.bill_number==='INV-1');
    assert.deepEqual([inv1.bill_date,inv1.due_date,inv1.currency,inv1.entity_label,inv1.supplier_id],[TODAY,DUE,'XTS','Synthetic Trading Ltd',mills]);
    const flow=b=>b.rows.map(r=>[r.kind,r.bill_number,r.site_label,r.amount,r.bank_reference]).sort(byKey);
    assert.deepEqual(flow(await read(payments)),[['ADVANCE',null,T[0],z(60),'BANK-1'],['PAYMENT','INV-1',T[0],z(240),'BANK-1'],['PAYMENT','INV-1',T[1],z(100),'BANK-1'],['PAYMENT','INV-2',T[0],z(300),'BANK-1']]);

    // The payment of INV-2 was for the wrong bill: reversed by link. The bill is open again, the money stands as an advance, no new money left.
    const wrong=paid.allocations.find(x=>x.open_item_id===second[one.id]).allocation_id;
    await admin`SELECT api._reverse_supplier_payment_allocation(${A.T}::uuid,${await occ()}::uuid,${policy}::uuid,clock_timestamp(),${admin.json({allocation_id:wrong,reversal_amount:'300',currency:'XTS',
      reason:'Synthetic wrong bill',evidence_id:paper,review_id:randomUUID(),allocation_kind:'FIN_OPEN_ITEM'})}::jsonb,${admin.json({advance_account_id:advance})}::jsonb)`;
    assert.deepEqual(shape(await read(payables,atOne)).sort(byKey),[['ADVANCE','Synthetic Mills',null,T[0],z(300),z(0),z(300),'OPEN'],['ADVANCE','Synthetic Mills',null,T[0],z(60),z(0),z(60),'OPEN'],
      ['BILL','Synthetic Mills','INV-2',T[0],z(300),z(0),z(300),'OPEN']]);
    const moved=await read(payments);
    assert.equal(moved.rows.length,5);
    const back=moved.rows.find(r=>r.kind==='REVERSAL');
    assert.deepEqual([back.reverses_id,back.bill_number,back.amount,back.bank_reference],[wrong,'INV-2',z(300),'BANK-1']);
    assert.ok(moved.rows.every(r=>Date.parse(r.paid_at)>0));

    // Per site: the open bills equal the payable account, advances the advance account, and the money paid the bank account.
    const units=text=>BigInt(text.replace('.','')), total=(rows,kinds,field)=>rows.filter(r=>kinds.includes(r.kind)).reduce((n,r)=>n+units(r[field]),0n);
    for(const place of [one,two]){
      const at={business_id:business,site_id:place.id},balance=async id=>units((await admin`SELECT coalesce(sum(credit_base-debit_base),0)::numeric(38,8)::text b FROM fin.journal_line
        WHERE account_id=${id} AND site_id=${place.id}`)[0].b);
      const [b,p,m]=[(await read(bills,at)).rows,(await read(payables,at)).rows,(await read(payments,at)).rows];
      assert.equal(total(b,['BILL'],'open'),await balance(payable));
      assert.equal(total(p,['BILL'],'open'),await balance(payable));
      assert.equal(-total(p,['ADVANCE'],'open'),await balance(advance));
      assert.equal(total(m,['PAYMENT','ADVANCE'],'amount'),await balance(bankLedger));
      assert.ok([...b,...p,...m].every(r=>r.site_id===place.id));
    }

    // ---- who reads
    const [{id:leaf}]=await admin`SELECT id FROM iam.scope_registry WHERE tenant_id=${A.T} AND site_id=${one.id} AND scope_kind='SITE'`;
    await grantAt('staff','MatchSupplierInvoice',businessScope);
    await grantAt('clerk','PostJournal',leaf);
    const foreign=randomUUID();
    await admin`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key)
      SELECT ${foreign},${B.T},1,now(),now(),'Synthetic neighbour',profile_version_id,'ACTIVE','setup-foreign' FROM org.business WHERE id=${business}`;
    const before=await H.census();
    for(const op of [bills,payables,payments]){
      const whole=(await read(op)).rows,part=(await read(op,atOne)).rows;
      assert.deepEqual(part,whole.filter(r=>r.site_id===one.id));
      for(const scope of [entityScope,businessScope])assert.deepEqual((await read(op,entire,'maker',scope)).rows,whole);
      assert.deepEqual((await read(op,atOne,'maker',leaf)).rows,part);
      assert.deepEqual((await read(op,entire,'staff',businessScope)).rows,whole);
      assert.deepEqual((await read(op,atOne,'clerk',leaf)).rows,part);
      for(const [who,input,scope_id] of [['staff',atOne,businessScope],['staff',atOne,leaf],['staff',entire,A.R],['clerk',entire,leaf],['clerk',{business_id:business,site_id:two.id},leaf],['clerk',atOne,A.R],
        ['owner',entire,businessScope],['owner',entire,A.R],['outsider',entire,A.R],['maker',{business_id:business,site_id:two.id},leaf],['maker',{business_id:foreign},A.R]])
        assert.equal((await call(who,op,input,{scope_id})).status,403,op+who+JSON.stringify(input));
      assert.equal((await call('maker',op,entire,{tenant_id:B.T,scope_id:B.R})).status,403);
      assert.equal((await call('maker',op,{...entire,page:1})).status,400);
    }
    assert.deepEqual(H.delta(before,await H.census()),{});

    // ---- more than one page. The payment below is made between the two pages.
    // Rows enough for two pages: copies of one real bill, written directly. Only the number of rows matters from here on.
    const unpaid={[bills]:(await bill('T-10',traders,[[two,1]]))[two.id],[payables]:last};
    const copies=(count,place={},owner={})=>admin.begin(async tx=>{
      await tx`SET LOCAL session_replication_role=replica`;
      await tx`CREATE TEMP TABLE copies ON COMMIT DROP AS SELECT n,gen_random_uuid() occ,gen_random_uuid() journal,gen_random_uuid() line FROM generate_series(1,${count}::int) n`;
      const copy=(table,from,change,fixed={})=>tx.unsafe(`INSERT INTO ${table} SELECT r.* FROM ${table} t CROSS JOIN copies c
        CROSS JOIN LATERAL jsonb_populate_record(NULL::${table},to_jsonb(t)||jsonb_build_object(${change})||$2::jsonb) r WHERE ${from}`,[last,fixed]);
      const line=`(SELECT journal_line_id FROM fin.open_item WHERE id=$1)`,journal=`(SELECT journal_id FROM fin.journal_line WHERE id=${line})`,
        occurrence=`(SELECT occurrence_id FROM fin.journal WHERE id=${journal})`;
      await copy('ops.occurrence',`t.id=${occurrence}`,`'id',c.occ,'origin_id',c.occ`);
      await copy('pur.invoice_match',`t.occurrence_id=${occurrence}`,`'id',gen_random_uuid(),'occurrence_id',c.occ,'invoice_number','M-'||c.n||'-'||left(c.occ::text,8)`);
      await copy('fin.journal',`t.id=${journal}`,`'id',c.journal,'occurrence_id',c.occ`,owner);
      await copy('fin.journal_line',`t.id=${line}`,`'id',c.line,'journal_id',c.journal`,place);
      await copy('fin.open_item','t.id=$1',`'id',gen_random_uuid(),'journal_line_id',c.line`,owner);
    });
    await copies(499);
    const meanwhile={[bills]:504,[payables]:505};       // 504 bills; then one bill more, two cleared ones less and two advances
    for(const op of [bills,payables]){
      const page=await read(op);
      assert.deepEqual([page.rows.length,page.complete,page.next_page],[500,false,1]);
      const pinned={...entire,as_of:page.as_of,snapshot:page.snapshot};
      await pay('BANK-'+op,traders,[[unpaid[op],'60']],'60');
      await bill('LATE-'+op,traders,[[two,1]]);
      const rest=await read(op,{...pinned,page:1});
      const all=[...page.rows,...rest.rows];
      assert.equal(rest.next_page,null);
      assert.equal(new Set(all.map(r=>r.id)).size,all.length);
      assert.equal(all.length,meanwhile[op]);
      assert.equal((await call('maker',op,{...pinned,site_id:one.id})).body.reason,'REPORT_CHANGED');
      assert.equal((await call('maker',op,{...pinned,snapshot:'0'.repeat(64)})).body.reason,'REPORT_CHANGED');
    }
    // A bill or a payment recorded before the first page but committed after it: the pages no longer belong together.
    {
      const early=await read(bills);
      await copies(1,{},{created_at:early.as_of,updated_at:early.as_of});
      assert.equal((await call('maker',bills,{...entire,as_of:early.as_of,snapshot:early.snapshot})).body.reason,'REPORT_CHANGED');
      const page=await read(bills),pinned={...entire,as_of:page.as_of,snapshot:page.snapshot};
      assert.equal((await read(bills,pinned)).snapshot,page.snapshot);
      await admin.begin(async tx=>{
        await tx`SET LOCAL session_replication_role=replica`;
        await tx`INSERT INTO fin.open_item_allocation SELECT r.* FROM fin.open_item_allocation o CROSS JOIN LATERAL jsonb_populate_record(NULL::fin.open_item_allocation,
          to_jsonb(o)||jsonb_build_object('id',${randomUUID()}::uuid,'open_item_id',${second[one.id]}::uuid,'allocation_slot','pay.allocation:late')) r WHERE o.id=${paid.allocations[0].allocation_id}`;
      });
      assert.equal((await call('maker',bills,pinned)).body.reason,'REPORT_CHANGED');
    }

    // ---- another legal entity of the business, and another business of the entity: one copied bill each
    const entity2=await fixture.entity('Synthetic Second Ltd'),scope2=randomUUID(),business2=randomUUID();
    await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${scope2},${A.T},'ENTITY',${entity2},now()-interval '1 day')`;
    await admin.begin(async tx=>{
      await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key)
        VALUES (${business2},${A.T},1,now(),now(),'Synthetic workshop',${profile},'ACTIVE','setup-supplier-2')`;
      await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to)
        VALUES (${randomUUID()},${A.T},1,now(),now(),${business2},${entity},'2025-01-01T00:00:00Z',NULL)`;
      await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from,valid_to) VALUES (${randomUUID()},${A.T},'BUSINESS',${entity},${business2},'2025-01-01T00:00:00Z',NULL)`;
    });
    const three=(await done('owner','create_site',{business_id:business2,site_name:'Synthetic THREE',site_kind:'WORKSHOP',site_code:'THREE',effective_from:now()})).site_id;
    const everyBill=async(input,scope)=>{const page=await read(bills,input,'maker',scope);return page.complete?page.rows:[...page.rows,...(await read(bills,{...input,as_of:page.as_of,snapshot:page.snapshot,page:1},'maker',scope)).rows];};
    const had=(await everyBill(entire,A.R)).length;
    await copies(1,{},{entity_id:entity2});
    await copies(1,{business_id:business2,site_id:three});
    assert.equal((await everyBill(entire,A.R)).length,had+1);
    assert.equal((await everyBill(entire,entityScope)).length,had);
    assert.deepEqual((await everyBill(entire,scope2)).map(r=>r.entity_label),['Synthetic Second Ltd']);
    assert.deepEqual((await everyBill({business_id:business2},A.R)).map(r=>r.site_label),['Synthetic THREE']);
    // who enters bills or payments does so at the legal entity: at that scope he reads the businesses and sites of that entity, and of no other
    const at=(who,input,scope,op=bills)=>call(who,op,input,{scope_id:scope});
    for(const scope of [entityScope,scope2])assert.equal((await at('staff',entire,scope)).status,403,'before the grant');
    await grantAt('staff','AllocateOpenItem',entityScope);await grantAt('clerk','PostJournal',entityScope);await grantAt('clerk','RecordManualBankTender',scope2);
    for(const op of [bills,payables,payments])for(const input of [entire,atOne,{business_id:business2},{business_id:business2,site_id:three}]){
      const mine=await at('staff',input,entityScope,op),his=await at('maker',input,entityScope,op);
      assert.equal(mine.status,200,op+JSON.stringify(input));
      assert.deepEqual([mine.body.rows,mine.body.complete],[his.body.rows,his.body.complete]);
    }
    assert.ok((await at('staff',entire,entityScope)).body.rows.every(r=>r.entity_label==='Synthetic Trading Ltd'));
    for(const [who,input,scope] of [['clerk',entire,entityScope],['clerk',entire,scope2],['clerk',{business_id:business2},scope2],['staff',entire,scope2],['staff',{business_id:foreign},entityScope],
      ['staff',{business_id:business,site_id:three},entityScope],['staff',{business_id:randomUUID()},entityScope],['staff',entire,A.R]])
      assert.equal((await at(who,input,scope)).status,403,who+JSON.stringify(input));
    // the second entity gets a business of its own: its people read that one, and still not the first entity's
    const business3=randomUUID();
    await admin`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key)
      VALUES (${business3},${A.T},1,now(),now(),'Synthetic second shop',${profile},'ACTIVE','setup-supplier-3')`;
    await admin`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to)
      SELECT ${randomUUID()},tenant_id,1,now(),now(),${business3},${entity2},'2025-01-01T00:00:00Z',NULL FROM org.business WHERE id=${business}`;
    const own=await at('clerk',{business_id:business3},scope2);
    assert.deepEqual([own.status,own.body.rows],[200,[]]);
    assert.equal((await at('clerk',entire,scope2)).status,403);

    // ---- without the live synthetic marker
    await admin.unsafe('ALTER ROLE c10_synthetic_provisioner LOGIN');
    try{
      for(const op of [bills,payables,payments]){
        const dead=await call('maker',op,entire);
        assert.deepEqual([dead.status,dead.body.reason],[409,'SYNTHETIC_CONTEXT_REQUIRED']);
        assert.equal((await call('outsider',op,entire)).status,403);
      }
    }finally{await admin.unsafe('ALTER ROLE c10_synthetic_provisioner NOLOGIN');}
    console.log(JSON.stringify({supplier:'pass'}));
  } finally { await w.end(); await admin.end(); }
}
