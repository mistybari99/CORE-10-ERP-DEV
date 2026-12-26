// B04 engine, a purchase without an order (migration 141 PROVISIONAL; Center K-138, ruled 2026-12-25), receipt key b04_ed_postgres: goods bought at the
// market become one approved order and its receipt (C-025) in one transaction. Center H-21.4, H-20.3, H-21.5, H-21.28. Real PostgreSQL, SYNTHETIC data only,
// a throwaway database migrated through the whole chain (tests/postgres.py B04 loop, key ed).
//   ED-01  structure: command, private helpers, registry, the new column with its key and index, replaced bodies keep owner and grants.
//   ED-02  no live marker: malformed 23514, a valid call HELD; nothing written.
//   ED-03  the document: every rule of it, and the delivery note as before.
//   ED-04  the worked example: order, lines, receipt, movements, cost, journals, approval, audit; nothing else.
//   ED-05  authority: the root and the site, one refusal, nothing written, the approval stays.
//   ED-06  shape: every malformed request; two writings of one request.
//   ED-07  second person: none, one vote, the buyer's own, another purchase, used twice.
//   ED-08  the document and the request: seller, total, day, number, a delivery note, use for another order.
//   ED-09  the rules of the order and of the receipt, asked by their own code; the approval survives a refusal.
//   ED-10  single effect: retry, changed request, another person, calls at once.
//   ED-11  order numbers stay one row without gaps beside ordinary orders given at the same time.
//   ED-12  C-210 takes the goods back; the corrected purchase is recorded; the first order takes no more goods. History is kept.
//   ED-13  tenants.
//   ED-14  what r1 leaves out (NOT_RUN).
//   ED-15  goods kept by lot (215): the lot and its date are asked before the approval, are part of it, and come into the stock with the goods.
// Fixture rows that no admitted writer can produce yet (legal entity, businesses, sites, method definition) are direct synthetic rows, disclosed here
// (the b04-eng-receipt shape). Usage: node tests/b04-eng-direct-postgres.mjs local <unix-socket-dir> <database>
import {createHash} from 'node:crypto';
import {harness,uuid,refusal,fmt,one,DAY,UNBOUND,AUTH,ROUTE_MEMBERS,accountRoles} from './lib-b04.mjs';
import {decideFor} from './lib-settings-flow.mjs';

const H=await harness('b04ed',['buyer','shop','shop2','head','clerk','setter','nob','other']);
const {admin,w,P,S,key,as,census,delta,nw,test,notRun,setup,finish}=H;
const empty=c=>Object.keys(c).length===0,sleep=ms=>new Promise(r=>setTimeout(r,ms)),sha=s=>createHash('sha256').update(s).digest('hex');
const withDetail=async f=>{try{await f();return 'OK';}catch(e){return fmt(e)+(e?.detail?' ['+e.detail+']':'');}};
const value=async f=>{try{return await f();}catch(e){return fmt(e);}};
const ROLL=new Error('rollback'),INVALID='23514:record_direct_purchase_request_invalid',NEEDS='55000:HELD: DIRECT_PURCHASE_NEEDS_APPROVAL';
const worlds=await setup({a:[...ROUTE_MEMBERS,'buyer','shop','shop2','head','clerk','setter','nob'],b:[...ROUTE_MEMBERS,'other']},
  {beforePin:async o=>({pd:await H.routePolicy(o.a,'RecordDirectPurchase'),pp:await H.routePolicy(o.a,'AuthorizePurchase')})});   // tenant B never adopts a setting: it buys on the default route (132)
const A=worlds.a,B=worlds.b,POL=worlds.extra.pd.policyVersionId;
const receive=(who,X,q,ik=key('gr'),conn=w)=>as(who,tx=>tx`SELECT * FROM api.record_receipt_evidence(${S(who)},${X.T}::uuid,${tx.json(q)},${ik})`.then(one),conn);
const buy=(who,X,q,ik=key('dp'),conn=w)=>as(who,tx=>tx`SELECT * FROM api.record_direct_purchase(${S(who)},${X.T}::uuid,${tx.json(q)},${ik})`.then(one),conn);
const iso=(ms=0)=>new Date(Date.now()+ms).toISOString();

// ======================================================================== structure
await test('ED-01',async(o,ok)=>{
  const fn=async sig=>(await admin`SELECT p.prosecdef def, pg_get_userbyid(p.proowner) owner, p.proconfig::text cfg, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app,
      has_function_privilege('c10_app_reader',p.oid,'EXECUTE') reader, EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) pub FROM pg_proc p WHERE p.oid=${sig}::regprocedure`)[0];
  const CFG='{"search_path=pg_catalog, pg_temp"}';
  for(const sig of ['api.record_direct_purchase(text,uuid,jsonb,text)','api.record_receipt_evidence(text,uuid,jsonb,text)']){const c=await fn(sig);ok(c.def&&c.owner==='c10_definer'&&c.cfg===CFG&&c.app&&!c.reader&&!c.pub,sig+': definer-owned, pinned search_path, EXECUTE for the application writer only');}
  for(const sig of ['api._direct_purchase_request(jsonb)','api._direct_purchase_plan(uuid,jsonb,timestamptz)','api._goods_receipt_plan(uuid,jsonb,timestamptz)']){const c=await fn(sig);ok(c.owner==='c10_definer'&&c.cfg===CFG&&!c.app&&!c.reader&&!c.pub,sig+': private');}
  {const c=await fn('ops.goods_receipt_note_violation(bytea)');ok(!c.app&&!c.reader&&!c.pub,'the document check: not for the application');}
  [o.k1]=await admin`SELECT g.subject_kind sk, g.handler h, g.state s, g.first_owner_default f, (SELECT c.work_class||':'||c.handlers::text FROM sas.action_work_class c WHERE c.action_key=g.action_key) k5 FROM iam.grantable_action g WHERE g.action_key='RecordDirectPurchase'`;
  ok(o.k1?.s==='SUPPORTED'&&o.k1.sk==='MONETARY'&&o.k1.h==='record_direct_purchase'&&!o.k1.f&&o.k1.k5==='MANDATORY:{record_direct_purchase}','K-1 SUPPORTED MONETARY, no default grant, K-5 MANDATORY');
  [o.col]=await admin`SELECT a.attnotnull nn, (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname='purchase_order_direct_note') fk, (SELECT i.indisunique AND i.indisvalid FROM pg_index i WHERE i.indexrelid='pur.purchase_order_one_direct_note'::regclass) u,
      has_column_privilege('c10_definer',a.attrelid,a.attnum,'UPDATE') upd FROM pg_attribute a WHERE a.attrelid='pur.purchase_order'::regclass AND a.attname='direct_note_id'`;
  ok(o.col&&!o.col.nn&&o.col.u&&!o.col.upd&&o.col.fk==='FOREIGN KEY (tenant_id, direct_note_id) REFERENCES ops.evidence_artifact(tenant_id, id) ON DELETE RESTRICT','the column: optional, one document one order, bound to the evidence, never updated');
});

// ---------------------------------------------------------------- entities, businesses, sites, places
const entity=async X=>{const E=uuid(),L=uuid();
  await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
    VALUES (${E},${X.T},1,now(),now(),'Synthetic legal entity',NULL,'XTS','ACTIVE',${'le-'+E.slice(0,8)},'XX',now()-interval '600 days')`;
  await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${L},${X.T},'ENTITY',${E},now()-interval '600 days')`;return {E,L};};
const PROFILE=uuid();
await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${PROFILE},1,now(),now(),${'b04ed-'+PROFILE.slice(0,8)},
  ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
    parameters:{profile_key:'b04ed-'+PROFILE.slice(0,8),required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:uuid()}})},'READY')`;
await A.grant('owner','CreateSite');await B.grant('other','CreateSite');await A.grant('owner','CreateLocation');await B.grant('other','CreateLocation');
const FROM=new Date('2025-01-01T00:00:00Z');
const business=async(X,E)=>{const Bz=uuid(),SC=uuid();
  await admin.begin(async tx=>{
    await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key) VALUES (${Bz},${X.T},1,now(),now(),'Synthetic business',${PROFILE},'ACTIVE',${'setup-b04ed-'+Bz.slice(0,8)})`;
    await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to) VALUES (${uuid()},${X.T},1,now(),now(),${Bz},${E},${FROM},NULL)`;
    await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from,valid_to) VALUES (${SC},${X.T},'BUSINESS',${E},${Bz},${FROM},NULL)`;});
  return {id:Bz,scope:SC,E};};
