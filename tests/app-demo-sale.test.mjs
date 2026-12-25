// A counter sale on the demo bakery, end to end through the public route (Center H-21.32 (3), K-192); run after every release, beside slice 1:
//   who may sell -> settings, a customer without a name, the price list -> the drawer -> goods -> a sale and its cash -> taken back with a second
//   person's yes, the cash given back -> on credit, and more money than the bill -> what the Owner reads of the day.
// Only the people of the demo workspace act: the Owner, and the four of the demo members option (162). The clerk sells, the approver approves. Every
// right to sell is given by the Owner on screen; nobody gets one as setup. Real PostgreSQL, SYNTHETIC data only.
// FIXTURE setup, not product (K-192 (1)): the demo bakery has no account for four roles of a sale, and no account can be added on screen. The test first
// proves that every sale is HELD without them, then adds the accounts; the Owner gives them their roles on screen. The setup goes when a demo
// migration brings the accounts.
import assert from 'node:assert/strict';
import {createHash,randomUUID as uuid} from 'node:crypto';
import test from 'node:test';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';
import {DEMO_KEY,demoWorkspace,registerMethod,withPostgres} from '../ui/tests/lib-ui-money.mjs';

const ACCOUNTS=[['SALES_REVENUE','4901','INCOME'],['SALES_DISCOUNT','5901','EXPENSE'],['CUSTOMER_RECEIVABLE','1901','ASSET'],['CUSTOMER_ADVANCE','2901','LIABILITY']];
const SELLS=['CommitOrder','RecordCashTender','ManageCashShift','OpenEvidenceIntent','RegisterCashCountEvidence','CancelOrder','RecordVerifiedRefund','AllocateOpenItem'];
const STEPS=['without_accounts','settings','price_list','drawer','goods','sale','cash','taken_back','cash_back','credit','advance','day'];
if (process.argv.length===2) test('A counter sale on the demo bakery, by the people it has and rights the Owner gives on screen',()=>{
  assert.deepEqual(withPostgres('tests/app-demo-sale.test.mjs',[]),{...Object.fromEntries(STEPS.map(k=>[k,'DONE'])),without_accounts:'HELD'});
});
else await exercise(process.argv[2]);

