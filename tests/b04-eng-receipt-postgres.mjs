// B04 engine, E4 #172 goods receipt: the delivery note (migration 136 PROVISIONAL, K-149 (3)) and C-025 RecordReceiptEvidence r1 (migration 137
// PROVISIONAL, K-144 / K-149 (3)-(6), ruled 2026-12-24), receipt key b04_eg_postgres. Center H-20.3, H-21.2 (a), H-21.5, K-130. Real PostgreSQL,
// SYNTHETIC data only, a throwaway database migrated through the whole chain (tests/postgres.py B04 loop, key eg).
//   EG-01  structure: signatures, ACL, private helpers, K-1 / K-5, the two receipt tables, the order's own update path.
//   EG-02  no live marker: the note's intent, the note and the receipt are HELD; malformed 23514 first; nothing written.
//   EG-03  the note: only at a SITE scope, only with its own key, exact format, one per intent; no other pair changed.
//   EG-04  the worked example: two receipts of one order; every row, account, business and site; the order goes on to RECEIVED.
//   EG-05  authority at the note's site: unbound, none, another shop, tenant root only, unknown note; a stopped tenant.
//   EG-06  every malformed member 23514; equal amounts are one request; members r1 does not carry are HELD by name.
//   EG-07  the note and its order: another order, used twice, the same number again, and again after the reversal.
//   EG-08  the day: future, before the order was entered, closed period, accounts and method of that day.
//   EG-09  each line: order line, place, unit, decimals, conversion, who buys and stocks the item; the line is named; nothing written.
//   EG-10  quantity and value are exact or refused, also with another unit than the order's.
//   EG-11  above the order: HELD by the smallest step, split lines count together, other people's approval of exactly this receipt.
//   EG-12  reversal: the movement goes back, the order's state follows, its quantity may be received again; busy order 55P03.
//   EG-13  replay, another payload, another actor; two at once on one order; two orders of the same goods at once.
//   EG-14  isolation, one writer, nothing changed afterwards; the state of an order is only the derived one.
//   EG-15  what the bill (#406 / #415) reads; stock and ledger agree at the end.
//   EG-16  a long receipt: 300 lines (1000, the most a request takes, was measured by hand; the header of 137 says what it costs).
//   EG-17  NOT_RUN: what r1 holds, with its re-entry.
// Fixture rows that no admitted writer can produce yet (legal entity, business, site, location, valuation method) are direct synthetic rows,
// disclosed here (the b04-eng-stock shape). C-311 is promoted in this throwaway database only.
// Usage: node tests/b04-eng-receipt-postgres.mjs local <unix-socket-dir> <database>
import {createHash} from 'node:crypto';
import postgres from 'postgres';
import {harness,uuid,refusal,fmt,one,DAY,UNBOUND,AUTH,ROUTE_MEMBERS,accountRoles} from './lib-b04.mjs';
import {decideFor} from './lib-settings-flow.mjs';

const [, , , socketDir, database]=process.argv;
const H=await harness('b04eg',['buyer','shop','shop2','head','clerk','setter','nob','other']);
const {admin,w,P,S,key,as,census,delta,nw,test,notRun,setup,finish}=H;
const empty=c=>Object.keys(c).length===0,sleep=ms=>new Promise(r=>setTimeout(r,ms)),sha=s=>createHash('sha256').update(s).digest('hex');
const withDetail=async f=>{try{await f();return 'OK';}catch(e){return fmt(e)+(e?.detail?' ['+e.detail+']':'');}};
const value=async f=>{try{return await f();}catch(e){return fmt(e);}};
const session=()=>postgres({host:socketDir,user:'postgres',database,max:1,onnotice:()=>{}});
const ROLL=new Error('rollback');
const INVALID='23514:record_receipt_evidence_request_invalid';
const WRITES=['pur.receipt_evidence','pur.receipt_line','inv.movement','inv.stock_account','fin.cost_layer','fin.journal','fin.journal_line','ops.command_receipt','ops.occurrence','aud.audit_record','pol.effect_enforcement'];
const effect=c=>WRITES.filter(t=>c[t]).map(t=>t+':'+c[t]).join(),NONE='';

const worlds=await setup({a:[...ROUTE_MEMBERS,'buyer','shop','shop2','head','clerk','setter','nob'],b:[...ROUTE_MEMBERS,'other']},
  {beforePin:async o=>({pp:await H.routePolicy(o.a,'AuthorizePurchase'),pr:await H.routePolicy(o.a,'RecordReceiptEvidence')})});   // tenant B never adopts a setting: its order stands on the default route (132)
const A=worlds.a,B=worlds.b,POL=worlds.extra.pp.policyVersionId,POLR=worlds.extra.pr.policyVersionId;
const receive=(who,X,q,ik=key('gr'),conn=w)=>as(who,tx=>tx`SELECT * FROM api.record_receipt_evidence(${S(who)},${X.T}::uuid,${tx.json(q)},${ik})`.then(one),conn);
const iso=(ms=0)=>new Date(Date.now()+ms).toISOString();

// ======================================================================== structure
await test('EG-01',async(o,ok)=>{
  const fn=async sig=>(await admin`SELECT p.prosecdef def, pg_get_userbyid(p.proowner) owner, p.proconfig::text cfg, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app,
      has_function_privilege('c10_app_reader',p.oid,'EXECUTE') reader, EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) pub,
      pg_get_function_result(p.oid) ret FROM pg_proc p WHERE p.oid=${sig}::regprocedure`)[0];
  const CFG='{"search_path=pg_catalog, pg_temp"}';
  for(const [k,sig,ret] of [['receipt','api.record_receipt_evidence(text,uuid,jsonb,text)','TABLE(result_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)'],
    ['intent','api.open_evidence_intent(text,uuid,jsonb,text)','TABLE(intent_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)'],['note','api.register_evidence_artifact(text,uuid,jsonb,text)','TABLE(artifact_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)']]){
    const c=o[k]=await fn(sig);ok(c.def&&c.owner==='c10_definer'&&c.cfg===CFG&&c.app&&!c.reader&&!c.pub&&c.ret===ret,k+': signature and result kept, definer-owned, pinned search_path, EXECUTE for the application writer only');}
  for(const sig of ['api._unit_to_base(uuid,uuid,uuid,uuid,timestamptz,timestamptz)','api._order_progress(uuid,uuid)','api._order_state(uuid,uuid)','api._goods_receipt_request(jsonb)','api._goods_receipt_plan(uuid,jsonb,timestamptz)','api._reversible_stock_sources()']){
    const c=await fn(sig);ok(c.owner==='c10_definer'&&c.cfg===CFG&&!c.app&&!c.reader&&!c.pub,sig+': private');}
  for(const f of ['ops.goods_receipt_note_schema()','ops.goods_receipt_note_violation(bytea)','pur.guard_purchase_order_state()','pur.order_state_after_reversal()']){const c=await fn(f);ok(!c.app&&!c.reader&&!c.pub,f+': not for the application');}
  o.k1=await admin`SELECT g.action_key a, g.subject_kind sk, g.handler h, g.state s, g.first_owner_default f, (SELECT h.from_state||'>'||h.to_state||':'||h.from_migration FROM iam.grantable_action_history h WHERE h.action_key=g.action_key) hist,
      (SELECT c.work_class||':'||c.handlers::text FROM sas.action_work_class c WHERE c.action_key=g.action_key) k5 FROM iam.grantable_action g WHERE g.action_key IN ('RecordReceiptEvidence','RegisterGoodsReceiptEvidence','RegisterEvidenceArtifact') ORDER BY 1`;
  const [r,e,n]=o.k1;ok(r.s==='SUPPORTED'&&r.sk==='MONETARY'&&!r.f&&r.hist==='HELD>SUPPORTED:073'&&r.k5==='MANDATORY:{record_receipt_evidence}','K-1 RecordReceiptEvidence promoted from 073, no default grant, K-5 MANDATORY');
  ok(e.a==='RegisterEvidenceArtifact'&&e.s==='HELD'&&n.s==='SUPPORTED'&&n.sk==='NONMONETARY'&&!n.f&&n.k5==='MANDATORY:{register_evidence_artifact}','the note has its own key; RegisterEvidenceArtifact itself stays HELD');
  for(const t of ['pur.receipt_evidence','pur.receipt_line','pur.purchase_order']){const [x]=await admin`SELECT c.relrowsecurity AND c.relforcerowsecurity rls, has_table_privilege('c10_definer',c.oid,'INSERT') ins, has_table_privilege('c10_definer',c.oid,'UPDATE,DELETE,TRUNCATE') upd,
      has_table_privilege('c10_app_writer',c.oid,'SELECT,INSERT,UPDATE,DELETE') OR has_table_privilege('c10_app_reader',c.oid,'SELECT') OR has_any_column_privilege('c10_app_writer',c.oid,'SELECT,INSERT,UPDATE') app,
      (SELECT count(*)::int FROM pg_constraint k WHERE k.conrelid=c.oid AND pg_get_constraintdef(k.oid)='CHECK (false)') holds,
      (SELECT array_agg(a.attname::text ORDER BY a.attname) FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped AND has_column_privilege('c10_definer',c.oid,a.attnum,'UPDATE')) cols,
      (SELECT array_agg(regexp_replace(t.tgname::text,'^preserve_.*','preserve')||':'||t.tgenabled::text ORDER BY t.tgname) FROM pg_trigger t WHERE t.tgrelid=c.oid AND NOT t.tgisinternal) trg,
      (SELECT array_agg(p.polname::text||':'||pg_get_userbyid(p.polroles[1])||':'||(coalesce(pg_get_expr(p.polqual,p.polrelid),pg_get_expr(p.polwithcheck,p.polrelid)) LIKE '%rls_tenant%live_synthetic_marker%')::text ORDER BY p.polname) FROM pg_policy p WHERE p.polrelid=c.oid) pol
    FROM pg_class c WHERE c.oid=${t}::regclass`;o[t]=x;const ord=t==='pur.purchase_order';
    ok(x.rls&&x.ins&&!x.upd&&!x.app&&x.holds===0&&['guard_b04_producer:O','preserve:O'].every(g=>x.trg.includes(g))&&x.pol.every(p=>p.endsWith(':c10_definer:true')),t+': forced row security, producer guard, append-only guard, tenant and live marker in every policy, nothing for the application');
    ok(ord?x.cols?.join()==='state,updated_at,version'&&x.trg.includes('guard_purchase_order_state:O')&&x.pol.some(p=>p.startsWith('c10_definer_update:')):x.cols===null&&x.pol.length===2,t+(ord?': only the state, version and time may be updated, behind their own guard':': no update path at all'));}
  o.one_note=(await admin`SELECT i.indisunique AND i.indisvalid AND i.indpred IS NULL u, pg_get_indexdef(i.indexrelid,1,true)||','||pg_get_indexdef(i.indexrelid,2,true) c, i.indnkeyatts::int n FROM pg_index i WHERE i.indexrelid='pur.receipt_evidence_one_note'::regclass`)[0];ok(o.one_note?.u===true&&o.one_note.n===2&&o.one_note.c==='tenant_id,evidence_ref','one receipt per note, also below the command');
  o.lots=(await admin`SELECT count(*)::int n FROM inv.stock_lot`)[0].n;ok(o.lots===0,'no lot in this suite: its items are kept in bulk; lots are tests/b04-eng-lots-postgres.mjs');
});