const site=async(X,who,Bz)=>{const SI=uuid(),SC=uuid(),d=await decideFor(admin,X,P)(who,'CreateSite');
  await admin`INSERT INTO org.site (id,tenant_id,version,created_at,updated_at,business_id,site_code,name,site_kind,state,effective_from,actor_id,authority_decision_id,idempotency_key,payload_hash)
    VALUES (${SI},${X.T},1,now()-interval '10 minutes',now()-interval '10 minutes',${Bz.id},${'ed-'+SI.slice(0,8)},'Synthetic shop','SHOP','ACTIVE',now()-interval '10 minutes',${P[who]},${d},${'k-ed-'+SI.slice(0,8)},${'0'.repeat(64)})`;
  await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,site_id,valid_from,valid_to) VALUES (${SC},${X.T},'SITE',${Bz.E},${Bz.id},${SI},now()-interval '10 minutes',NULL)`;return {id:SI,scope:SC};};
const location=async(X,who,SI)=>{const L=uuid(),O=uuid(),d=await decideFor(admin,X,P)(who,'CreateLocation');
  await admin`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state) VALUES (${O},${X.T},1,now(),now(),'org.location',${O},${'0'.repeat(64)},${P.setter},now(),now(),'RECORDED')`;
  await admin`INSERT INTO org.location (id,tenant_id,version,created_at,updated_at,site_id,location_code,kind,state,parent_location_id,effective_from,actor_id,authority_decision_id,occurrence_id)
    VALUES (${L},${X.T},1,now()-interval '10 minutes',now()-interval '10 minutes',${SI.id},${'L-'+L.slice(0,8)},'STORE','ACTIVE',NULL,now()-interval '10 minutes',${P[who]},${d},${O})`;return L;};
const grantAt=(X,who,action,scope)=>admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
  VALUES (${uuid()},${X.T},1,${X.vf},${X.vf},${X.m[who]},${action},${scope},NULL,NULL,${X.vf},NULL,NULL,'ALLOW')`;
const EA=await entity(A),EA2=await entity(A),EB=await entity(B);
const BA=await business(A,EA.E),BA2=await business(A,EA.E),BX=await business(A,EA2.E),BB=await business(B,EB.E);
const SA=await site(A,'owner',BA),SA2=await site(A,'owner',BA),SB2=await site(A,'owner',BA2),SX=await site(A,'owner',BX),SB=await site(B,'other',BB);
const LA=await location(A,'owner',SA),LAb=await location(A,'owner',SA),LA2=await location(A,'owner',SA2),LB2=await location(A,'owner',SB2),LX=await location(A,'owner',SX),LB=await location(B,'other',SB);
const NOTE=['OpenEvidenceIntent','RegisterGoodsReceiptEvidence'],ALL=[...NOTE,'RecordReceiptEvidence'];
for(const s of [SA,SA2,SB2,SX])for(const a of ALL)await grantAt(A,'head',a,s.scope);
for(const a of ALL){await grantAt(A,'shop',a,SA.scope);await grantAt(A,'clerk',a,SA.scope);await grantAt(A,'shop2',a,SA2.scope);await grantAt(B,'other',a,SB.scope);}
await grantAt(A,'nob','OpenEvidenceIntent',EA.L);await grantAt(A,'nob','OpenEvidenceIntent',SA.scope);await grantAt(A,'nob','RegisterEvidenceArtifact',SA.scope).catch(()=>{});await A.grant('nob','RecordDirectPurchase');for(const k of ['shop','head','clerk'])await A.grant(k,'RecordDirectPurchase');await B.grant('other','RecordDirectPurchase');
for(const k of ['buyer','rev1'])await A.grant(k,'AuthorizePurchase');await B.grant('other','AuthorizePurchase');await B.grant('owner','AuthorizePurchase');

// ---------------------------------------------------------------- the note
let nn=0;
const doc=(po,over={})=>({schema:'c25.goods-receipt-note.synthetic.r1',label:'SYNTHETIC delivery note (NOT OPERATIONAL)',note_no:'DN-'+(++nn),po_id:po,...over});
const openIntent=(who,X,s,hash,over={})=>as(who,tx=>tx`SELECT * FROM api.open_evidence_intent(${S(who)},${X.T}::uuid,${tx.json({scope_id:s.scope,intent_kind:'GOODS_RECEIPT',intent_key:'gr-'+uuid().slice(0,12),target_key:'goods_receipt',version_key:'c25-r1',target_digest:hash,expires_at:iso(3_600_000),...over})}::jsonb,${key('intent')})`.then(one));
const register=(who,X,s,intent,text,over={})=>as(who,tx=>tx`SELECT * FROM api.register_evidence_artifact(${S(who)},${X.T}::uuid,${tx.json({scope_id:s.scope,kind:'GOODS_RECEIPT_NOTE',subject_kind:'GOODS_RECEIPT_INTENT',subject_id:intent,quarantined_object_ref:`${X.T}/${uuid()}`,
  expected_content_hash:sha(text),captured_at:iso(-1000),source_description:'SYNTHETIC delivery note (NOT OPERATIONAL)',content_base64:Buffer.from(text).toString('base64'),...over})}::jsonb,${key('art')})`.then(one));
const note=async(po,{who='shop',X=A,s=SA,...over}={})=>{const text=JSON.stringify(doc(po,over)),i=await openIntent(who,X,s,sha(text));return (await register(who,X,s,i.intent_id,text)).artifact_id;};

// ---------------------------------------------------------------- the document of a direct purchase
const ddoc=(sup,total,over={})=>({schema:'k138.direct-purchase-note.synthetic.r1',label:'SYNTHETIC market slip (NOT OPERATIONAL)',note_no:'M-'+(++nn),supplier_id:sup,total:String(total),...over});
const slip=async(sup,total,{who='shop',X=A,s=SA,...over}={})=>{const text=JSON.stringify(ddoc(sup,total,over)),i=await openIntent(who,X,s,sha(text));return (await register(who,X,s,i.intent_id,text)).artifact_id;};

// ---------------------------------------------------------------- the time zone of the first business (a direct row, the b04-eng-lots shape); BX has none
{const O=uuid(),d=await decideFor(admin,A,P)('owner','CreateSite');await admin.begin(async tx=>{
  await tx`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state) VALUES (${O},${A.T},1,now(),now(),'org.locale_policy',${O},${'0'.repeat(64)},${P.owner},now(),now(),'RECORDED')`;
  await tx`INSERT INTO org.locale_policy (id,tenant_id,occurrence_id,version,created_at,state,scope_id,business_id,entity_id,locale,timezone,currency,jurisdiction,effective_from,review_id,language_profile_key,language_resource_manifest_digest,
      terminology_bundle_digest,fallback_profile_keys,change_mode,prior_id,actor_id,authority_decision_id)
    SELECT ${uuid()},${A.T},${O},1,now(),'EFFECTIVE',${BA.scope},${BA.id},${BA.E},p.formatter,'UTC','XTS','XX',${FROM},NULL,p.profile_key,p.manifest_digest,p.terminology_bundle_digest,p.fallback_profile_keys,
      'BOOTSTRAP',NULL,${P.owner},${d} FROM org.language_profile p ORDER BY p.profile_key LIMIT 1`;});}

// ======================================================================== no live marker
await test('ED-02',async(o,ok)=>{
  const q={supplier_id:uuid(),evidence_id:uuid(),bought_at:iso(-1000),lines:[{line_key:'a',item_id:uuid(),uom_id:uuid(),qty:'1',unit_price:'1',location_id:uuid()}]};
  for(const [k,f,want] of [['shape',()=>buy('shop',A,{...q,lines:[]}),INVALID],['valid',()=>buy('shop',A,q),'55000:HELD: SYNTHETIC_CONTEXT_REQUIRED: RecordDirectPurchase acts only inside a live synthetic isolation context'],
    ['ungranted',()=>buy('buyer',A,q),'55000:HELD: SYNTHETIC_CONTEXT_REQUIRED: RecordDirectPurchase']]){const x=await nw(f);o[k]=x.out;ok(x.out.startsWith(want)&&empty(x.changed),k+': refused, nothing written');}
});
await H.normalMode();

