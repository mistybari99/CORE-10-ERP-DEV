// B04 engine: the first recipe of a workspace that never adopted an approval setting (migration 212 PROVISIONAL; Center K-209 (3)), receipt key b04_rd_postgres.
// Real PostgreSQL, SYNTHETIC data only, a throwaway database migrated through the whole chain (tests/postgres.py B04 loop, key rd).
//   RD-01  the function stays private; what the default route serves and what it does not.
//   RD-02  the whole way in such a workspace, by public commands: the business switches production on, says what it makes, asks for the recipe, one
//          other person reads and approves it, and the person who asked publishes exactly that, once.
//   RD-03  a setting that was adopted since takes over; an approval on the default route stands for 24 hours.
//   RD-04  a refused recipe, and an approver who may no longer approve.
//   RD-05  where a setting was adopted nothing changes: its two reviewers decide.
//   RD-06  the storage refuses a default stage for a request that the default does not serve.
// Workspace C never adopted a setting. Workspace A adopted one, through the B02 pipeline (tests/lib-b04.mjs routePolicy).
// Disclosed: legal entities, businesses and the recipe method are direct synthetic rows (the public way of a recipe method is VM-11 of
// tests/b04-eng-valuation-method-postgres.mjs). RD-03 and RD-04 change stored rows past their triggers in transactions that are rolled back.
// Usage: node tests/b04-eng-recipe-default-postgres.mjs local <unix-socket-dir> <database>
import {harness,accountRoles,uuid,refusal,one,sleep,iso,AUTH,DAY,ROUTE_MEMBERS} from './lib-b04.mjs';

const H=await harness('b04rd',['cook','cook2','far']);
const {admin,S,key,as,nw,test,setup,finish}=H;
const RECIPE='PublishRecipeBOM',WINDOW='23514:review_window_closed',SUPER='55000:HELD: APPROVAL_ROUTE_SUPERSEDED',ROLL=new Error('rollback'),ASK={family_key:'NONMONETARY_REQUEST'};
const worlds=await setup({a:[...ROUTE_MEMBERS,'cook','cook2'],c:[...ROUTE_MEMBERS,'cook','cook2']},{beforePin:async o=>{await H.routePolicy(o.a,'ReserveHeadroom');}});
const A=worlds.a,C=worlds.c,{ask,vote}=accountRoles(H);
await as('owner',tx=>tx`SELECT api.register_action(${S('owner')},${A.T}::uuid,${A.R}::uuid,${RECIPE}::text,'NONMONETARY'::text)`);
await H.normalMode();

// ---------------------------------------------------------------- two bakeries, one in each workspace
const PROFILE=uuid(),FROM=new Date('2025-01-01T00:00:00Z');
await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${PROFILE},1,now(),now(),${'b04rd-'+PROFILE.slice(0,8)},
  ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',parameters:{profile_key:'b04rd-'+PROFILE.slice(0,8),required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:uuid()}})},'READY')`;
