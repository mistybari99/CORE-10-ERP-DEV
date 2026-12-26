// B04 engine, C-024 AuthorizePurchase r1 (migration 135 PROVISIONAL; Center K-149 (2), ruled 2026-12-24), receipt key b04_eq_postgres: one
// approved purchase order with its lines. Center H-20.3, H-21.5, K-130. Real PostgreSQL, SYNTHETIC data only, a throwaway database migrated
// through the whole chain (tests/postgres.py B04 loop, key eq).
//   EQ-01  structure: the command keeps the 091 signature and ACL, the two helpers are private, K-1 promoted from 073, K-5 MANDATORY; the two
//          tables: no physical hold, producer guard, append-only, INSERT for the definer only, both policies under the live marker.
//   EQ-02  no live marker: malformed 23514; a granted, valid call is HELD; nothing written.
//   EQ-03  the worked example: three lines, exact rows, one occurrence, receipt, enforcement and audit row; no stock, journal or commitment.
//   EQ-04  authorization before any read: unbound, no grant, a grant at the entity only, unknown ids without a grant, a stopped tenant.
//   EQ-05  every malformed member 23514; equal amounts written differently are one request; members r1 does not carry are HELD by name.
//   EQ-06  the entity, its currency, the supplier and the supplier's role (place, start, end).
//   EQ-07  each line: item, service, who may buy it, unit, decimals, conversion, price; the line is named; nothing written.
//   EQ-08  the ceiling: below the total by the smallest step, equal to it, too fine or too long for the approval.
//   EQ-09  the approval: none, one of two votes, a rejection, another order's, another ceiling, another action; the requester cannot review, no
//          reviewer gives the order; one approval, one order; an equal order again and again, each with its own approval.
//   EQ-10  replay, another payload, another actor; two calls at once with one key, and two keys on one approval.
//   EQ-11  order codes: one row of numbers per entity, no gap after a refusal or a rollback, no double number for two people at once, past 999999.
//   EQ-12  tenant isolation; one writer: the owner's insert, the application and every change of a written order are refused.
//   EQ-13  a thousand lines.
//   EQ-14  NOT_RUN: what r1 holds, with its re-entry.
// Fixture rows that no admitted writer can produce yet (legal entity, businesses) are direct synthetic rows, disclosed here (the
// b04-eng-stock shape). C-311 is promoted in this throwaway database only. The plan is private and is read as the owner.
// Usage: node tests/b04-eng-purchase-postgres.mjs local <unix-socket-dir> <database>
import postgres from 'postgres';
import {harness,uuid,refusal,fmt,one,DAY,UNBOUND,AUTH,ROUTE_MEMBERS} from './lib-b04.mjs';

const [, , , socketDir, database]=process.argv;
const H=await harness('b04eq',['buyer','buyer2','setter','nob','other']);
const {admin,w,P,S,key,as,census,delta,nw,test,notRun,setup,finish}=H;
const empty=c=>Object.keys(c).length===0,sleep=ms=>new Promise(r=>setTimeout(r,ms));
const withDetail=async f=>{try{await f();return 'OK';}catch(e){return fmt(e)+(e?.detail?' ['+e.detail+']':'');}};
const refusal2=async f=>{try{return await f();}catch(e){return fmt(e);}};
const session=()=>postgres({host:socketDir,user:'postgres',database,max:1,onnotice:()=>{}});
const INVALID='23514:authorize_purchase_request_invalid',NO_APPROVAL='C1E01:enforcement_held:APPROVAL_INVALID';
const TABLES=['pur.purchase_order','pur.purchase_line','ops.command_receipt','ops.occurrence','aud.audit_record','pol.effect_enforcement'];
const effect=c=>TABLES.filter(t=>c[t]).map(t=>t+':'+c[t]).join(),NONE='';
const ROLL=new Error('rollback');

const worlds=await setup({a:[...ROUTE_MEMBERS,'buyer','buyer2','setter','nob'],b:[...ROUTE_MEMBERS,'other']},
  {beforePin:async o=>({pa:await H.routePolicy(o.a,'AuthorizePurchase'),pr:await H.routePolicy(o.a,'ApproveOpening')})});   // tenant B never adopts a setting: its orders stand on the default route (132)
const A=worlds.a,B=worlds.b;
const order=(who,X,q,ik=key('po'),conn=w)=>as(who,tx=>tx`SELECT * FROM api.authorize_purchase(${S(who)},${X.T}::uuid,${tx.json(q)},${ik})`.then(one),conn);
for(const k of ['buyer','buyer2','rev1'])await A.grant(k,'AuthorizePurchase');await A.grant('buyer','ReviewAction');await A.grant('buyer','ApproveOpening');await B.grant('other','AuthorizePurchase');