// ---------------------------------------------------------------- units, items, profiles, periods, accounts and their roles, method, supplier
for(const a of ['RegisterItem','PublishConversion','RegisterParty'])await A.grant('setter',a);for(const a of ['RegisterItem','RegisterParty'])await B.grant('other',a);
const unit=(T,c,d,p)=>admin`SELECT api._publish_synthetic_unit(${T}::uuid, ${c}, ${d}, ${p}::integer) AS id`.then(r=>r[0].id);
const U={kg:await unit(A.T,'kg','MASS',3),g:await unit(A.T,'g','MASS',0),bag:await unit(A.T,'bag50','MASS',2),third:await unit(A.T,'third','MASS',0),back:await unit(A.T,'back','MASS',0),late:await unit(A.T,'late','MASS',0)},UB=await unit(B.T,'kg','MASS',3);
const regItem=async(who,T,name,uom)=>(await as(who,tx=>tx`SELECT * FROM api.register_item(${S(who)}, ${T}::uuid, ${tx.json({item_name:name,item_kind:'GOODS',base_uom_id:uom})}, ${key('i')})`))[0].item_id;
const I={};for(const k of ['flour','sugar','rice','ghee','salt','oil','yeast','mixer','sold','paused','aside','late','bylot','dated'])I[k]=await regItem('setter',A.T,'Synthetic '+k,U.kg);const IB=await regItem('other',B.T,'Synthetic other tenant flour',UB);
const conv=(from,to,n,d,over={})=>as('setter',tx=>tx`SELECT * FROM api.publish_conversion(${S('setter')}, ${A.T}::uuid, ${tx.json({from_uom_id:from,to_uom_id:to,numerator:n,denominator:d,rounding:'HALF_EVEN',effective_from:iso(-1000),...over})}, ${key('c')})`);
await conv(U.bag,U.kg,'50','1',{item_id:I.flour});await conv(U.bag,U.kg,'40','1');await conv(U.g,U.kg,'1','1000');await conv(U.third,U.kg,'1','3');await conv(U.kg,U.back,'1','50');await conv(U.late,U.kg,'5','1',{effective_from:iso(30*DAY)});
const [{n:NUM115}]=await admin`SELECT handler_migration n FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile'`;
await admin`SELECT iam._promote_grantable_action('SetBusinessItemProfile','set_business_item_profile',${NUM115},'999') FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile' AND state='HELD'`;
for(const b of [BA,BA2,BX])await grantAt(A,'setter','SetBusinessItemProfile',b.scope);await grantAt(B,'other','SetBusinessItemProfile',BB.scope);
const setProfile=(who,T,q)=>as(who,tx=>tx`SELECT * FROM api.set_business_item_profile(${S(who)}, ${T}::uuid, ${tx.json(q)}, ${key('p')})`);
const profile=(b,item,over={},who='setter',T=A.T,uom=U.kg)=>setProfile(who,T,{business_id:b.id,item_id:item,expected_revision:0,effective_from:iso(300),roles:['RAW_MATERIAL'],can_buy:true,can_sell:false,can_stock:true,can_manufacture:false,can_rent:false,can_maintain:false,accounting_class:'INVENTORY',
  tracking_mode:'BULK',expiry_required:false,valuation_method:'MOVING_AVERAGE',negative_stock_allowed:false,stock_uom_id:uom,purchase_uom_id:uom,sales_uom_id:uom,...over});
for(const k of ['flour','sugar','rice','ghee','salt','oil','yeast','mixer','sold','paused','aside'])await profile(BA,I[k]);await profile(BA,I.bylot,{tracking_mode:'LOT'});for(const b of [BA,BX])await profile(b,I.dated,{tracking_mode:'LOT',expiry_required:true});await profile(BX,I.flour);await profile(BB,IB,{},'other',B.T,UB);
await profile(BA2,I.flour);await profile(BA2,I.mixer,{roles:['EQUIPMENT'],can_stock:false,can_maintain:true,accounting_class:'ASSET'});await profile(BA2,I.sold,{roles:['SELLABLE'],can_buy:false,can_sell:true});
await sleep(600);await setProfile('setter',A.T,{business_id:BA.id,item_id:I.paused,expected_revision:1,effective_from:iso(300_000),state:'SUSPENDED'});await profile(BA2,I.paused);
await sleep(600);await setProfile('setter',A.T,{business_id:BA2.id,item_id:I.paused,expected_revision:1,effective_from:iso(300),state:'SUSPENDED'});
const NOW0=new Date(),first=k=>new Date(Date.UTC(NOW0.getUTCFullYear(),NOW0.getUTCMonth()+k,1)).toISOString().slice(0,10),last=k=>new Date(Date.UTC(NOW0.getUTCFullYear(),NOW0.getUTCMonth()+k+1,0)).toISOString().slice(0,10);
for(const [X,E] of [[A,EA],[B,EB]])await admin`SELECT api._publish_synthetic_fiscal_period(${X.T}::uuid,${E.E}::uuid,${first(0)}::date,${last(0)}::date)`;
const account=(T,E,code,kind='ASSET')=>admin`SELECT api._publish_synthetic_account(${T}::uuid,${E}::uuid,${code},${kind},NULL::text) AS id`.then(r=>r[0].id);
const ACC={INV:await account(A.T,EA.E,'1300'),INV2:await account(A.T,EA.E,'1310'),GRNI:await account(A.T,EA.E,'2100','LIABILITY'),INVX:await account(A.T,EA2.E,'1300')},ACCB={INV:await account(B.T,EB.E,'1300'),GRNI:await account(B.T,EB.E,'2100','LIABILITY')};
for(const e of [EA,EA2])await grantAt(A,'setter','SetAccountRole',e.L);await grantAt(B,'other','SetAccountRole',EB.L);
const role=(who,X,E,role_key,account_id,over={})=>as(who,tx=>tx`SELECT * FROM api.set_account_role(${S(who)},${X.T}::uuid,${tx.json({entity_id:E.E,role_key,account_id,expected_revision:0,effective_from:iso(-1000),...over})},${key('role')})`);
// a later account of a role: reviewed by two others first (C-312), then in force after `ms`
const RO=accountRoles(H);await RO.open(A,['setter']);
const reRole=async(E,role_key,account_id,ms,over={})=>{const q={entity_id:E.E,role_key,account_id,expected_revision:1,effective_from:iso(ms),...over};await RO.change('setter',A,q);await sleep(Math.max(0,Date.parse(q.effective_from)-Date.now()+50));};
await role('setter',A,EA,'INVENTORY',ACC.INV2,{business_id:BA2.id,effective_from:iso(400)});await role('setter',A,EA,'INVENTORY',ACC.INV);await role('setter',A,EA,'GOODS_RECEIVED_NOT_INVOICED',ACC.GRNI);await role('setter',A,EA2,'INVENTORY',ACC.INVX);
await role('other',B,EB,'INVENTORY',ACCB.INV);await role('other',B,EB,'GOODS_RECEIVED_NOT_INVOICED',ACCB.GRNI);
const method=async(X,version,from='2025-01-01T00:00:00Z')=>{const id=uuid();await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
  await tx`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
    VALUES (${id},${X.T},'method_version_ref',${version},${X.R},'c10.stock-valuation-method.r1',${uuid()},${'d'.repeat(64)},${uuid()},${from},NULL)`;});return id;};
const MREF=await method(A,'ApproveOpening/1');await method(B,'ApproveOpening/1');
const party=(who,X)=>as(who,tx=>tx`SELECT * FROM api.register_party(${S(who)},${X.T}::uuid,${tx.json({party_name:'Synthetic mill',party_kind:'ORGANIZATION',roles:[{scope_id:X.R,role_key:'supplier'}]})},${key('party')})`).then(r=>r[0].party_id);
const SUP=await party('setter',A),SUPB=await party('other',B);
await sleep(900);