const grantAt=(X,who,action,scope)=>admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
  VALUES (${uuid()},${X.T},1,${X.vf},${X.vf},${X.m[who]},${action},${scope},NULL,NULL,${X.vf},NULL,NULL,'ALLOW')`;
const bakery=async X=>{const E=uuid(),L=uuid(),B=uuid(),SC=uuid();
  await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
    VALUES (${E},${X.T},1,now(),now(),'Synthetic legal entity',NULL,'XTS','ACTIVE',${'le-'+E.slice(0,8)},'XX',now()-interval '600 days')`;
  await admin.begin(async tx=>{await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${L},${X.T},'ENTITY',${E},now()-interval '600 days')`;
    await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key) VALUES (${B},${X.T},1,now(),now(),'Synthetic bakery',${PROFILE},'ACTIVE',${'setup-b04rd-'+B.slice(0,8)})`;
    await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to) VALUES (${uuid()},${X.T},1,now(),now(),${B},${E},${FROM},NULL)`;
    await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from,valid_to) VALUES (${SC},${X.T},'BUSINESS',${E},${B},${FROM},NULL)`;});
  for(const k of ['cook','cook2']){await X.grant(k,RECIPE);await grantAt(X,k,RECIPE,SC);}
  await X.grant('cook','RegisterItem');await grantAt(X,'cook','SetBusinessOption',L);await grantAt(X,'cook','SetBusinessItemProfile',SC);
  for(const k of ['rev1','rev2'])await X.grant(k,'ReviewAction').catch(()=>{});
  const kg=(await admin`SELECT api._publish_synthetic_unit(${X.T}::uuid,'kg','MASS',3::integer) AS id`)[0].id;
  await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from)
    VALUES (${uuid()},${X.T},'method_version_ref','PublishRecipeBOM/1',${X.R},'c10.recipe-method/1',${uuid()},${'d'.repeat(64)},${uuid()},${FROM})`;});
  return {E,L,B,SC,kg};};
const item=(X,W,name)=>as('cook',tx=>tx`SELECT * FROM api.register_item(${S('cook')},${X.T}::uuid,${tx.json({item_name:'Synthetic '+name,item_kind:'GOODS',base_uom_id:W.kg})},${key('i')})`.then(r=>r[0].item_id));
const profile=(X,W,id,made)=>as('cook',tx=>tx`SELECT * FROM api.set_business_item_profile(${S('cook')},${X.T}::uuid,${tx.json({business_id:W.B,item_id:id,expected_revision:0,effective_from:iso(250),roles:made?['SELLABLE']:['RAW_MATERIAL'],can_buy:!made,can_sell:made,
  can_stock:true,can_manufacture:made,can_rent:false,can_maintain:false,accounting_class:'INVENTORY',tracking_mode:'BULK',expiry_required:false,valuation_method:'MOVING_AVERAGE',negative_stock_allowed:false,stock_uom_id:W.kg,purchase_uom_id:W.kg,sales_uom_id:W.kg})},${key('p')})`);
const produce=(X,W)=>as('cook',tx=>tx`SELECT * FROM api.set_business_option(${S('cook')},${X.T}::uuid,${tx.json({entity_id:W.E,business_id:W.B,option_key:'pack.production',mode:'VALUE',value:'true',reason:'synthetic switch',expected_revision:0})},${key('sw')})`);
let line=0;const recipe=(W,cake,flour,over={})=>({business_id:W.B,output_item_id:cake,revision:1,input_lines:[{line_key:'L'+(++line),item_id:flour,qty:'6',uom_id:W.kg}],planned_yield:'10',routing_ref:null,effective_from:iso(8000),...over});
const publishIn=(tx,who,X,q,ik=key('rb'))=>tx`SELECT * FROM api.publish_recipe_bom(${S(who)},${X.T}::uuid,${tx.json(q)},${ik})`.then(one),publish=(who,X,q,ik)=>as(who,tx=>publishIn(tx,who,X,q,ik));
const serves=(X,action,payload=ASK,scope=X.R)=>admin`SELECT pol.default_route_serves(${X.T}::uuid,${scope}::uuid,${action},${admin.json(payload)}::jsonb) v`.then(r=>r[0].v);
const stages=id=>admin`SELECT s.required_reviewer_count::int n, s.default_route_id IS NOT NULL d, s.policy_version_id IS NOT NULL p FROM pol.approval_stage_assignment s WHERE s.request_id=${id}`.then(r=>[...r]);
const nothing=x=>!Object.keys(x.changed).length;
// what somebody does inside a transaction that first changes stored rows past their triggers; everything is rolled back
const inside=async(change,who,f)=>{let out;await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await change(tx);await tx`SET LOCAL session_replication_role=origin`;
  out=await refusal(()=>as(who,f,{begin:g=>tx.savepoint(g)}));throw ROLL;}).catch(e=>{if(e!==ROLL)throw e;});return out;};
const WA=await bakery(A),WC=await bakery(C);

await test('RD-01',async(o,ok)=>{
  [o.fn]=await admin`SELECT p.prosecdef def, pg_get_userbyid(p.proowner)='c10_definer' own, p.proconfig::text cfg, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app,
      EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) pub FROM pg_proc p WHERE p.oid='pol.default_route_serves(uuid,uuid,text,jsonb)'::regprocedure`;
  ok(!o.fn.def&&o.fn.cfg==='{"search_path=pg_catalog, pg_temp"}'&&!o.fn.app&&!o.fn.pub,'private, with the rights of its caller, a pinned search_path');
  o.recipe={root:await serves(C,RECIPE),entity:await serves(C,RECIPE,ASK,WC.L),business:await serves(C,RECIPE,ASK,WC.SC),other_root:await serves(C,RECIPE,ASK,A.R),setting:await serves(A,RECIPE),no_family:await serves(C,RECIPE,{}),
    other_family:await serves(C,RECIPE,{family_key:'APPROVAL'}),money:await serves(C,RECIPE,{amount:'1',currency:'XTS',effect_digest:'a'.repeat(64)})};
  ok(o.recipe.root===true&&Object.entries(o.recipe).every(([k,v])=>k==='root'||v===false),'a recipe, as an ordinary request, at the root of a workspace without a setting, and nothing else: '+JSON.stringify(o.recipe));
  o.kept={};for(const a of ['SetAccountRole','RegisterBankAccount','SetBusinessOption','CorrectLotExpiry','CancelWorkOrder','PublishChartOfAccounts','DefineFiscalPeriod'])o.kept[a]=await serves(C,a);ok(Object.values(o.kept).every(v=>v===true),'the seven of before are served as before');
  o.not={};for(const a of ['PublishMasterAttribute','ReverseStockMovement','ReleaseWorkOrder','SetBusinessItemProfile','PublishPolicy','ApprovePrice','ConfigureSupportLifecycle'])o.not[a]=await serves(C,a);ok(Object.values(o.not).every(v=>v===false),'no other request without money: '+JSON.stringify(o.not));
});

const goods={};
await test('RD-02',async(o,ok)=>{
  for(const [n,X,W] of [['a',A,WA],['c',C,WC]]){await produce(X,W);const g=goods[n]={cake:await item(X,W,'cake'),flour:await item(X,W,'flour')};await profile(X,W,g.cake,true);await profile(X,W,g.flour,false);}
  await sleep(400);
  const q=recipe(WC,goods.c.cake,goods.c.flour),r=await ask('cook',C,q,RECIPE);o.stages=await stages(r.request_id);
  ok(r.required_reviewers===1&&o.stages.length===1&&o.stages[0].n===1&&o.stages[0].d&&!o.stages[0].p,'one independent reviewer, on the default route');
  await C.grant('cook','ReviewAction');o.own=await nw(()=>vote('cook',C,r.request_id));ok(o.own.out==='42501:reviewer_not_independent'&&nothing(o.own),'whoever asks does not review');
  const seen=(await as('rev1',tx=>tx`SELECT * FROM api.ui_review_queue(${S('rev1')},${C.T}::uuid,${C.R}::uuid)`)).filter(x=>x.id===r.request_id);ok(seen.length===1,'the reviewer has it in the queue');
  const v=await vote('rev1',C,r.request_id),good={...q,review_id:v.review_id};
  for(const [k,who,x,want] of [['another_person','cook2',good,'42501:adopter_not_requester'],['another_quantity','cook',{...good,planned_yield:'11'},'23514:adopt_effect_digest_mismatch'],['another_line','cook',{...good,input_lines:[{...good.input_lines[0],qty:'5'}]},'23514:adopt_effect_digest_mismatch']]){
    const n=await nw(()=>publish(who,C,x));o[k]=n.out;ok(n.out===want&&nothing(n),k+': '+want);}
  const ik=key('rb'),p=await publish('cook',C,good,ik),again=await publish('cook',C,good,ik);ok(again.replayed===true&&again.subject_ref===p.subject_ref,'published; the same request again answers the same');
  o.twice=await nw(()=>publish('cook',C,good));ok(o.twice.out==='23505:request_already_adopted'&&nothing(o.twice),'the approval is used once');
  o.row=one(await admin`SELECT v.revision::int r, v.state s, b.base_output_qty::text y, (SELECT count(*)::int FROM mfg.bom_line l WHERE l.bom_id=b.id) lines FROM mfg.recipe_version v JOIN mfg.bom b ON b.recipe_version_id=v.id WHERE v.tenant_id=${C.T}`);
  ok(o.row.r===1&&o.row.s==='ACTIVE'&&Number(o.row.y)===10&&o.row.lines===1,'the first recipe of the workspace, one');
});

const next=over=>recipe(WC,goods.c.cake,goods.c.flour,{revision:2,effective_from:iso(DAY),...over});
await test('RD-03',async(o,ok)=>{
  const q=next(),r=await ask('cook',C,q,RECIPE),v=await vote('rev1',C,r.request_id),good={...q,review_id:v.review_id};
  o.superseded=await inside(tx=>tx`INSERT INTO pol.settings_adoption SELECT (jsonb_populate_record(a,jsonb_build_object('id',${uuid()}::text,'publication_id',${uuid()}::text,'tenant_id',${C.T}::text))).* FROM pol.settings_adoption a WHERE a.tenant_id=${A.T} LIMIT 1`,
    'cook',tx=>publishIn(tx,'cook',C,good));ok(o.superseded.startsWith(SUPER),'a setting was adopted since: this approval is no longer used');
  o.late=await inside(tx=>tx`UPDATE pol.review_decision SET reviewed_at=reviewed_at-interval '1441 minutes' WHERE request_id=${r.request_id}`,'cook',tx=>publishIn(tx,'cook',C,good));ok(o.late===WINDOW,'a day later it has run out');
  await publish('cook',C,good);o.n=(await admin`SELECT count(*)::int n FROM mfg.recipe_version WHERE tenant_id=${C.T}`)[0].n;ok(o.n===2,'in time and without a setting it is published');
});

await test('RD-04',async(o,ok)=>{
  const q=next({revision:3,effective_from:iso(2*DAY)}),r=await ask('cook',C,q,RECIPE),v=await vote('rev1',C,r.request_id,'REJECT');o.rejected=await nw(()=>publish('cook',C,{...q,review_id:v.review_id}));
  ok(o.rejected.out!=='OK'&&nothing(o.rejected),'a refused recipe is not published');
  const r2=await ask('cook',C,q,RECIPE),v2=await vote('rev1',C,r2.request_id);
  o.gone=await inside(tx=>tx`UPDATE iam.membership SET state='SUSPENDED' WHERE id=${C.m.rev1}`,'cook',tx=>publishIn(tx,'cook',C,{...q,review_id:v2.review_id}));ok(o.gone.includes('approval_reviewer_no_longer_authorized'),'the only reviewer was suspended: the approval does not count');
  o.nobody=await nw(()=>ask('rev2',C,q,RECIPE));ok(o.nobody.out===AUTH&&nothing(o.nobody),'without the right nobody asks');
});

await test('RD-05',async(o,ok)=>{
  const q=recipe(WA,goods.a.cake,goods.a.flour),r=await ask('cook',A,q,RECIPE);o.stages=await stages(r.request_id);ok(o.stages.every(s=>!s.d&&s.p)&&r.required_reviewers===2,'the two reviewers of the setting');
  const one1=await vote('rev1',A,r.request_id);o.one=await nw(()=>publish('cook',A,{...q,review_id:one1.review_id}));ok(o.one.out!=='OK'&&nothing(o.one),'one of two is not enough');
  const v=await vote('rev2',A,r.request_id);const p=await publish('cook',A,{...q,review_id:v.review_id});ok(!!p.subject_ref,'both: published');
});

await test('RD-06',async(o,ok)=>{
  // a stage of the default route put on a request of workspace A, past the command
  const q=recipe(WA,goods.a.cake,goods.a.flour,{revision:2,effective_from:iso(DAY)}),r=await ask('cook',A,q,RECIPE);
  o.out=await refusal(()=>admin.begin(async tx=>{await tx`INSERT INTO pol.approval_stage_assignment SELECT (jsonb_populate_record(s,jsonb_build_object('id',${uuid()}::text,'request_id',${r.request_id}::text,'tenant_id',${A.T}::text))).*
    FROM pol.approval_stage_assignment s WHERE s.tenant_id=${C.T} AND s.default_route_id IS NOT NULL LIMIT 1`;await tx`SET CONSTRAINTS ALL IMMEDIATE`;throw ROLL;}));
  ok(o.out!=='rollback'&&o.out!=='OK','refused by the table: '+o.out);
});

await finish('b04_rd_postgres');