// ---------------------------------------------------------------- entities, businesses, sites, places
const entity=async X=>{const E=uuid(),L=uuid();
  await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
    VALUES (${E},${X.T},1,now(),now(),'Synthetic legal entity',NULL,'XTS','ACTIVE',${'le-'+E.slice(0,8)},'XX',now()-interval '600 days')`;
  await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${L},${X.T},'ENTITY',${E},now()-interval '600 days')`;return {E,L};};
const PROFILE=uuid();
await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${PROFILE},1,now(),now(),${'b04eg-'+PROFILE.slice(0,8)},
  ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
    parameters:{profile_key:'b04eg-'+PROFILE.slice(0,8),required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:uuid()}})},'READY')`;
await A.grant('owner','CreateSite');await B.grant('other','CreateSite');await A.grant('owner','CreateLocation');await B.grant('other','CreateLocation');
const FROM=new Date('2025-01-01T00:00:00Z');
const business=async(X,E)=>{const Bz=uuid(),SC=uuid();
  await admin.begin(async tx=>{
    await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key) VALUES (${Bz},${X.T},1,now(),now(),'Synthetic business',${PROFILE},'ACTIVE',${'setup-b04eg-'+Bz.slice(0,8)})`;
    await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to) VALUES (${uuid()},${X.T},1,now(),now(),${Bz},${E},${FROM},NULL)`;
    await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from,valid_to) VALUES (${SC},${X.T},'BUSINESS',${E},${Bz},${FROM},NULL)`;});
  return {id:Bz,scope:SC,E};};
const site=async(X,who,Bz)=>{const SI=uuid(),SC=uuid(),d=await decideFor(admin,X,P)(who,'CreateSite');
  await admin`INSERT INTO org.site (id,tenant_id,version,created_at,updated_at,business_id,site_code,name,site_kind,state,effective_from,actor_id,authority_decision_id,idempotency_key,payload_hash)
    VALUES (${SI},${X.T},1,now()-interval '10 minutes',now()-interval '10 minutes',${Bz.id},${'eg-'+SI.slice(0,8)},'Synthetic shop','SHOP','ACTIVE',now()-interval '10 minutes',${P[who]},${d},${'k-eg-'+SI.slice(0,8)},${'0'.repeat(64)})`;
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
await grantAt(A,'nob','OpenEvidenceIntent',EA.L);await grantAt(A,'nob','OpenEvidenceIntent',SA.scope);await grantAt(A,'nob','RegisterEvidenceArtifact',SA.scope).catch(()=>{});await A.grant('nob','RecordReceiptEvidence');await A.grant('head','RecordReceiptEvidence');
for(const k of ['buyer','rev1'])await A.grant(k,'AuthorizePurchase');await B.grant('other','AuthorizePurchase');await B.grant('owner','AuthorizePurchase');await B.grant('rev1','ReviewAction');

// ---------------------------------------------------------------- the note
let nn=0;
const doc=(po,over={})=>({schema:'c25.goods-receipt-note.synthetic.r1',label:'SYNTHETIC delivery note (NOT OPERATIONAL)',note_no:'DN-'+(++nn),po_id:po,...over});
const openIntent=(who,X,s,hash,over={})=>as(who,tx=>tx`SELECT * FROM api.open_evidence_intent(${S(who)},${X.T}::uuid,${tx.json({scope_id:s.scope,intent_kind:'GOODS_RECEIPT',intent_key:'gr-'+uuid().slice(0,12),target_key:'goods_receipt',version_key:'c25-r1',target_digest:hash,expires_at:iso(3_600_000),...over})}::jsonb,${key('intent')})`.then(one));
const register=(who,X,s,intent,text,over={})=>as(who,tx=>tx`SELECT * FROM api.register_evidence_artifact(${S(who)},${X.T}::uuid,${tx.json({scope_id:s.scope,kind:'GOODS_RECEIPT_NOTE',subject_kind:'GOODS_RECEIPT_INTENT',subject_id:intent,quarantined_object_ref:`${X.T}/${uuid()}`,
  expected_content_hash:sha(text),captured_at:iso(-1000),source_description:'SYNTHETIC delivery note (NOT OPERATIONAL)',content_base64:Buffer.from(text).toString('base64'),...over})}::jsonb,${key('art')})`.then(one));
const note=async(po,{who='shop',X=A,s=SA,...over}={})=>{const text=JSON.stringify(doc(po,over)),i=await openIntent(who,X,s,sha(text));return (await register(who,X,s,i.intent_id,text)).artifact_id;};

// ======================================================================== no live marker
await test('EG-02',async(o,ok)=>{
  o.armed=Boolean((await admin`SELECT foundation.live_synthetic_marker() m`)[0].m);ok(!o.armed,'the database is not armed yet');
  const q={po_id:uuid(),receipt_lines:[{po_line_id:uuid(),qty_received:'1',uom_id:uuid(),location_id:LA,condition:'ACCEPTED'}],actual_at:iso(-1000),evidence_ids:[uuid()]},t=JSON.stringify(doc(uuid()));
  const cases={shape:[()=>receive('shop',A,{...q,receipt_lines:[]}),INVALID],receipt:[()=>receive('shop',A,q),'55000:HELD: SYNTHETIC_CONTEXT_REQUIRED: RecordReceiptEvidence acts only inside a live synthetic isolation context'],
    ungranted:[()=>receive('nob',A,q),'55000:HELD: SYNTHETIC_CONTEXT_REQUIRED: RecordReceiptEvidence'],intent:[()=>openIntent('shop',A,SA,sha(t)),'55000:HELD: SYNTHETIC_CONTEXT_REQUIRED: OpenEvidenceIntent GOODS_RECEIPT / goods_receipt'],
    note:[()=>register('shop',A,SA,uuid(),t),'55000:HELD: SYNTHETIC_CONTEXT_REQUIRED: RegisterEvidenceArtifact GOODS_RECEIPT_NOTE / GOODS_RECEIPT_INTENT']};
  for(const [k,[f,want]] of Object.entries(cases)){const x=await nw(f);o[k]=x.out;ok(x.out.startsWith(want)&&empty(x.changed),k+': refused, nothing written');}
});
await H.normalMode();

// ---------------------------------------------------------------- units, items, profiles, periods, accounts and their roles, method, supplier
for(const a of ['RegisterItem','PublishConversion','RegisterParty'])await A.grant('setter',a);for(const a of ['RegisterItem','RegisterParty'])await B.grant('other',a);
const unit=(T,c,d,p)=>admin`SELECT api._publish_synthetic_unit(${T}::uuid, ${c}, ${d}, ${p}::integer) AS id`.then(r=>r[0].id);
const U={kg:await unit(A.T,'kg','MASS',3),g:await unit(A.T,'g','MASS',0),bag:await unit(A.T,'bag50','MASS',2),third:await unit(A.T,'third','MASS',0),back:await unit(A.T,'back','MASS',0),late:await unit(A.T,'late','MASS',0)},UB=await unit(B.T,'kg','MASS',3);
const regItem=async(who,T,name,uom)=>(await as(who,tx=>tx`SELECT * FROM api.register_item(${S(who)}, ${T}::uuid, ${tx.json({item_name:name,item_kind:'GOODS',base_uom_id:uom})}, ${key('i')})`))[0].item_id;
const I={};for(const k of ['flour','sugar','rice','ghee','salt','oil','yeast','mixer','sold','paused','aside','late'])I[k]=await regItem('setter',A.T,'Synthetic '+k,U.kg);const IB=await regItem('other',B.T,'Synthetic other tenant flour',UB);
const conv=(from,to,n,d,over={})=>as('setter',tx=>tx`SELECT * FROM api.publish_conversion(${S('setter')}, ${A.T}::uuid, ${tx.json({from_uom_id:from,to_uom_id:to,numerator:n,denominator:d,rounding:'HALF_EVEN',effective_from:iso(-1000),...over})}, ${key('c')})`);
await conv(U.bag,U.kg,'50','1',{item_id:I.flour});await conv(U.bag,U.kg,'40','1');await conv(U.g,U.kg,'1','1000');await conv(U.third,U.kg,'1','3');await conv(U.kg,U.back,'1','50');await conv(U.late,U.kg,'5','1',{effective_from:iso(30*DAY)});
const [{n:NUM115}]=await admin`SELECT handler_migration n FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile'`;
await admin`SELECT iam._promote_grantable_action('SetBusinessItemProfile','set_business_item_profile',${NUM115},'999') FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile' AND state='HELD'`;
for(const b of [BA,BA2,BX])await grantAt(A,'setter','SetBusinessItemProfile',b.scope);await grantAt(B,'other','SetBusinessItemProfile',BB.scope);
const setProfile=(who,T,q)=>as(who,tx=>tx`SELECT * FROM api.set_business_item_profile(${S(who)}, ${T}::uuid, ${tx.json(q)}, ${key('p')})`);
const profile=(b,item,over={},who='setter',T=A.T,uom=U.kg)=>setProfile(who,T,{business_id:b.id,item_id:item,expected_revision:0,effective_from:iso(300),roles:['RAW_MATERIAL'],can_buy:true,can_sell:false,can_stock:true,can_manufacture:false,can_rent:false,can_maintain:false,accounting_class:'INVENTORY',
  tracking_mode:'BULK',expiry_required:false,valuation_method:'MOVING_AVERAGE',negative_stock_allowed:false,stock_uom_id:uom,purchase_uom_id:uom,sales_uom_id:uom,...over});
for(const k of ['flour','sugar','rice','ghee','salt','oil','yeast','mixer','sold','paused','aside'])await profile(BA,I[k]);await profile(BX,I.flour);await profile(BB,IB,{},'other',B.T,UB);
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
  for(const r of X===A?['rev1','rev2']:['rev1'])await vote(r,X,id);const v=await as(who,tx=>tx`SELECT * FROM api.authorize_purchase(${S(who)},${X.T}::uuid,${tx.json(q)},${key('po')})`.then(one));
  const l=await admin`SELECT id FROM pur.purchase_line WHERE po_id=${v.result_id} ORDER BY line_no`;return {id:v.result_id,l:l.map(x=>x.id)};};