// ---------------------------------------------------------------- an approved order; a receipt request
const vote=(r,X,id,d='APPROVE')=>as(r,tx=>tx`SELECT * FROM api.cast_review(${S(r)},${X.T}::uuid,${id}::uuid,${d},'synthetic independent review')`);
const order=async(lines,{X=A,who='buyer',E=EA,sup=SUP,uom=U.kg}={})=>{let n=0;const ls=lines.map(([item,qty,price,u])=>({line_key:'L'+(++n),item_id:item,uom_id:u??uom,qty:String(qty),unit_price:String(price)}));
  const limit=[...lines].reduce((a,[,q,p])=>a+Math.ceil(Number(q)*Number(p)+1),0),q={entity_id:E.E,supplier_id:sup,currency:'XTS',approved_limit:String(limit),lines:ls};
  const [{p}]=await admin`SELECT api._purchase_order_plan(${X.T}::uuid,api._purchase_order_request(${admin.json(q)}::jsonb)) AS p`;const asker=X===A?'buyer':'owner';
  const id=one(await as(asker,tx=>tx`SELECT * FROM api.request_effect_approval(${S(asker)},${X.T}::uuid,${X.R}::uuid,'AuthorizePurchase',${p.approved_limit},${p.currency},${p.effect_digest},${new Date(Date.now()+DAY)},NULL)`)).request_id;
  for(const r of ['rev1','rev2'])await vote(r,X,id);const v=await as(who,tx=>tx`SELECT * FROM api.authorize_purchase(${S(who)},${X.T}::uuid,${tx.json(q)},${key('po')})`.then(one));
  const l=await admin`SELECT id FROM pur.purchase_line WHERE po_id=${v.result_id} ORDER BY line_no`;return {id:v.result_id,l:l.map(x=>x.id)};};
const L=(po_line_id,qty,over={})=>({po_line_id,qty_received:String(qty),uom_id:U.kg,location_id:LA,condition:'ACCEPTED',...over});
const Q=async(po,lines,{no={},...over}={})=>({po_id:po.id,receipt_lines:lines,actual_at:iso(-200),evidence_ids:over.evidence_ids??[await note(po.id,no)],...over});
const ostate=async po=>(await admin`SELECT state FROM pur.purchase_order WHERE id=${po.id}`)[0].state;
const proj=async v=>(await admin`SELECT result_projection p FROM ops.command_receipt WHERE id=${v.command_receipt_id}`)[0].p;
// ======================================================================== the reversal request (052)
for(const [k,a] of [['clerk','ReverseStockMovement'],['clerk','DefineFiscalPeriod']])await A.grant(k,a);
{const r=await refusal(()=>as('owner',tx=>tx`SELECT api.register_action(${S('owner')},${A.T}::uuid,${A.R}::uuid,'ReverseStockMovement'::text,'NONMONETARY'::text)`));if(r!=='OK')throw new Error('register_action: '+r);}
const askReverse=async m=>{const pl={movement_id:m,reason:'synthetic: counted wrongly',evidence_id:W.q.evidence_ids[0]};
  const r=await as('clerk',tx=>tx`SELECT * FROM api.request_action(${S('clerk')},${A.T}::uuid,${A.R}::uuid,'ReverseStockMovement'::text,${tx.json(pl)}::jsonb,'synthetic correction'::text,'{}'::uuid[],NULL::bigint,${new Date(Date.now()+DAY)}::timestamptz,${key('ask')}::text)`.then(one));let d;
  for(const who of ['rev1','rev2']){const [i]=await admin`SELECT r.version::int v, r.payload_hash::text h, s.id stage, s.stage_key sk, s.policy_version_id route FROM pol.action_request r JOIN pol.approval_stage_assignment s ON (s.tenant_id,s.request_id)=(r.tenant_id,r.id) WHERE r.id=${r.request_id} ORDER BY s.stage_order LIMIT 1`;
    d=await as(who,tx=>tx`SELECT * FROM api.review_action(${S(who)},${A.T}::uuid,${r.request_id}::uuid,'APPROVE','synthetic independent review','{}'::uuid[],${i.v}::bigint,${i.sk},${i.h},${i.route}::uuid,${i.stage}::uuid,${key('rv')})`.then(one));}
  return {...pl,review_id:d.review_id};};
const applyReverse=(q,k=key('rev'))=>as('clerk',tx=>tx`SELECT * FROM api.reverse_stock_movement(${S('clerk')},${A.T}::uuid,${tx.json(q)},${k})`.then(one));
const reverseAll=async v=>{for(const m of (await proj(v)).movement_ids)await applyReverse(await askReverse(m));};


// ---------------------------------------------------------------- a purchase: its lines, its slip, its approval
const D=(item_id,qty,unit_price,over={})=>({item_id,qty:String(qty),unit_price:String(unit_price),uom_id:U.kg,location_id:LA,...over});
const sum=ls=>String(Math.round(ls.reduce((a,l)=>a+Number(l.qty)*Number(l.unit_price),0)*1e6)/1e6);
const R=async(ls,{no={},sup=SUP,total,...over}={})=>({supplier_id:sup,evidence_id:over.evidence_id??await slip(sup,total??sum(ls),no),bought_at:iso(-200),lines:ls.map((l,i)=>({line_key:'L'+(i+1),...l})),...over});
const dplan=(q,X=A)=>admin`SELECT api._direct_purchase_plan(${X.T}::uuid,api._direct_purchase_request(${admin.json(q)}::jsonb),clock_timestamp()) AS p`.then(r=>r[0].p);
const allow=async(q,{requester='shop',X=A,reviewers=['rev1','rev2'],amount,digest}={})=>{const p=digest?null:await dplan(q,X);
  const id=one(await as(requester,tx=>tx`SELECT * FROM api.request_effect_approval(${S(requester)},${X.T}::uuid,${X.R}::uuid,'RecordDirectPurchase',${amount??p.total},'XTS',${digest??p.effect_digest},${new Date(Date.now()+DAY)},NULL)`)).request_id;
  for(const r of reviewers)await vote(r,X,id);return id;};
const ready=async(ls,o)=>{const q=await R(ls,o);await allow(q);return q;};
const spent=async()=>(await admin`SELECT count(*)::int n FROM pol.effect_enforcement WHERE action_key='RecordDirectPurchase'`)[0].n;
// refused by the plan before any approval, and by the command
const refusedPlan=async(ok,o,k,want,q)=>{const p=await withDetail(()=>dplan(q)),x=await nw(()=>withDetail(()=>buy('shop',A,q)));o[k]=x.out;ok(p.startsWith(want)&&x.out.startsWith(want)&&empty(x.changed),k+': '+want);};

// ======================================================================== the document
await test('ED-03',async(o,ok)=>{
  const good=ddoc(SUP,'90.5'),text=JSON.stringify(good),i=await openIntent('shop',A,SA,sha(text));
  const bad={extra:[{...good,po_id:uuid()},'members'],no_total:[{...good,total:undefined},'members'],no_seller:[{...good,supplier_id:undefined},'members'],delivery_members:[{...good,schema:'c25.goods-receipt-note.synthetic.r1'},'members'],schema:[{schema:'k138.r2',label:'x',note_no:'1',po_id:uuid()},'schema'],
    seller:[{...good,supplier_id:'x'},'supplier_id'],total_number:[{...good,total:90.5},'total'],total_minus:[{...good,total:'-1'},'total'],total_fine:[{...good,total:'1.1234567'},'total'],total_lead:[{...good,total:'01'},'total'],label:[{...good,label:''},'label'],number:[{...good,note_no:'a b'},'note_no'],
    direct_with_order:[{schema:good.schema,label:'x',note_no:'1',po_id:uuid()},'members']};
  o.bad={};for(const [k,[d,want]] of Object.entries(bad)){const x=await nw(()=>withDetail(()=>register('shop',A,SA,i.intent_id,JSON.stringify(d))));o.bad[k]=x.out;ok(x.out===`23514:goods_receipt_note_invalid [${want}]`&&empty(x.changed),'document '+k+': refused as '+want);}
  const v=await register('shop',A,SA,i.intent_id,text);const [r]=await admin`SELECT a.state, p.kind, p.scope_id=${SA.scope} scope FROM ops.evidence_artifact a JOIN ops.artifact_provenance p ON p.artifact_id=a.id WHERE a.id=${v.artifact_id}`;
  ok(r.state==='QUARANTINED'&&r.kind==='GOODS_RECEIPT_NOTE'&&r.scope,'a market slip is registered at the shop');
  o.delivery=await value(()=>note(uuid()));ok(/^[0-9a-f-]{36}$/.test(o.delivery),'a delivery note is registered as before');
});