// ======================================================================== structure
await test('EQ-01',async(o,ok)=>{
  const fn=async sig=>(await admin`SELECT p.prosecdef def, pg_get_userbyid(p.proowner) owner, p.proconfig::text cfg, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app,
      has_function_privilege('c10_app_reader',p.oid,'EXECUTE') reader, EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) pub,
      pg_get_function_result(p.oid) ret FROM pg_proc p WHERE p.oid=${sig}::regprocedure`)[0];
  const CFG='{"search_path=pg_catalog, pg_temp"}',c=o.command=await fn('api.authorize_purchase(text,uuid,jsonb,text)');
  ok(c.def&&c.owner==='c10_definer'&&c.cfg===CFG&&c.app&&!c.reader&&!c.pub&&c.ret==='TABLE(result_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)',
    'the command: the 091 signature and result, definer-owned, pinned search_path, EXECUTE for the application writer only');
  o.plan=await fn('api._purchase_order_plan(uuid,jsonb)');o.request=await fn('api._purchase_order_request(jsonb)');
  for(const [k,def] of [['plan',true],['request',false]])ok(o[k].def===def&&o[k].owner==='c10_definer'&&o[k].cfg===CFG&&!o[k].app&&!o[k].reader&&!o[k].pub,k+': private, definer-owned, pinned search_path');
  [o.k1]=await admin`SELECT g.subject_kind sk, g.handler h, g.state s, g.first_owner_default f, (SELECT h.from_state||'>'||h.to_state||':'||h.from_migration FROM iam.grantable_action_history h WHERE h.action_key=g.action_key) hist,
      (SELECT c.work_class||':'||c.handlers::text FROM sas.action_work_class c WHERE c.action_key=g.action_key) k5 FROM iam.grantable_action g WHERE g.action_key='AuthorizePurchase'`;
  ok(o.k1?.s==='SUPPORTED'&&o.k1.sk==='MONETARY'&&o.k1.h==='authorize_purchase'&&!o.k1.f&&o.k1.hist==='HELD>SUPPORTED:073'&&o.k1.k5==='MANDATORY:{authorize_purchase}','K-1 promoted from 073 through K-130, no default grant, K-5 MANDATORY');
  for(const t of ['pur.purchase_order','pur.purchase_line']){const [x]=await admin`SELECT c.relrowsecurity rls, c.relforcerowsecurity force, has_table_privilege('c10_definer',c.oid,'INSERT') ins, has_table_privilege('c10_definer',c.oid,'UPDATE,DELETE') upd,
      has_table_privilege('c10_app_writer',c.oid,'SELECT,INSERT,UPDATE,DELETE') OR has_table_privilege('c10_app_reader',c.oid,'SELECT') app,
      (SELECT count(*)::int FROM pg_constraint k WHERE k.conrelid=c.oid AND pg_get_constraintdef(k.oid)='CHECK (false)') holds,
      (SELECT array_agg(regexp_replace(t.tgname::text,'^preserve_.*','preserve')||':'||t.tgenabled::text ORDER BY t.tgname) FROM pg_trigger t WHERE t.tgrelid=c.oid AND NOT t.tgisinternal) trg,
      (SELECT array_agg(p.polname::text||':'||p.polcmd::text||':'||pg_get_userbyid(p.polroles[1])||':'||(coalesce(pg_get_expr(p.polqual,p.polrelid),pg_get_expr(p.polwithcheck,p.polrelid)) LIKE '%rls_tenant%live_synthetic_marker%')::text ORDER BY p.polname) FROM pg_policy p WHERE p.polrelid=c.oid) pol
    FROM pg_class c WHERE c.oid=${t}::regclass`;o[t]=x;
    ok(x.rls&&x.force&&x.ins&&!x.upd&&!x.app&&x.holds===0,t+': forced row security, no physical hold, INSERT for the definer only, nothing for the application');
    ok(['guard_b04_producer:O','preserve:O'].every(g=>x.trg.includes(g))&&['c10_definer_insert:a:c10_definer:true','c10_definer_select:r:c10_definer:true'].every(g=>x.pol.includes(g))&&x.pol.every(g=>g.endsWith(':c10_definer:true')),
      t+': producer guard, append-only guard, the policies on tenant and live marker (a later card may add its own to move the state of an order)');}
  o.held=(await admin`SELECT count(*)::int n FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid WHERE t.relnamespace='pur'::regnamespace AND c.conname IN ('receipt_evidence_unadmitted','receipt_line_unadmitted','invoice_match_unadmitted') AND pg_get_constraintdef(c.oid)='CHECK (false)'`)[0].n;
  o.moves=(await admin`SELECT p.prosrc ~* '(_post_stock_movement|_post_native_journal|spend_commitment|commitment_event)' x FROM pg_proc p WHERE p.oid='api.authorize_purchase(text,uuid,jsonb,text)'::regprocedure`)[0].x;ok(!o.moves,'the command calls no stock engine, journal engine or budget writer');
});

// ---------------------------------------------------------------- entities (with their ENTITY scope) and businesses
const entity=async(X,cur='XTS')=>{const E=uuid(),L=uuid();
  await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
    VALUES (${E},${X.T},1,now(),now(),'Synthetic legal entity',NULL,${cur},'ACTIVE',${'le-'+E.slice(0,8)},'XX',now()-interval '600 days')`;
  await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${L},${X.T},'ENTITY',${E},now()-interval '600 days')`;return {E,L};};
const EA=await entity(A),EA2=await entity(A),EA3=await entity(A),EB=await entity(B);
const grantAt=(X,who,action,scope)=>admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
  VALUES (${uuid()},${X.T},1,${X.vf},${X.vf},${X.m[who]},${action},${scope},NULL,NULL,${X.vf},NULL,NULL,'ALLOW')`;
await grantAt(A,'nob','AuthorizePurchase',EA.L);

// ======================================================================== no live marker
await test('EQ-02',async(o,ok)=>{
  o.armed=Boolean((await admin`SELECT foundation.live_synthetic_marker() m`)[0].m);ok(!o.armed,'the database is not armed yet');
  const q={entity_id:EA.E,supplier_id:uuid(),currency:'XTS',approved_limit:'10',lines:[{line_key:'1',item_id:uuid(),uom_id:uuid(),qty:'1',unit_price:'1'}]};
  const a=await nw(()=>order('buyer',A,{...q,lines:[]}));o.shape=a.out;ok(a.out===INVALID&&empty(a.changed),'malformed: 23514');
  const b=await nw(()=>order('buyer',A,q));o.valid=b.out;ok(b.out==='55000:HELD: SYNTHETIC_CONTEXT_REQUIRED: AuthorizePurchase acts only inside a live synthetic isolation context (K-149 (2)); re-entry Operational Activation'&&empty(b.changed),'no live marker: HELD, nothing written');
});
await H.normalMode();

// ---------------------------------------------------------------- businesses, units, items, profiles, suppliers
const PROFILE=uuid();
await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${PROFILE},1,now(),now(),${'b04eq-'+PROFILE.slice(0,8)},
  ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
    parameters:{profile_key:'b04eq-'+PROFILE.slice(0,8),required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:uuid()}})},'READY')`;