async function exercise(host) {
  const H=await uiHarness('flow',['registrar','checker','approver','clerk'],{socketDir:host,database:'flow'}),{admin,w,verify,bearer,key,P,S}=H,result={};
  const D=await demoWorkspace(host,'flow',S('owner'));
  try {
    await H.setup({});await D.arm();await D.signIn();await D.bootstrap();
    await admin`INSERT INTO auth.users (id,email) VALUES (${S('approver')},'demo-reviewer-a@core10-demo.test'),(${S('clerk')},'demo-staff@core10-demo.test'),
      (${S('registrar')},'demo-supervisor@core10-demo.test'),(${S('checker')},'demo-reviewer-b@core10-demo.test')`;
    await D.apply(D.batch());
    const [{t:T,r:R,p:owner}]=await admin`SELECT t.id t,s.id r,t.bootstrap_principal_id p FROM sas.tenant t JOIN iam.scope_registry s ON s.tenant_id=t.id AND s.scope_kind='TENANT' WHERE t.setup_key=${DEMO_KEY}`;
    for(const [who,id] of await admin`SELECT p.auth_subject s,p.id FROM iam.principal p`.then(r=>r.map(x=>[['approver','clerk','registrar','checker'].find(k=>S(k)===x.s),x.id])))if(who)P[who]=id;
    P.owner=owner;
    const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify)),now=(ms=0)=>new Date(Date.now()+ms).toISOString(),second=t=>t.replace(/\.\d+Z$/,'Z'),until=()=>second(now(3600000));
    const call=async(who,op,input,scope=R,extra={})=>route({method:'POST',path:'/api/v1/workspace/'+op,authorization:await bearer(who),body:{tenant_id:T,scope_id:scope,input,...extra}});
    const send=(who,op,input,scope,k=key(op))=>call(who,op,input,scope,{idempotency_key:k});
    const done=async(who,op,input,scope,k)=>{const r=await send(who,op,input,scope,k);assert.equal(r.status,200,who+' '+op+' '+JSON.stringify(r.body));return r.body.receipt;};
    const read=async(who,op,input={},scope=R)=>{const r=await call(who,op,input,scope);assert.equal(r.status,200,who+' '+op+' '+JSON.stringify(r.body));return r.body;};
    const refused=async(r,status,reason)=>{const x=await r;assert.deepEqual([x.status,x.body.reason],[status,reason],JSON.stringify(x.body));};
    const review=async id=>{const r=(await read('approver','reviews')).rows.find(x=>x.id===id||x.request_id===id);assert.ok(r,'the approver sees the request');
      await done('approver','review_approve',{request_id:id,expected_request_version:Number(r.request_version),review_stage_key:r.stage_key,request_payload_hash:r.request_payload_hash,
        route_version_id:r.route_version_id,stage_assignment_id:r.stage_assignment_id,reason:'কাল্পনিক: মিলিয়ে দেখা হয়েছে'});};

    // what the seed wrote, found by its own keys
    const [{entity,leaf,business,shop}]=await admin`SELECT e.id entity,s.id leaf,b.id business,c.id shop FROM org.legal_entity e JOIN iam.scope_registry s ON s.entity_id=e.id AND s.scope_kind='ENTITY'
      JOIN org.business b ON b.tenant_id=e.tenant_id AND b.setup_key=e.setup_key JOIN iam.scope_registry c ON c.tenant_id=e.tenant_id AND c.scope_kind='BUSINESS' WHERE e.tenant_id=${T} AND e.setup_key='demo-seed/bakery'`;
    const [site]=await admin`SELECT s.id,s.site_code code,c.id scope,l.location_code store FROM org.site s JOIN iam.scope_registry c ON c.site_id=s.id AND c.scope_kind='SITE'
      JOIN org.location l ON l.site_id=s.id WHERE s.tenant_id=${T} AND s.site_code='DEMO-1'`;
    const [cake]=await admin`SELECT i.id,i.item_code code,i.base_uom_id uom,u.unit_code unit FROM mdm.item i JOIN mdm.unit u ON u.id=i.base_uom_id WHERE i.tenant_id=${T} AND i.name=${'ডেমো কেক'.normalize('NFC')}`;

    // ======================================================================== the Owner gives the clerk what a seller needs, on screen
    const grant=(action_key,place_id)=>done('owner',place_id?'grant_authority_below_root':'grant_authority',{subject_id:P.clerk,action_key,...(place_id?{place_id}:{}),
      valid_from:now(-25),valid_to:now(7200000),effect:'ALLOW',delegable:false});
    for(const a of SELLS)await grant(a,site.scope);
    await grant('CancelOrder');await grant('RegisterParty');                        // who asks for a review needs the right at the root too (K-157)
    for(const a of ['SetSalesSettings','PreparePriceList','ApprovePrice'])await grant(a,shop);
    const held=await admin`SELECT DISTINCT g.action_key a FROM iam.authority_grant g JOIN iam.membership m ON m.id=g.membership_id WHERE m.tenant_id=${T} AND m.principal_id=${P.approver} AND g.revoked_at IS NULL ORDER BY 1`;
    assert.deepEqual(held.map(x=>x.a),['ReviewAction','TransitionRequest'],'who approves only approves');

    // ======================================================================== the settings, a customer without a name, the prices
    const customer=async party_name=>(await done('clerk','register_party',{party_name,role_key:'customer'})).party_id,walkIn=await customer('খুচরা খদ্দের (কাল্পনিক)'),rahim=await customer('রহিম (কাল্পনিক)');
    await done('clerk','set_sales_settings',{business_id:business,expected_revision:0,walk_in_customer_id:walkIn,customer_credit_allowed:true},shop);result.settings='DONE';
    const setup=await read('clerk','sales_setup',{business_id:business},shop);assert.equal(setup.currency,'BDT');assert.equal(setup.items.length,3,'the three goods the bakery sells');
    const list=await done('clerk','prepare_price_list',{scope_id:setup.price_scope_id,expected_revision:0,lines:setup.items.map(i=>({item_id:i.item_id,uom_id:i.units[0].uom_id,unit_price:'50'}))},shop);
    await done('clerk','approve_price',{scope_id:setup.price_scope_id,price_rule_id:list.price_rule_id,proof_id:list.proof_id,effective_from:now(-100)},shop);result.price_list='DONE';

    // ======================================================================== the drawer, counted empty
    const role=(role_key,account_id)=>done('owner','set_account_role',{entity_id:entity,role_key,account_id,expected_revision:0,effective_from:now(-1000)},leaf);
    if(!(await admin`SELECT 1 FROM fin.account_role_assignment WHERE tenant_id=${T} AND role_key='CASH_ON_HAND'`).length)await role('CASH_ON_HAND',(await admin`SELECT id FROM fin.account WHERE tenant_id=${T} AND account_code='1100'`)[0].id);
    const count={site_id:site.id,custodian_id:P.clerk,action:'OPEN',actual_at:now(-300),counted_amount:'0',currency:'BDT'};
    const {intent_id}=await done('clerk','open_cash_sheet',{...count,expires_at:until()},site.scope),sheet=await done('clerk','register_cash_sheet',{...count,intent_id,captured_at:now(-100)},site.scope);
    const drawer=(await done('clerk','b04_manage_cash_shift',{...count,sheet_id:sheet.artifact_id},site.scope)).result_id;result.drawer='DONE';

    // ======================================================================== twenty cakes by the opening sheet: they cannot be bought, only made
    const COLS=[['site','KEY','stock.site_code'],['loc','KEY','stock.location_code'],['item','KEY','stock.item_code'],['uom','KEY','stock.uom_code'],['qty','DECIMAL','stock.qty'],
      ['value','DECIMAL','stock.value'],['inv','KEY','stock.inventory_account_code'],['off','KEY','stock.offset_account_code']];
    const body=JSON.stringify({schema:'c21.opening-source.synthetic.r1',label:'SYNTHETIC opening stock (NOT OPERATIONAL)',header:COLS.map(([column,kind])=>({column,kind})),
      rows:[[site.code,site.store,cake.code,cake.unit,'20','600','1300','3100']]}),hash=createHash('sha256').update(body).digest('hex');
    const paper=await done('clerk','open_evidence_intent',{intent_kind:'OPENING_IMPORT',intent_key:key('sheet'),target_key:'opening_batch',version_key:'c21-r1',target_digest:hash,expires_at:until()},leaf);
    const {artifact_id}=await done('clerk','register_opening_source_evidence',{intent_id:paper.intent_id,quarantine_id:uuid(),expected_content_hash:hash,captured_at:second(now(-1000)),
      source_description:'কাল্পনিক শুরুর মজুতের তালিকা',content_base64:Buffer.from(body).toString('base64')},leaf);
    for(const a of ['OpenEvidenceIntent','RegisterRuleDefinitionEvidence','RegisterRuleDefinition','RecordEvidence'])await grant(a);
    await registerMethod(H,{T,R,who:'clerk',registrar:'registrar',checker:'checker',done,send,read,review});
    const {batch_id}=await done('clerk','stage_opening_r1',{artifact_id,source_hash:hash,as_of:now(-200),template_version_id:uuid(),source_timezone:'Asia/Dhaka',blank_policy:'REJECT_REQUIRED_BLANK',
      mappings:COLS.map(([source_column,,target_key])=>({source_column,target_key,required:true}))},leaf);
    await review((await done('owner','request_opening_approval',{batch_id,valid_until:until()})).approval_request_id);
    assert.equal((await done('owner','approve_opening',{batch_id,review_receipt_id:(await read('owner','opening_plan',{batch_id})).approval.review_id})).state,'POSTED');result.goods='DONE';

    // ======================================================================== without the accounts every sale is HELD, by name
    const counter=()=>read('clerk','sales_counter',{business_id:business,site_id:site.id},site.scope);
    const order=(qty,customer_id)=>({customer_id,price_version_id:list.price_rule_id,cash_shift_id:drawer,currency:'BDT',channel:'COUNTER',delivery_method:'HAND_OVER',order_lines:[{line_key:'1',item_id:cake.id,uom_id:cake.uom,qty}]});
    const sell=(qty,customer_id)=>done('clerk','commit_order',order(qty,customer_id),site.scope),pay=(amount,over)=>done('clerk','b04_record_cash_tender',{cash_shift_id:drawer,amount,currency:'BDT',...over},site.scope);
    const missing=ACCOUNTS.map(([k])=>'ACCOUNT_ROLE_UNASSIGNED:'+k),before=await counter();
    assert.deepEqual([before.missing,before.advance_missing],[missing.filter(k=>/REVENUE|RECEIVABLE/.test(k)),missing.slice(3)],'the counter says which');
    await refused(send('clerk','commit_order',order('2',walkIn),site.scope),409,'ACCOUNT_ROLE_UNASSIGNED');assert.equal((await admin`SELECT count(*)::int n FROM com.customer_order`)[0].n,0);result.without_accounts='HELD';
    for(const [k,code,kind] of ACCOUNTS)await role(k,(await admin`SELECT api._publish_synthetic_account(${T}::uuid,${entity}::uuid,${code},${kind},NULL) id`)[0].id);
    const ready=await counter();assert.deepEqual([ready.missing,ready.advance_missing],[[],[]]);

    // ======================================================================== a sale, its cash, and both back again
    const one=await sell('2',walkIn);assert.deepEqual([one.net_amount,one.discount_amount],['100','0']);result.sale='DONE';
    const paid=await pay('100',{order_id:one.order_id});result.cash='DONE';
    const back={order_id:one.order_id,reason:'কাল্পনিক: ভুল মাল'};
    await refused(send('clerk','cancel_order',back,site.scope),409,'APPROVAL_INVALID');
    await review((await done('clerk','request_sale_return_approval',{...back,valid_until:until()})).approval_request_id);
    const taken=await done('clerk','cancel_order',back,site.scope);assert.deepEqual([taken.amount,taken.paid_amount],['100','100']);result.taken_back='DONE';
    await done('clerk','b04_record_verified_refund',{refund_id:taken.cancellation_id,original_tender_id:paid.result_id,cash_shift_id:drawer,amount:'100',currency:'BDT'},site.scope);result.cash_back='DONE';

    // ======================================================================== on credit, then more money than the bill
    const two=await sell('3',rahim),owes=await read('owner','customer_dues',{business_id:business,site_id:site.id},shop);
    assert.deepEqual(owes.rows.map(r=>[r.customer_id,Number(r.owed)]),[[rahim,150]]);result.credit='DONE';
    await pay('200',{order_id:two.order_id,advance_amount:'50'});assert.deepEqual((await counter()).advances.map(a=>[a.customer_id,a.left]),[[rahim,'50']]);result.advance='DONE';

    // ======================================================================== what the Owner reads of the day, and what the books say
    const [day]=(await read('owner','daily_sales',{business_id:business,site_id:site.id},shop)).rows;
    assert.deepEqual([day.orders,day.net,day.back_net,day.cost,day.back_cost,day.received,day.given_back,day.advance_in,day.owed].map(Number),[2,250,100,150,60,250,100,50,0]);
    const books=Object.fromEntries((await admin`SELECT a.account_code c,trim_scale(sum(l.debit_base-l.credit_base))::text v FROM fin.journal_line l JOIN fin.account a ON a.id=l.account_id
      WHERE l.tenant_id=${T} GROUP BY 1`).map(r=>[r.c,r.v]));
    assert.deepEqual([books['1100'],books['1300'],books['4901'],books['5100'],books['1901'],books['2901']],['200','510','-150','90','0','-50'],'cash 200, goods 17 at 30, income 150, cost 90, nothing owed, 50 kept');
    result.day='DONE';
  } finally {await D.end();await w.end();await admin.end();}
  console.log(JSON.stringify(result));
}