// ======================================================================== the worked example
let W;
await test('ED-04',async(o,ok)=>{
  const q=await R([D(I.flour,2,'2500',{uom_id:U.bag}),D(I.sugar,'4.5','90.5',{location_id:LAb})]);W={q:{evidence_ids:[q.evidence_id]}};
  const req=await allow(q),k=key('first');let v;const x=await nw(async()=>{v=await buy('shop',A,q,k);});o.out=x.out;o.changed=x.changed;const c=x.changed;
  ok(x.out==='OK'&&v.replayed===false&&v.receipt_id,'recorded');
  ok(c['pur.purchase_order']===1&&c['pur.purchase_line']===2&&c['pur.receipt_evidence']===1&&c['pur.receipt_line']===2&&c['inv.movement']===2&&c['fin.cost_layer']===2&&c['fin.journal']===2&&c['fin.journal_line']===4&&c['ops.command_receipt']===2&&c['ops.occurrence']===2&&c['pol.effect_enforcement']===1,
    'exactly: one order and one receipt of 2 lines, 2 movements with cost layer and journal, 2 command receipts, one approval spent');
  ok(Object.keys(c).every(t=>['pur.purchase_order','pur.purchase_line','pur.receipt_evidence','pur.receipt_line','inv.movement','inv.stock_account','fin.cost_layer','fin.journal','fin.journal_line','ops.command_receipt','ops.occurrence','aud.audit_record','pol.effect_enforcement','iam.scope_decision','iam.authority_decision'].includes(t)),'and nothing else ('+Object.keys(c).join(',')+')');
  const [r]=await admin`SELECT o.state, o.direct_note_id=${q.evidence_id} note, o.supplier_id=${SUP} sup, o.entity_id=${EA.E} ent, o.currency cur, o.approved_limit::text lim, o.order_code code, e.id=${v.receipt_id} rec, e.evidence_ref=${q.evidence_id} ev, e.actual_at=${q.bought_at}::timestamptz ats,
      oc.actor_id=${P.shop} actor, oc.occurred_at=e.actual_at occ, c.scope_id=${A.R} root, c.result_projection p, (SELECT count(*)::int FROM aud.audit_record a WHERE a.subject_id IN (o.id,e.id)) au
    FROM pur.purchase_order o JOIN pur.receipt_evidence e ON e.po_id=o.id JOIN ops.command_receipt c ON c.id=${v.command_receipt_id} JOIN ops.occurrence oc ON oc.id=c.occurrence_id AND oc.origin_id=o.id::text AND oc.origin_namespace='pur.purchase_order' WHERE o.id=${v.result_id}`;o.order={...r,p:undefined};
  ok(r.state==='RECEIVED'&&r.note&&r.sup&&r.ent&&r.cur==='XTS'&&Number(r.lim)===5407.25&&r.code==='PO-000001'&&r.rec&&r.ev&&r.ats&&r.actor&&r.occ&&r.root&&r.au===2,'the order: seller, the shop\'s entity, its currency, the total as limit, RECEIVED, from this document');
  ok(r.p.approval_request_id===req&&r.p.total==='5407.25'&&r.p.lines.length===2,'the stored result names the approval');
  const plain=await admin`SELECT pl.line_no::int n, pl.qty::text q, pl.unit_price::text p, pl.description d FROM pur.purchase_line pl WHERE pl.po_id=${v.result_id} ORDER BY 1`;ok(plain.map(l=>[l.n,Number(l.q),Number(l.p),l.d].join(':')).join()==='1:2:2500:Synthetic flour,2:4.5:90.5:Synthetic sugar','its lines');
  o.moves=await admin`SELECT trim_scale(m.qty)::text q, a.location_id=${LA} la, a.location_id=${LAb} lb, trim_scale(c.base_value)::text v, j.policy_version_id=${POL} pol,
      (SELECT string_agg(CASE WHEN l.debit_base>0 THEN 'D' ELSE 'C' END||':'||(CASE l.account_id WHEN ${ACC.INV} THEN 'INV' WHEN ${ACC.GRNI} THEN 'GRNI' ELSE '?' END)||':'||trim_scale(l.debit_base+l.credit_base)::text||':'||(l.business_id=${BA.id} AND l.site_id=${SA.id})::text,',' ORDER BY l.debit_base DESC) FROM fin.journal_line l WHERE l.journal_id=j.id) jl
    FROM inv.movement m JOIN inv.stock_account a ON a.id=m.to_account_id JOIN fin.cost_layer c ON c.movement_id=m.id JOIN pur.receipt_evidence e ON e.occurrence_id=m.occurrence_id JOIN fin.journal j ON j.occurrence_id=m.occurrence_id AND j.effect_slot='inv.movement:'||m.movement_slot WHERE e.id=${v.receipt_id} ORDER BY m.movement_slot`;
  const [m1,m2]=o.moves;ok(o.moves.length===2&&m1.q==='100'&&m1.la&&m1.v==='5000'&&m1.jl==='D:INV:5000:true,C:GRNI:5000:true'&&m2.q==='4.5'&&m2.lb&&m2.v==='407.25'&&m2.jl==='D:INV:407.25:true,C:GRNI:407.25:true'&&m1.pol&&m2.pol,'two bags are 100 kg for 5000, 4.5 kg sugar for 407.25: Dr inventory / Cr goods received not invoiced, under the policy that allowed it');
});