const business=async(X,E,to=null)=>{const Bz=uuid(),SC=uuid();
  await admin.begin(async tx=>{
    await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key)
      VALUES (${Bz},${X.T},1,now(),now(),'Synthetic business',${PROFILE},'ACTIVE',${'setup-b04eq-'+Bz.slice(0,8)})`;
    await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to)
      VALUES (${uuid()},${X.T},1,now(),now(),${Bz},${E},${new Date('2025-01-01T00:00:00Z')},${to})`;
    await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from,valid_to) VALUES (${SC},${X.T},'BUSINESS',${E},${Bz},${new Date('2025-01-01T00:00:00Z')},NULL)`;});
  return {id:Bz,scope:SC};};
const BA=await business(A,EA.E),BA2=await business(A,EA.E),BL=await business(A,EA.E),BX=await business(A,EA2.E),B3=await business(A,EA3.E),BB=await business(B,EB.E);
for(const a of ['RegisterItem','PublishConversion','RegisterParty'])await A.grant('setter',a);for(const a of ['RegisterItem','RegisterParty'])await B.grant('other',a);
const unit=(T,c,d,p)=>admin`SELECT api._publish_synthetic_unit(${T}::uuid, ${c}, ${d}, ${p}::integer) AS id`.then(r=>r[0].id);
const U={kg:await unit(A.T,'kg','MASS',3),bag:await unit(A.T,'bag50','MASS',0),pc:await unit(A.T,'pc','COUNT',0),back:await unit(A.T,'back','MASS',0),late:await unit(A.T,'late','MASS',0)},UB=await unit(B.T,'kg','MASS',3);
const regItem=async(who,T,name,uom,kind='GOODS')=>(await as(who,tx=>tx`SELECT * FROM api.register_item(${S(who)}, ${T}::uuid, ${tx.json({item_name:name,item_kind:kind,base_uom_id:uom})}, ${key('i')})`))[0].item_id;
const I={};for(const k of ['flour','sugar','rice','ghee','sold','paused','later','other','bare','left'])I[k]=await regItem('setter',A.T,'Synthetic '+k,U.kg);
I.repair=await regItem('setter',A.T,'Synthetic repair',U.pc,'SERVICE');const IB=await regItem('other',B.T,'Synthetic other tenant flour',UB);
const iso=(ms=0)=>new Date(Date.now()+ms).toISOString();
const conv=(from,to,n,d,over={})=>as('setter',tx=>tx`SELECT * FROM api.publish_conversion(${S('setter')}, ${A.T}::uuid, ${tx.json({from_uom_id:from,to_uom_id:to,numerator:n,denominator:d,rounding:'HALF_EVEN',effective_from:iso(-1000),...over})}, ${key('c')})`);
await conv(U.bag,U.kg,'50','1',{item_id:I.flour});await conv(U.kg,U.back,'1','50');await conv(U.late,U.kg,'5','1',{effective_from:iso(30*DAY)});
const [{n:NUM115}]=await admin`SELECT handler_migration n FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile'`;
await admin`SELECT iam._promote_grantable_action('SetBusinessItemProfile','set_business_item_profile',${NUM115},'999') FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile' AND state='HELD'`;
for(const b of [BA,BA2,BL,BX,B3])await grantAt(A,'setter','SetBusinessItemProfile',b.scope);await grantAt(B,'other','SetBusinessItemProfile',BB.scope);
const profile=(b,item,over={},who='setter',T=A.T,uom=U.kg)=>as(who,tx=>tx`SELECT * FROM api.set_business_item_profile(${S(who)}, ${T}::uuid, ${tx.json({business_id:b.id,item_id:item,expected_revision:0,
  effective_from:iso(300),roles:['RAW_MATERIAL'],can_buy:true,can_sell:false,can_stock:true,can_manufacture:false,can_rent:false,can_maintain:false,accounting_class:'INVENTORY',
  tracking_mode:'BULK',expiry_required:false,valuation_method:'MOVING_AVERAGE',negative_stock_allowed:false,stock_uom_id:uom,purchase_uom_id:uom,sales_uom_id:uom,...over})}, ${key('p')})`);
for(const k of ['flour','sugar','rice','ghee','paused'])await profile(BA,I[k]);
await profile(BA,I.sold,{roles:['SELLABLE'],can_buy:false,can_sell:true});await profile(BA,I.later,{effective_from:iso(20*DAY)});await profile(BX,I.other);await profile(BL,I.left);await profile(B3,I.flour);await profile(BB,IB,{},'other',B.T,UB);
await profile(BA2,I.rice,{roles:['SELLABLE'],can_buy:false,can_sell:true});                                       // one business buys rice, the other does not
await admin`UPDATE org.business_entity SET valid_to=now() WHERE business_id=${BL.id}`.catch(()=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE org.business_entity SET valid_to=now() WHERE business_id=${BL.id}`;}));   // BL left the entity
await sleep(700);await as('setter',tx=>tx`SELECT * FROM api.set_business_item_profile(${S('setter')}, ${A.T}::uuid, ${tx.json({business_id:BA.id,item_id:I.paused,expected_revision:1,effective_from:iso(300),state:'SUSPENDED'})}, ${key('p')})`);
await sleep(700);
const party=(who,X,roles,name='Synthetic mill')=>as(who,tx=>tx`SELECT * FROM api.register_party(${S(who)},${X.T}::uuid,${tx.json({party_name:name,party_kind:'ORGANIZATION',roles:roles.map(r=>({scope_id:X.R,role_key:'supplier',...r}))})},${key('party')})`).then(r=>r[0].party_id);
await grantAt(A,'setter','RegisterParty',EA.L);
const SUP=await party('setter',A,[{}]),SUPB=await party('other',B,[{}]);

const L=(item,qty,price,over={})=>({line_key:'L'+(++L.n),item_id:item,uom_id:U.kg,qty:String(qty),unit_price:String(price),...over});L.n=0;
const Q=(lines,limit,over={})=>({entity_id:EA.E,supplier_id:SUP,currency:'XTS',approved_limit:String(limit),lines,...over});
const plan=(q,X=A)=>admin`SELECT api._purchase_order_plan(${X.T}::uuid,api._purchase_order_request(${admin.json(q)}::jsonb)) AS p`.then(r=>r[0].p);
const ask=async(X,p,{requester='buyer',reviewers=['rev1','rev2'],amount,digest,action='AuthorizePurchase'}={})=>{
  const id=one(await as(requester,tx=>tx`SELECT * FROM api.request_effect_approval(${S(requester)},${X.T}::uuid,${X.R}::uuid,${action},${amount??p.approved_limit},${p.currency},${digest??p.effect_digest},${new Date(Date.now()+DAY)},NULL)`)).request_id;
  for(const r of reviewers)await vote(r,X,id);return id;};
const vote=(r,X,id,d='APPROVE')=>as(r,tx=>tx`SELECT * FROM api.cast_review(${S(r)},${X.T}::uuid,${id}::uuid,${d},'synthetic independent review')`);
const approved=async(q,o={},X=A)=>{await ask(X,await plan(q,X),o);return q;};
const head=id=>admin`SELECT o.*, approved_limit::text lim FROM pur.purchase_order o WHERE id=${id}`.then(one);
const projection=id=>admin`SELECT result_projection r FROM ops.command_receipt WHERE id=${id}`.then(r=>r[0].r);

// ======================================================================== the worked example
await test('EQ-03',async(o,ok)=>{
  // 3 bags at 2300.50 = 6901.5; 12.5 kg at 110.25 = 1378.125; 0.001 kg at 0.00001: the exact total has 8 decimals
  const q=await approved(Q([L(I.flour,3,'2300.50',{uom_id:U.bag,line_key:'flour'}),L(I.sugar,'12.500','110.25',{line_key:'sugar'}),L(I.sugar,'0.001','0.00001',{line_key:'sugar/2'})],'9000.50'));
  let r;const x=await nw(async()=>{r=await order('buyer',A,q);});o.out=x.out;o.changed=x.changed;
  ok(x.out==='OK'&&r.replayed===false&&JSON.stringify(Object.entries(x.changed).sort())===JSON.stringify([['aud.audit_record',1],['iam.scope_decision',x.changed['iam.scope_decision']],['ops.command_receipt',1],['ops.occurrence',1],['pol.effect_enforcement',1],['pur.purchase_line',3],['pur.purchase_order',1]].filter(e=>e[1]).sort()),
    'one order, three lines, one occurrence, receipt, enforcement and audit row, and nothing else: no stock, no journal, no commitment');
  const h=o.order=await head(r.result_id);ok(h.supplier_id===SUP&&h.entity_id===EA.E&&h.currency==='XTS'&&h.lim==='9000.50000000'&&h.state==='ORDERED'&&h.order_code==='PO-000001'&&h.version==='1','the order as asked: supplier, entity, currency, ceiling, ORDERED, the first code of the entity');
  const ln=o.lines=await admin`SELECT line_no::int n, item_id, description d, trim_scale(qty)::text q, uom_id, trim_scale(unit_price)::text p, id FROM pur.purchase_line WHERE po_id=${r.result_id} ORDER BY line_no`;
  ok(JSON.stringify(ln.map(l=>[l.n,l.item_id,l.d,l.q,l.uom_id,l.p]))===JSON.stringify([[1,I.flour,'Synthetic flour','3',U.bag,'2300.5'],[2,I.sugar,'Synthetic sugar','12.5',U.kg,'110.25'],[3,I.sugar,'Synthetic sugar','0.001',U.kg,'0.00001']]),'each line exactly, in the order of the request, described by the name of its item');
  const pr=o.projection=await projection(r.command_receipt_id);
  ok(pr.po_id===r.result_id&&pr.total==='8279.62500001'&&pr.commitment_id===null&&JSON.stringify(pr.lines.map(l=>[l.line_key,l.line_no,l.po_line_id]))===JSON.stringify([['flour',1,ln[0].id],['sugar',2,ln[1].id],['sugar/2',3,ln[2].id]]),'the receipt: the exact total, no commitment, every line by its key');
  const [m]=o.meta=await admin`SELECT c.state, c.action_key, c.contract_version v, c.actor_id, c.scope_id, c.effect_refs::text e, oc.origin_namespace ns, oc.origin_id oi, au.seq::text seq, en.amount, en.currency cur, en.outcome
    FROM ops.command_receipt c JOIN ops.occurrence oc ON oc.id=c.occurrence_id JOIN aud.audit_record au ON au.subject_id=${r.result_id} AND au.action_key=c.action_key JOIN pol.effect_enforcement en ON en.id=${pr.enforcement_id} WHERE c.id=${r.command_receipt_id}`;
  ok(m.state==='RECORDED'&&m.v==='c24.authorize-purchase.synthetic.r1'&&m.actor_id===P.buyer&&m.scope_id===A.R&&m.e==='[]'&&m.ns==='pur.purchase_order'&&m.oi===r.result_id&&m.seq===r.audit_seq&&m.amount==='9000.5'&&m.cur==='XTS'&&m.outcome==='PERMITTED_WITH_APPROVAL','receipt, occurrence, audit and the enforcement of the ceiling');
  const [c]=await admin.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${B.T},true)`;return tx`SELECT current_setting('c10.aud_tenant') v`;});ok(c.v===B.T,'fixture: the context setting');
  o.context=await as('buyer',async tx=>{await tx`SELECT set_config('c10.aud_tenant','kept',true)`;await tx`SELECT * FROM api.authorize_purchase(${S('buyer')},${A.T}::uuid,${tx.json(q)},${(await admin`SELECT idempotency_key k FROM ops.command_receipt WHERE id=${r.command_receipt_id}`)[0].k})`;return (await tx`SELECT current_setting('c10.aud_tenant') v`)[0].v;});
  const q2=await approved(Q([L(I.sugar,1,10)],'10'));
  o.context_first=await as('buyer',async tx=>{await tx`SELECT set_config('c10.aud_tenant','kept',true)`;await tx`SELECT api._purchase_order_plan(${A.T}::uuid,api._purchase_order_request(${tx.json(q2)}::jsonb))`;const p=(await tx`SELECT current_setting('c10.aud_tenant') v`)[0].v;
    await tx`SELECT * FROM api.authorize_purchase(${S('buyer')},${A.T}::uuid,${tx.json(q2)},${key('ctx')})`;return p+','+(await tx`SELECT current_setting('c10.aud_tenant') v`)[0].v;},admin);
  ok(o.context==='kept'&&o.context_first==='kept,kept','the caller\'s own context is given back: by a replay, by the plan and by a first order');
});

