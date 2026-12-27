// The home of a business (H-21.38 (3), (5), migration ui_business_home) through the public route, on the demo workspace as Protected DEV has it, with its five people
// and no other: the Owner, the approver, the clerk, the registrar and the checker of the option 'demo members' (162, 173). Before every step of slice 1 the read must
// say whose turn it is, to that person and to the Owner, and the person it names then does exactly that through the route. The figures are held against the reports
// that list the same rows. SYNTHETIC data only; what is set up by hand is named where it is done.
import assert from 'node:assert/strict';
import {createHash,randomUUID as uuid} from 'node:crypto';
import test from 'node:test';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';
import {DEMO_KEY,demoWorkspace,registerMethod,withPostgres} from '../ui/tests/lib-ui-money.mjs';

if (process.argv.length===2) test('the home of the demo bakery says what it has, what it owes and whose turn it is, from the first rule to the books',()=>{
  assert.deepEqual(withPostgres('tests/app-business-home.test.mjs',[]),{ok:true});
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
    const sites=Object.fromEntries((await admin`SELECT s.site_code code,s.id,c.id scope,l.id place,l.location_code store,s.name FROM org.site s JOIN iam.scope_registry c ON c.site_id=s.id AND c.scope_kind='SITE'
      JOIN org.location l ON l.site_id=s.id WHERE s.tenant_id=${T}`).map(r=>[r.code,r])),one=sites['DEMO-1'],two=sites['DEMO-2'];
    const items=Object.fromEntries((await admin`SELECT i.name,i.id,i.item_code code,i.base_uom_id uom,u.unit_code unit FROM mdm.item i JOIN mdm.unit u ON u.id=i.base_uom_id WHERE i.tenant_id=${T}`).map(r=>[r.name,r]));
    const [{supplier}]=await admin`SELECT id supplier FROM mdm.party WHERE tenant_id=${T}`;
    const flour=items['ডেমো ময়দা'.normalize('NFC')],egg=items['ডেমো ডিম'.normalize('NFC')];

    const here={business_id:business},PART={owner:'OWNER',demo_approver:'APPROVER',demo_clerk:'CLERK',registrar:'REGISTRAR',checker:'CHECKER'};
    const home=(who='owner')=>read(who,'business_home',here),step=async(who,k)=>(await home(who)).steps.find(s=>s.key===k);
    // the steps of slice 1; the rest of the day is walked in tests/app-home-day.test.mjs
    const states=async(who='owner')=>(await home(who)).steps.slice(0,7).map(s=>s.state+(s.after?':'+s.after:'')).join(' ');
    // whose turn it is: the person himself is told it is his, the Owner is told whom it waits for
    const turn=async(k,task,op,who)=>{const mine=await step(who,k);assert.deepEqual([mine.state,mine.task,mine.op,mine.waits_on],['YOURS',task,op,[]],who+' '+JSON.stringify(mine));
      await same();
      if(who!=='owner'){const his=await step('owner',k);assert.deepEqual([his.state,his.task,his.op,his.waits_on,his.give],['WAITING',task,op,[PART[who]],undefined],JSON.stringify(his));}};
    // the approvals the home counts as open are those the pages offer the Owner (api._ui_open_requests, 154)
    const same=async()=>{for(const a of ['ApproveOpening','AuthorizePurchase','RecordManualBankTender']){
      const [{mine,pages}]=await H.as('owner',async tx=>{await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${T},true)`;return tx.unsafe(`SELECT ARRAY(SELECT request_id||':'||approved FROM api._ui_open_effects($1,$2) ORDER BY 1) mine,
        ARRAY(SELECT request_id||':'||(state='APPROVED') FROM api._ui_open_requests($3,$1,$2) ORDER BY 1) pages`,[T,a,S('owner')]);},admin);assert.deepEqual(mine,pages,a);}};
    // the stock, the debts and the orders as the reports list them, added up here
    const sum=rows=>rows.reduce((n,x)=>n+Number(x),0);
    const agree=async()=>{
      const {figures:f}=await home(),value=(await read('owner','stock_valuation',here)).rows,owes=(await read('owner','supplier_payables',here)).rows,orders=(await read('owner','purchase_orders')).rows.filter(o=>['ORDERED','PART_RECEIVED'].includes(o.state));
      assert.deepEqual(f.stock.map(x=>[x.currency,Number(x.value)]),value.length?[['BDT',sum(value.map(r=>r.value))]]:[]);
      const bills=owes.filter(r=>r.kind==='BILL'),ahead=owes.filter(r=>r.kind==='ADVANCE');
      assert.deepEqual(f.owed.map(x=>[x.currency,Number(x.owed),x.bills,Number(x.paid_ahead)]),owes.length?[['BDT',sum(bills.map(r=>r.open)),bills.length,sum(ahead.map(r=>r.open))]]:[]);
      assert.deepEqual([f.orders.open,f.orders.part_received,f.orders.amounts.map(x=>[x.currency,Number(x.total)])],
        [orders.length,orders.filter(o=>o.state==='PART_RECEIVED').length,orders.length?[['BDT',sum(orders.map(o=>o.total))]]:[]]);
      return f;};
    const review=async request=>{const r=(await read('demo_approver','reviews')).rows.find(x=>x.id===request);assert.ok(r,'the approver sees the request');
      await done('demo_approver','review_approve',{request_id:request,expected_request_version:Number(r.request_version),review_stage_key:r.stage_key,request_payload_hash:r.request_payload_hash,
        route_version_id:r.route_version_id,stage_assignment_id:r.stage_assignment_id,reason:'কাল্পনিক: মিলিয়ে দেখা হয়েছে'});};

    // ======================================================================== who may read it at all
    const first=await home();
    assert.deepEqual([first.business_id,first.entity_businesses,first.figures],[business,1,{stock:[],owed:[],orders:{open:0,part_received:0,amounts:[]}}]);
    assert.ok(first.business_label&&first.entity_label&&!Number.isNaN(Date.parse(first.as_of)));
    assert.deepEqual(first.steps.map(s=>[s.no,s.key]),[[1,'price_rule'],[2,'opening'],[3,'order'],[4,'receipt'],[5,'bill'],[6,'payment'],[7,'books'],
      [8,'expense'],[9,'making'],[10,'transfer'],[11,'sale'],[12,'sale_back'],[13,'day_end']]);
    assert.equal(await states(),'YOURS LATER:price_rule YOURS LATER:price_rule LATER:receipt LATER:bill LATER:opening');
    for(const who of ['demo_clerk','demo_approver'])assert.equal((await home(who)).figures,null,who+' gets no figure');
    // the registrar and the checker are members without a right in the workspace; a stranger is no member; another place than the workspace root is refused
    for(const who of ['registrar','stranger'])await refused(call(who,'business_home',here),403);
    for(const scope of [leaf,one.scope])await refused(call('owner','business_home',here,scope),403);
    await refused(call('owner','business_home',{business_id:uuid()}),403);
    await refused(call('owner','business_home',{}),400);
    // the right counts only at a place of this business: a member who receives goods for another business is refused here
    await done('owner','add_member',{principal_id:P.visitor});
    const other=await admin.begin(async tx=>{   // FIXTURE: a second business, of another legal entity
      const e=uuid(),b=uuid();
      await tx`SET LOCAL session_replication_role=replica`;
      await tx`INSERT INTO org.legal_entity SELECT (jsonb_populate_record(x,jsonb_build_object('id',${e}::text,'legal_name','Synthetic other company','setup_key','synthetic-other'))).* FROM org.legal_entity x WHERE x.id=${entity}`;
      await tx`INSERT INTO org.business SELECT (jsonb_populate_record(x,jsonb_build_object('id',${b}::text,'name','Synthetic other business','setup_key','synthetic-other'))).* FROM org.business x WHERE x.id=${business}`;
      const [be]=await tx`SELECT string_agg(quote_ident(column_name),',') c FROM information_schema.columns WHERE table_schema='org' AND table_name='business_entity' AND is_generated='NEVER'`;
      await tx.unsafe(`INSERT INTO org.business_entity (${be.c}) SELECT ${be.c} FROM jsonb_populate_record(NULL::org.business_entity,(SELECT to_jsonb(x)-'association_period'||$1::text::jsonb FROM org.business_entity x WHERE x.business_id=$2))`,
        [JSON.stringify({id:uuid(),business_id:b,entity_id:e}),business]);
      return {e,b};});
    await refused(call('visitor','business_home',here),403);
    const give=async(who,action_key,place_id)=>done('owner',place_id?'grant_authority_below_root':'grant_authority',{subject_id:P[who],action_key,...(place_id?{place_id}:{}),valid_from:now(-25),valid_to:now(7200000),effect:'ALLOW',delegable:false});
    const ended=(action,at)=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE iam.authority_grant SET revoked_at=${at} WHERE tenant_id=${T} AND action_key=${action}`;});
    // K-195 (5): an approval counts only while who gave it may approve. When he may not, the step is to ask, as before the request, and the page says so
    const lapsed=async(k,op,who,shown)=>{await ended('ReviewAction',new Date());const s=await step(who,k),seen=await shown();await ended('ReviewAction',null);assert.deepEqual([s.op,seen],[op,['ASK_AGAIN',null]],k);
      assert.notEqual((await step(who,k)).op,op);assert.equal((await shown())[0],'APPROVED');};
    await give('visitor','RegisterParty',leaf);                       // a right, but none of these steps
    await refused(call('visitor','business_home',here),403);
    await give('visitor','MatchSupplierInvoice',leaf);
    assert.equal((await home('visitor')).figures,null);
    await refused(call('visitor','business_home',{business_id:other.b}),403);
    assert.deepEqual((await read('owner','business_home',{business_id:other.b})).entity_businesses,1);

    // ======================================================================== 1. the price rule: nobody can start, so the Owner gives the missing rights to the clerk, and the clerk starts
    const gap=await step('owner','price_rule');
    assert.deepEqual([gap.state,gap.task,gap.op,gap.then,gap.waits_on],['YOURS','GIVE_RIGHT','grant_authority','record_release_evidence',[]]);
    assert.deepEqual([gap.give.to,gap.give.to_id,gap.give.rights.map(r=>[r.action_key,r.place_id,r.place_kind])],
      ['CLERK',P.demo_clerk,['RegisterRuleDefinitionEvidence','RecordEvidence','RegisterRuleDefinition'].map(a=>[a,R,'TENANT'])]);
    const waits=await step('demo_clerk','price_rule');assert.deepEqual([waits.state,waits.waits_on,waits.give],['WAITING',['OWNER'],undefined]);
    for(const r of gap.give.rights)await give('demo_clerk',r.action_key);
    await turn('price_rule','PROOF','record_release_evidence','demo_clerk');
    // the method route, each step only after the read has named its person (ui/tests/lib-ui-money.mjs)
    const TASK={review_capability_registration:'PROOF_REVIEW',register_capability:'PROOF_REGISTER',record_release_evidence:'PROOF',request_method_definition:'REQUEST',register_method_definition:'REGISTER'},seen=[];
    const told=async(who,op,input,scope)=>{if(TASK[op]){seen.push(op);
        // who reviewed the proof does not register it, also when he may. FIXTURE: a second platform right for the one who reviewed
        if(op==='register_capability'){const other=who==='registrar'?'checker':'registrar';
          await admin`INSERT INTO sas.platform_authority_grant SELECT (jsonb_populate_record(g,jsonb_build_object('id',${uuid()}::text,'principal_id',${P[other]}::text))).* FROM sas.platform_authority_grant g WHERE g.principal_id=${P[who]} AND g.capability_key='RegisterCapability'`;
          const his=await step(other,'price_rule').catch(()=>null);assert.equal(his,null,'the platform person has no right in the workspace, so no home');}
        // only who asked registers the rule, also when another member holds the right
        if(op==='register_method_definition'){await give('visitor','RegisterRuleDefinition');assert.equal((await step('visitor','price_rule')).state,'WAITING');}
        if(['registrar','checker'].includes(who)){const his=await step('owner','price_rule');assert.deepEqual([his.state,his.task,his.op,his.waits_on],['WAITING',TASK[op],op,[PART[who]]],JSON.stringify(his));}
        else await turn('price_rule',TASK[op],op,who);
        if(op==='register_method_definition')await lapsed('price_rule','request_method_definition',who,async()=>{const r=(await read(who,'method_definitions',{})).rows.find(x=>x.kind==='REQUEST');return [r.state,r.approval_id];});}
      const receipt=await done(who,op,input,scope);
      if(op==='register_method_definition'){const s=await step('owner','price_rule');assert.deepEqual([s.state,s.task,s.starts_at&&new Date(s.starts_at).toISOString(),s.waits_on],['WAITING','START',input.effective_from,[]],'registered, not in force yet');}
      return receipt;};
    await registerMethod(H,{T,R,who:'demo_clerk',registrar:'registrar',checker:'checker',done:told,send,read,review:async id=>{await turn('price_rule','REVIEW','review_approve','demo_approver');await review(id);}});
    assert.deepEqual(seen,['record_release_evidence','review_capability_registration','register_capability','request_method_definition','register_method_definition']);
    assert.equal(await states(),'DONE WAITING YOURS LATER:order LATER:receipt LATER:bill LATER:opening');

    // ======================================================================== 2. the opening stock: the clerk stages it, the Owner asks and posts, the approver reviews
    // the Owner could stage it too, but he alone can post it and who stages may not post: he is not sent into that dead end
    await turn('opening','STAGE','stage_opening_r1','demo_clerk');
    const COLS=[['site','KEY','stock.site_code'],['loc','KEY','stock.location_code'],['item','KEY','stock.item_code'],['uom','KEY','stock.uom_code'],['qty','DECIMAL','stock.qty'],
      ['value','DECIMAL','stock.value'],['inv','KEY','stock.inventory_account_code'],['off','KEY','stock.offset_account_code']],second=t=>t.replace(/\.\d+Z$/,'Z');
    const stage=async rows=>{
      const body=JSON.stringify({schema:'c21.opening-source.synthetic.r1',label:'SYNTHETIC opening stock (NOT OPERATIONAL)',header:COLS.map(([column,kind])=>({column,kind})),rows}),hash=createHash('sha256').update(body).digest('hex');
      const {intent_id}=await done('demo_clerk','open_evidence_intent',{intent_kind:'OPENING_IMPORT',intent_key:key('sheet'),target_key:'opening_batch',version_key:'c21-r1',target_digest:hash,expires_at:second(until())},leaf);
      const {artifact_id}=await done('demo_clerk','register_opening_source_evidence',{intent_id,quarantine_id:uuid(),expected_content_hash:hash,captured_at:second(now(-1000)),source_description:'কাল্পনিক শুরুর মজুত',content_base64:Buffer.from(body).toString('base64')},leaf);
      return (await done('demo_clerk','stage_opening_r1',{artifact_id,source_hash:hash,as_of:now(-200),template_version_id:uuid(),source_timezone:'Asia/Dhaka',blank_policy:'REJECT_REQUIRED_BLANK',
        mappings:COLS.map(([source_column,,target_key])=>({source_column,target_key,required:true}))},leaf)).batch_id;};
    const row=(site,item,qty,value,account='1300')=>[site.code,site.store,item.code,item.unit,qty,value,account,'3100'];
    await wait(300);
    // a list the rules refuse is staged again, and the reason is told
    await stage([row(one,flour,'1','60','9999')]);
    const wrong=await step('demo_clerk','opening');assert.deepEqual([wrong.state,wrong.task],['YOURS','STAGE']);assert.match(wrong.reason,/^[A-Za-z][A-Za-z0-9_]+$/);
    const batch_id=await stage([row(one,flour,'100','6000'),row(two,flour,'30','1860')]);
    await turn('opening','REQUEST','request_opening_approval','owner');
    const asked=await done('owner','request_opening_approval',{batch_id,valid_until:until()});
    await turn('opening','REVIEW','review_approve','demo_approver');
    // nobody may review: the Owner gives the right, never to himself, who asked, and never to who staged. FIXTURE: a right ended by hand, and put back
    const nobody=async k=>{await ended('ReviewAction',new Date());const s=await step('owner',k);await ended('ReviewAction',null);
      assert.deepEqual([s.state,s.task,s.then,s.waits_on,s.give.rights.map(r=>[r.action_key,r.place_kind])],['YOURS','GIVE_RIGHT','review_approve',[],[['ReviewAction','TENANT']]]);return s;};
    assert.ok(!['CLERK','OWNER'].includes((await nobody('opening')).give.to));
    await review(asked.approval_request_id);
    await turn('opening','FINISH','approve_opening','owner');
    await lapsed('opening','request_opening_approval','owner',async()=>{const a=(await read('owner','opening_plan',{batch_id})).approval;return [a.state,a.review_id];});
    // who staged it does not post it, also when he holds the right
    await give('demo_clerk','ApproveOpening');assert.equal((await step('demo_clerk','opening')).state,'WAITING');
    // K-191 (7): the plan gives the names of both accounts beside their numbers, and says so when there is none
    const planned=async()=>(await read('owner','opening_plan',{batch_id})).rows.map(r=>[r.inventory_account_names,r.offset_account_names]);
    assert.ok((await planned()).length>0&&(await planned()).flat().every(n=>n===null));
    await give('demo_clerk','SetAccountName',leaf);
    for(const r of new Set((await read('owner','opening_plan',{batch_id})).rows.flatMap(r=>[r.inventory_account,r.offset_account]))){
      const [{id}]=await admin`SELECT id FROM fin.account WHERE tenant_id=${T} AND account_code=${r}`;
      await done('demo_clerk','set_account_name',{account_id:id,names:{BN:'হিসাব '+r,EN:'Account '+r,ENG_BNG:'Hishab '+r},expected_revision:0},leaf);}
    assert.ok((await read('owner','opening_plan',{batch_id})).rows.every(r=>r.inventory_account_names.EN==='Account '+r.inventory_account&&r.offset_account_names.EN==='Account '+r.offset_account));
    await done('owner','approve_opening',{batch_id,review_receipt_id:(await read('owner','opening_plan',{batch_id})).approval.review_id});
    assert.equal(await states(),'DONE DONE YOURS LATER:order LATER:receipt LATER:bill DONE');
    assert.deepEqual((await agree()).stock,[{currency:'BDT',value:'7860'}]);

    // ======================================================================== 3. the order
    const line=(line_key,item,qty,unit_price)=>({line_key,item_id:item.id,uom_id:item.uom,qty,unit_price});
    const wanted={entity_id:entity,supplier_id:supplier,currency:'BDT',approved_limit:'7000',lines:[line('a',flour,'50','66'),line('b',egg,'300','12')]};
    await turn('order','REQUEST','request_purchase_approval','owner');
    const wish=(await done('owner','request_purchase_approval',{...wanted,valid_until:until()})).approval_request_id;
    await turn('order','REVIEW','review_approve','demo_approver');
    const lonely=await nobody('order');assert.deepEqual([lonely.give.to,lonely.op],['CLERK','grant_authority']);
    await review(wish);
    await turn('order','FINISH','b04_authorize_purchase','owner');
    // who approved it does not finish it, also when he holds the right
    await give('demo_approver','AuthorizePurchase');assert.equal((await step('demo_approver','order')).state,'WAITING');
    const po_id=(await done('owner','b04_authorize_purchase',wanted)).result_id;
    assert.equal(await states(),'DONE DONE DONE YOURS LATER:receipt LATER:bill DONE');
    assert.deepEqual((await agree()).orders,{open:1,part_received:0,amounts:[{currency:'BDT',total:'6900'}]});

    // ======================================================================== 4. the goods arrive
    await turn('receipt','NOTE','open_delivery_note','owner');
    // no goods come to a shop that is not open. FIXTURE: both shops paused by hand, and the pause taken out again
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;for(const s of [one,two])
      await tx`INSERT INTO org.site_lifecycle (id,tenant_id,site_id,seq,kind,effective_at,reason,disposition_plan_id,actor_id,authority_decision_id,observed_at,idempotency_key,payload_hash)
        VALUES (${uuid()},${T},${s.id},1,'PAUSE',now(),'synthetic pause',${uuid()},${owner},${uuid()},now(),${key('pause')},${'0'.repeat(64)})`;});
    const shut=await step('owner','receipt');assert.deepEqual([shut.state,shut.reason,shut.waits_on],['HELD','NO_OPEN_SITE',[]]);
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`DELETE FROM org.site_lifecycle WHERE tenant_id=${T}`;});
    const note={po_id,note_no:'DEMO-DN-1'},paper=await done('owner','open_delivery_note',{...note,expires_at:until()},one.scope);
    const note_id=(await done('owner','register_delivery_note',{...note,intent_id:paper.intent_id,captured_at:now(-200)},one.scope)).artifact_id;
    await turn('receipt','RECORD','b04_record_receipt_evidence','owner');
    const lines=(await read('owner','purchase_orders',{po_id},one.scope)).rows,ofItem=item=>lines.find(r=>r.item_label===item.name).po_line_id;
    const got=(item,qty_received)=>({po_line_id:ofItem(item),qty_received,uom_id:item.uom,location_id:one.place,condition:'ACCEPTED'});
    await done('owner','b04_record_receipt_evidence',{po_id,note_id,actual_at:now(-100),receipt_lines:[got(flour,'50'),got(egg,'280')]},one.scope);
    assert.equal(await states(),'DONE DONE DONE DONE YOURS LATER:bill DONE');
    assert.deepEqual([(await agree()).orders.part_received,(await home()).figures.stock],[1,[{currency:'BDT',value:'14520'}]]);

    // ======================================================================== 5. the bill
    // somebody who may write the bill and may not choose to work there has no page for it, so nobody waits for him
    assert.deepEqual((await step('owner','bill')).waits_on,[]);await give('visitor','SwitchContext',leaf);
    const bill=await step('owner','bill');assert.deepEqual([bill.state,bill.task,bill.op,bill.waits_on],['YOURS','RECORD','b04_match_supplier_invoice',['MEMBER']]);
    const billOf=async(item,invoice_number)=>{const d=await read('owner','supplier_invoices',{entity_id:entity,po_id},leaf),l=d.rows.find(r=>r.item_label===item.name),parts=d.receipt_lines.filter(r=>r.po_line_id===l.po_line_id);
      return {po_id,supplier_id:d.supplier_id,invoice_number,invoice_date:now().slice(0,10),currency:d.currency,receipt_ids:[...new Set(parts.map(r=>r.receipt_id))],invoice_lines:[{po_line_id:l.po_line_id,
        qty:String(sum(parts.map(r=>r.left))),unit_price:l.unit_price,tax_amount:'0',receipt_allocations:parts.map(r=>({receipt_line_id:r.receipt_line_id,quantity:r.left,uom_id:r.base_uom_id}))}]};};
    await done('owner','b04_match_supplier_invoice',await billOf(flour,'DEMO-INV-1'),leaf);
    assert.equal(await states(),'DONE DONE DONE DONE DONE YOURS DONE');
    assert.deepEqual((await agree()).owed,[{currency:'BDT',owed:'3300',bills:1,paid_ahead:'0'}]);

    // ======================================================================== 6. the bank account, then the payment
    await turn('payment','BANK_REQUEST','request_bank_account','owner');
    // ---- the same bill paid out of a drawer (C-328): what somebody began there is what the step goes on with, at the shop it is for
    for(const action of ['ManageCashShift','OpenEvidenceIntent','RegisterCashCountEvidence','RegisterExpenseEvidence'])await give('demo_clerk',action,one.scope);
    const drawer=async(action,actual_at,counted_amount)=>{const q={site_id:one.id,custodian_id:P.demo_clerk,action,actual_at,counted_amount,currency:'BDT'},{intent_id}=await done('demo_clerk','open_cash_sheet',{...q,expires_at:until()},one.scope);
      return done('demo_clerk','b04_manage_cash_shift',{...q,sheet_id:(await done('demo_clerk','register_cash_sheet',{...q,intent_id,captured_at:now()},one.scope)).artifact_id},one.scope);};
    await drawer('OPEN',now(-100),'5000');
    const owes=(await read('owner','supplier_payment_desk',{entity_id:entity,supplier_id:supplier},leaf)).bills[0].open_item_id;
    const cash=async(amount,on)=>{const q={site_id:one.id,custodian_id:P.demo_clerk,party_id:supplier,amount,currency:'BDT',actual_at:now(-50),allocations:[{open_item_id:owes,amount:on}]},{intent_id}=await done('demo_clerk','open_supplier_voucher',{...q,expires_at:until()},one.scope);
      return {...q,voucher_id:(await done('demo_clerk','register_supplier_voucher',{...q,intent_id,captured_at:now(-10)},one.scope)).artifact_id};};
    // more than the drawer holds: nobody is sent on with that paper, and the page says why, without the amount of the drawer (K-168 (4))
    const tooMuch=await cash('6000','3300');await turn('payment','BANK_REQUEST','request_bank_account','owner');
    const inHand=async(task,op,who)=>{await turn('payment',task,op,who);assert.equal((await step('owner','payment')).site_id,one.id);};
    const papers=async()=>Object.fromEntries((await read('owner','supplier_cash',{site_id:one.id})).vouchers.map(v=>[v.voucher_id,v.why_not]));
    assert.deepEqual(await papers(),{[tooMuch.voucher_id]:'cash_payment_not_enough_cash'});
    const good=await cash('3300','3300');assert.deepEqual(await papers(),{[tooMuch.voucher_id]:'cash_payment_not_enough_cash',[good.voucher_id]:null});
    // the demo gives the Owner this right (262); an Owner without it is told whom to give it to. FIXTURE: taken away by hand, and given back below
    const held=on=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;const g=await tx`UPDATE iam.authority_grant g SET revoked_at=${on?null:now()} FROM iam.membership m WHERE m.id=g.membership_id AND m.principal_id=${owner} AND g.tenant_id=${T} AND g.action_key='PaySupplierInCash'
        RETURNING g.scope_id`;return g.map(x=>x.scope_id).sort();});
    await inHand('REQUEST','request_supplier_cash_approval','owner');const taken=await held(false);assert.ok(taken.includes(R)&&taken.includes(one.scope));
    const unheld=await step('owner','payment');
    assert.deepEqual([unheld.state,unheld.task,unheld.then,unheld.site_id,unheld.give.rights.map(r=>[r.action_key,r.place_id])],['YOURS','GIVE_RIGHT','request_supplier_cash_approval',one.id,[['PaySupplierInCash',one.scope],['PaySupplierInCash',R],['SwitchContext',one.scope]]]);
    // whoever holds only this right opens the page too. FIXTURE: rights by hand
    const byHand=(who,action,scope,like='ReviewAction')=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;const id=uuid();
      await tx`INSERT INTO iam.authority_grant SELECT (jsonb_populate_record(g,jsonb_build_object('id',${id}::text,'action_key',${action}::text,'scope_id',${scope}::text,'membership_id',(SELECT m.id FROM iam.membership m WHERE m.tenant_id=${T} AND m.principal_id=${P[who]??owner} AND m.scope_id=${R})))).*
        FROM iam.authority_grant g JOIN iam.membership m ON m.id=g.membership_id WHERE g.tenant_id=${T} AND g.action_key=${like} AND g.scope_id=${R} AND m.principal_id=${P.demo_approver} LIMIT 1`;return id;});
    const drop=ids=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`DELETE FROM iam.authority_grant WHERE id=ANY(${ids}::uuid[])`;});
    await refused(call('registrar','business_home',here),403);
    const only=await byHand('registrar','PaySupplierInCash',one.scope);assert.equal((await home('registrar')).figures,null);await drop([only]);await refused(call('registrar','business_home',here),403);
    await held(true);
    await inHand('REQUEST','request_supplier_cash_approval','owner');
    const ask=async q=>(await done('owner','request_supplier_cash_approval',{...q,valid_until:until()})).approval_request_id;
    // the cashier's own yes does not count: the paper is asked about anew
    const vote=await byHand('demo_clerk','ReviewAction',R),lost=await ask(good);assert.deepEqual((await step('owner','payment')).waits_on,['APPROVER'],'not the cashier, who may review');
    const q=(await read('demo_clerk','reviews')).rows.find(x=>x.id===lost);
    await done('demo_clerk','review_approve',{request_id:lost,expected_request_version:Number(q.request_version),review_stage_key:q.stage_key,request_payload_hash:q.request_payload_hash,route_version_id:q.route_version_id,stage_assignment_id:q.stage_assignment_id,reason:'Synthetic: his own drawer'});
    const said=(await read('owner','supplier_cash',{site_id:one.id})).requests.find(x=>x.request_id===lost);assert.deepEqual([said.state,said.vote_not_counted],['APPROVED',true]);
    await inHand('REQUEST','request_supplier_cash_approval','owner');await drop([vote]);
    const agreed=await ask(good);await inHand('REVIEW','review_approve','demo_approver');await review(agreed);
    // who approved it does not pay it, also when he holds the right
    const both=[await byHand('demo_approver','PaySupplierInCash',R),await byHand('demo_approver','PaySupplierInCash',one.scope),await byHand('demo_approver','SwitchContext',one.scope)];assert.equal((await step('demo_approver','payment')).state,'WAITING');await drop(both);
    await inHand('FINISH','pay_supplier_in_cash','owner');
    // for the way through the bank the good paper is set aside. FIXTURE: moved by hand, and put back below
    const aside=scope=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE ops.artifact_provenance SET scope_id=${scope} WHERE tenant_id=${T} AND artifact_id=${good.voucher_id}`;});
    await aside(two.scope);await turn('payment','BANK_REQUEST','request_bank_account','owner');
    const banks=()=>read('owner','bank_accounts',{entity_id:entity},leaf);
    const account={entity_id:entity,account_alias:'demo-bank',currency:'BDT',masked_reference:'**** 0001',ledger_account_id:(await banks()).accounts.find(a=>a.account_code==='1200').account_id};
    const bank=(await done('owner','request_bank_account',{...account,reason:'কাল্পনিক ব্যাংক হিসাব',valid_until:until()})).request_id;
    await turn('payment','REVIEW','review_approve','demo_approver');
    // who asked does not review, also when he may review. FIXTURE: a right the Owner cannot give himself
    const mine=await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;const id=uuid();
      await tx`INSERT INTO iam.authority_grant SELECT (jsonb_populate_record(g,jsonb_build_object('id',${id}::text,'membership_id',(SELECT m.id FROM iam.membership m WHERE m.tenant_id=${T} AND m.principal_id=${owner} AND m.scope_id=${R})))).* 
        FROM iam.authority_grant g JOIN iam.membership m ON m.id=g.membership_id WHERE g.tenant_id=${T} AND g.action_key='ReviewAction' AND g.scope_id=${R} AND m.principal_id=${P.demo_approver} LIMIT 1`;return id;});
    assert.equal((await step('owner','payment')).state,'WAITING');
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`DELETE FROM iam.authority_grant WHERE id=${mine}`;});
    await review(bank);
    for(const place of [null,leaf])await give('visitor','RegisterBankAccount',place);      // only who asked registers it
    assert.equal((await step('visitor','payment')).state,'WAITING');
    await turn('payment','BANK_REGISTER','register_bank_account','owner');
    await lapsed('payment','request_bank_account','owner',async()=>{const [r]=(await banks()).requests;return [r.state,r.review_id];});
    const bank_account_id=(await done('owner','register_bank_account',{...account,review_id:(await banks()).requests[0].review_id},leaf)).result_id;
    await turn('payment','REQUEST','request_supplier_payment_approval','owner');
    const desk=()=>read('owner','supplier_payment_desk',{entity_id:entity,supplier_id:supplier},leaf);
    const facts={bank_account_id,external_ref:'DEMO-TXN-1',amount:'3500',currency:'BDT',actual_at:now(-20)};      // 200 more than the bill
    const advice=await done('owner','open_bank_advice',{...facts,expires_at:until()},leaf);
    const evidence_id=(await done('owner','register_bank_advice',{...facts,intent_id:advice.intent_id,captured_at:now(-10)},leaf)).artifact_id;
    const payment={...facts,party_id:supplier,evidence_id,allocations:[{open_item_id:(await desk()).bills[0].open_item_id,amount:'3300'}]};
    const pay=(await done('owner','request_supplier_payment_approval',{...payment,valid_until:until()})).approval_request_id;
    await turn('payment','REVIEW','review_approve','demo_approver');
    // agreed to at the drawer and only asked for at the bank: the drawer is further along. As far along: the bank
    await aside(one.scope);await inHand('FINISH','pay_supplier_in_cash','owner');await review(pay);await turn('payment','FINISH','b04_record_manual_bank_tender','owner');assert.equal((await step('owner','payment')).site_id,undefined);
    // the drawer is closed: nobody can pay out of it any more
    await drawer('CLOSE',now(-20),'5000');assert.deepEqual([...new Set(Object.values(await papers()))],['cash_payment_no_shift']);
    // who approved it does not finish it, also when he holds the right
    await give('demo_approver','RecordManualBankTender',leaf);assert.equal((await step('demo_approver','payment')).state,'WAITING');
    await turn('payment','FINISH','b04_record_manual_bank_tender','owner');
    const tender_id=(await done('owner','b04_record_manual_bank_tender',payment,leaf)).result_id;
    assert.equal(await states(),'DONE DONE DONE DONE DONE DONE DONE');
    // paid ahead is its own amount, never taken off what is owed
    await done('owner','b04_match_supplier_invoice',await billOf(egg,'DEMO-INV-2'),leaf);
    assert.deepEqual((await agree()).owed,[{currency:'BDT',owed:'3360',bills:1,paid_ahead:'200'}]);

    const use={open_item_id:(await desk()).bills[0].open_item_id,tender_id,amount:'200',currency:'BDT'};
    await review((await done('owner','request_advance_use_approval',{...use,valid_until:until()})).approval_request_id);
    await done('owner','b04_allocate_open_item',use,leaf);
    assert.deepEqual([(await agree()).owed,(await home()).figures.stock],[[{currency:'BDT',owed:'3160',bills:1,paid_ahead:'0'}],[{currency:'BDT',value:'14520'}]]);

    // ======================================================================== what is another business's, closed, used or taken back does not count. FIXTURE: each by hand
    const hand=f=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await f(tx);});
    await hand(tx=>tx`UPDATE org.site SET business_id=${other.b} WHERE id=${two.id}`);
    assert.deepEqual((await agree()).stock,[{currency:'BDT',value:'12660'}]);
    await hand(tx=>tx`UPDATE org.site SET business_id=${business} WHERE id=${two.id}`);
    // stock set aside is not in the value of the reports
    await hand(tx=>tx`UPDATE inv.stock_account a SET status='QUARANTINE' FROM org.location l WHERE l.id=a.location_id AND l.site_id=${two.id}`);
    assert.deepEqual((await agree()).stock,[{currency:'BDT',value:'12660'}]);
    await hand(tx=>tx`UPDATE inv.stock_account a SET status='AVAILABLE' FROM org.location l WHERE l.id=a.location_id AND l.site_id=${two.id}`);
    await hand(tx=>tx`UPDATE pur.purchase_order SET state='RECEIVED' WHERE id=${po_id}`);
    assert.equal((await agree()).orders.open,0);
    // the order gone, its approval is used: it is asked for anew, not finished again
    await hand(tx=>tx`UPDATE pur.purchase_order SET state='PART_RECEIVED',entity_id=${other.e} WHERE id=${po_id}`);
    await turn('order','REQUEST','request_purchase_approval','owner');
    await hand(tx=>tx`UPDATE pur.purchase_order SET entity_id=${entity} WHERE id=${po_id}`);

    const copy=(tx,table,change,where)=>tx.unsafe(`SELECT string_agg(quote_ident(column_name),',') AS c FROM information_schema.columns WHERE table_schema||'.'||table_name=$1 AND is_generated='NEVER'`,[table])
      .then(([{c}])=>tx.unsafe(`INSERT INTO ${table} (${c}) SELECT ${c.split(',').map(x=>'z.'+x).join(',')} FROM ${table} x CROSS JOIN LATERAL jsonb_populate_record(NULL::${table},to_jsonb(x)||${change}) z WHERE ${where}`));
    const back=`md5(x.id::text||'back')::uuid`;
    const moved=namespace=>hand(async tx=>{const from=`x.occurrence_id IN (SELECT o.id FROM ops.occurrence o WHERE o.origin_namespace='${namespace}')`;
      await copy(tx,'fin.journal',`jsonb_build_object('id',${back},'original_journal_id',x.id,'effect_slot',x.effect_slot||':reversal')`,`x.effect_slot LIKE 'inv.movement:%' AND ${from}`);
      await copy(tx,'inv.movement',`jsonb_build_object('id',${back},'original_movement_id',x.id,'movement_slot',x.movement_slot||':reversal','from_account_id',x.to_account_id,'to_account_id',NULL)`,from);
      await copy(tx,'fin.cost_layer',`jsonb_build_object('id',${back},'movement_id',md5(x.movement_id::text||'back')::uuid)`,`x.movement_id IN (SELECT m.id FROM inv.movement m JOIN ops.occurrence o ON o.id=m.occurrence_id WHERE o.origin_namespace='${namespace}' AND m.original_movement_id IS NULL)`);});
    // what a customer paid ahead stands on a liability account too, and is no supplier's bill (189)
    const debts=(await home()).figures.owed;
    await hand(async tx=>{const bill=`x.id=(SELECT i.id FROM fin.open_item i JOIN fin.journal_line l ON l.id=i.journal_line_id JOIN fin.journal j ON j.id=l.journal_id JOIN pur.invoice_match m ON m.occurrence_id=j.occurrence_id WHERE l.credit_base>0 LIMIT 1)`;
      const ahead=v=>`md5(${v}::text||'ahead')::uuid`;
      await copy(tx,'fin.journal',`jsonb_build_object('id',${ahead('x.id')},'effect_slot','pay.customer_advance')`,`x.id=(SELECT l.journal_id FROM fin.journal_line l JOIN fin.open_item x ON x.journal_line_id=l.id WHERE ${bill})`);
      await copy(tx,'fin.journal_line',`jsonb_build_object('id',${ahead('x.id')},'journal_id',${ahead('x.journal_id')})`,`x.id=(SELECT x.journal_line_id FROM fin.open_item x WHERE ${bill})`);
      await copy(tx,'fin.open_item',`jsonb_build_object('id',${ahead('x.id')},'journal_line_id',${ahead('x.journal_line_id')})`,bill);});
    const [{n}]=await admin`SELECT count(*)::int n FROM fin.open_item i JOIN fin.journal_line l ON l.id=i.journal_line_id JOIN fin.journal j ON j.id=l.journal_id WHERE j.effect_slot='pay.customer_advance' AND l.credit_base>0`;
    assert.equal(n,1,'the customer has paid ahead');assert.deepEqual((await home()).figures.owed,debts);
    await hand(async tx=>{for(const q of [`DELETE FROM fin.open_item i USING fin.journal_line l, fin.journal j WHERE l.id=i.journal_line_id AND j.id=l.journal_id AND j.effect_slot='pay.customer_advance'`,
      `DELETE FROM fin.journal_line l USING fin.journal j WHERE j.id=l.journal_id AND j.effect_slot='pay.customer_advance'`,`DELETE FROM fin.journal WHERE effect_slot='pay.customer_advance'`])await tx.unsafe(q);});
    // the payment: asked for anew; without a right for its paper it is the clerk who gets it, not the Owner; without an open bank account that comes first
    await hand(tx=>copy(tx,'fin.open_item_allocation',`jsonb_build_object('id',${back},'original_allocation_id',x.id,'allocation_slot',x.allocation_slot||':reversal')`,`x.original_allocation_id IS NULL`));
    assert.equal((await agree()).owed[0].owed,'6660');
    await turn('payment','REQUEST','request_supplier_payment_approval','owner');
    await ended('RegisterBankPaymentEvidence',new Date());
    const gone=await step('owner','payment');assert.deepEqual([gone.task,gone.op,gone.give.to],['GIVE_RIGHT','grant_authority_below_root','CLERK']);
    assert.ok(gone.give.rights.some(r=>r.action_key==='RegisterBankPaymentEvidence'&&r.place_id===leaf&&r.place_kind==='ENTITY'&&r.place_label===first.entity_label));
    await ended('RegisterBankPaymentEvidence',null);
    await hand(tx=>tx`UPDATE pay.bank_account SET state='INACTIVE' WHERE id=${bank_account_id}`);
    const bankless=await step('owner','payment');assert.deepEqual([bankless.state,bankless.task,bankless.waits_on],['YOURS','BANK_REQUEST',['MEMBER']]);
    // the bills, the goods, the opening
    await hand(tx=>copy(tx,'fin.journal',`jsonb_build_object('id',${back},'original_journal_id',x.id,'effect_slot',x.effect_slot||':reversal')`,`x.occurrence_id IN (SELECT m.occurrence_id FROM pur.invoice_match m)`));
    assert.equal(await states(),'DONE DONE DONE DONE YOURS LATER:bill DONE');assert.deepEqual((await agree()).owed.map(x=>[x.owed,x.bills]),[['0',0]]);
    await moved('pur.receipt_evidence');
    assert.equal(await states(),'DONE DONE DONE YOURS LATER:receipt LATER:bill DONE');assert.deepEqual((await agree()).stock,[{currency:'BDT',value:'7860'}]);
    await turn('receipt','NOTE','open_delivery_note','owner');       // the old note is used
    await moved('mdm.opening_posting');await agree();
    // asked for again; the clerk holds the right to post by now, so the Owner is no longer alone with it and may stage too
    const again=await step('owner','opening');assert.deepEqual([again.state,again.task,again.waits_on],['YOURS','STAGE',['CLERK']]);
    // the option OFF: no named part is left, and the clerk's own rights still count
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE ops.command_receipt SET result_projection=result_projection||'{"state":"OFF"}' WHERE action_key='SetDemoMembers'`;});
    assert.deepEqual((await step('owner','opening')).waits_on,['MEMBER']);

    // it wrote nothing: a read of the home changes no table
    const before=await H.census();await home();await home('demo_clerk');assert.deepEqual(H.delta(before,await H.census()),{});
    // without the live synthetic marker there is no figure and no step; who has no part in it is still told only that
    await admin.unsafe('ALTER ROLE c10_synthetic_provisioner LOGIN');
    try{const held=await call('owner','business_home',here);assert.equal(held.status,409);assert.match(JSON.stringify(held.body),/SYNTHETIC_CONTEXT_REQUIRED/);await refused(call('registrar','business_home',here),403);}
    finally{await admin.unsafe('ALTER ROLE c10_synthetic_provisioner NOLOGIN');}
    process.stdout.write(JSON.stringify({ok:true}));
  } finally {await D.end();await w.end();await admin.end();}
}