const L=(po_line_id,qty,over={})=>({po_line_id,qty_received:String(qty),uom_id:U.kg,location_id:LA,condition:'ACCEPTED',...over});
const Q=async(po,lines,{no={},...over}={})=>({po_id:po.id,receipt_lines:lines,actual_at:iso(-200),evidence_ids:over.evidence_ids??[await note(po.id,no)],...over});
const ostate=async po=>(await admin`SELECT state FROM pur.purchase_order WHERE id=${po.id}`)[0].state;
const proj=async v=>(await admin`SELECT result_projection p FROM ops.command_receipt WHERE id=${v.command_receipt_id}`)[0].p;
const planOf=(q,X=A)=>admin`SELECT api._goods_receipt_plan(${X.T}::uuid,api._goods_receipt_request(${admin.json(q)}::jsonb),clock_timestamp()) AS p`.then(r=>r[0].p);
const allow=async(q,{requester='head',reviewers=['rev1','rev2'],amount,digest}={})=>{const p=await planOf(q);
  const id=one(await as(requester,tx=>tx`SELECT * FROM api.request_effect_approval(${S(requester)},${A.T}::uuid,${A.R}::uuid,'RecordReceiptEvidence',${amount??p.total},'XTS',${digest??p.effect_digest},${new Date(Date.now()+DAY)},NULL)`)).request_id;for(const r of reviewers)await vote(r,A,id);return id;};

// ======================================================================== the note
await test('EG-03',async(o,ok)=>{
  const po=uuid(),text=JSON.stringify(doc(po)),h=sha(text);
  for(const [k,f,want] of [['entity_scope',()=>openIntent('nob',A,{scope:EA.L},h),'23514:evidence_intent_goods_receipt_scope_not_site'],['target',()=>openIntent('shop',A,SA,h,{target_key:'opening_batch'}),'23514:evidence_intent_goods_receipt_target_invalid'],
    ['other_shop',()=>openIntent('shop',A,SA2,h),AUTH],['opening_kind',()=>openIntent('shop',A,SA,h,{intent_kind:'OPENING_IMPORT'}),'23514:evidence_intent_opening_target_invalid'],['unknown_kind',()=>openIntent('shop',A,SA,h,{intent_kind:'GOODS_NOTE'}),'23514:evidence_intent_kind_unknown']]){
    const x=await nw(f);o[k]=x.out;ok(x.out===want&&empty(x.changed),k+': '+want);}
  const i=await openIntent('shop',A,SA,h);
  o.wrong_key=(await nw(()=>register('nob',A,SA,i.intent_id,text))).out;ok(o.wrong_key===AUTH,'the note needs its own key at that site');
  o.pair=(await nw(()=>register('shop',A,SA,i.intent_id,text,{subject_kind:'OPENING_IMPORT_INTENT'}))).out;ok(o.pair.startsWith('55000:HELD: EVIDENCE_PAIR_NOT_ADMITTED'),'the note with another subject kind stays held');
  const good=doc(po,{note_no:'DN-x'}),bad={size:'',not_json:'{',not_object:'[]',duplicate:JSON.stringify(good).replace('{','{"label":"twice",'),extra:JSON.stringify({...good,qty:'5'}),missing:JSON.stringify({...good,note_no:undefined}),schema:JSON.stringify({...good,schema:'c25.r2'}),
    label:JSON.stringify({...good,label:''}),note_no:JSON.stringify({...good,note_no:'a b'}),note_number:JSON.stringify({...good,note_no:7}),po_id:JSON.stringify({...good,po_id:'x'})};
  o.bad={};for(const [k,t] of Object.entries(bad)){const x=await nw(()=>withDetail(()=>register('shop',A,SA,i.intent_id,t)));o.bad[k]=x.out;
    ok((k==='size'?x.out==='23514:evidence_artifact_size_invalid':x.out===`23514:goods_receipt_note_invalid [${{duplicate:'duplicate_member',extra:'members',missing:'members',note_number:'note_no'}[k]??k}]`)&&empty(x.changed),'note '+k+': refused');}
  o.big=await withDetail(()=>register('shop',A,SA,i.intent_id,JSON.stringify(good)+' '.repeat(65536)));ok(o.big==='23514:evidence_artifact_size_invalid','above 64 KiB: refused');
  const v=await register('shop',A,SA,i.intent_id,text);const [r]=await admin`SELECT a.state, a.content_hash=${h} hash, p.kind, p.subject_kind sk, p.intent_kind ik, p.scope_id=${SA.scope} scope, t.goods_receipt_intent_id=${i.intent_id} typed, t.subject_kind tsk, t.subject_ref=${i.intent_id} ref,
      (SELECT count(*)::int FROM ops.command_receipt c WHERE c.id=${v.command_receipt_id} AND c.action_key='RegisterEvidenceArtifact') rc FROM ops.evidence_artifact a JOIN ops.artifact_provenance p ON p.artifact_id=a.id JOIN ops.artifact_typed_subject t ON t.provenance_id=p.id WHERE a.id=${v.artifact_id}`;
  o.row=r;ok(r.state==='QUARANTINED'&&r.hash&&r.kind==='GOODS_RECEIPT_NOTE'&&r.sk==='GOODS_RECEIPT_INTENT'&&r.ik==='GOODS_RECEIPT'&&r.scope&&r.typed&&r.tsk==='GOODS_RECEIPT_INTENT'&&r.ref&&r.rc===1,'the note: quarantined bytes, its pair, its site, its intent');
  o.again=(await nw(()=>register('shop',A,SA,i.intent_id,text))).out;ok(o.again==='23505:evidence_intent_already_consumed','one note per intent');
  const j=await openIntent('shop',A,SA,h);o.digest=(await nw(()=>register('shop',A,SA,j.intent_id,JSON.stringify(good)))).out;ok(o.digest==='23514:evidence_intent_digest_mismatch','other bytes than the intent named: refused');
});