// ======================================================================== authorization before any read
await test('EQ-04',async(o,ok)=>{
  const good=Q([L(I.flour,1,1)],10),bad=Q([L(uuid(),1,1)],10,{entity_id:uuid(),supplier_id:uuid()});
  const u=await nw(()=>w.begin(tx=>tx`SELECT * FROM api.authorize_purchase(${S('buyer')},${A.T}::uuid,${tx.json(good)},${key('u')})`));o.unbound=u.out;ok(u.out===UNBOUND&&empty(u.changed),'an unbound subject: 42501');
  o.unbound_shape=await refusal(()=>w.begin(tx=>tx`SELECT * FROM api.authorize_purchase(${S('buyer')},${A.T}::uuid,'[]'::jsonb,${key('u')})`));ok(o.unbound_shape===UNBOUND,'also before the shape of the request');
  for(const [k,who,X,q] of [['entity_grant','nob',A,good],['unknown_ids','nob',A,bad],['other_tenant','other',A,good],['no_grant','setter',A,good]]){const x=await nw(()=>order(who,X,q));o[k]=x.out;ok(x.out===AUTH&&effect(x.changed)===NONE,k+': 42501');}
  const b4=await census();let halted;await as('buyer',async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE sas.tenant SET state='SUSPENDED' WHERE id=${A.T}`;await tx`SET LOCAL session_replication_role=origin`;
    halted=await refusal(()=>tx.savepoint(z=>z`SELECT * FROM api.authorize_purchase(${S('buyer')},${A.T}::uuid,${z.json(good)},${key('t')})`));throw ROLL;},admin).catch(e=>{if(e!==ROLL)throw e;});
  o.tenant=halted;ok(halted==='55000:HELD: tenant not ACTIVE'&&effect(delta(b4,await census()))===NONE,'a tenant that is not ACTIVE: HELD');
  o.isolation=await refusal(()=>w.begin('isolation level repeatable read',async tx=>{await tx`SELECT * FROM api.authorize_purchase(${S('buyer')},${A.T}::uuid,${tx.json(good)},${key('iso')})`;}));ok(/^\w{5}:.*read.committed/i.test(o.isolation),'another isolation level is refused');
});

// ======================================================================== the request
await test('EQ-05',async(o,ok)=>{
  const l=L(I.flour,1,1,{line_key:'a'}),q=Q([l],10),line=over=>({...q,lines:[{...l,...over}]}),drop=(x,k)=>{const {[k]:_,...r}=x;return r;};o.shape={};
  const cases={extra:{...q,note:'x'},text:'x',list:[q],no_entity:drop(q,'entity_id'),no_supplier:drop(q,'supplier_id'),no_currency:drop(q,'currency'),no_limit:drop(q,'approved_limit'),no_lines:drop(q,'lines'),
    entity_text:{...q,entity_id:'x'},entity_upper:{...q,entity_id:EA.E.toUpperCase().replace(/^\w/,'A')},supplier_number:{...q,supplier_id:5},currency_lower:{...q,currency:'xts'},limit_number:{...q,approved_limit:10},limit_minus:{...q,approved_limit:'-1'},
    limit_9dp:{...q,approved_limit:'1.123456789'},limit_exp:{...q,approved_limit:'1e3'},limit_zeros:{...q,approved_limit:'010'},lines_empty:{...q,lines:[]},lines_object:{...q,lines:{}},line_text:{...q,lines:['x']},
    line_extra:line({note:'x'}),key_space:line({line_key:'a b'}),key_empty:line({line_key:''}),key_long:line({line_key:'k'.repeat(161)}),key_number:line({line_key:1}),key_twice:{...q,lines:[l,{...l}]},
    no_item:{...q,lines:[drop(l,'item_id')]},item_null:line({item_id:null}),item_text:line({item_id:'flour'}),no_unit:{...q,lines:[drop(l,'uom_id')]},qty_zero:line({qty:'0'}),qty_zero_dp:line({qty:'0.000'}),qty_minus:line({qty:'-1'}),
    qty_number:line({qty:1}),qty_13dp:line({qty:'1.1234567890123'}),price_minus:line({unit_price:'-1'}),price_9dp:line({unit_price:'1.123456789'}),price_1e20:line({unit_price:'1'+'0'.repeat(20)}),price_number:line({unit_price:1}),no_price:{...q,lines:[drop(l,'unit_price')]},
    lines_1001:{...q,lines:Array.from({length:1001},(_,i)=>({...l,line_key:'k'+i}))}};
  for(const [k,v] of Object.entries(cases)){const x=await nw(()=>order('buyer',A,v));o.shape[k]=x.out+(empty(x.changed)?'':JSON.stringify(x.changed));}
  ok(Object.keys(o.shape).length===41&&Object.values(o.shape).every(x=>x===INVALID),'41 malformed requests: 23514, nothing written ('+Object.entries(o.shape).filter(([,v])=>v!==INVALID).map(([k])=>k)+')');
  for(const k of ['',' ','k'.repeat(161),null]){const x=await nw(()=>order('buyer',A,q,k));ok(x.out===INVALID&&empty(x.changed),'key '+JSON.stringify(k)?.slice(0,6)+': 23514');}
  const held=(x)=>`55000:HELD: PURCHASE_MEMBER_HELD: AuthorizePurchase r1 does not carry ${x}; re-entry the card that gives it a place to be stored and a rule`;
  for(const [k,v,want] of [['case',{...q,case_id:uuid()},'case_id'],['buyer',{...q,buyer_id:uuid()},'buyer_id'],['tax',line({tax_class_ref:'vat'}),'tax_class_ref'],['project',line({project_spend_basis:{project_id:uuid()}}),'project_spend_basis'],
      ['service',line({item_id:null,service_ref:'repair'}),'service_ref'],['two',{...line({tax_class_ref:'vat'}),buyer_id:uuid()},'buyer_id, tax_class_ref']]){const x=await nw(()=>order('buyer',A,v));o[k]=x.out;ok(x.out===held(want)&&effect(x.changed)===NONE,k+': HELD by name');}
  // null is absent; the same amounts written with more zeros are the same request
  const once=await approved(Q([{...l,qty:'2',unit_price:'1.5'}],'3')),k=key('same'),v=await order('buyer',A,once,k);
  const again=await nw(()=>order('buyer',A,{...once,approved_limit:'3.00',case_id:null,buyer_id:null,lines:[{...l,qty:'2.000',unit_price:'1.50000000',service_ref:null,tax_class_ref:null,project_spend_basis:null}]},k).then(r=>{o.same=r;}));
  ok(again.out==='OK'&&o.same.replayed===true&&o.same.result_id===v.result_id&&effect(again.changed)===NONE,'more zeros and null members: the same request');
});

// ======================================================================== entity, currency, supplier
await test('EQ-06',async(o,ok)=>{
  const ln=()=>[L(I.flour,1,1)],no=async(k,q,want)=>{const x=await nw(()=>order('buyer',A,q));o[k]=x.out;ok(x.out===want&&effect(x.changed)===NONE,k+': '+want.slice(0,60));};
  await no('entity_unknown',Q(ln(),10,{entity_id:uuid()}),'23503:purchase_entity_unknown');await no('entity_of_other_tenant',Q(ln(),10,{entity_id:EB.E}),'23503:purchase_entity_unknown');
  await no('currency',Q(ln(),10,{currency:'USD'}),'55000:HELD: PURCHASE_CURRENCY_HELD: an order in another currency than the base currency of the entity is not admitted in r1; re-entry an approved exchange rate source and rule');
  await no('supplier_unknown',Q(ln(),10,{supplier_id:uuid()}),'23503:purchase_supplier_unknown');await no('supplier_of_other_tenant',Q(ln(),10,{supplier_id:SUPB}),'23503:purchase_supplier_unknown');
  const NOT='23514:purchase_supplier_not_active',reach=async(k,roles,want)=>{const id=await party('setter',A,roles);const x=await nw(()=>order('buyer',A,Q(ln(),10,{supplier_id:id})));o[k]=x.out;ok(x.out===want&&effect(x.changed)===NONE,k+': '+want);return id;};
  await grantAt(A,'setter','RegisterParty',BA.scope);await grantAt(A,'setter','RegisterParty',EA2.L);
  await reach('customer',[{role_key:'customer'}],NOT);await reach('one_business',[{scope_id:BA.scope}],NOT);await reach('other_entity',[{scope_id:EA2.L}],NOT);await reach('role_later',[{valid_from:iso(DAY)}],NOT);
  await reach('at_the_entity',[{scope_id:EA.L}],NO_APPROVAL);await reach('customer_and_supplier',[{role_key:'customer'},{}],NO_APPROVAL);
  const short=await reach('role_ends',[{valid_to:iso(6000)}],NO_APPROVAL);await sleep(6200);await no('role_ended',Q(ln(),10,{supplier_id:short}),NOT);
  // facts no writer can change yet, changed for one rolled-back transaction: the same order is first good, then refused
  const flip=async(k,f,want,...ddl)=>{const q=Q(ln(),10),seen=[];await as('buyer',async tx=>{const go=()=>refusal(()=>tx.savepoint(z=>z`SELECT * FROM api.authorize_purchase(${S('buyer')},${A.T}::uuid,${z.json(q)},${key('f')})`));seen.push(await go());
      await tx`SET LOCAL session_replication_role=replica`;for(const c of ddl)await tx.unsafe(c);await f(tx);await tx`SET LOCAL session_replication_role=origin`;seen.push(await go());throw ROLL;},admin).catch(e=>{if(e!==ROLL)throw e;});
    o[k]=seen;ok(seen[0]===NO_APPROVAL&&seen[1]===want,k+': '+want);};
  await flip('entity_stopped',tx=>tx`UPDATE org.legal_entity SET state='SUSPENDED' WHERE id=${EA.E}`,'23514:purchase_entity_not_active');
  await flip('supplier_stopped',tx=>tx`UPDATE mdm.party SET state='SUSPENDED' WHERE id=${SUP}`,NOT,'ALTER TABLE mdm.party DROP CONSTRAINT party_state_check');   // ACTIVE is the only state either table admits yet
  await flip('item_stopped',tx=>tx`UPDATE mdm.item SET state='SUSPENDED' WHERE id=${I.flour}`,'23514:purchase_item_not_bought_here','ALTER TABLE mdm.item DROP CONSTRAINT item_state_check');
  await flip('entity_scope_ended',tx=>tx`UPDATE iam.scope_registry SET valid_to=now()-interval '1 second' WHERE id=${EA.L}`,'23514:purchase_entity_not_active');
});

// ======================================================================== the lines
await test('EQ-07',async(o,ok)=>{
  const no=async(k,l,want)=>{const x=await nw(async()=>{const e=await withDetail(()=>order('buyer',A,Q([L(I.flour,1,1),{...l,line_key:'bad'}],'1000000')));o[k]=e;});ok(o[k]===want+' [bad]'&&effect(x.changed)===NONE,k+': '+want.slice(0,70)+', the line named');};
  const NB='23514:purchase_item_not_bought_here',SV='55000:HELD: PURCHASE_SERVICE_HELD: a service on an order is not admitted in r1; re-entry the receipt rule for services';
  await no('unknown',L(uuid(),1,1),'23503:purchase_item_unknown');await no('other_tenant',L(IB,1,1),'23503:purchase_item_unknown');await no('service',L(I.repair,1,1,{uom_id:U.pc}),SV);
  for(const k of ['sold','paused','later','other','bare','left'])await no(k,L(I[k],1,1),NB);
  await no('unit_unknown',L(I.flour,1,1,{uom_id:uuid()}),'23503:purchase_unit_unknown');await no('unit_other_tenant',L(I.flour,1,1,{uom_id:UB}),'23503:purchase_unit_unknown');
  await no('kg_4dp',L(I.flour,'1.0001',1),'23514:purchase_qty_precision');await no('half_bag',L(I.flour,'0.5',1,{uom_id:U.bag}),'23514:purchase_qty_precision');
  const NC='23514:purchase_unit_without_conversion';await no('no_conversion',L(I.flour,1,1,{uom_id:U.pc}),NC);await no('only_backwards',L(I.flour,1,1,{uom_id:U.back}),NC);await no('of_another_item',L(I.sugar,1,1,{uom_id:U.bag}),NC);await no('conversion_later',L(I.flour,1,1,{uom_id:U.late}),NC);
  await no('free',L(I.flour,1,0),'55000:HELD: PURCHASE_FREE_GOODS_HELD: goods without a price are not admitted in r1; re-entry a ruled value for stock that costs nothing');
  const RH='55000:HELD: PURCHASE_ROUNDING_HELD: quantity x price of a line is not exact at 8 places; re-entry the approved rounding rule and its account (K-141)';
  await no('eleven_places',L(I.flour,'0.001','0.00000001'),RH);await no('thirds',L(I.flour,'0.333','0.33333333'),RH);
  const yes=await nw(()=>order('buyer',A,Q([L(I.rice,'1.001',1)],'1000')));o.one_of_two=yes.out;ok(yes.out===NO_APPROVAL,'an item that one of two businesses buys passes the plan');
});

// ======================================================================== the ceiling
await test('EQ-08',async(o,ok)=>{
  const ln=()=>[L(I.flour,3,'33.333333'),L(I.sugar,1,'0.000001')],no=async(k,q,want)=>{const x=await nw(()=>order('buyer',A,q));o[k]=x.out;ok(x.out===want&&effect(x.changed)===NONE,k+': '+want);};   // total 100
  await no('one_step_below',Q(ln(),'99.999999'),'23514:purchase_limit_below_total');await no('zero',Q(ln(),'0'),'23514:purchase_limit_below_total');
  await no('finer_than_the_approval',Q(ln(),'100.0000001'),'23514:purchase_limit_not_enforceable');await no('longer_than_the_approval',Q(ln(),'1'+'0'.repeat(18)),'23514:purchase_limit_not_enforceable');
  await no('largest',Q(ln(),'9'.repeat(18)),NO_APPROVAL);
  const r=await order('buyer',A,await approved(Q(ln(),'100')));o.equal=(await head(r.result_id)).lim;ok(o.equal==='100.00000000','a ceiling equal to the total');
});

// ======================================================================== the approval
await test('EQ-09',async(o,ok)=>{
  const no=async(k,q,who='buyer')=>{const x=await nw(()=>order(who,A,q));o[k]=x.out;ok(x.out===NO_APPROVAL&&effect(x.changed)===NONE,k+': C1E01, nothing written');},fresh=(lim='50')=>Q([L(I.flour,2,20)],lim);
  await no('none',fresh());
  const q1=fresh(),r1=await ask(A,await plan(q1),{reviewers:['rev1']});await no('one_of_two_votes',q1);await vote('rev2',A,r1);
  o.requester=await refusal(async()=>{const q=fresh(),id=await ask(A,await plan(q),{reviewers:[]});return vote('buyer',A,id);});ok(o.requester!=='OK','the one who asked cannot review');
  const q2=fresh();await vote('rev1',A,await ask(A,await plan(q2),{reviewers:[]}),'REJECT');await no('rejected',q2);
  await no('reviewer_gives_the_order',q1,'rev1');
  const q3=await approved(fresh());await no('another_quantity',{...q3,lines:[{...q3.lines[0],qty:'1'}]});await no('another_price',{...q3,lines:[{...q3.lines[0],unit_price:'19'}]});await no('another_key',{...q3,lines:[{...q3.lines[0],line_key:'zz'}]});
  await no('another_ceiling',{...q3,approved_limit:'51'});await no('one_line_more',{...q3,lines:[...q3.lines,L(I.sugar,1,1)]});await no('another_item',{...q3,lines:[{...q3.lines[0],item_id:I.sugar}]});await no('another_unit',{...q3,approved_limit:'50',lines:[{...q3.lines[0],uom_id:U.bag}]});
  const sup2=await party('setter',A,[{}],'Synthetic second mill');await no('another_supplier',{...q3,supplier_id:sup2});await no('another_entity',{...q3,entity_id:EA3.E});
  const q4=fresh(),p4=await plan(q4);await ask(A,p4,{amount:'40'});await no('approved_for_less',q4);await ask(A,p4,{amount:'50.0'});await no('approved_amount_written_differently',q4);await ask(A,p4,{action:'ApproveOpening'});await no('approval_of_another_action',q4);
  // one approval, one order; the approval may be asked by one person and used by another
  const a=await order('buyer2',A,q1);o.by_another=(await admin`SELECT actor_id FROM ops.command_receipt WHERE id=${a.command_receipt_id}`)[0].actor_id;ok(o.by_another===P.buyer2,'approved for one, ordered by another member with the right');
  await no('used_once',q1);
  const again=await plan(q1);o.numbers=[again.equal_order_no];await ask(A,again);await ask(A,again);const b=await order('buyer',A,q1);await no('approved_twice_ordered_once',q1);
  const third=await plan(q1);o.numbers.push(third.equal_order_no);await ask(A,third);const c=await order('buyer',A,q1);
  o.receipts=await Promise.all([a,b,c].map(async x=>(await projection(x.command_receipt_id)).equal_order_no));
  ok(o.numbers.join()==='2,3'&&o.receipts.join()==='1,2,3'&&new Set([a,b,c].map(x=>x.result_id)).size===3,'the same order three times, each with its own approval; two approvals of one of them give one order');
  await no('all_used',q1);
  // an older approval that holds for this person is used even when a newer one of the same order does not (its reviewer cannot give the order)
  await A.grant('buyer','ReviewAction').catch(()=>{});const q6=fresh('61'),p6=await plan(q6),older=await ask(A,p6,{requester:'buyer2'}),newer=await ask(A,p6,{requester:'buyer2',reviewers:['buyer','rev2']});
  const v6=await order('buyer',A,q6);o.older=(await projection(v6.command_receipt_id)).approval_request_id===older;ok(o.older&&older!==newer,'the older approval, valid for this person, is used');
  const q7=fresh('62'),p7=await plan(q7);await ask(A,p7);const last=await ask(A,p7);o.newest=(await projection((await order('buyer',A,q7)).command_receipt_id)).approval_request_id===last;ok(o.newest,'of two valid approvals the newest');
});

// ======================================================================== single effect
await test('EQ-10',async(o,ok)=>{
  const q=await approved(Q([L(I.flour,1,7)],7)),k=key('once'),v=await order('buyer',A,q,k);let r;
  const x=await nw(async()=>{r=await order('buyer',A,q,k);});ok(x.out==='OK'&&r.replayed===true&&r.result_id===v.result_id&&r.command_receipt_id===v.command_receipt_id&&r.audit_seq===v.audit_seq&&effect(x.changed)===NONE,'a retry with the same key: the stored result, nothing written, no second approval asked');
  const y=await nw(()=>order('buyer',A,{...q,approved_limit:'8'},k));o.payload=y.out;ok(y.out==='23505:idempotency_key_reused_with_different_payload'&&effect(y.changed)===NONE,'the key with another payload: 23505');
  const z=await nw(()=>order('buyer2',A,q,k));o.actor=z.out;ok(z.out==='23505:idempotency_key_reused_by_another_actor'&&effect(z.changed)===NONE,'the key by another actor: 23505');
  const q2=await approved(Q([L(I.flour,1,8)],8)),k2=key('two'),b4=await census();const gate=session();let both;
  await gate.begin(async tx=>{await tx`SELECT pg_advisory_xact_lock(hashtextextended(${'pur.purchase_order.entity:'+A.T+':'+EA.E},0))`;both=Promise.all([refusal2(()=>order('buyer',A,q2,k2)),refusal2(()=>order('buyer',A,q2,k2))]);await sleep(800);});both=await both;await gate.end();   // both are under way before either can write
  o.both=both.map(b=>b.result_id?'OK':b);ok(both[0].result_id&&both[0].result_id===both[1].result_id&&both.filter(b=>b.replayed).length===1&&delta(b4,await census())['pur.purchase_order']===1,'two calls at once with one key: one order');
  const q3=await approved(Q([L(I.flour,1,9)],9)),c4=await census(),two=await Promise.all([refusal(()=>order('buyer',A,q3)),refusal(()=>order('buyer2',A,q3))]);
  o.two_keys=two.sort();ok(o.two_keys.join()===[NO_APPROVAL,'OK'].sort().join()&&delta(c4,await census())['pur.purchase_order']===1,'two orders at once on one approval: one order, the other finds none');
});

// ======================================================================== order codes
await test('EQ-11',async(o,ok)=>{
  const q=(p,over={})=>Q([L(I.flour,1,p)],100,{entity_id:EA3.E,...over}),code=async r=>(await head(r.result_id)).order_code;
  const a=await order('buyer',A,await approved(q(1)));o.first=await code(a);ok(o.first==='PO-000001','another entity starts at one');
  await refusal(()=>order('buyer',A,q(2)));const lost=await approved(q(3));await as('buyer',async tx=>{await tx`SELECT * FROM api.authorize_purchase(${S('buyer')},${A.T}::uuid,${tx.json(lost)},${key('lost')})`;throw ROLL;}).catch(e=>{if(e!==ROLL)throw e;});
  o.after=await code(await order('buyer',A,lost));ok(o.after==='PO-000002','a refusal and a rollback leave no gap, and the approval of the rolled-back order is still there');
  const many=[];for(let i=0;i<6;i++)many.push(await approved(q(10+i)));const s=session(),rs=await Promise.all(many.map((x,i)=>order(i%2?'buyer':'buyer2',A,x)));await s.end();
  o.many=(await Promise.all(rs.map(code))).sort();ok(o.many.join()===['3','4','5','6','7','8'].map(n=>'PO-00000'+n).join(),'six orders at once: six numbers in a row');
  o.long=(await admin`SELECT 'PO-'||lpad(n::text,greatest(6,length(n::text)),'0') c FROM (VALUES (999999::bigint),(1000000),(12345678)) v(n)`).map(r=>r.c);
  const src=(await admin`SELECT prosrc s FROM pg_proc WHERE oid='api.authorize_purchase(text,uuid,jsonb,text)'::regprocedure`)[0].s;
  ok(o.long.join()==='PO-999999,PO-1000000,PO-12345678'&&src.includes("'PO-' || lpad(n::text, greatest(6, length(n::text)), '0')"),'a longer number is not cut');
});

// ======================================================================== isolation and one writer
await test('EQ-12',async(o,ok)=>{
  const qb=Q([L(IB,1,5,{uom_id:UB})],5,{entity_id:EB.E,supplier_id:SUPB}),pb=await plan(qb,B);
  o.b_in_a=(await nw(()=>order('other',A,qb))).out;ok(o.b_in_a===AUTH,'a person of tenant B in tenant A: 42501');
  o.mixed=(await nw(()=>order('other',B,{...qb,lines:[L(I.flour,1,5)]}))).out;ok(o.mixed==='23503:purchase_item_unknown','an item of tenant A in an order of tenant B: unknown');
  o.no_approval=(await nw(()=>order('other',B,qb))).out;ok(o.no_approval===NO_APPROVAL,'tenant B has its own approvals');
  await B.grant('owner','AuthorizePurchase');await B.grant('rev1','ReviewAction');await ask(B,pb,{requester:'owner',reviewers:['rev1']});const r=await order('other',B,qb);o.b_code=(await head(r.result_id)).order_code;const [dr]=await admin`SELECT x.policy_version_id p, x.default_route_id IS NOT NULL d FROM pol.effect_enforcement x WHERE x.tenant_id=${B.T}`;o.b_route=dr;ok(dr.p===null&&dr.d,'no setting in tenant B: one independent reviewer, on the default route');ok(o.b_code==='PO-000001','the order of tenant B with its own approval and its own numbers');
  const seen=T=>admin.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${T},true)`;await tx`SET LOCAL ROLE c10_definer`;return (await tx`SELECT count(*)::int n, count(*) FILTER (WHERE tenant_id<>${T})::int f FROM pur.purchase_order`)[0];});
  o.rows={a:await seen(A.T),b:await seen(B.T)};ok(o.rows.a.n>5&&o.rows.a.f===0&&o.rows.b.n===1&&o.rows.b.f===0,'each tenant\'s context sees its own orders only');
  const [ord]=await admin`SELECT * FROM pur.purchase_order WHERE id=${r.result_id}`,[ln]=await admin`SELECT * FROM pur.purchase_line WHERE po_id=${r.result_id}`;
  for(const [t,row,over] of [['purchase_order',ord,{order_code:'PO-X'}],['purchase_line',ln,{line_no:9}]]){
    o[t]=await refusal(()=>admin`INSERT INTO pur.${admin(t)} ${admin({...row,...over,id:uuid()})}`);ok(o[t]===`55000:HELD: pur.${t} is produced only by its B04 S7 writer (D-30)`,t+': the owner\'s own insert is refused');
    o[t+'_app']=await refusal(()=>w`INSERT INTO pur.${w(t)} (id) VALUES (${uuid()})`);ok(o[t+'_app'].startsWith('42501:'),t+': the application cannot write');
    for(const [k,f] of [['update',()=>admin`UPDATE pur.${admin(t)} SET version=2 WHERE id=${row.id}`],['delete',()=>admin`DELETE FROM pur.${admin(t)} WHERE id=${row.id}`]]){const e=await refusal(f);ok(e===`23514:${t} identity is immutable`,t+' '+k+': refused');}}
  o.foreign=await refusal(()=>admin.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;await tx`SET LOCAL ROLE c10_definer`;await tx`INSERT INTO pur.purchase_order ${tx({...ord,id:uuid(),order_code:'PO-Y'})}`;}));
  ok(o.foreign.startsWith('42501:new row violates row-level security'),'the definer in one tenant\'s context cannot write another tenant\'s order');
});

// ======================================================================== size
await test('EQ-13',async(o,ok)=>{
  const q=Q(Array.from({length:1000},(_,i)=>L([I.flour,I.sugar,I.rice,I.ghee][i%4],'1.5','2')),3000);await approved(q);const t=Date.now(),r=await order('buyer',A,q);o.ms=Date.now()-t;
  const [n]=await admin`SELECT count(*)::int n, sum(qty*unit_price)::text v, max(line_no)::int m FROM pur.purchase_line WHERE po_id=${r.result_id}`;o.n=n;ok(n.n===1000&&Number(n.v)===3000&&n.m===1000&&o.ms<20000,'an order of 1000 lines');
});

notRun('EQ-14','Not built in r1: a service on an order, a project basis, a tax class, a case, another currency than the base currency, goods without a price, a budget commitment; an order is never changed or closed here, and no receipt moves its state.',
  ['C-025 RecordReceiptEvidence (E4 #172): the state goes from ORDERED to PART_RECEIVED and RECEIVED with its own guard','an approved exchange rate source and rule','the B06 project basis and the receipt rule for services','a ruled value for stock that costs nothing','C-027 ClosePurchaseOrder']);

await finish('b04_eq_postgres');