// ======================================================================== authority
await test('ED-05',async(o,ok)=>{
  const q=await ready([D(I.sugar,1,10)]);const before=await spent();
  const u=await nw(()=>w.begin(tx=>tx`SELECT * FROM api.record_direct_purchase(${S('shop')},${A.T}::uuid,${tx.json(q)},${key('u')})`));o.unbound=u.out;ok(u.out===UNBOUND&&empty(u.changed),'an unbound subject: 42501');
  o.unbound_shape=await refusal(()=>w.begin(tx=>tx`SELECT * FROM api.record_direct_purchase(${S('shop')},${A.T}::uuid,'[]'::jsonb,${key('u')})`));ok(o.unbound_shape===UNBOUND,'also before the shape');
  await grantAt(A,'shop2','RecordDirectPurchase',SA2.scope);
  for(const [k,f] of [['no_grant',()=>buy('buyer',A,q)],['site_only',()=>buy('shop2',A,q)],['no_grant_unknown_document',()=>buy('buyer',A,{...q,evidence_id:uuid()})],['tenant_b',()=>buy('other',A,q)]]){const x=await nw(f);o[k]=x.out;ok(x.out===AUTH&&empty(x.changed),k+': 42501, nothing written');}
  // the right to buy, but not to receive goods at that shop: refused as a whole, the approval is not used
  const q2=await R([D(I.sugar,1,10)]);await allow(q2,{requester:'nob'});const x=await nw(()=>buy('nob',A,q2));o.no_site=x.out;ok(x.out===AUTH&&empty(x.changed),'without the receipt right at the shop: 42501, no order remains');
  await grantAt(A,'nob','RecordReceiptEvidence',SA.scope);const y=await nw(()=>buy('nob',A,q2));o.with_site=y.out;ok(y.out==='OK','the same purchase and approval once the right is there');
  let halted;await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE sas.tenant SET state='SUSPENDED' WHERE id=${A.T}`;await tx`SET LOCAL session_replication_role=origin`;
    halted=await refusal(async()=>{await as('shop',z=>z`SELECT * FROM api.record_direct_purchase(${S('shop')},${A.T}::uuid,${z.json(q)},${key('t')})`,{begin:f=>tx.savepoint(f)});});throw ROLL;}).catch(e=>{if(e!==ROLL)throw e;});
  o.halted=halted;ok(halted==='55000:HELD: tenant not ACTIVE','a stopped tenant: HELD');
  let nc;await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`DELETE FROM sas.action_work_class WHERE action_key='RecordDirectPurchase'`;await tx`SET LOCAL session_replication_role=origin`;
    nc=await refusal(async()=>{await as('shop',z=>z`SELECT * FROM api.record_direct_purchase(${S('shop')},${A.T}::uuid,${z.json(q)},${key('wc')})`,{begin:f=>tx.savepoint(f)});});throw ROLL;}).catch(e=>{if(e!==ROLL)throw e;});
  o.no_class=nc;ok(nc.startsWith('55000:HELD: resource admission'),'it asks the resource gate');
  ok(await spent()===before+1,'only the purchase that went through used an approval');
  o.after=(await nw(()=>buy('shop',A,q))).out;ok(o.after==='OK','the first one by its own buyer');
});

// ======================================================================== shape
await test('ED-06',async(o,ok)=>{
  const g=await R([D(I.sugar,'1.5',10)]),l=g.lines[0],ln=x=>({...g,lines:[{...l,...x}]});
  const bad={array:[],extra:{...g,entity_id:EA.E},currency:{...g,currency:'XTS'},no_seller:{...g,supplier_id:undefined},seller:{...g,supplier_id:'x'},no_note:{...g,evidence_id:null},note:{...g,evidence_id:'x'},date:{...g,bought_at:'2026-12-24'},date_zone:{...g,bought_at:'2026-12-24T10:00:00'},date_wrong:{...g,bought_at:'2026-13-24T10:00:00Z'},date_type:{...g,bought_at:5},
    no_lines:{...g,lines:[]},lines_text:{...g,lines:'x'},many:{...g,lines:Array.from({length:1001},(_,i)=>({...l,line_key:'k'+i}))},line_text:{...g,lines:['x']},line_extra:ln({condition:'ACCEPTED'}),lot_text:ln({lot_code:'a b'}),lot_number:ln({lot_code:5}),date_alone:ln({expiry_date:'2027-01-01'}),date_form:ln({lot_code:'L',expiry_date:'01-01-2027'}),date_none:ln({lot_code:'L',expiry_date:'2027-02-30'}),line_key:ln({line_key:'a b'}),line_key_twice:{...g,lines:[l,l]},line_item:ln({item_id:null}),line_unit:ln({uom_id:undefined}),line_place:ln({location_id:'x'}),
    qty_number:ln({qty:1}),qty_zero:ln({qty:'0.00'}),qty_minus:ln({qty:'-1'}),qty_exp:ln({qty:'1e2'}),qty_fine:ln({qty:'0.1234567890123'}),price_number:ln({unit_price:5}),price_minus:ln({unit_price:'-5'}),price_fine:ln({unit_price:'1.123456789'}),key_bad:g};
  o.bad={};for(const [k,q] of Object.entries(bad)){const x=await nw(()=>buy('shop',A,q,k==='key_bad'?'bad key':undefined));if(x.out!==INVALID||!empty(x.changed))o.bad[k]=x.out;}ok(empty(o.bad),'every malformed request: 23514, nothing written');
  o.key_null=(await nw(()=>buy('shop',A,g,null))).out;ok(o.key_null===INVALID,'no key: 23514');
  await allow(g);const k=key('same'),v=await buy('shop',A,ln({qty:'1.50',unit_price:'10.0'}),k),again=await buy('shop',A,{...g,bought_at:g.bought_at.replace('Z','+00:00')},k);ok(again.replayed&&again.result_id===v.result_id,'1.50 and 1.5, 10.0 and 10, Z and +00:00 are one request, also for the approval');
});

// ======================================================================== the second person
await test('ED-07',async(o,ok)=>{
  const ls=[D(I.rice,2,'12.5')],q=await R(ls),held=async(k,qq,who='shop')=>{const x=await nw(()=>buy(who,A,qq));o[k]=x.out;ok(x.out.startsWith(NEEDS)&&empty(x.changed),k+': HELD, nothing written');};
  await held('none',q);
  const p=await dplan(q),id=one(await as('shop',tx=>tx`SELECT * FROM api.request_effect_approval(${S('shop')},${A.T}::uuid,${A.R}::uuid,'RecordDirectPurchase',${p.total},'XTS',${p.effect_digest},${new Date(Date.now()+DAY)},NULL)`)).request_id;
  await held('asked_only',q);o.self=await refusal(()=>vote('shop',A,id));ok(o.self!=='OK','the buyer cannot approve');await vote('rev1',A,id);await held('one_vote',q);await vote('rev2',A,id);
  const l=q.lines[0];for(const [k,ch] of [['another_day',{bought_at:iso(-5000)}],['another_place',{lines:[{...l,location_id:LAb}]}],['another_item',{lines:[{...l,item_id:I.sugar}]}],['other_split',{lines:[{...l,qty:'5',unit_price:'5'}]}],['other_document',{evidence_id:await slip(SUP,'25')}]])await held(k,{...q,...ch});
  const lo=await R(ls);await allow(lo,{amount:'24'});await held('approved_for_less',lo);
  const mine=await R(ls);await A.grant('rev1','RecordDirectPurchase');await grantAt(A,'rev1','RecordReceiptEvidence',SA.scope);await allow(mine);const r=await nw(()=>buy('rev1',A,mine));o.reviewer=r.out;ok(r.out!=='OK'&&empty(r.changed),'a reviewer does not record what they approved ('+r.out+')');
  const n0=await spent(),v=await buy('shop',A,q);ok(v.result_id&&await spent()===n0+1,'approved by two others: recorded, the approval is spent once');
});

// ======================================================================== the document against the request
await test('ED-08',async(o,ok)=>{
  const ls=[D(I.salt,3,20)],SUP2=await party('setter',A);
  await refusedPlan(ok,o,'unknown','23503:direct_purchase_note_unknown',await R(ls,{evidence_id:uuid()}));
  const [paper]=await admin`SELECT artifact_id id, kind FROM ops.artifact_provenance WHERE tenant_id=${A.T} AND kind<>'GOODS_RECEIPT_NOTE' LIMIT 1`;o.kind=paper?.kind;ok(Boolean(paper),'the company holds a document of another kind');
  await refusedPlan(ok,o,'other_kind','23503:direct_purchase_note_unknown',await R(ls,{evidence_id:paper?.id??uuid()}));
  await refusedPlan(ok,o,'delivery_note','23514:direct_purchase_note_is_a_delivery_note',await R(ls,{evidence_id:await note(uuid())}));
  await refusedPlan(ok,o,'other_seller','23514:direct_purchase_note_names_another_supplier',await R(ls,{evidence_id:await slip(SUP2,'60')}));
  await refusedPlan(ok,o,'other_total','23514:direct_purchase_total_differs_from_note',await R(ls,{total:'61'}));
  await refusedPlan(ok,o,'future','23514:direct_purchase_date_in_future',await R(ls,{bought_at:iso(60_000)}));
  await refusedPlan(ok,o,'before_business','23514:direct_purchase_site_without_entity',await R(ls,{bought_at:'2024-06-01T00:00:00Z'}));
  const q=await ready(ls,{no:{note_no:'SAME'},total:'60.00'}),v=await buy('shop',A,q);ok(v.result_id,'60.00 on the slip and 60 in the lines are one total');
  await refusedPlan(ok,o,'used','23505:direct_purchase_note_already_used',{...q,bought_at:iso(-100)});
  await refusedPlan(ok,o,'same_number','23505:direct_purchase_note_no_already_recorded',await R([D(I.salt,1,5)],{no:{note_no:'SAME'}}));
  const other=await ready([D(I.salt,1,5)],{sup:SUP2,no:{note_no:'SAME'}});o.other_seller_number=(await nw(()=>buy('shop',A,other))).out;ok(o.other_seller_number==='OK','the same number of another seller is another slip');
  // a slip cannot be used to receive an ordinary order, nor a second time through C-025
  const po=await order([[I.salt,3,20]]);const s2=await slip(SUP,'60');const x=await nw(()=>receive('shop',A,{po_id:po.id,receipt_lines:[L(po.l[0],3)],actual_at:iso(-100),evidence_ids:[s2]}));o.slip_for_order=x.out;ok(x.out==='23514:receipt_note_names_another_order'&&!x.changed['inv.movement'],'a market slip is no delivery note of an order');
  const [d]=await admin`SELECT id FROM pur.purchase_line WHERE po_id=${v.result_id}`;const y=await nw(()=>receive('shop',A,{po_id:v.result_id,receipt_lines:[L(d.id,3)],actual_at:iso(-100),evidence_ids:[q.evidence_id]}));o.slip_again=y.out;ok(y.out==='23505:receipt_note_already_used'&&!y.changed['inv.movement'],'the goods of a slip are received once');
  const z=await nw(async()=>receive('shop',A,await Q({id:v.result_id},[L(d.id,3)])));o.second_delivery=z.out;ok(z.out==='23514:receipt_order_of_a_direct_purchase','more goods on the order of a purchase: refused, a new purchase has its own approval');
});

// ======================================================================== the rules of the order and of the receipt
await test('ED-09',async(o,ok)=>{
  const far=await slip(SUP,'10');
  for(const [k,want,l] of [['free','55000:HELD: PURCHASE_FREE_GOODS_HELD',D(I.sugar,1,0)],['unknown_item','23503:purchase_item_unknown',D(uuid(),1,10)],['not_bought','23514:purchase_item_not_bought_here',D(I.late,1,10)],['unit','23514:purchase_unit_without_conversion',D(I.sugar,1,10,{uom_id:U.back})],
    ['unit_unknown','23503:purchase_unit_unknown',D(I.sugar,1,10,{uom_id:uuid()})],['fine_qty','23514:purchase_qty_precision',D(I.sugar,'0.0001',10)],['inexact','55000:HELD: PURCHASE_ROUNDING_HELD',D(I.sugar,'0.001','0.00000001')]])await refusedPlan(ok,o,k,want,await R([l],{evidence_id:far}));
  await refusedPlan(ok,o,'seller_unknown','23514:direct_purchase_note_names_another_supplier',await R([D(I.sugar,1,10)],{evidence_id:far,supplier_id:uuid()}));
  const ghost=uuid();await refusedPlan(ok,o,'seller_no_party','23503:purchase_supplier_unknown',await R([D(I.sugar,1,10)],{sup:ghost}));
  // found by C-025, after the approval: refused as a whole, the approval stays
  const n0=await spent();
  for(const [k,want,l,opt] of [['other_shop','23503:receipt_location_unknown',D(I.sugar,1,10,{location_id:LA2}),{}],['third','23514:receipt_conversion_inexact',D(I.sugar,1,10,{uom_id:U.third}),{}],['before_roles','55000:HELD: ACCOUNT_ROLE_UNASSIGNED: INVENTORY',D(I.sugar,1,10),{bought_at:iso(-300_000)}]]){
    const q=await ready([l],opt),x=await nw(()=>withDetail(()=>buy('shop',A,q)));o[k]=x.out;ok(x.out.startsWith(want)&&empty(x.changed),k+': '+want+', no order remains');}
  const eq=await R([D(I.mixer,1,10,{location_id:LB2})],{no:{who:'head',s:SB2}});await allow(eq,{requester:'head'});const x=await nw(()=>buy('head',A,eq));o.equipment=x.out;ok(x.out.startsWith('55000:HELD: RECEIPT_NOT_STOCK_HELD')&&empty(x.changed),'equipment is not stock: HELD');
  ok(await spent()===n0,'none of them used its approval');
});

// ======================================================================== single effect
await test('ED-10',async(o,ok)=>{
  const q=await ready([D(I.oil,2,30)]),k=key('once'),v=await buy('shop',A,q,k);let r;const x=await nw(async()=>{r=await buy('shop',A,q,k);});
  ok(x.out==='OK'&&r.replayed===true&&r.result_id===v.result_id&&r.receipt_id===v.receipt_id&&r.command_receipt_id===v.command_receipt_id&&r.audit_seq===v.audit_seq&&Object.keys(x.changed).every(t=>t==='iam.scope_decision'||t==='iam.authority_decision'),'a retry with the same key: the stored result');
  const c=await nw(()=>buy('shop',A,{...q,bought_at:iso(-900)},k));o.changed_request=c.out;ok(c.out==='23505:idempotency_key_reused_with_different_payload','the key with another request');
  const d=await nw(()=>buy('head',A,q,k));o.actor=d.out;ok(d.out==='23505:idempotency_key_reused_by_another_actor','the key by another person');
  const q2=await ready([D(I.oil,1,30)]),k2=key('race'),call=(who,qq,ik)=>buy(who,A,qq,ik).then(z=>z.replayed?'replay':'bought',e=>fmt(e));
  o.race_key=(await Promise.all([call('shop',q2,k2),call('shop',q2,k2)])).sort();ok(o.race_key.join()==='bought,replay','two calls at once with one key: one purchase');
  const q3=await R([D(I.oil,1,31)]);await allow(q3);await allow(q3,{requester:'clerk'});
  o.race_two=(await Promise.all([call('shop',q3,key('r')),call('clerk',q3,key('r'))])).sort();ok(o.race_two.join()==='23505:direct_purchase_note_already_used,bought','two people at once with one slip: one purchase');
  const qa=await ready([D(I.oil,1,32)],{no:{note_no:'TWIN'}}),qb=await ready([D(I.oil,1,33)],{no:{note_no:'TWIN'}});
  o.race_number=(await Promise.all([call('shop',qa,key('r')),call('shop',qb,key('r'))])).sort();ok(o.race_number.join()==='23505:direct_purchase_note_no_already_recorded,bought','two slips with one number of one seller at once: one purchase');
  const ctx=()=>as('shop',async tx=>{await tx`SELECT set_config('c10.aud_tenant','sentinel',true)`;const z=one(await tx`SELECT * FROM api.record_direct_purchase(${S('shop')},${A.T}::uuid,${tx.json(qc)},${kc})`);return [z.replayed,(await tx`SELECT current_setting('c10.aud_tenant',true) c`)[0].c].join();});
  const qc=await ready([D(I.oil,1,34)]),kc=key('ctx');o.context=[await ctx(),await ctx()];o.context_plan=await admin.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant','sentinel',true)`;const z=await R([D(I.oil,1,34)]);await tx`SELECT api._direct_purchase_plan(${A.T}::uuid,api._direct_purchase_request(${tx.json(z)}::jsonb),clock_timestamp())`;return (await tx`SELECT current_setting('c10.aud_tenant',true) c`)[0].c;});
  ok(o.context.join(' ')==='false,sentinel true,sentinel'&&o.context_plan==='sentinel','the caller\'s tenant context is given back: by the command, its replay and the plan');
  // the replay too: it answers before anything is written, so no later check would refuse an old snapshot
  o.snapshot=(await nw(()=>buy('shop',A,qc,kc,{begin:f=>w.begin('ISOLATION LEVEL REPEATABLE READ',f)}))).out;ok(o.snapshot.startsWith('C1E03:'),'an older snapshot is refused, also for a replay');
});

