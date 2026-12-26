// The way of a whole day on the home of a business (Center H-21.39, migration ui_home_of_a_day), on the demo bakery with its five people and through the public route.
// The home alone leads: the test asks it whose turn it is, checks that this person's own home says so too, and lets that person do exactly the named thing. Where nobody holds a
// right it gives exactly the rights the home names, to the member it names. Nothing else is given. What it went through is held against the whole list, for every step after the books:
// running costs, goods made here, goods to the other shop, a sale, goods back from the customer, the drawer. SYNTHETIC data only; what is set up by hand is named where it is done.
import assert from 'node:assert/strict';
import {createHash,randomUUID as uuid} from 'node:crypto';
import test from 'node:test';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';
import {DEMO_KEY,demoWorkspace,registerMethod,withPostgres} from '../ui/tests/lib-ui-money.mjs';

const KEYS=['price_rule','opening','order','receipt','bill','payment','books','expense','making','transfer','sale','sale_back','day_end'];
if (process.argv.length===2) test('The home of the demo bakery leads five people through a whole day, from a running cost to the counted drawer',()=>{
  assert.deepEqual(withPostgres('tests/app-home-day.test.mjs',[]),{ok:true});
});
else await exercise(process.argv[2]);

async function exercise(host) {
  const H=await uiHarness('flow',['registrar','checker','approver','clerk'],{socketDir:host,database:'flow'}),{admin,w,verify,bearer,key,P,S}=H;
  const D=await demoWorkspace(host,'flow',S('owner'));
  try {
    await H.setup({});await D.arm();await D.signIn();await D.bootstrap();
    await admin`INSERT INTO auth.users (id,email) VALUES (${S('approver')},'demo-reviewer-a@core10-demo.test'),(${S('clerk')},'demo-staff@core10-demo.test'),
      (${S('registrar')},'demo-supervisor@core10-demo.test'),(${S('checker')},'demo-reviewer-b@core10-demo.test')`;
    await D.apply(D.batch());
    const [{t:T,r:R,p:owner}]=await admin`SELECT t.id t,s.id r,t.bootstrap_principal_id p FROM sas.tenant t JOIN iam.scope_registry s ON s.tenant_id=t.id AND s.scope_kind='TENANT' WHERE t.setup_key=${DEMO_KEY}`;
    for(const x of await admin`SELECT auth_subject s,id FROM iam.principal`)for(const k of ['approver','clerk','registrar','checker'])if(S(k)===x.s)P[k]=x.id;
    P.owner=owner;
    const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify)),now=(ms=0)=>new Date(Date.now()+ms).toISOString(),second=t=>t.replace(/\.\d+Z$/,'Z'),until=()=>second(now(3600000)),wait=ms=>new Promise(r=>setTimeout(r,ms));
    const call=async(who,op,input={},scope=R,extra={})=>route({method:'POST',path:'/api/v1/workspace/'+op,authorization:await bearer(who),body:{tenant_id:T,scope_id:scope,input,...extra}});
    const send=(who,op,input,scope)=>call(who,op,input,scope,{idempotency_key:key(op)});
    const done=async(who,op,input,scope)=>{const r=await send(who,op,input,scope);assert.equal(r.status,200,who+' '+op+' '+JSON.stringify(r.body));return r.body.receipt;};
    const read=async(who,op,input={},scope=R)=>{const r=await call(who,op,input,scope);assert.equal(r.status,200,who+' '+op+' '+JSON.stringify(r.body));return r.body;};
    const review=async id=>{const r=(await read('approver','reviews')).rows.find(x=>x.id===id||x.request_id===id);assert.ok(r,'the approver sees the request');
      await done('approver','review_approve',{request_id:id,expected_request_version:Number(r.request_version),review_stage_key:r.stage_key,request_payload_hash:r.request_payload_hash,
        route_version_id:r.route_version_id,stage_assignment_id:r.stage_assignment_id,reason:'কাল্পনিক: মিলিয়ে দেখা হয়েছে'});};

    const [{entity,leaf,business,shop}]=await admin`SELECT e.id entity,s.id leaf,b.id business,c.id shop FROM org.legal_entity e JOIN iam.scope_registry s ON s.entity_id=e.id AND s.scope_kind='ENTITY'
      JOIN org.business b ON b.tenant_id=e.tenant_id AND b.setup_key=e.setup_key JOIN iam.scope_registry c ON c.tenant_id=e.tenant_id AND c.scope_kind='BUSINESS' WHERE e.tenant_id=${T} AND e.setup_key='demo-seed/bakery'`;
    const sites=await admin`SELECT s.site_code code,s.id,c.id scope,l.id place,l.location_code store FROM org.site s JOIN iam.scope_registry c ON c.site_id=s.id AND c.scope_kind='SITE' JOIN org.location l ON l.site_id=s.id WHERE s.tenant_id=${T} ORDER BY 1`;
    const at=id=>sites.find(s=>s.id===id),other=id=>sites.find(s=>s.id!==id),[main]=sites;
    const items=Object.fromEntries((await admin`SELECT i.name,i.id,i.item_code code,i.base_uom_id uom,u.unit_code unit FROM mdm.item i JOIN mdm.unit u ON u.id=i.base_uom_id WHERE i.tenant_id=${T}`).map(r=>[r.name,r]));
    const flour=items['ডেমো ময়দা'.normalize('NFC')],cake=items['ডেমো কেক'.normalize('NFC')];
    const here={business_id:business},PEOPLE=['approver','clerk','registrar','checker'],PLATFORM={REGISTRAR:'registrar',CHECKER:'checker'};
    const home=async(who='owner')=>(await read(who,'business_home',here)).steps,step=async(who,k)=>(await home(who)).find(s=>s.key===k);
    const account=async code=>(await admin`SELECT id FROM fin.account WHERE tenant_id=${T} AND account_code=${code}`)[0].id;
    // FIXTURE: the membership of the seed itself lasts one minute; here that minute is over, as everywhere else
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;const gone=await tx`UPDATE iam.membership m SET valid_to=now() FROM iam.principal p WHERE p.id=m.principal_id AND m.tenant_id=${T} AND p.auth_subject='synthetic-seed/demo-bakery' RETURNING 1`;assert.equal(gone.length,1);});
    // FIXTURE: accounts of a chart of its own; a chart has its own page and its own test
    const made={};for(const [role,code,kind] of [['WORK_IN_PROGRESS','1360','ASSET'],['GOODS_IN_TRANSIT','1350','ASSET']])
      made[role]=(await admin`SELECT coalesce((SELECT id FROM fin.account WHERE tenant_id=${T} AND account_code=${code}),api._publish_synthetic_account(${T}::uuid,${entity}::uuid,${code},${kind},NULL)) id`)[0].id;
    made.CASH_ON_HAND=await account('1100');

    // ======================================================================== the numbered way: thirteen steps, nothing of the shop before there are goods
    assert.deepEqual((await home()).map(s=>[s.no,s.key]),KEYS.map((k,i)=>[i+1,k]));
    assert.deepEqual((await home()).slice(9).map(s=>[s.state,s.after]),[['LATER','receipt'],['LATER','receipt'],['LATER','sale'],['LATER','sale']]);

    // ======================================================================== what each person does when the home names him: one entry for one op
    let need;                                            // what the step before leaves to the next one
    const sheet=async(who,sheet_kind,s)=>{const sheet_no=sheet_kind+'-1',{intent_id}=await done(who,'open_stock_sheet',{sheet_kind,sheet_no,expires_at:until()},s.scope);
      return (await done(who,'register_stock_sheet',{intent_id,sheet_kind,sheet_no,captured_at:second(now(-100))},s.scope)).artifact_id;};
    const drawer=async(who,action,s,counted_amount)=>{const q={site_id:s.id,custodian_id:P[who],action,actual_at:now(-300),counted_amount,currency:'BDT'},{intent_id}=await done(who,'open_cash_sheet',{...q,expires_at:until()},s.scope);
      const {artifact_id}=await done(who,'register_cash_sheet',{...q,intent_id,captured_at:now(-100)},s.scope);return (await done(who,'b04_manage_cash_shift',{...q,sheet_id:artifact_id},s.scope)).result_id;};
    const recipe={business_id:business,output_item_id:cake.id,revision:1,input_lines:[{line_key:'1',item_id:flour.id,qty:'0.5',uom_id:flour.uom}],planned_yield:'1'};
    const DO={
      open_expense_voucher:async(who,s)=>{const q={site_id:s.site_id,expense_account_id:await account('5700'),amount:'120',currency:'BDT',actual_at:now(-300),paid_from:'OWNER',description:'কাল্পনিক রিকশা ভাড়া'},{scope}=at(s.site_id);
        const {intent_id}=await done(who,'open_expense_voucher',{...q,expires_at:until()},scope);need={cost:{...q,voucher_id:(await done(who,'register_expense_voucher',{...q,intent_id,captured_at:now(-100)},scope)).artifact_id}};},
      request_operating_expense_approval:async who=>{need.request=(await done(who,'request_operating_expense_approval',{...need.cost,valid_until:until()})).approval_request_id;},
      b04_record_operating_expense:(who,s)=>done(who,'b04_record_operating_expense',need.cost,at(s.site_id).scope),
      review_approve:()=>review(need.request),
      set_business_option:who=>done(who,'set_business_option',{entity_id:entity,business_id:business,option_key:'pack.production',mode:'VALUE',value:'true',reason:'কাল্পনিক: এই দোকান নিজে বানায়',expected_revision:0},leaf),
      set_item_settings:async who=>{const [p]=await admin`SELECT * FROM mdm.business_item_profile WHERE tenant_id=${T} AND item_id=${cake.id} ORDER BY revision DESC LIMIT 1`;
        await done(who,'set_item_settings',{business_id:business,item_id:cake.id,expected_revision:Number(p.revision),effective_from:now(300),roles:p.roles,can_buy:false,can_sell:true,can_stock:true,can_manufacture:true,can_rent:false,can_maintain:false,
          accounting_class:p.accounting_class,tracking_mode:p.tracking_mode,expiry_required:p.expiry_required,stock_cost_per_site:p.valuation_scope==='SITE',stock_uom_id:cake.uom,purchase_uom_id:cake.uom,sales_uom_id:cake.uom},shop);await wait(500);},
      // the method of a recipe goes the same way as the rule of step 1 (tests/app-business-home.test.mjs); the proof of the release is already there. FIXTURE: here its registration stands at once
      review_capability_registration:()=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
        await tx`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
          VALUES (${uuid()},${T},'method_version_ref','PublishRecipeBOM/1',${R},'c10.recipe-method/1',${uuid()},${'d'.repeat(64)},${uuid()},now()-interval '1 hour',NULL)`;}),
      request_recipe:async who=>{const q={...recipe,effective_from:now(4000)};need={recipe:q,request:(await done(who,'request_recipe',{...q,reason:'কাল্পনিক রেসিপি',valid_until:until()})).request_id};},
      publish_recipe:async who=>done(who,'publish_recipe',{...need.recipe,review_id:(await read(who,'recipes',here)).business.requests.find(r=>r.request_id===need.request).review_id}),
      set_account_role:(who,s)=>done(who,'set_account_role',{entity_id:entity,role_key:s.role_key,account_id:made[s.role_key],expected_revision:0,effective_from:now(-1000)},leaf),
      release_work_order:async(who,s)=>{const [{id}]=await admin`SELECT id FROM mfg.bom WHERE tenant_id=${T}`;need={site:at(s.site_id),order:(await done(who,'release_work_order',{bom_version_id:id,output_item_id:cake.id,planned_qty:'20',planned_start:now(1000),site_id:s.site_id},at(s.site_id).scope)).result_id};},
      consume_inputs:async(who,s)=>{const site=at(s.site_id),sheet_id=await sheet(who,'INPUT_USE',site);await done(who,'consume_inputs',{work_order_id:need.order,lines:[{item_id:flour.id,location_id:site.place,qty:'10',uom_id:flour.uom}],actual_at:now(-50),sheet_id},site.scope);},
      record_yield:async(who,s)=>{const site=at(s.site_id),sheet_id=await sheet(who,'YIELD',site);
        await done(who,'record_yield',{work_order_id:need.order,output_lines:[{item_id:cake.id,location_id:site.place,qty:'20',uom_id:cake.uom}],waste_lines:[],sheet_id,actual_at:now()},site.scope);},
      b04_dispatch_stock:async(who,s)=>{const a=at(s.site_id),b=other(a.id),sheet_id=await sheet(who,'TRANSFER_OUT',a);
        need={transfer:(await done(who,'b04_dispatch_stock',{from_location_id:a.place,to_location_id:b.place,lines:[{item_id:cake.id,qty:'5',uom_id:cake.uom}],dispatched_at:now(-50),sheet_id},a.scope)).result_id,to:b.id};},
      b04_confirm_receipt:async(who,s)=>{assert.equal(s.site_id,need.to,'the shop the goods go to');const b=at(s.site_id),sheet_id=await sheet(who,'TRANSFER_IN',b),[t]=(await read(who,'stock_transfers',{},b.scope)).transfers;
        await done(who,'b04_confirm_receipt',{transfer_id:need.transfer,lines:t.lines.map(l=>({source_line_id:l.source_line_id,item_id:l.item_id,uom_id:cake.uom,qty:'5'})),received_at:now(),sheet_id},b.scope);},
      set_sales_settings:async who=>{need={walkIn:(await done('owner','register_party',{party_name:'খুচরা খদ্দের (কাল্পনিক)',role_key:'customer'})).party_id};await done(who,'set_sales_settings',{business_id:business,expected_revision:0,walk_in_customer_id:need.walkIn},shop);},
      prepare_price_list:async who=>{const setup=await read(who,'sales_setup',here,shop);need.list=await done(who,'prepare_price_list',{scope_id:setup.price_scope_id,expected_revision:0,lines:[{item_id:cake.id,uom_id:cake.uom,unit_price:'50'}]},shop);need.scope=setup.price_scope_id;},
      approve_price:who=>done(who,'approve_price',{scope_id:need.scope,price_rule_id:need.list.price_rule_id,proof_id:need.list.proof_id,effective_from:now(-100)},shop),
      commit_order:async(who,s)=>{const site=at(s.site_id),o=await done(who,'commit_order',{customer_id:need.walkIn,price_version_id:need.list.price_rule_id,cash_shift_id:need.drawer,currency:'BDT',channel:'COUNTER',delivery_method:'HAND_OVER',
        order_lines:[{line_key:'1',item_id:cake.id,uom_id:cake.uom,qty:'2'}]},site.scope);need={...need,sold:o.order_id};},
      request_part_return_approval:async(who,s)=>{const sold=await read(who,'sale',{order_id:need.sold},at(s.site_id).scope);need.back={order_id:need.sold,reason:'কাল্পনিক: একটা বেশি নেওয়া হয়েছিল',return_lines:[{original_line_id:sold.lines[0].id,qty:'1',uom_id:sold.lines[0].uom_id,condition:'GOOD',disposition:'RESTOCK'}]};
        need.request=(await done(who,'request_part_return_approval',{...need.back,valid_until:until()})).approval_request_id;},
      b04_record_cash_tender:async(who,s)=>{assert.equal(s.order_id,need.sold,'the sale whose money did not come yet');await done(who,'b04_record_cash_tender',{cash_shift_id:need.drawer,order_id:need.sold,amount:'100',currency:'BDT'},at(s.site_id).scope);},
      accept_return:(who,s)=>done(who,'accept_return',need.back,at(s.site_id).scope),
      b04_record_verified_refund:async(who,s)=>{assert.equal(s.order_id,need.sold,'the sale of which something came back');const {scope}=at(s.site_id),{refund:r}=await read(who,'sale',{order_id:s.order_id},scope);
        await done(who,'b04_record_verified_refund',{refund_id:r.return_id,original_tender_id:r.tender_id,cash_shift_id:need.drawer,amount:r.amount,currency:r.currency},scope);},
      b04_manage_cash_shift:async(who,s)=>{if(s.task==='DRAWER_OPEN')need.drawer=await drawer(who,'OPEN',at(s.site_id),'0');else await drawer(who,'CLOSE',at(s.site_id),'50');},
    };
    // the records bent inside one transaction, the home read in it, and all of it put back
    const bent=async(k,sqls,who='owner')=>{let out;await H.as(who,async tx=>{await tx`SET LOCAL session_replication_role=replica`;for(const q of sqls){const r=await tx.unsafe(q);assert.ok(r.count>0,q);}await tx`SET LOCAL session_replication_role=origin`;
        const [{h}]=await tx`SELECT api.ui_business_home(${S(who)},${T}::uuid,${R}::uuid,${business}::uuid) h`;out=h.steps.find(s=>s.key===k);throw new Error('put back');},admin).catch(e=>{if(e.message!=='put back')throw e;});return out;};
    const holds=(who,action,scope)=>`INSERT INTO iam.authority_grant SELECT (jsonb_populate_record(g,jsonb_build_object('id',gen_random_uuid(),'action_key','${action}','scope_id','${scope}',
      'membership_id',(SELECT m.id FROM iam.membership m WHERE m.tenant_id='${T}' AND m.principal_id='${P[who]}')))).* FROM iam.authority_grant g WHERE g.tenant_id='${T}' AND g.action_key='ReviewAction' AND g.revoked_at IS NULL LIMIT 1`;
    // the home alone leads, until the step is done. Returned: who did what
    const given={},follow=async k=>{const trail=[];
      for(let i=0;i<40;i++){
        const s=await step('owner',k);
        if(s.state==='DONE')return trail;
        // before K-209 (3) is ruled nobody can agree a first recipe here, and the home says so. FIXTURE: from then on as C10-ENGINE built it, the other person by default
        if(s.reason==='REVIEW_ROUTE_MISSING'){assert.deepEqual([k,s.state,s.waits_on],['making','HELD',[]]);const [{def}]=await admin`SELECT pg_get_functiondef('pol.default_route_serves(uuid,uuid,text,jsonb)'::regprocedure) def`;
          assert.ok(!def.includes("'PublishRecipeBOM'"));await admin.unsafe(def.replace("'DefineFiscalPeriod')","'DefineFiscalPeriod','PublishRecipeBOM')"));continue;}
        if(s.task==='START'){assert.deepEqual([s.state,s.waits_on],['WAITING',[]]);trail.push('START');await wait(Math.max(0,Date.parse(s.starts_at)-Date.now())+300);continue;}
        if(s.task==='GIVE_RIGHT'){assert.equal(s.state,'YOURS');const who=PEOPLE.find(x=>P[x]===s.give.to_id);assert.ok(who,k+' '+JSON.stringify(s));assert.notEqual(who,'owner');
          for(const g of s.give.rights){assert.ok(g.place_kind==='TENANT'||g.place_label,JSON.stringify(g));
            await done('owner',g.place_kind==='TENANT'?'grant_authority':'grant_authority_below_root',{subject_id:s.give.to_id,action_key:g.action_key,...(g.place_kind==='TENANT'?{}:{place_id:g.place_id}),valid_from:now(-25),valid_to:now(7200000),effect:'ALLOW',delegable:false});}
          given[s.then]??=s.give.rights.map(r=>r.action_key).sort();trail.push('GIVE '+who+' '+s.then);await wait(60);continue;}
        // whom it waits for: the platform person by name, else the one member whose own home says it is his
        let who=s.state==='YOURS'?'owner':PLATFORM[s.waits_on[0]];
        if(!who){assert.ok(s.waits_on.length,k+' '+JSON.stringify(s));for(const x of PEOPLE){const r=await call(x,'business_home',here);if(r.status===200&&r.body.steps.find(y=>y.key===k).state==='YOURS'){who=x;break;}}}
        assert.ok(who,k+' '+JSON.stringify(s));
        if(['PROOF_REVIEW','PROOF_REGISTER'].includes(s.task))assert.equal((await call(who,'business_home',here)).status,403,'a platform person has no right in the workspace, so no home');
        const mine=who==='owner'||s.task.startsWith('PROOF_')?s:await step(who,k);assert.deepEqual([mine.state,mine.task,mine.op],[mine===s?s.state:'YOURS',s.task,s.op],who+' '+JSON.stringify([s,mine]));
        // who asked does not approve, also when he may approve what others ask
        if(s.task==='REVIEW')assert.equal((await bent(k,[holds(trail.at(-1).split(' ')[0],'ReviewAction',R)],trail.at(-1).split(' ')[0])).state,'WAITING',k);
        // the page finds the shop of the work in this person's own list of places (C10-FLOW, 8092985333)
        if(who!=='owner'&&mine.site_id&&s.task!=='REVIEW')assert.ok((await read(who,'work_context')).rows.some(r=>r.kind==='PLACE'&&r.scope_id===at(mine.site_id).scope),who+' '+JSON.stringify(mine));
        assert.ok(DO[s.op],k+' '+JSON.stringify(s));await DO[s.op](who,mine);trail.push(who+' '+s.task+' '+s.op);
      }
      assert.fail(k+' does not end: '+trail.join(' | '));};

    // ======================================================================== running costs need no goods
    const trail={expense:await follow('expense')};

    // ======================================================================== goods on the shelf: the rule and the opening stock, as tests/app-business-home.test.mjs walks them
    const give=(who,action_key,place_id)=>done('owner',place_id?'grant_authority_below_root':'grant_authority',{subject_id:P[who],action_key,...(place_id?{place_id}:{}),valid_from:now(-25),valid_to:now(7200000),effect:'ALLOW',delegable:false});
    for(const a of ['OpenEvidenceIntent','RegisterRuleDefinitionEvidence','RegisterRuleDefinition','RecordEvidence'])await give('clerk',a);
    await registerMethod(H,{T,R,who:'clerk',registrar:'registrar',checker:'checker',done,send,read,review});
    const COLS=[['site','KEY','stock.site_code'],['loc','KEY','stock.location_code'],['item','KEY','stock.item_code'],['uom','KEY','stock.uom_code'],['qty','DECIMAL','stock.qty'],
      ['value','DECIMAL','stock.value'],['inv','KEY','stock.inventory_account_code'],['off','KEY','stock.offset_account_code']];
    const body=JSON.stringify({schema:'c21.opening-source.synthetic.r1',label:'SYNTHETIC opening stock (NOT OPERATIONAL)',header:COLS.map(([column,kind])=>({column,kind})),
      rows:sites.map(s=>[s.code,s.store,flour.code,flour.unit,'100','6000','1300','3100'])}),hash=createHash('sha256').update(body).digest('hex');
    const paper=await done('clerk','open_evidence_intent',{intent_kind:'OPENING_IMPORT',intent_key:key('sheet'),target_key:'opening_batch',version_key:'c21-r1',target_digest:hash,expires_at:until()},leaf);
    const {artifact_id}=await done('clerk','register_opening_source_evidence',{intent_id:paper.intent_id,quarantine_id:uuid(),expected_content_hash:hash,captured_at:second(now(-1000)),source_description:'কাল্পনিক শুরুর মজুত',content_base64:Buffer.from(body).toString('base64')},leaf);
    const {batch_id}=await done('clerk','stage_opening_r1',{artifact_id,source_hash:hash,as_of:now(-200),template_version_id:uuid(),source_timezone:'Asia/Dhaka',blank_policy:'REJECT_REQUIRED_BLANK',
      mappings:COLS.map(([source_column,,target_key])=>({source_column,target_key,required:true}))},leaf);
    await review((await done('owner','request_opening_approval',{batch_id,valid_until:until()})).approval_request_id);
    assert.equal((await done('owner','approve_opening',{batch_id,review_receipt_id:(await read('owner','opening_plan',{batch_id})).approval.review_id})).state,'POSTED');

    for(const k of ['making','transfer','sale','sale_back','day_end'])trail[k]=await follow(k);
    // the Owner sends (226), so the clerk takes the goods in
    const taker='clerk',neither='checker';
    assert.deepEqual(trail,{
      expense:['owner VOUCHER open_expense_voucher','owner REQUEST request_operating_expense_approval','approver REVIEW review_approve','owner FINISH b04_record_operating_expense'],
      making:['owner SWITCH_ON set_business_option','owner SWITCH_ON set_item_settings','checker PROOF_REVIEW review_capability_registration','owner RECIPE request_recipe',
        'approver REVIEW review_approve','owner FINISH publish_recipe','START','owner RELEASE release_work_order','owner TAKE consume_inputs','owner YIELD record_yield'],
      // who sent the goods does not take them in: somebody else gets that right
      transfer:['owner SEND b04_dispatch_stock','GIVE '+taker+' b04_confirm_receipt',taker+' RECEIVE b04_confirm_receipt'],
      // the right to take the money came with the drawer (250): nobody sells and then cannot take what the customer holds out
      sale:['GIVE clerk set_sales_settings','clerk SWITCH_ON set_sales_settings','GIVE clerk prepare_price_list','clerk PRICE prepare_price_list','GIVE clerk approve_price','clerk PRICE approve_price',
        'GIVE clerk b04_manage_cash_shift','clerk DRAWER_OPEN b04_manage_cash_shift','clerk SELL commit_order','clerk TAKE_CASH b04_record_cash_tender'],
      sale_back:['GIVE clerk request_part_return_approval','clerk REQUEST request_part_return_approval','approver REVIEW review_approve','clerk FINISH accept_return','GIVE clerk b04_record_verified_refund','clerk GIVE_CASH b04_record_verified_refund'],
      day_end:['clerk DRAWER_CLOSE b04_manage_cash_shift']});
    // two cakes of 50 sold and paid, one brought back and paid back: the count agrees with the books
    assert.deepEqual((await admin`SELECT trim_scale(expected_amount)::text e, trim_scale(counted_amount)::text c FROM pay.cash_shift_event WHERE tenant_id=${T} AND kind='CLOSE'`).map(x=>[x.e,x.c]),[['50','50']]);
    assert.deepEqual((await home()).filter(s=>s.state==='DONE').map(s=>s.key),['price_rule','opening','books','expense','making','transfer','sale','sale_back','day_end']);
    // why goods moved is said in the list of movements, in both directions, and nothing of this day is 'other'
    const moves=(await read('owner','stock_movements',here)).rows;
    assert.deepEqual([...new Set(moves.map(r=>r.source+' '+r.direction))].sort(),['MADE IN','MAKING OUT','OPENING IN','SALE OUT','SALE_BACK IN','TRANSFER IN','TRANSFER OUT']);
    // who holds one right of these steps at a shop reads the way, and no figure; who holds none of them is refused
    assert.equal((await read(taker,'business_home',here)).figures,null);assert.equal((await call(neither,'business_home',here)).status,403);

    // ======================================================================== the turns this day did not take. FIXTURE: the records are bent inside one transaction, read, and put back
    const says=(s,...want)=>assert.deepEqual([s.state,s.task,s.op,...(s.give?[s.then,PEOPLE.find(x=>P[x]===s.give.to_id),[...new Set(s.give.rights.map(r=>r.action_key))]]:[])],want,JSON.stringify(s));
    const siteOf=async(table,col='site_id')=>(await admin.unsafe(`SELECT ${col} id FROM ${table} WHERE tenant_id='${T}'`))[0].id;
    // a yield that is not there any more, then materials that are not taken yet: the order goes on where it stands
    const noYield=['DELETE FROM mfg.yield'];
    says(await bent('making',noYield),'YOURS','YIELD','record_yield');says(await bent('making',[...noYield,'DELETE FROM mfg.wip_record']),'YOURS','TAKE','consume_inputs');
    says(await bent('making',[...noYield,'DELETE FROM mfg.wip_record','DELETE FROM mfg.work_order']),'YOURS','RELEASE','release_work_order');
    // an expense that is not in the books: its voucher is there and unused, so nobody writes a second one
    says(await bent('expense',['DELETE FROM fin.expense_voucher']),'YOURS','REQUEST','request_operating_expense_approval');
    // a voucher that an expense has used is not offered for another one
    says(await bent('expense',['UPDATE fin.expense_voucher SET business_id=gen_random_uuid()']),'YOURS','VOUCHER','open_expense_voucher');
    // who receives writes the paper of it too, although the sender could write one, and may choose to work in that shop. With one of the three missing it is not his turn
    assert.deepEqual(given.b04_confirm_receipt,['ConfirmReceipt','RegisterStockSheetEvidence','SwitchContext']);
    for(const lost of ['RegisterStockSheetEvidence','SwitchContext']){
      const s=await bent('transfer',['DELETE FROM inv.transfer_event_line','DELETE FROM inv.transfer_event',`UPDATE iam.authority_grant SET revoked_at=now() WHERE action_key='${lost}' AND membership_id=(SELECT m.id FROM iam.membership m WHERE m.tenant_id='${T}' AND m.principal_id='${P[taker]}')`]);
      says(s,'YOURS','GIVE_RIGHT','grant_authority_below_root','b04_confirm_receipt',taker,[lost]);}
    // three of five arrived: what did not is settled, asked at the shop it left
    const three='UPDATE inv.transfer_event_line SET base_qty=3';says(await bent('transfer',[three]),'YOURS','SETTLE','request_transfer_settlement_approval');
    const part=await bent('transfer',[three,`UPDATE iam.authority_grant SET revoked_at=now() WHERE action_key='SettleTransfer'`]);
    says(part,'YOURS','GIVE_RIGHT','grant_authority_below_root','request_transfer_settlement_approval','clerk',['SettleTransfer']);assert.equal(part.site_id,await siteOf('inv.transfer','from_site_id'));
    assert.deepEqual(part.give.rights.map(r=>r.place_kind),['SITE','TENANT']);
    // the drawer on hold is let go by somebody else than whose it is
    const held=["UPDATE pay.cash_shift_event SET kind='HOLD',state='HELD'"],hold=await bent('day_end',held);
    assert.equal(hold.task,'GIVE_RIGHT');assert.equal(hold.then,'b04_manage_cash_shift');assert.notEqual(hold.give.to_id,P.clerk);assert.deepEqual([(await bent('day_end',held,'clerk')).state],['WAITING']);
    // the drawer that is open again is counted
    says(await bent('day_end',['DELETE FROM pay.cash_shift_event'],'clerk'),'YOURS','DRAWER_CLOSE','b04_manage_cash_shift');
    // nothing sold, no drawer open: it is opened before a sale; one that is open is sold from; and where a price needs a second person, not the one who wrote the list
    const unsold=['DELETE FROM com.customer_order'],noPrice=[...unsold,'DELETE FROM com.price_rule'];
    says(await bent('sale',unsold,'clerk'),'YOURS','DRAWER_OPEN','b04_manage_cash_shift');says(await bent('sale',[...unsold,'DELETE FROM pay.cash_shift_event'],'clerk'),'YOURS','SELL','commit_order');
    // who runs the drawer need not be who sells, as long as somebody else may sell: he is not asked to take that right too
    const nobodyBoth=[...unsold,`UPDATE iam.authority_grant SET revoked_at=now() WHERE action_key='ManageCashShift'`,...sites.flatMap(s=>['ManageCashShift','OpenEvidenceIntent','RegisterCashCountEvidence','SwitchContext'].map(a=>holds(neither,a,s.scope)))];
    says(await bent('sale',nobodyBoth,neither),'YOURS','DRAWER_OPEN','b04_manage_cash_shift');
    // nobody may take money: whoever opens and sells still comes before whoever only opens
    const off=a=>`UPDATE iam.authority_grant SET revoked_at=now() WHERE action_key='${a}'`,opens=who=>sites.flatMap(s=>['ManageCashShift','OpenEvidenceIntent','RegisterCashCountEvidence','SwitchContext'].map(a=>holds(who,a,s.scope)));
    says(await bent('sale',[...unsold,off('RecordCashTender'),...opens(neither)],'clerk'),'YOURS','DRAWER_OPEN','b04_manage_cash_shift');says(await bent('sale',[...unsold,off('RecordCashTender'),...opens(neither)],neither),'WAITING','DRAWER_OPEN','b04_manage_cash_shift');
    // and nobody opens, somebody sells, nobody takes money: the last right goes with the first, the middle one is not given again
    const gives=async sql=>{const s=await bent('sale',sql);assert.deepEqual([s.task,s.then],['GIVE_RIGHT','b04_manage_cash_shift']);return s.give.rights.map(r=>r.action_key);};
    const both=[...unsold,off('ManageCashShift')],rights=await gives(both),more=await gives([...both,off('RecordCashTender')]),most=await gives([...both,off('RecordCashTender'),off('CommitOrder')]),
      owns=await gives([...both,off('RecordCashTender'),off('CommitOrder'),...sites.map(s=>holds('owner','CommitOrder',s.scope))]);   // the Owner sells: nobody else is given that too
    assert.deepEqual([rights,more,most,owns].map(r=>['ManageCashShift','CommitOrder','RecordCashTender'].filter(a=>r.includes(a))),[['ManageCashShift'],['ManageCashShift','RecordCashTender'],['ManageCashShift','CommitOrder','RecordCashTender'],['ManageCashShift','RecordCashTender']]);
    says(await bent('sale',noPrice,'clerk'),'YOURS','PRICE','approve_price');says(await bent('sale',[...noPrice,'UPDATE com.sales_setting SET price_needs_second_person=true'],'clerk'),'WAITING','PRICE','approve_price');
    says(await bent('sale',[...unsold,"UPDATE com.price_rule SET effective_from=now()+interval '1 day'"]),'WAITING','START',undefined);
    // the money of a sale did not come: the sale is not done, and the day does not end before it; on credit nobody waits for it
    const unpaid=['DELETE FROM fin.open_item_allocation','DELETE FROM com.return_line','DELETE FROM com.return_case'],openDrawer='DELETE FROM pay.cash_shift_event',soldId=(await admin`SELECT id FROM com.customer_order WHERE tenant_id=${T}`)[0].id;
    const cash=await bent('sale',[...unpaid,openDrawer],'clerk');says(cash,'YOURS','TAKE_CASH','b04_record_cash_tender');assert.deepEqual([cash.order_id,cash.site_id],[soldId,await siteOf('com.customer_order')]);
    says(await bent('day_end',[...unpaid,openDrawer],'clerk'),'LATER',undefined,undefined);says(await bent('sale',[...unpaid,'UPDATE com.customer_order SET on_credit=true'],'clerk'),'DONE',undefined,undefined);
    // into an open drawer, and only by whose it is where the business says so
    says(await bent('sale',unpaid,'clerk'),'YOURS','DRAWER_OPEN','b04_manage_cash_shift');
    const others=sites.flatMap(s=>['RecordCashTender','SwitchContext'].map(a=>holds(neither,a,s.scope))),own='UPDATE com.sales_setting SET cash_only_into_own_drawer=';
    says(await bent('sale',[...unpaid,openDrawer,...others,own+'false'],neither),'YOURS','TAKE_CASH','b04_record_cash_tender');says(await bent('sale',[...unpaid,openDrawer,...others,own+'true'],neither),'WAITING','TAKE_CASH','b04_record_cash_tender');
    // a right at the root alone does not open the page of a shop
    says(await bent('sale',[...unpaid,openDrawer,own+'false',holds(neither,'RecordCashTender',R),...sites.map(s=>holds(neither,'RecordCashTender',s.scope))],neither),'WAITING','TAKE_CASH','b04_record_cash_tender');
    // nobody has to bring anything back, or send anything to another shop: the page need not wait for it; what was begun is not optional
    for(const [k,sqls,want] of [['sale_back',['DELETE FROM com.return_line','DELETE FROM com.return_case'],true],['transfer',['DELETE FROM inv.transfer'],true],['transfer',['DELETE FROM inv.transfer_event_line','DELETE FROM inv.transfer_event'],undefined]])
      assert.equal((await bent(k,sqls,'clerk')).optional,want,k);
    // the money of what came back is still owed: given by somebody else than who agreed to the return
    const owed=["DELETE FROM fin.open_item_allocation WHERE original_allocation_id IS NOT NULL",'DELETE FROM pay.tender WHERE return_id IS NOT NULL',openDrawer],back=await bent('sale_back',owed,'clerk');
    says(back,'YOURS','GIVE_CASH','b04_record_verified_refund');assert.deepEqual([back.order_id,back.optional],[soldId,undefined]);
    says(await bent('sale_back',[...owed,'UPDATE com.return_case SET returned_by=approver_id, approver_id=returned_by'],'clerk'),'WAITING','GIVE_CASH','b04_record_verified_refund');
    // goods were sold: that stays so when they come back; and nothing comes back before a sale
    says(await bent('sale_back',unsold),'LATER',undefined,undefined);
    // one right of these steps at one shop of the business opens the home, whichever it is
    for(const a of ['RegisterExpenseEvidence','RecordOperatingExpense','SetBusinessOption','SetBusinessItemProfile','PublishRecipeBOM','ReleaseWorkOrder','ConsumeInputs','RecordYield','SetAccountRole','DispatchStock','ConfirmReceipt','SettleTransfer',
      'SetSalesSettings','PreparePriceList','ApprovePrice','ManageCashShift','CommitOrder','RecordCashTender','AcceptReturn','CancelOrder','RecordVerifiedRefund'])assert.equal((await bent('expense',[holds(neither,a,main.scope)],neither)).state,'DONE',a);
    // a business with one open shop has nothing to send, unless goods are still on the way
    assert.equal(await bent('transfer',['DELETE FROM inv.transfer',`DELETE FROM iam.scope_registry WHERE site_id='${main.id}'`]),undefined);
  } finally {await D.end();await w.end();await admin.end();}
  console.log(JSON.stringify({ok:true}));
}