// ======================================================================== the worked example
let W;
await test('EG-04',async(o,ok)=>{
  const po=await order([[I.flour,'2','2500',U.bag],[I.sugar,'10','90.5']]);ok(await ostate(po)==='ORDERED','the order starts ORDERED');
  const q=await Q(po,[L(po.l[0],1,{uom_id:U.bag}),L(po.l[1],'4.5',{location_id:LAb}),L(po.l[1],1,{condition:'DAMAGED'}),L(po.l[1],'0.5',{condition:'REJECTED'}),L(po.l[1],'0.25',{condition:'HOLD'})]),k=key('first');let v;
  const x=await nw(async()=>{v=await receive('shop',A,q,k);});o.out=x.out;o.changed=x.changed;W={po,q,k,v};
  ok(x.out==='OK'&&v.replayed===false&&Number(v.audit_seq)>0,'recorded');
  const c=x.changed;ok(c['pur.receipt_evidence']===1&&c['pur.receipt_line']===5&&c['inv.movement']===2&&c['inv.stock_account']===2&&c['fin.cost_layer']===2&&c['fin.journal']===2&&c['fin.journal_line']===4&&c['ops.command_receipt']===1&&c['ops.occurrence']===1&&c['aud.audit_record']===1&&!c['pol.effect_enforcement'],
    'exactly: 1 receipt of 5 lines, 2 movements with cost layer and journal, 1 command receipt, occurrence and audit row, no approval spent');
  ok(Object.keys(c).every(t=>[...WRITES,'iam.scope_decision','iam.authority_decision'].includes(t)),'and nothing else ('+Object.keys(c).join(',')+')');
  const [r]=await admin`SELECT e.po_id=${po.id} po, e.state, e.evidence_ref=${q.evidence_ids[0]} ev, e.actual_at=${q.actual_at}::timestamptz ats, o.origin_namespace ns, o.origin_id=e.id::text oid, o.actor_id=${P.shop} actor, o.occurred_at=e.actual_at occ, c.scope_id=${SA.scope} scope, c.occurrence_id=e.occurrence_id rc,
      a.scope_id=${SA.scope} ascope, a.seq::text seq FROM pur.receipt_evidence e JOIN ops.occurrence o ON o.id=e.occurrence_id JOIN ops.command_receipt c ON c.id=${v.command_receipt_id} JOIN aud.audit_record a ON a.subject_id=e.id WHERE e.id=${v.result_id}`;o.receipt=r;
  ok(r.po&&r.state==='RECORDED'&&r.ev&&r.ats&&r.ns==='pur.receipt_evidence'&&r.oid&&r.actor&&r.occ&&r.scope&&r.rc&&r.ascope&&r.seq===String(v.audit_seq),'the receipt: order, note, day, person, and everything at the shop\'s scope');
  o.lines=await admin`SELECT line_no::int n, condition c, qty_received::text q, base_qty::text b, uom_id=${U.bag} bag, location_id=${LAb} b2, lot_code, inspection_ref FROM pur.receipt_line WHERE parent_id=${v.result_id} ORDER BY line_no`;
  ok(o.lines.map(l=>[l.n,l.c,Number(l.q),Number(l.b),l.bag,l.b2].join(':')).join()==='1:ACCEPTED:1:50:true:false,2:ACCEPTED:4.5:4.5:false:true,3:DAMAGED:1:1:false:false,4:REJECTED:0.5:0.5:false:false,5:HOLD:0.25:0.25:false:false'&&o.lines.every(l=>l.lot_code===null&&l.inspection_ref===null),'the lines as they were received, with the exact base quantity');
  o.moves=await admin`SELECT m.movement_slot s, m.qty::text q, m.uom_id=${U.kg} kg, m.from_account_id f, m.occurred_at=${q.actual_at}::timestamptz ats, a.location_id=${LA} la, a.location_id=${LAb} lb, a.title_entity_id=${EA.E} ent, c.base_value::text v, c.method_version_ref=${MREF} m,
      j.policy_version_id p, (SELECT string_agg(CASE WHEN l.debit_base>0 THEN 'D' ELSE 'C' END||':'||(CASE l.account_id WHEN ${ACC.INV} THEN 'INV' WHEN ${ACC.GRNI} THEN 'GRNI' ELSE '?' END)||':'||trim_scale(l.debit_base+l.credit_base)::text||':'||(l.business_id=${BA.id} AND l.site_id=${SA.id})::text,',' ORDER BY l.debit_base DESC) FROM fin.journal_line l WHERE l.journal_id=j.id) jl
    FROM inv.movement m JOIN inv.stock_account a ON a.id=m.to_account_id JOIN fin.cost_layer c ON c.movement_id=m.id JOIN pur.receipt_evidence e ON e.occurrence_id=m.occurrence_id JOIN fin.journal j ON j.occurrence_id=m.occurrence_id AND j.effect_slot='inv.movement:'||m.movement_slot WHERE e.id=${v.result_id} ORDER BY m.movement_slot`;
  const [m1,m2]=o.moves;ok(o.moves.length===2&&m1.s==='pur.receipt_line:1'&&Number(m1.q)===50&&Number(m1.v)===2500&&m1.la&&m1.jl==='D:INV:2500:true,C:GRNI:2500:true','one bag: 50 kg into the shop\'s store, Dr inventory 2500 / Cr goods received not invoiced 2500, on the business and the shop');
  ok(m2.s==='pur.receipt_line:2'&&Number(m2.q)===4.5&&Number(m2.v)===407.25&&m2.lb&&m2.jl==='D:INV:407.25:true,C:GRNI:407.25:true','4.5 kg at 90.5: 407.25, into the other store');
  ok(o.moves.every(m=>m.kg&&m.f===null&&m.ats&&m.ent&&m.m&&m.p===POL),'base unit, the day of the receipt, the entity, the method in force, and the policy version that allowed the purchase');
  const p=await proj(v);o.proj={total:p.total,state:p.order_state,n:p.movement_ids.length,above:p.above_order.length,req:p.approval_request_id};ok(p.receipt_id===v.result_id&&p.total==='2907.25'&&p.order_state==='PART_RECEIVED'&&p.movement_ids.length===2&&p.journal_ids.length===2&&p.above_order.length===0&&p.approval_request_id===null,'the stored result');
  ok(await ostate(po)==='PART_RECEIVED','the order is PART_RECEIVED');
  await receive('clerk',A,await Q(po,[L(po.l[0],50),L(po.l[1],5)]));ok(await ostate(po)==='PART_RECEIVED','half a kilo is still open: PART_RECEIVED');
  const b=await census();await receive('shop2',A,await Q(po,[L(po.l[1],'0.5',{location_id:LA2})],{no:{who:'shop2',s:SA2}}));o.last=delta(b,await census())['inv.movement'];ok(await ostate(po)==='RECEIVED'&&o.last===1,'the rest at another shop of the business: RECEIVED');
  const [z]=await admin`SELECT version::int v, updated_at>created_at u FROM pur.purchase_order WHERE id=${po.id}`;o.version=z.v;ok(z.v===3&&z.u,'two changes of state, two versions');
  const none=await order([[I.sugar,1,1]]);await receive('shop',A,await Q(none,[L(none.l[0],1,{condition:'REJECTED'})]));ok(await ostate(none)==='ORDERED','a delivery sent back whole leaves the order ORDERED');
});