// ======================================================================== order numbers
await test('ED-11',async(o,ok)=>{
  const qs=[];for(let i=0;i<4;i++)qs.push(await ready([D(I.yeast,1,10+i)]));
  const r=await Promise.all([...qs.map(q=>value(()=>buy('shop',A,q))),value(()=>order([[I.yeast,1,50]])),value(()=>order([[I.yeast,1,51]]))]);o.results=r.map(x=>x.result_id||x.id?'OK':x);ok(o.results.every(x=>x==='OK'),'four purchases and two orders at once');
  const c=(await admin`SELECT order_code c FROM pur.purchase_order WHERE entity_id=${EA.E} ORDER BY 1`).map(x=>x.c);o.codes=c.length;ok(c.every((x,i)=>x==='PO-'+String(i+1).padStart(6,'0')),'one row of numbers without gaps');
});

// ======================================================================== taken back, corrected; history
await test('ED-12',async(o,ok)=>{
  const no={note_no:'WRONG'},q=await ready([D(I.ghee,10,100)],{no}),v=await buy('shop',A,q);const rv=(await admin`SELECT c.id FROM ops.command_receipt c JOIN pur.receipt_evidence e ON e.occurrence_id=c.occurrence_id WHERE e.id=${v.receipt_id}`)[0].id;
  await reverseAll({command_receipt_id:rv});ok(await ostate({id:v.result_id})==='ORDERED','the goods are taken back: the order stands without goods');
  const [s]=await admin`SELECT coalesce(sum(CASE WHEN l.account_id=${ACC.INV} THEN l.debit_base-l.credit_base END),0)::text i, coalesce(sum(CASE WHEN l.account_id=${ACC.GRNI} THEN l.credit_base-l.debit_base END),0)::text g FROM fin.journal_line l JOIN fin.journal j ON j.id=l.journal_id WHERE j.occurrence_id=(SELECT occurrence_id FROM pur.receipt_evidence WHERE id=${v.receipt_id}) OR j.original_journal_id IN (SELECT id FROM fin.journal WHERE occurrence_id=(SELECT occurrence_id FROM pur.receipt_evidence WHERE id=${v.receipt_id}))`;
  o.zero=s;ok(Number(s.i)===0&&Number(s.g)===0,'both accounts are back where they were');
  const right=await ready([D(I.ghee,9,100)],{no});o.corrected=(await nw(()=>buy('shop',A,right))).out;ok(o.corrected==='OK','the corrected purchase with the same number of the seller');
  const [l]=await admin`SELECT id FROM pur.purchase_line WHERE po_id=${v.result_id}`;const po={id:v.result_id};o.delivery=(await nw(async()=>receive('shop',A,await Q(po,[L(l.id,4)])))).out;ok(o.delivery==='23514:receipt_order_of_a_direct_purchase'&&await ostate(po)==='ORDERED','nothing more comes in on the first order: its approval was for that one purchase');
  for(const [k,f] of [['update',()=>admin`UPDATE pur.purchase_order SET direct_note_id=NULL WHERE id=${v.result_id}`],['definer',()=>admin.begin(async t=>{await t`SELECT set_config('c10.aud_tenant',${A.T},true)`;await t`SET LOCAL ROLE c10_definer`;await t`UPDATE pur.purchase_order SET direct_note_id=NULL WHERE id=${v.result_id}`;})],['delete',()=>admin`DELETE FROM pur.purchase_order WHERE id=${v.result_id}`]]){o['history_'+k]=await refusal(f);ok(o['history_'+k]!=='OK','history: '+k+' refused');}
  o.app=await refusal(()=>as('shop',tx=>tx`SELECT * FROM pur.purchase_order`));ok(o.app.startsWith('42501:'),'the application cannot read the table');
  const twice=await refusal(()=>admin.begin(async t=>{await t`SET LOCAL session_replication_role=replica`;await t`INSERT INTO pur.purchase_order (id,tenant_id,version,created_at,updated_at,supplier_id,entity_id,order_code,currency,approved_limit,state,direct_note_id) SELECT ${uuid()}::uuid,tenant_id,1,now(),now(),supplier_id,entity_id,'PO-X',currency,approved_limit,state,direct_note_id FROM pur.purchase_order WHERE id=${v.result_id}`;}));o.below=twice;ok(twice.startsWith('23505:'),'one document one order, also below the command');
});