// ======================================================================== authority
await test('EG-05',async(o,ok)=>{
  const po=await order([[I.sugar,5,10]]),q=await Q(po,[L(po.l[0],1)]);
  const u=await nw(()=>w.begin(tx=>tx`SELECT * FROM api.record_receipt_evidence(${S('shop')},${A.T}::uuid,${tx.json(q)},${key('u')})`));o.unbound=u.out;ok(u.out===UNBOUND&&empty(u.changed),'an unbound subject: 42501');
  o.unbound_shape=await refusal(()=>w.begin(tx=>tx`SELECT * FROM api.record_receipt_evidence(${S('shop')},${A.T}::uuid,'[]'::jsonb,${key('u')})`));ok(o.unbound_shape===UNBOUND,'also before the shape');
  for(const [k,f] of [['no_grant',()=>receive('buyer',A,q)],['root_only',()=>receive('nob',A,q)],['other_shop',()=>receive('shop2',A,q)],['unknown_note',()=>receive('shop',A,{...q,evidence_ids:[uuid()]})],['unknown_note_no_grant',()=>receive('buyer',A,{...q,evidence_ids:[uuid()]})],
    ['other_kind_of_artifact',async()=>{const [a]=await admin`SELECT artifact_id id FROM ops.artifact_provenance WHERE tenant_id=${A.T} AND kind<>'GOODS_RECEIPT_NOTE' LIMIT 1`;return receive('shop',A,{...q,evidence_ids:[a?.id??uuid()]});}],['tenant_b',()=>receive('other',B,q)],['b_in_a',()=>receive('other',A,q)]]){
    const x=await nw(f);o[k]=x.out;ok(x.out===AUTH&&empty(x.changed),k+': one and the same 42501, nothing written');}
  let halted;await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE sas.tenant SET state='SUSPENDED' WHERE id=${A.T}`;await tx`SET LOCAL session_replication_role=origin`;
    const conn=tx;halted=await refusal(async()=>{await as('shop',z=>z`SELECT * FROM api.record_receipt_evidence(${S('shop')},${A.T}::uuid,${z.json(q)},${key('t')})`,{begin:f=>conn.savepoint(f)});});throw ROLL;}).catch(e=>{if(e!==ROLL)throw e;});
  o.halted=halted;ok(halted==='55000:HELD: tenant not ACTIVE','a stopped tenant: HELD');
  {let r;await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`DELETE FROM sas.action_work_class WHERE action_key='RecordReceiptEvidence'`;await tx`SET LOCAL session_replication_role=origin`;
    r=await refusal(async()=>{await as('shop',z=>z`SELECT * FROM api.record_receipt_evidence(${S('shop')},${A.T}::uuid,${z.json(q)},${key('wc')})`,{begin:f=>tx.savepoint(f)});});throw ROLL;}).catch(e=>{if(e!==ROLL)throw e;});o.no_class_record_receipt_evidence=r;ok(r.startsWith('55000:HELD: resource admission'),'RecordReceiptEvidence asks the resource gate');}
  o.after=(await nw(()=>receive('shop',A,q))).out;ok(o.after==='OK','the same request by the shop\'s own receiver');
});

// ======================================================================== shape
await test('EG-06',async(o,ok)=>{
  const po=await order([[I.sugar,50,10]]),g=await Q(po,[L(po.l[0],1)]),l=g.receipt_lines[0],ln=x=>({...g,receipt_lines:[{...l,...x}]});
  const bad={array:[],extra:{...g,site_id:SA.id},no_po:{...g,po_id:undefined},po:{...g,po_id:'x'},date:{...g,actual_at:'2026-12-24'},date_zone:{...g,actual_at:'2026-12-24T10:00:00'},date_wrong:{...g,actual_at:'2026-13-24T10:00:00Z'},date_type:{...g,actual_at:5},no_note:{...g,evidence_ids:[]},note_text:{...g,evidence_ids:g.evidence_ids[0]},note_bad:{...g,evidence_ids:['x']},
    no_lines:{...g,receipt_lines:[]},many:{...g,receipt_lines:Array(1001).fill(l)},line_text:{...g,receipt_lines:['x']},line_extra:ln({price:'5'}),line_po:ln({po_line_id:null}),line_unit:ln({uom_id:undefined}),line_place:ln({location_id:'x'}),qty_number:ln({qty_received:1}),qty_zero:ln({qty_received:'0.00'}),qty_minus:ln({qty_received:'-1'}),qty_exp:ln({qty_received:'1e2'}),qty_lead:ln({qty_received:'01'}),qty_fine:ln({qty_received:'0.1234567890123'}),
    cond_word:ln({condition:'GOOD'}),cond_case:ln({condition:'accepted'}),cond_null:ln({condition:null}),key_bad:g};
  o.bad={};for(const [k,q] of Object.entries(bad)){const x=await nw(()=>receive('shop',A,q,k==='key_bad'?'bad key':undefined));if(x.out!==INVALID||!empty(x.changed))o.bad[k]=x.out;}ok(empty(o.bad),'every malformed request: 23514, nothing written');
  o.key_null=(await nw(()=>receive('shop',A,g,null))).out;ok(o.key_null===INVALID,'no key: 23514');
  for(const [k,q,name] of [['inspection',ln({inspection_ref:uuid()}),'inspection_ref'],['serial',ln({serial_codes:['1']}),'serial_codes'],['two_notes',{...g,evidence_ids:[...g.evidence_ids,uuid()]},'a second evidence_id']]){
    const x=await nw(()=>receive('shop',A,q));o[k]=x.out;ok(x.out.startsWith('55000:HELD: RECEIPT_MEMBER_HELD: RecordReceiptEvidence r1 does not carry '+name+';')&&effect(x.changed)===NONE,k+': HELD by name, not dropped');}
  {const x=await nw(()=>receive('shop',A,ln({lot_code:'L1'})));o.lot=x.out;ok(x.out==='23514:receipt_lot_not_tracked'&&effect(x.changed)===NONE,'a lot of goods kept in bulk: refused, not dropped');}
  const k=key('same'),v=await receive('shop',A,ln({qty_received:'1.50',lot_code:null,expiry_date:null}),k),again=await receive('shop',A,{...ln({qty_received:'1.5'}),actual_at:new Date(g.actual_at).toISOString().replace('Z','+00:00')},k);ok(again.replayed&&again.result_id===v.result_id,'1.50 and 1.5, null and absent, Z and +00:00 are one request');
});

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

// ======================================================================== the note and its order
await test('EG-07',async(o,ok)=>{
  const po=await order([[I.sugar,10,10]]),po2=await order([[I.sugar,10,11]]);
  const q=await Q(po,[L(po.l[0],1)]);o.other_order=(await nw(()=>receive('shop',A,{...q,po_id:po2.id,receipt_lines:[L(po2.l[0],1)]}))).out;ok(o.other_order==='23514:receipt_note_names_another_order','a note of another order');
  const ghost=uuid();o.no_order=(await nw(async()=>receive('shop',A,{...q,po_id:ghost,evidence_ids:[await note(ghost)]}))).out;ok(o.no_order==='23503:receipt_po_unknown','a note that names no order of the tenant');
  const same={no:{note_no:'DN-SAME'}},v=await receive('shop',A,await Q(po,[L(po.l[0],1)],same));
  const [u]=await admin`SELECT evidence_ref e FROM pur.receipt_evidence WHERE id=${v.result_id}`;o.used=(await nw(async()=>receive('shop',A,{...q,evidence_ids:[u.e]}))).out;ok(o.used==='23505:receipt_note_already_used','one note, one receipt');
  const again=await Q(po,[L(po.l[0],2)],same);let x=await nw(()=>receive('shop',A,again));o.same_no=x.out;ok(x.out==='23505:receipt_note_no_already_recorded'&&effect(x.changed)===NONE,'the same note registered a second time: refused, the goods are not counted twice');
  o.same_no_other_order=(await nw(async()=>receive('shop',A,await Q(po2,[L(po2.l[0],1)],same)))).out;ok(o.same_no_other_order==='OK','the same number on another order is another note');
  await reverseAll(v);x=await nw(()=>receive('shop',A,again));o.after_reversal=x.out;ok(x.out==='OK','after the reversal the corrected receipt of that note is recorded');
  const r=await Q(po,[L(po.l[0],1,{condition:'DAMAGED'})],{no:{note_no:'DN-DAM'}});await receive('shop',A,r);o.damaged=(await nw(async()=>receive('shop',A,await Q(po,[L(po.l[0],1)],{no:{note_no:'DN-DAM'}})))).out;ok(o.damaged==='OK','a note under which nothing was accepted does not block its own correction');
});

// ======================================================================== the day
await test('EG-08',async(o,ok)=>{
  const beforeOrder=iso(-100);await sleep(200);const po=await order([[I.rice,20,10]]),one1=(over)=>Q(po,[L(po.l[0],1)],over);
  let x=await nw(async()=>receive('shop',A,await one1({actual_at:iso(60_000)})));o.future=x.out;ok(x.out==='23514:receipt_date_in_future','never in the future');
  x=await nw(async()=>receive('shop',A,await one1({actual_at:beforeOrder})));o.before_order=x.out;ok(x.out==='OK','the goods came before the order was entered: allowed');
  x=await nw(async()=>withDetail(async()=>receive('shop',A,await one1({actual_at:iso(-300_000)}))));o.before_roles=x.out;ok(x.out.startsWith('55000:HELD: ACCOUNT_ROLE_UNASSIGNED: INVENTORY')&&effect(x.changed)===effect({'ops.command_receipt':2,'ops.occurrence':2,'aud.audit_record':2}),'a day on which the account had no role yet: HELD, never a guess');
  x=await nw(async()=>receive('shop',A,await one1({actual_at:iso(-DAY)})));o.before_site=x.out;ok(x.out==='23514:receipt_site_not_active','a day on which the shop did not exist');
  const q=await one1();let more,noMethod;
  await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
      VALUES (${uuid()},${A.T},'method_version_ref','ApproveOpening/2',${A.R},'c10.stock-valuation-method.r1',${uuid()},${'d'.repeat(64)},${uuid()},'2025-01-01T00:00:00Z',NULL)`;more=await refusal(()=>tx.savepoint(z=>z`SELECT api._goods_receipt_plan(${A.T}::uuid,api._goods_receipt_request(${z.json(q)}::jsonb),clock_timestamp())`));throw ROLL;}).catch(e=>{if(e!==ROLL)throw e;});
  await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE pol.registered_definition SET effective_to=now()-interval '1 hour' WHERE id=${MREF}`;noMethod=await refusal(()=>tx.savepoint(z=>z`SELECT api._goods_receipt_plan(${A.T}::uuid,api._goods_receipt_request(${z.json(q)}::jsonb),clock_timestamp())`));throw ROLL;}).catch(e=>{if(e!==ROLL)throw e;});
  o.methods=[more,noMethod].map(s=>s.slice(0,45));ok(more.startsWith('55000:HELD: RECEIPT_METHOD_AMBIGUOUS')&&noMethod.startsWith('55000:HELD: RECEIPT_METHOD_HELD'),'two methods or none in force: HELD, never a choice');
  const tamper=async f=>{let r;await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await f(tx);await tx`SET LOCAL session_replication_role=origin`;r=await refusal(()=>tx.savepoint(z=>z`SELECT api._goods_receipt_plan(${A.T}::uuid,api._goods_receipt_request(${z.json(q)}::jsonb),clock_timestamp())`));throw ROLL;}).catch(e=>{if(e!==ROLL)throw e;});return r;};
  o.untouched=await tamper(async()=>{});ok(o.untouched==='OK','the plan as it is');
  o.paused_since=await tamper(tx=>tx`INSERT INTO org.site_lifecycle (id,tenant_id,site_id,seq,kind,effective_at,reason,disposition_plan_id,actor_id,authority_decision_id,observed_at,idempotency_key,payload_hash)
      VALUES (${uuid()},${A.T},${SA.id},1,'PAUSE',clock_timestamp(),'synthetic',${uuid()},${P.owner},${uuid()},clock_timestamp(),${'p-'+uuid().slice(0,8)},${'0'.repeat(64)})`);ok(o.paused_since==='23514:receipt_site_not_active','the shop was open that day and is paused now');
  o.business_left=await tamper(tx=>tx`UPDATE org.business_entity SET valid_to=now()-interval '1 hour' WHERE tenant_id=${A.T} AND business_id=${BA.id}`);ok(o.business_left==='23514:receipt_site_not_of_order_entity','the business had left the legal entity by that day');
  let nobase;await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE ops.command_receipt c SET result_projection=c.result_projection-'enforcement_id' FROM ops.occurrence oc WHERE oc.id=c.occurrence_id AND oc.origin_namespace='pur.purchase_order' AND oc.origin_id=${po.id} AND c.action_key='AuthorizePurchase'`;await tx`SET LOCAL session_replication_role=origin`;
    nobase=await refusal(()=>as('shop',z=>z`SELECT * FROM api.record_receipt_evidence(${S('shop')},${A.T}::uuid,${z.json(q)},${key('nb')})`,{begin:f=>tx.savepoint(f)}));throw ROLL;}).catch(e=>{if(e!==ROLL)throw e;});
  o.no_basis=nobase;ok(nobase.startsWith('55000:HELD: RECEIPT_ORDER_BASIS_HELD'),'an order that names no approval: HELD');
  const px=await order([[I.flour,5,10]],{E:EA2});o.x_role=await withDetail(async()=>receive('head',A,await Q(px,[L(px.l[0],1,{location_id:LX})],{no:{who:'head',s:SX}})));ok(o.x_role.startsWith('55000:HELD: ACCOUNT_ROLE_UNASSIGNED: GOODS_RECEIVED_NOT_INVOICED'),'an entity without the second account: HELD');
  o.other_entity=(await nw(async()=>receive('head',A,await Q(po,[L(po.l[0],1,{location_id:LX})],{no:{who:'head',s:SX}})))).out;ok(o.other_entity==='23514:receipt_site_not_of_order_entity','a shop of another legal entity cannot receive the order');
  const v=await receive('head',A,await Q(await (async()=>{o.p2=await order([[I.flour,5,10]]);return o.p2;})(),[L(o.p2.l[0],2,{location_id:LB2})],{no:{who:'head',s:SB2}}));delete o.p2;
  o.own_account=(await admin`SELECT string_agg(l.account_id::text||':'||(l.business_id=${BA2.id} AND l.site_id=${SB2.id})::text,',' ORDER BY l.debit_base DESC) a FROM fin.journal_line l JOIN fin.journal j ON j.id=l.journal_id JOIN pur.receipt_evidence e ON e.occurrence_id=j.occurrence_id WHERE e.id=${v.result_id}`)[0].a;
  ok(o.own_account===`${ACC.INV2}:true,${ACC.GRNI}:true`,'a second business of the entity: its own inventory account, the entity\'s account for the rest, on its own business and shop');o.own_account='checked';
});

// ======================================================================== each line
await test('EG-09',async(o,ok)=>{
  const po=await order([[I.sugar,100,10],[I.paused,10,10],[I.flour,100,10]]),p2=await order([[I.sugar,10,10]]),pm=await order([[I.mixer,5,10],[I.sold,5,10],[I.paused,5,10],[I.rice,5,10]]);
  const bad=async(k,ls,want,over={})=>{const q=await Q(over.po??po,ls,{no:over.no}),x=await nw(()=>withDetail(()=>receive(over.who??'shop',A,q)));o[k]=x.out;ok(x.out.startsWith(want[0])&&x.out.endsWith(want[1])&&effect(x.changed)===NONE,k+': '+want.join(' ... '));};
  const g=L(po.l[0],1),b2={who:'head',po:pm,no:{who:'head',s:SB2}},at2=(i)=>L(pm.l[i],1,{location_id:LB2});
  await bad('line_unknown',[g,L(uuid(),1)],['23503:receipt_po_line_unknown','[2]']);await bad('line_of_other_order',[L(p2.l[0],1)],['23503:receipt_po_line_unknown','[1]']);
  await bad('place_unknown',[g,g,L(po.l[0],1,{location_id:uuid()})],['23503:receipt_location_unknown','[3]']);await bad('place_of_other_shop',[L(po.l[0],1,{location_id:LA2})],['23503:receipt_location_unknown','[1]']);
  await bad('unit_unknown',[L(po.l[0],1,{uom_id:UB})],['23503:receipt_unit_unknown','[1]']);await bad('decimals',[L(po.l[0],'1.0001')],['23514:receipt_qty_precision','[1]']);
  await bad('no_conversion_back',[L(po.l[0],1,{uom_id:U.back})],['23514:receipt_unit_without_conversion','[1]']);await bad('conversion_later',[L(po.l[0],1,{uom_id:U.late})],['23514:receipt_unit_without_conversion','[1]']);
  await bad('inexact',[L(po.l[0],1,{uom_id:U.third})],['23514:receipt_conversion_inexact','[1]']);await bad('inexact_damaged',[L(po.l[0],1,{uom_id:U.third,condition:'DAMAGED'})],['23514:receipt_conversion_inexact','[1]']);
  await bad('equipment',[at2(0)],['55000:HELD: RECEIPT_NOT_STOCK_HELD','[1]'],b2);await bad('not_bought',[at2(1)],['23514:receipt_item_not_bought_here','[1]'],b2);await bad('suspended',[at2(2)],['23514:receipt_item_not_bought_here','[1]'],b2);await bad('no_profile',[at2(3)],['23514:receipt_item_not_bought_here','[1]'],b2);
  o.refused_goods=(await nw(async()=>receive('head',A,await Q(pm,[at2(3)].map(l=>({...l,condition:'REJECTED'})),{no:b2.no})))).out;ok(o.refused_goods==='OK','goods sent back need no profile: they are only recorded');
  o.paused_later=(await nw(async()=>receive('shop',A,await Q(po,[L(po.l[1],1)])))).out;ok(o.paused_later==='OK','an item paused from a later day is still received today');
  const pa=await order([[I.aside,5,10]]),then=iso(-20);await setProfile('setter',A.T,{business_id:BA.id,item_id:I.aside,expected_revision:1,effective_from:iso(200),state:'SUSPENDED'});await sleep(400);
  {const x=await nw(async()=>withDetail(async()=>receive('shop',A,await Q(pa,[L(pa.l[0],1)],{actual_at:then}))));o.set_aside_since=x.out;ok(x.out==='55000:ITEM_PROFILE_SUSPENDED'&&!x.changed['inv.movement'],'an item set aside since the day of the receipt: refused');}
});

// ======================================================================== exact quantity and value
await test('EG-10',async(o,ok)=>{
  const got=async v=>(await admin`SELECT trim_scale(m.qty)::text||'='||trim_scale(c.base_value)::text x FROM inv.movement m JOIN fin.cost_layer c ON c.movement_id=m.id JOIN pur.receipt_evidence e ON e.occurrence_id=m.occurrence_id WHERE e.id=${v.result_id} ORDER BY m.movement_slot`).map(r=>r.x).join();
  const po=await order([[I.salt,'100','0.00000001'],[I.salt,'3','2500.5',U.bag],[I.salt,'9000','0.00012345',U.g],[I.salt,'30','0.1',U.third]]);
  o.smallest=await got(await receive('shop',A,await Q(po,[L(po.l[0],1)])));ok(o.smallest==='1=0.00000001','the smallest value the books hold');
  let x=await nw(async()=>withDetail(async()=>receive('shop',A,await Q(po,[L(po.l[0],'0.5')]))));o.finer=x.out;ok(x.out.startsWith('55000:HELD: RECEIPT_ROUNDING_HELD')&&x.out.endsWith('[1]')&&!x.changed['inv.movement'],'half of it: HELD, never rounded');
  o.bag_in_kg=await got(await receive('shop',A,await Q(po,[L(po.l[1],'16'),L(po.l[1],'0.6',{uom_id:U.bag})])));ok(o.bag_in_kg==='16=1000.2,24=1500.3','ordered in bags of 40 (the general factor), received in kg and in bags: 62.5125 per kg');
  o.grams=await got(await receive('shop',A,await Q(po,[L(po.l[2],'1'),L(po.l[2],'500',{uom_id:U.g})])));ok(o.grams==='1=0.12345,0.5=0.061725','ordered in grams, received in kg');
  o.thirds=await got(await receive('shop',A,await Q(po,[L(po.l[3],'3',{uom_id:U.third}),L(po.l[3],1)])));ok(o.thirds==='1=0.3,1=0.3','thirds of a kilo, three at a time');
  const [{e}]=await admin`SELECT string_agg(trim_scale(num)::text||'/'||trim_scale(den)::text,',') e FROM api._unit_to_base(${A.T}::uuid,${I.flour}::uuid,${U.bag}::uuid,${U.kg}::uuid,now(),now())`;ok(e==='50/1','the item\'s own factor before the general one');
  const sack=await unit(A.T,'sack','MASS',0),since=[];for(const n of ['30','35']){await conv(sack,U.kg,n,'1',{effective_from:iso(300)});await sleep(500);since.push(iso(-50));}
  o.newest=await Promise.all(since.map(async t=>(await admin`SELECT trim_scale(num)::text n FROM api._unit_to_base(${A.T}::uuid,${I.salt}::uuid,${sack}::uuid,${U.kg}::uuid,${t}::timestamptz,clock_timestamp())`)[0]?.n));ok(o.newest.join()==='30,35','of two factors the newest of that day');
  const bags=await order([[I.flour,'2','50',U.bag]]),grams=await order([[I.salt,'500','0.01',U.g]]);await receive('shop',A,await Q(bags,[L(bags.l[0],1,{uom_id:U.bag})]));await receive('shop',A,await Q(grams,[L(grams.l[0],'0.5')]));
  o.states=[await ostate(bags),await ostate(grams)];ok(o.states.join()==='PART_RECEIVED,RECEIVED','one bag of two is a part, half a kilo of 500 grams is all: the state compares in one unit');
  // the crate held 40 kg when the order was given and 25 kg when the goods came: 120 kg are three of the old and not worth 4.8 x 80
  const crate=await unit(A.T,'crate','MASS',0);await conv(crate,U.kg,'40','1');await sleep(1100);const po3=await order([[I.salt,'3','80',crate]]);await receive('shop',A,await Q(po3,[L(po3.l[0],'40')]));await conv(crate,U.kg,'25','1',{item_id:I.salt,effective_from:iso(300)});await sleep(600);
  for(const [k,l] of [['crate_in_kg',L(po3.l[0],'80')],['crate_in_crates',L(po3.l[0],'1',{uom_id:crate})]]){x=await nw(async()=>withDetail(async()=>receive('shop',A,await Q(po3,[l]))));o[k]=x.out;ok(x.out.startsWith('55000:HELD: RECEIPT_ORDER_UNIT_HELD')&&x.out.endsWith('[1]')&&!x.changed['inv.movement'],k+': the order unit changed since the order: HELD');}
  o.crate_refused=(await nw(async()=>receive('shop',A,await Q(po3,[L(po3.l[0],'80',{condition:'REJECTED'})])))).out;ok(o.crate_refused==='OK','goods sent back have no value and are written down');
  const early=await admin`SELECT num FROM api._unit_to_base(${A.T}::uuid,${I.flour}::uuid,${U.bag}::uuid,${U.kg}::uuid,now(),${new Date(Date.now()-DAY)})`;ok(early.length===0,'a factor published later is not read');
});

// ======================================================================== above the order
await test('EG-11',async(o,ok)=>{
  const HOLD='55000:HELD: RECEIPT_ABOVE_ORDER_HELD: more would be received than was ordered',po=await order([[I.ghee,10,100],[I.ghee,5,100]]);
  const by=async(ls,who='shop')=>{const q=await Q(po,ls);return {q,x:await nw(()=>withDetail(()=>receive(who,A,q)))};};
  let r=await by([L(po.l[0],'10.001')]);o.step=r.x.out;ok(r.x.out.startsWith(HOLD)&&r.x.out.endsWith(`[${po.l[0]}]`)&&effect(r.x.changed)===NONE,'one gram above: HELD, the order line named, nothing written');
  r=await by([L(po.l[0],6),L(po.l[0],'4.001')]);o.split=r.x.out;ok(r.x.out.startsWith(HOLD),'two lines of one receipt count together');
  r=await by([L(po.l[0],6),L(po.l[0],2,{condition:'REJECTED'}),L(po.l[1],5)]);o.part=r.x.out;ok(r.x.out==='OK','refused goods do not count; another line of the same item has its own quantity');
  r=await by([L(po.l[0],'4.001')]);o.earlier=r.x.out;ok(r.x.out.startsWith(HOLD),'what earlier receipts took counts');
  r=await by([L(po.l[0],4)]);o.exact=r.x.out;ok(r.x.out==='OK'&&await ostate(po)==='RECEIVED','exactly the ordered quantity: received');
  const q=await Q(po,[L(po.l[0],3)]);
  o.requester_only=await (async()=>{const id=await allow(q,{reviewers:['rev1']});return refusal(()=>receive('head',A,q));})();ok(o.requester_only.startsWith(HOLD),'one of two votes: HELD');
  await allow(q,{amount:'299'});o.amount=await refusal(()=>receive('head',A,q));ok(o.amount.startsWith(HOLD),'an approval of another amount');
  await allow(q,{digest:'f'.repeat(64)});o.digest=await refusal(()=>receive('head',A,q));ok(o.digest.startsWith(HOLD),'an approval of another receipt');
  const id=await allow(q);const [rq]=await admin`SELECT payload p FROM pol.action_request WHERE id=${id}`;
  let x=await nw(()=>receive('shop',A,q));o.shop=x.out;ok(x.out===AUTH&&effect(x.changed)===NONE,'the shop\'s receiver, without the right at the tenant root, cannot give it even when approved');
  x=await nw(()=>receive('head',A,{...q,receipt_lines:[L(po.l[0],'3.5')]}));o.changed=x.out;ok(x.out.startsWith(HOLD),'another quantity than approved: HELD');
  let v;x=await nw(async()=>{v=await receive('head',A,q);});const p=await proj(v);o.given=x.changed;ok(x.out==='OK'&&x.changed['pol.effect_enforcement']===1&&p.approval_request_id===id&&p.above_order.length===1&&p.above_order[0].ordered==='10'&&p.above_order[0].stands_base==='10'&&p.above_order[0].now_base==='3'&&p.policy_version_id===POLR,'the approved receipt: recorded once, with its own approval and policy version');
  const [e]=await admin`SELECT amount, currency, approval_request_id=${id} rq, actor_id=${P.head} who, scope_id=${A.R} root FROM pol.effect_enforcement WHERE action_key='RecordReceiptEvidence' ORDER BY id LIMIT 1`;o.enf=e;ok(e.amount==='300'&&e.currency==='XTS'&&e.rq&&e.who&&e.root,'enforced for its exact value');
  const self=await Q(po,[L(po.l[1],1)]);await A.grant('rev1','RecordReceiptEvidence');await grantAt(A,'rev1','RecordReceiptEvidence',SA.scope);await allow(self);o.reviewer=await refusal(()=>receive('rev1',A,self));ok(o.reviewer==='C1E01:enforcement_held:APPROVAL_INVALID','a reviewer cannot give the receipt');
  const fine=await order([[I.salt,2,'0.00000001']]);o.fine=(await nw(async()=>receive('head',A,await Q(fine,[L(fine.l[0],3)])))).out;ok(o.fine==='23514:receipt_total_not_enforceable','a value finer than an approval can name');
  const late=await Q(po,[L(po.l[1],2)]);await allow(late);await receive('head',A,self);o.overtaken=await refusal(()=>receive('head',A,late));ok(o.overtaken.startsWith(HOLD),'another receipt came between: what stands is not what was approved');
});