// ======================================================================== tenants
await test('ED-13',async(o,ok)=>{
  const q={supplier_id:SUPB,evidence_id:await slip(SUPB,'30',{who:'other',X:B,s:SB}),bought_at:iso(-100),lines:[{line_key:'a',item_id:IB,uom_id:UB,qty:'3',unit_price:'10',location_id:LB}]};
  await B.grant('owner','RecordDirectPurchase');await B.grant('rev1','ReviewAction');await allow(q,{requester:'other',X:B,reviewers:['rev1']});const v=await buy('other',B,q);const [r]=await admin`SELECT order_code c, tenant_id=${B.T} t FROM pur.purchase_order WHERE id=${v.result_id}`;ok(r.t&&r.c==='PO-000001','the other tenant has its own numbers');
  const [dr]=await admin`SELECT x.policy_version_id p, x.default_route_id IS NOT NULL d FROM pol.effect_enforcement x WHERE x.tenant_id=${B.T}`;ok(dr.p===null&&dr.d,'without any setting one independent reviewer is enough');
  const a=await R([D(I.sugar,1,10)]);
  for(const [k,want,x] of [['foreign_document','23503:direct_purchase_note_unknown',{...a,evidence_id:q.evidence_id}],['foreign_item','23503:purchase_item_unknown',{...a,lines:[{...a.lines[0],item_id:IB}]}]])await refusedPlan(ok,o,k,want,x);
  o.foreign_seller=await refusal(async()=>dplan(await R([D(I.sugar,1,10)],{sup:SUPB})));ok(o.foreign_seller==='23503:purchase_supplier_unknown','a seller of another tenant is unknown');
});

// ======================================================================== goods kept by lot (215)
await test('ED-15',async(o,ok)=>{
  const now=Date.now(),day=k=>new Date(now+k*DAY).toISOString().slice(0,10),M=(lot_code,expiry_date,qty=1,over={})=>D(I.dated,qty,10,{...(lot_code&&{lot_code}),...(expiry_date&&{expiry_date}),...over});
  // asked before anybody approves, by the names of C-025; the number is the line's
  for(const [k,want,ls] of [['no_lot','23514:receipt_lot_required [1]',[D(I.bylot,1,10)]],['not_by_lot','23514:receipt_lot_not_tracked [2]',[D(I.salt,1,10),D(I.sugar,1,10,{lot_code:'S-1'})]],['no_date','23514:receipt_expiry_required [1]',[M('A-1')]],
    ['past','23514:receipt_lot_expired [1]',[M('A-1',day(-3))]],['two_dates','23514:receipt_lot_other_expiry [2]',[M('A-1',day(9)),M('A-1',day(8))]]])await refusedPlan(ok,o,k,want,await R(ls));
  await refusedPlan(ok,o,'no_zone','55000:HELD: BUSINESS_TIMEZONE_HELD',await R([M('X-1',day(9),1,{location_id:LX})],{no:{who:'head',s:SX}}));
  // the lot is part of what is approved
  const q=await ready([M('A-1',day(9),3),M('A-2',day(20),2),D(I.bylot,4,5,{lot_code:'B/7'}),D(I.salt,1,7)]),k=key('lots');
  for(const [n,l] of [['other_lot',{lot_code:'A-9'}],['other_date',{expiry_date:day(10)}]]){const x=await nw(()=>buy('shop',A,{...q,lines:q.lines.map((z,i)=>i?z:{...z,...l})}));o[n]=x.out;ok(x.out.startsWith(NEEDS)&&empty(x.changed),n+': that is another purchase, it needs its own approval');}
  let v;const x=await nw(async()=>{v=await buy('shop',A,q,k);});o.out=x.out;ok(x.out==='OK'&&x.changed['inv.stock_lot']===3&&x.changed['inv.movement']===4&&x.changed['fin.journal']===4,'bought: three lots, four movements with their journals');
  o.stock=(await admin`SELECT coalesce(g.lot_code,'-') lot, to_char(g.expiry_date,'YYYY-MM-DD') exp, trim_scale(m.qty)::text q, trim_scale(c.base_value)::text val, (rl.lot_code IS NOT DISTINCT FROM g.lot_code AND rl.expiry_date IS NOT DISTINCT FROM g.expiry_date) same FROM pur.receipt_evidence e JOIN pur.receipt_line rl ON rl.parent_id=e.id
      JOIN inv.movement m ON m.occurrence_id=e.occurrence_id AND m.movement_slot='pur.receipt_line:'||rl.line_no JOIN inv.stock_account a ON a.id=m.to_account_id JOIN fin.cost_layer c ON c.movement_id=m.id LEFT JOIN inv.stock_lot g ON g.id=a.lot_id
    WHERE e.id=${v.receipt_id} ORDER BY rl.line_no`).map(r=>[r.lot,r.exp??'-',r.q,r.val,r.same].join());
  ok(o.stock.join(' ')===`A-1,${day(9)},3,30,true A-2,${day(20)},2,20,true B/7,-,4,20,true -,-,1,7,true`,'each lot stands on its own with its date, quantity and value; goods without lots as before');
  const y=await nw(async()=>{o.replay=(await buy('shop',A,q,k)).replayed;});ok(o.replay===true&&!y.changed['inv.movement'],'a retry: the stored result');
  // a lot that is known keeps its date; more of it joins it
  await refusedPlan(ok,o,'known_lot','23514:receipt_lot_other_expiry [1]',await R([M('A-1',day(30))]));
  const more=await nw(async()=>buy('shop',A,await ready([M('A-1',day(9),2)])));o.more=more.out;ok(more.out==='OK'&&!more.changed['inv.stock_lot'],'more of a known lot: no second lot');
  // without lots nothing is new in what is approved, so an approval of before 215 still holds
  const p=await dplan(await R([D(I.salt,1,7)]));o.keys=Object.keys(p.lines[0]).sort().join();ok(!/lot|expiry/.test(o.keys),'a purchase without lots says nothing of lots');
});

notRun('ED-14','what r1 leaves out: the amount below which no second person is needed (ships empty, K-138), a general market seller per business as master data, the bill and the payment of the purchase (C-026, C-261, K-139), serials (E7)',
  ['the setting of K-138','the seed of C10-FLOW','the public wrappers of C10-PURCHASE','E7']);
await finish('b04_ed_postgres');