// ======================================================================== reversal
await test('EG-12',async(o,ok)=>{
  const po=await order([[I.oil,10,20],[I.yeast,2,5]]),v=await receive('shop',A,await Q(po,[L(po.l[0],10),L(po.l[1],2)]));ok(await ostate(po)==='RECEIVED','all received');
  const [m1,m2]=(await proj(v)).movement_ids,r1=await askReverse(m1),r2=await askReverse(m2);
  const s=session();let busy;await s.begin(async tx=>{await tx`SELECT pg_advisory_xact_lock(hashtextextended(${'pur.invoice_match:po:'+A.T+':'+po.id},0))`;const t=Date.now();busy=await nw(()=>applyReverse(r1));o.waited=Date.now()-t<5000;});await s.end();
  o.busy=busy.out;ok(busy.out==='55P03:purchase_order_busy'&&effect(busy.changed)===NONE&&o.waited,'someone works on the order: refused at once, nothing written, the approval not spent');
  const x=await nw(()=>applyReverse(r1));o.reversed=x.out;ok(x.out==='OK'&&x.changed['inv.movement']===1&&x.changed['fin.journal']===1,'the same request a moment later');
  ok(await ostate(po)==='PART_RECEIVED','one line went back: PART_RECEIVED');await applyReverse(r2);ok(await ostate(po)==='ORDERED','both went back: ORDERED');
  const [st]=await admin`SELECT version::int v FROM pur.purchase_order WHERE id=${po.id}`;ok(st.v===4,'three changes of state');
  const again=await receive('shop',A,await Q(po,[L(po.l[0],10),L(po.l[1],1)]));o.again=again.replayed;ok(await ostate(po)==='PART_RECEIVED','the whole quantity may be received again, without another approval');
  // the same order seen from another isolation context: its earlier receipt is there, its movements cannot be read
  let dark;const qd=await Q(po,[L(po.l[1],1)]);await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE fin.journal SET synthetic_marker_id=${uuid()} WHERE occurrence_id=(SELECT occurrence_id FROM pur.receipt_evidence WHERE id=${again.result_id})`;await tx`SET LOCAL session_replication_role=origin`;
    dark=await refusal(()=>as('shop',z=>z`SELECT * FROM api.record_receipt_evidence(${S('shop')},${A.T}::uuid,${z.json(qd)},${key('dk')})`,{begin:f=>tx.savepoint(f)}));throw ROLL;}).catch(e=>{if(e!==ROLL)throw e;});
  o.dark=dark;ok(dark.startsWith('55000:HELD: RECEIPT_LEDGER_HELD'),'earlier receipts whose stock cannot be read: HELD, never taken for an empty order');
  const [z]=await admin`SELECT trim_scale(sum(CASE WHEN m.to_account_id IS NOT NULL THEN m.qty ELSE -m.qty END))::text q, trim_scale(sum(CASE WHEN m.to_account_id IS NOT NULL THEN c.base_value ELSE -c.base_value END))::text v FROM inv.movement m JOIN inv.stock_account a ON a.id=coalesce(m.to_account_id,m.from_account_id) JOIN fin.cost_layer c ON c.movement_id=m.id WHERE a.item_id=${I.oil}`;o.oil=z;ok(z.q==='10'&&z.v==='200','stock of the item: 10 kg worth 200');
});

// ======================================================================== replay and concurrency
await test('EG-13',async(o,ok)=>{
  let r;let x=await nw(async()=>{r=await receive('shop',A,W.q,W.k);});ok(x.out==='OK'&&r.replayed===true&&r.result_id===W.v.result_id&&r.command_receipt_id===W.v.command_receipt_id&&r.audit_seq===W.v.audit_seq&&effect(x.changed)===NONE,'a retry with the same key, after the order went on: the stored result, nothing written');
  x=await nw(()=>receive('shop',A,{...W.q,receipt_lines:W.q.receipt_lines.slice(0,1)},W.k));o.payload=x.out;ok(x.out==='23505:idempotency_key_reused_with_different_payload','the key with another payload');
  x=await nw(()=>receive('clerk',A,W.q,W.k));o.actor=x.out;ok(x.out==='23505:idempotency_key_reused_by_another_actor','the key by another person');
  // the tenant context of the caller survives: a first call, a replay
  const ctx=(who,f)=>as(who,async tx=>{await tx`SELECT set_config('c10.aud_tenant','kept',true)`;await f(tx);return (await tx`SELECT current_setting('c10.aud_tenant') v`)[0].v;},admin);
  {const po=await order([[I.sugar,1,10]]),q=await Q(po,[L(po.l[0],1)]),k=key('ctx'),run=()=>ctx('shop',tx=>tx`SELECT * FROM api.record_receipt_evidence(${S('shop')},${A.T}::uuid,${tx.json(q)},${k})`);
    o.context=[await run(),await run()];ok(o.context.join()==='kept,kept','the caller\'s own context is given back: by a first receipt and by its replay');}
  const both=async(po,f)=>{const s=session();let p;await s.begin(async tx=>{await tx`SELECT pg_advisory_xact_lock(hashtextextended(${'pur.invoice_match:po:'+A.T+':'+po.id},0))`;p=Promise.all(f.map(value));await sleep(900);});await s.end();return p;};
  const p1=await order([[I.rice,10,10]]),q1=await Q(p1,[L(p1.l[0],10)]),k1=key('two'),b1=await census(),t1=await both(p1,[()=>receive('shop',A,q1,k1),()=>receive('shop',A,q1,k1)]);
  o.one_key=t1.map(t=>t.result_id?'OK':t);ok(t1[0].result_id&&t1[0].result_id===t1[1].result_id&&t1.filter(t=>t.replayed).length===1&&delta(b1,await census())['pur.receipt_evidence']===1,'two calls at once with one key: one receipt');
  const p2=await order([[I.rice,10,10]]),qa=await Q(p2,[L(p2.l[0],6)]),qb=await Q(p2,[L(p2.l[0],6)]),t2=(await both(p2,[()=>receive('shop',A,qa),()=>receive('clerk',A,qb)])).map(t=>t.result_id?'OK':t.slice(0,40)).sort();
  o.two_people=t2;ok(t2[0].startsWith('55000:HELD: RECEIPT_ABOVE_ORDER')&&t2[1]==='OK','two people receive 6 of 10 at once: one is recorded, the other is HELD');
  // both wait behind the goods, not behind the order: whoever has the order lock has read what stands, the other reads it afterwards
  const p5=await order([[I.rice,10,10]]),qc=await Q(p5,[L(p5.l[0],6)]),qd=await Q(p5,[L(p5.l[0],6)]),s5=session();let t5;await s5.begin(async tx=>{await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`inv.pool:${A.T}:${EA.E}:${BA.id}:${I.rice}:${SA.id}`},0))`;t5=Promise.all([()=>receive('shop',A,qc),()=>receive('clerk',A,qd)].map(value));await sleep(1200);});await s5.end();
  o.behind_goods=(await t5).map(t=>t.result_id?'OK':t.slice(0,40)).sort();ok(o.behind_goods[0].startsWith('55000:HELD: RECEIPT_ABOVE_ORDER')&&o.behind_goods[1]==='OK','the same when both wait for the goods: still one of the two');
  const p6=await order([[I.sugar,5,10],[I.rice,5,10]]),qe=await Q(p6,[L(p6.l[0],1),L(p6.l[1],1)]);
  // the settings of every item are held before any stock: whoever changes a setting never waits for someone who waits for them
  {const s=session(),z=session();let f,free;await s.begin(async tx=>{await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`mdm.business_item_profile:${A.T}:${BA.id}:`+[I.sugar,I.rice].sort()[1]},0))`;f=value(()=>receive('shop',A,qe));await sleep(1200);
    free=await z.begin(async t=>(await t`SELECT pg_try_advisory_xact_lock(hashtextextended(${`inv.pool:${A.T}:${EA.E}:${BA.id}:`+[I.sugar,I.rice].sort()[0]+':'+SA.id},0)) l`)[0].l);});await s.end();await z.end();o.settings_first=[free,(await f).result_id?'OK':await f];ok(o.settings_first.join()==='true,OK','while one item\'s setting is being changed, no stock is locked yet; then it goes through');}
  // the second account moves; a receipt dated before that day still goes to the account of its own day
  const p7=await order([[I.oil,5,10]]),before=iso(-50),G2=await account(A.T,EA.E,'2110','LIABILITY');await reRole(EA,'GOODS_RECEIVED_NOT_INVOICED',G2,1500);const side=[];
  for(const d of [before,iso(-50)]){const v=await receive('shop',A,await Q(p7,[L(p7.l[0],1)],{actual_at:d}));side.push((await admin`SELECT l.account_id a FROM fin.journal_line l JOIN fin.journal j ON j.id=l.journal_id JOIN pur.receipt_evidence e ON e.occurrence_id=j.occurrence_id WHERE e.id=${v.result_id} AND l.credit_base>0`)[0].a);}
  o.accounts=side.map(a=>a===ACC.GRNI?'old':a===G2?'new':a);ok(o.accounts.join()==='old,new','the account of the day of the receipt');
  const p3=await order([[I.sugar,40,10],[I.rice,40,10]]),p4=await order([[I.rice,40,10],[I.sugar,40,10]]),qs=[];for(let i=0;i<4;i++){qs.push(await Q(p3,[L(p3.l[0],1),L(p3.l[1],1)]));qs.push(await Q(p4,[L(p4.l[0],1),L(p4.l[1],1)]));}
  const t3=await Promise.all(qs.map((q,i)=>value(()=>receive(i%2?'shop':'clerk',A,q))));o.crossing=t3.map(t=>t.result_id?'OK':t);ok(t3.every(t=>t.result_id),'eight receipts of two orders with the same goods in crossing order: no deadlock, all recorded');
});

// ======================================================================== isolation and one writer
await test('EG-14',async(o,ok)=>{
  const pb=await order([[IB,5,7]],{X:B,who:'other',E:EB,sup:SUPB,uom:UB}),qb={po_id:pb.id,receipt_lines:[L(pb.l[0],2,{uom_id:UB,location_id:LB})],actual_at:iso(-200),evidence_ids:[await note(pb.id,{who:'other',X:B,s:SB})]};
  const qx={...qb,evidence_ids:[await note(W.po.id,{who:'other',X:B,s:SB})],po_id:W.po.id,receipt_lines:[L(W.po.l[0],1)]};o.cross=(await nw(()=>receive('other',B,qx))).out;ok(o.cross==='23503:receipt_po_unknown','an order of tenant A is unknown in tenant B');
  const v=await receive('other',B,qb);ok(await ostate(pb)==='PART_RECEIVED','tenant B receives its own order');
  const [dr]=await admin`SELECT x.policy_version_id p, x.default_route_id IS NOT NULL d, (SELECT j.default_route_id IS NOT NULL OR j.policy_version_id IS NOT NULL FROM fin.journal j WHERE j.tenant_id=${B.T} LIMIT 1) j FROM pol.effect_enforcement x WHERE x.tenant_id=${B.T}`;o.b_route=dr;ok(dr.p===null&&dr.d&&dr.j,'its order was approved without any setting, and the goods still come in');
  const seen=T=>admin.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${T},true)`;await tx`SET LOCAL ROLE c10_definer`;return (await tx`SELECT count(*)::int n, count(*) FILTER (WHERE tenant_id<>${T})::int f, (SELECT count(*)::int FROM pur.receipt_line WHERE tenant_id<>${T}) lf FROM pur.receipt_evidence`)[0];});
  o.rows={a:await seen(A.T),b:await seen(B.T)};ok(o.rows.a.n>20&&o.rows.a.f===0&&o.rows.a.lf===0&&o.rows.b.n===1&&o.rows.b.f===0,'each tenant\'s context sees its own receipts only');
  const [ev]=await admin`SELECT * FROM pur.receipt_evidence WHERE id=${v.result_id}`,[ln]=await admin`SELECT * FROM pur.receipt_line WHERE parent_id=${v.result_id}`;
  for(const [t,row] of [['receipt_evidence',ev],['receipt_line',ln]]){o[t]=await refusal(()=>admin`INSERT INTO pur.${admin(t)} ${admin({...row,id:uuid(),...(t==='receipt_line'?{line_no:9}:{})})}`);ok(o[t]===`55000:HELD: pur.${t} is produced only by its B04 S7 writer (D-30)`,t+': the owner\'s own insert is refused');
    ok((await refusal(()=>w`INSERT INTO pur.${w(t)} (id) VALUES (${uuid()})`)).startsWith('42501:'),t+': the application cannot write');
    for(const f of [()=>admin`DELETE FROM pur.${admin(t)} WHERE id=${row.id}`,()=>t==='receipt_line'?admin`UPDATE pur.receipt_line SET base_qty=9 WHERE id=${row.id}`:admin`UPDATE pur.receipt_evidence SET version=2 WHERE id=${row.id}`]){const e=await refusal(f);ok(e===`23514:${t} identity is immutable`,t+': no change, no delete');}}
  const asDef=(T,f)=>refusal(()=>admin.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${T},true)`;await tx`SET LOCAL ROLE c10_definer`;await f(tx);throw ROLL;}).catch(e=>{if(e!==ROLL)throw e;}));
  const po=await order([[I.salt,5,1]]);
  o.owner_state=await refusal(()=>admin`UPDATE pur.purchase_order SET state='RECEIVED', version=version+1 WHERE id=${po.id}`);ok(o.owner_state==='23514:purchase_order identity is immutable','the owner cannot set a state');
  o.app_state=await refusal(()=>w`UPDATE pur.purchase_order SET state='RECEIVED' WHERE id=${po.id}`);ok(o.app_state.startsWith('42501:'),'the application cannot');
  o.wrong=await asDef(A.T,tx=>tx`UPDATE pur.purchase_order SET state='RECEIVED', version=version+1, updated_at=clock_timestamp() WHERE id=${po.id}`);ok(o.wrong==='23514:purchase_order_state_not_derived','even the writer\'s role cannot set a state that does not follow from the receipts');
  o.same=await asDef(A.T,tx=>tx`UPDATE pur.purchase_order SET state='ORDERED', version=version+1 WHERE id=${po.id}`);ok(o.same==='23514:purchase_order_state_not_derived','nor write the same state again');
  o.version=await asDef(A.T,tx=>tx`UPDATE pur.purchase_order SET state='RECEIVED' WHERE id=${po.id}`);ok(o.version==='23514:purchase_order identity is immutable','nor skip the version');
  for(const [k,f] of [['limit',tx=>tx`UPDATE pur.purchase_order SET approved_limit=1 WHERE id=${po.id}`],['delete',tx=>tx`DELETE FROM pur.purchase_order WHERE id=${po.id}`]]){o['def_'+k]=await asDef(A.T,f);ok(o['def_'+k].startsWith('42501:permission denied'),'nor another column, nor a delete ('+k+')');}
  o.foreign=(await admin.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${B.T},true)`;await tx`SET LOCAL ROLE c10_definer`;return tx`UPDATE pur.purchase_order SET state='RECEIVED', version=version+1 WHERE id=${po.id} RETURNING id`;})).length;ok(o.foreign===0,'another tenant\'s context does not see the order');
});

// ======================================================================== what others read
await test('EG-15',async(o,ok)=>{
  // the join of #415: the movement at (the receipt's occurrence, 'pur.receipt_line:<line_no>') into the line's place, for exactly the base quantity, credited to a liability account
  const [b]=await admin`SELECT count(*)::int n, count(*) FILTER (WHERE m.id IS NULL)::int missing, count(*) FILTER (WHERE m.qty<>l.base_qty OR a.location_id<>l.location_id OR a.item_id<>pl.item_id OR m.uom_id<>i.base_uom_id OR m.occurred_at<>e.actual_at)::int misfit, count(*) FILTER (WHERE ac.account_kind IS DISTINCT FROM 'LIABILITY')::int bad
    FROM pur.receipt_line l JOIN pur.receipt_evidence e ON e.id=l.parent_id JOIN pur.purchase_line pl ON pl.id=l.po_line_id JOIN mdm.item i ON i.id=pl.item_id LEFT JOIN inv.movement m ON m.occurrence_id=e.occurrence_id AND m.movement_slot='pur.receipt_line:'||l.line_no LEFT JOIN inv.stock_account a ON a.id=m.to_account_id
    LEFT JOIN fin.journal j ON j.occurrence_id=e.occurrence_id AND j.effect_slot='inv.movement:'||m.movement_slot LEFT JOIN fin.journal_line jl ON jl.journal_id=j.id AND jl.credit_base>0 LEFT JOIN fin.account ac ON ac.id=jl.account_id WHERE l.condition='ACCEPTED'`;o.accepted=b;ok(b.n>40&&b.missing===0&&b.misfit===0&&b.bad===0,'every accepted line has its movement and its liability');
  o.others=(await admin`SELECT count(*)::int n FROM pur.receipt_line l JOIN pur.receipt_evidence e ON e.id=l.parent_id JOIN inv.movement m ON m.occurrence_id=e.occurrence_id AND m.movement_slot='pur.receipt_line:'||l.line_no WHERE l.condition<>'ACCEPTED'`)[0].n;ok(o.others===0,'no other line moved anything');
  o.ledger=(await admin`SELECT s.id=${SA.id} shop, trim_scale(sum(l.debit_base-l.credit_base))::text acc, (SELECT trim_scale(sum(CASE WHEN m.to_account_id IS NOT NULL THEN c.base_value ELSE -c.base_value END))::text FROM inv.movement m JOIN fin.cost_layer c ON c.movement_id=m.id JOIN inv.stock_account a ON a.id=coalesce(m.to_account_id,m.from_account_id) JOIN org.location lo ON lo.id=a.location_id WHERE lo.site_id=s.id) stock
    FROM fin.journal_line l JOIN org.site s ON s.id=l.site_id JOIN fin.account ac ON ac.id=l.account_id WHERE ac.account_kind='ASSET' GROUP BY s.id`);ok(o.ledger.length===4&&o.ledger.every(x=>x.acc===x.stock),'at every shop the inventory account equals the value of its stock');
  o.states=(await admin`SELECT count(*)::int n FROM pur.purchase_order p WHERE p.state<>api._order_state(p.tenant_id,p.id)`)[0].n;ok(o.states===0,'every order stands in the state its receipts give it');
  o.sources=(await admin`SELECT api._reversible_stock_sources() s`)[0].s;ok(['mdm.opening_posting','pur.receipt_evidence'].every(s=>o.sources.includes(s)),'the opening keeps its reversal, the receipt gets one');
});

// ======================================================================== size
await test('EG-16',async(o,ok)=>{
  const items=[I.sugar,I.rice,I.ghee,I.salt,I.oil],po=await order(Array.from({length:300},(_,i)=>[items[i%5],'2','3']));const q=await Q(po,po.l.map(l=>L(l,'2')));const t=Date.now();const v=await receive('shop',A,q);o.ms=Date.now()-t;
  const [n]=await admin`SELECT count(*)::int n FROM inv.movement m JOIN pur.receipt_evidence e ON e.occurrence_id=m.occurrence_id WHERE e.id=${v.result_id}`;o.n=n.n;ok(n.n===300&&await ostate(po)==='RECEIVED'&&o.ms<60000,'a receipt of 300 lines');
});

notRun('EG-17','Not built in r1: serials and inspection on a receipt; goods received as equipment or expense; more than one note; a tolerance above the order (it ships empty, nothing is tolerated); a rounding of values; supplier returns; a receipt without an order; real delivery notes.',
  ['the serial card','the asset receipt card (K-133)','the setting for a tolerance (K-149 (5)) with the card that first needs it','the approved rounding rule and its account (K-141)','C-205 supplier return','purchase without an order (K-138)','Operational Activation']);

await finish('b04_eg_postgres');
