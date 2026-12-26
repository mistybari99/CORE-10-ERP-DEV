// B04 engine, E6 #174 counting the stock: C-031 RecordCount r1 and C-209 ApproveCountAdjustment r1 (migration 160 PROVISIONAL, K-152 (3)-(8)), receipt
// key b04_ek_postgres. Center H-20.3, H-21.2 (a), H-21.5, K-130, K-149 (1). Real PostgreSQL, SYNTHETIC data only, a throwaway database migrated through
// the whole chain (tests/postgres.py B04 loop, key ek).
//   EK-01  structure: signatures, ACL, private helpers, K-1 / K-5, the six tables and what each still refuses.
//   EK-02  no live marker: both commands are HELD; malformed 23514 first; nothing written.
//   EK-03  the worked example of a count: every row; no stock moves; the caller never sees what the books held.
//   EK-04  the count: every malformed member 23514; equal amounts are one request; members r1 does not carry are HELD by name.
//   EK-05  the count: authority at the sheet's site; unbound, none, another shop, tenant root only, unknown sheet; a stopped tenant.
//   EK-06  the count: its sheet, its place, its moment; goods that moved after it; each line named.
//   EK-07  the worked example of a difference: fewer and more than the books in one adjustment, accounts and values.
//   EK-08  the approval: exactly this count, these differences, this reason; its amount is a ceiling without sign; nobody who counted.
//   EK-09  the difference: shape, authority, unknown count and discrepancy, used once, goods moved since, no average, a closed day.
//   EK-10  no reversal: a new count corrects.
//   EK-11  replay, another payload, another actor; two at once; a count beside a movement.
//   EK-12  isolation, one writer, nothing changed afterwards.
//   EK-13  stock and ledger agree at the end; every adjustment line has its movement; counted accounts hold what was counted.
//   EK-14  a long count: 300 accounts, and their adjustment.
//   EK-15  NOT_RUN: what r1 holds, with its re-entry.
// Fixture rows that no admitted writer can produce yet (legal entity, business, site, location, valuation method) are direct synthetic rows, and goods
// enter and leave the stock through the engine itself (the owner's session calls api._post_stock_movement), disclosed here. C-311 is promoted in this
// throwaway database only.
// Usage: node tests/b04-eng-count-postgres.mjs local <unix-socket-dir> <database>
import {createHash} from 'node:crypto';
import postgres from 'postgres';
import {harness,uuid,refusal,fmt,one,DAY,UNBOUND,AUTH,ROUTE_MEMBERS,accountRoles} from './lib-b04.mjs';
import {decideFor} from './lib-settings-flow.mjs';

const [, , , socketDir, database]=process.argv;
const H=await harness('b04ek',['shop','shop2','head','clerk','setter','nob','other']);
const {admin,w,P,S,key,as,census,delta,nw,test,notRun,setup,finish}=H;
const empty=c=>Object.keys(c).length===0,sleep=ms=>new Promise(r=>setTimeout(r,ms)),sha=s=>createHash('sha256').update(s).digest('hex');
const withDetail=async f=>{try{await f();return 'OK';}catch(e){return fmt(e)+(e?.detail?' ['+e.detail+']':'');}};
const value=async f=>{try{return await f();}catch(e){return fmt(e);}};
const session=()=>postgres({host:socketDir,user:'postgres',database,max:1,onnotice:()=>{}});
const ROLL=new Error('rollback');
const BADC='23514:record_count_request_invalid',BADA='23514:approve_count_adjustment_request_invalid';
const TABLES=['inv.count_session','inv.count_observation','inv.serial_count_snapshot','inv.count_discrepancy','inv.count_adjustment','inv.count_adjustment_line'];
const WRITES=[...TABLES,'inv.movement','inv.stock_account','fin.cost_layer','fin.journal','fin.journal_line','ops.command_receipt','ops.occurrence','aud.audit_record','pol.effect_enforcement'];
const effect=c=>WRITES.filter(t=>c[t]).map(t=>t.split('.')[1]+':'+c[t]).join(),NONE='';

const worlds=await setup({a:[...ROUTE_MEMBERS,'shop','shop2','head','clerk','setter','nob'],b:[...ROUTE_MEMBERS,'other']},
  {beforePin:async o=>({pa:await H.routePolicy(o.a,'ApproveCountAdjustment')})});   // tenant B never adopts a setting: it books on the default route (132)
const A=worlds.a,B=worlds.b,POL=worlds.extra.pa.policyVersionId;
const count=(who,X,q,ik=key('co'),conn=w)=>as(who,tx=>tx`SELECT * FROM api.record_count(${S(who)},${X.T}::uuid,${tx.json(q)},${ik})`.then(one),conn);
const adjust=(who,X,q,ik=key('ad'),conn=w)=>as(who,tx=>tx`SELECT * FROM api.approve_count_adjustment(${S(who)},${X.T}::uuid,${tx.json(q)},${ik})`.then(one),conn);
const iso=(ms=0)=>new Date(Date.now()+ms).toISOString();

// ======================================================================== structure
await test('EK-01',async(o,ok)=>{
  const fn=async sig=>(await admin`SELECT p.prosecdef def, pg_get_userbyid(p.proowner) owner, p.proconfig::text cfg, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app,
      has_function_privilege('c10_app_reader',p.oid,'EXECUTE') reader, EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) pub,
      pg_get_function_result(p.oid) ret FROM pg_proc p WHERE p.oid=${sig}::regprocedure`)[0];
  const CFG='{"search_path=pg_catalog, pg_temp"}',RET='TABLE(result_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)';
  for(const [k,sig] of [['count','api.record_count(text,uuid,jsonb,text)'],['adjust','api.approve_count_adjustment(text,uuid,jsonb,text)']]){const c=o[k]=await fn(sig);
    ok(c.def&&c.owner==='c10_definer'&&c.cfg===CFG&&c.app&&!c.reader&&!c.pub&&c.ret===RET,k+': signature and result kept, definer-owned, pinned search_path, EXECUTE for the application writer only');}
  for(const sig of ['api._stock_account_state(uuid,uuid)','api._stock_pool_totals(uuid,uuid,uuid,uuid,uuid)','api._count_request(jsonb)','api._count_adjustment_request(jsonb)','api._count_adjustment_plan(uuid,jsonb)']){const c=await fn(sig);ok(c.owner==='c10_definer'&&c.cfg===CFG&&!c.app&&!c.reader&&!c.pub,sig+': private');}
  o.k1=await admin`SELECT g.action_key a, g.subject_kind sk, g.state s, g.first_owner_default f, (SELECT h.from_state||'>'||h.to_state||':'||h.from_migration FROM iam.grantable_action_history h WHERE h.action_key=g.action_key) hist,
      (SELECT c.work_class||':'||c.handlers::text FROM sas.action_work_class c WHERE c.action_key=g.action_key) k5 FROM iam.grantable_action g WHERE g.action_key IN ('RecordCount','ApproveCountAdjustment') ORDER BY 1`;
  const [a,c]=o.k1;ok(a.s==='SUPPORTED'&&a.sk==='MONETARY'&&!a.f&&a.hist==='HELD>SUPPORTED:071'&&a.k5==='MANDATORY:{approve_count_adjustment}','K-1 ApproveCountAdjustment promoted from 071, no default grant, K-5 MANDATORY');
  ok(c.s==='SUPPORTED'&&c.sk==='NONMONETARY'&&!c.f&&c.hist==='HELD>SUPPORTED:071'&&c.k5==='MANDATORY:{record_count}','K-1 RecordCount the same');
  for(const t of TABLES){const [x]=await admin`SELECT c.relrowsecurity AND c.relforcerowsecurity rls, has_table_privilege('c10_definer',c.oid,'INSERT') ins, has_table_privilege('c10_definer',c.oid,'UPDATE,DELETE,TRUNCATE') OR has_any_column_privilege('c10_definer',c.oid,'UPDATE') upd,
      has_table_privilege('c10_app_writer',c.oid,'SELECT,INSERT,UPDATE,DELETE') OR has_table_privilege('c10_app_reader',c.oid,'SELECT') OR has_any_column_privilege('c10_app_writer',c.oid,'SELECT,INSERT,UPDATE') app,
      (SELECT count(*)::int FROM pg_constraint k WHERE k.conrelid=c.oid AND pg_get_constraintdef(k.oid)='CHECK (false)') holds,
      (SELECT array_agg(regexp_replace(t.tgname::text,'^preserve_.*','preserve')||':'||t.tgenabled::text ORDER BY t.tgname) FROM pg_trigger t WHERE t.tgrelid=c.oid AND NOT t.tgisinternal) trg,
      (SELECT array_agg(p.polname::text||':'||pg_get_userbyid(p.polroles[1])||':'||(coalesce(pg_get_expr(p.polqual,p.polrelid),pg_get_expr(p.polwithcheck,p.polrelid)) LIKE '%rls_tenant%live_synthetic_marker%')::text ORDER BY p.polname) FROM pg_policy p WHERE p.polrelid=c.oid) pol,
      (SELECT array_agg(pg_get_constraintdef(k.oid) ORDER BY k.conname) FROM pg_constraint k WHERE k.conrelid=c.oid AND k.contype='u') uq FROM pg_class c WHERE c.oid=${t}::regclass`;o[t]=x.uq;
    ok(x.rls&&x.ins&&!x.upd&&!x.app&&x.holds===0&&x.trg.join()==='guard_b04_producer:O,preserve:O'&&x.pol.join()==='c10_definer_insert:c10_definer:true,c10_definer_select:c10_definer:true',t+': forced row security, producer guard, append-only guard, tenant and live marker in both policies, nothing for the application');}
  ok(o['inv.count_session'].includes('UNIQUE (tenant_id, evidence_id)')&&o['inv.count_observation'].includes('UNIQUE (tenant_id, parent_id, account_id)')&&o['inv.count_adjustment_line'].includes('UNIQUE (tenant_id, discrepancy_id)'),'one count per sheet, one line per account, one adjustment per discrepancy, also below the commands');
  o.sources=(await admin`SELECT api._reversible_stock_sources() s`)[0].s.join();ok(!o.sources.includes('count'),'a count difference is not a source of C-210');
});

// ---------------------------------------------------------------- entities, businesses, sites, places
const entity=async X=>{const E=uuid(),L=uuid();
  await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
    VALUES (${E},${X.T},1,now(),now(),'Synthetic legal entity',NULL,'XTS','ACTIVE',${'le-'+E.slice(0,8)},'XX',now()-interval '600 days')`;
  await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${L},${X.T},'ENTITY',${E},now()-interval '600 days')`;return {E,L};};
const PROFILE=uuid();
await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${PROFILE},1,now(),now(),${'b04ek-'+PROFILE.slice(0,8)},
  ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
    parameters:{profile_key:'b04ek-'+PROFILE.slice(0,8),required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:uuid()}})},'READY')`;
await A.grant('owner','CreateSite');await B.grant('other','CreateSite');await A.grant('owner','CreateLocation');await B.grant('other','CreateLocation');
const FROM=new Date('2025-01-01T00:00:00Z');
const business=async(X,E)=>{const Bz=uuid(),SC=uuid();
  await admin.begin(async tx=>{
    await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key) VALUES (${Bz},${X.T},1,now(),now(),'Synthetic business',${PROFILE},'ACTIVE',${'setup-b04ek-'+Bz.slice(0,8)})`;
    await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to) VALUES (${uuid()},${X.T},1,now(),now(),${Bz},${E},${FROM},NULL)`;
    await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from,valid_to) VALUES (${SC},${X.T},'BUSINESS',${E},${Bz},${FROM},NULL)`;});
  return {id:Bz,scope:SC,E};};
const site=async(X,who,Bz)=>{const SI=uuid(),SC=uuid(),d=await decideFor(admin,X,P)(who,'CreateSite');
  await admin`INSERT INTO org.site (id,tenant_id,version,created_at,updated_at,business_id,site_code,name,site_kind,state,effective_from,actor_id,authority_decision_id,idempotency_key,payload_hash)
    VALUES (${SI},${X.T},1,now()-interval '10 minutes',now()-interval '10 minutes',${Bz.id},${'ec-'+SI.slice(0,8)},'Synthetic shop','SHOP','ACTIVE',now()-interval '10 minutes',${P[who]},${d},${'k-ec-'+SI.slice(0,8)},${'0'.repeat(64)})`;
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
const SHEET=['OpenEvidenceIntent','RegisterStockSheetEvidence'],ALL=[...SHEET,'RecordCount'];
for(const s of [SA,SA2,SB2,SX])for(const a of ALL)await grantAt(A,'head',a,s.scope);
await B.grant('rev1','ReviewAction');for(const a of ALL){await grantAt(A,'shop',a,SA.scope);await grantAt(A,'clerk',a,SA.scope);await grantAt(A,'shop2',a,SA2.scope);await grantAt(B,'other',a,SB.scope);}
await grantAt(A,'nob','OpenEvidenceIntent',SA.scope);await A.grant('nob','RecordCount');
for(const k of ['head','clerk','shop','rev1'])await A.grant(k,'ApproveCountAdjustment');await grantAt(A,'shop2','ApproveCountAdjustment',SA2.scope);await B.grant('other','ApproveCountAdjustment');await B.grant('owner','ApproveCountAdjustment');

// ---------------------------------------------------------------- the sheet
let nn=0;
const doc=(kind,over={})=>({schema:'e5.stock-sheet.synthetic.r1',label:'SYNTHETIC stock sheet (NOT OPERATIONAL)',sheet_no:'SH-'+(++nn),sheet_kind:kind,...over});
const openIntent=(who,X,s,hash,over={})=>as(who,tx=>tx`SELECT * FROM api.open_evidence_intent(${S(who)},${X.T}::uuid,${tx.json({scope_id:s.scope,intent_kind:'STOCK_SHEET',intent_key:'sh-'+uuid().slice(0,12),target_key:'stock_sheet',version_key:'e5-r1',target_digest:hash,expires_at:iso(3_600_000),...over})}::jsonb,${key('int')})`.then(one));
const register=(who,X,s,intent,text,over={})=>as(who,tx=>tx`SELECT * FROM api.register_evidence_artifact(${S(who)},${X.T}::uuid,${tx.json({scope_id:s.scope,kind:'STOCK_SHEET',subject_kind:'STOCK_SHEET_INTENT',subject_id:intent,quarantined_object_ref:`${X.T}/${uuid()}`,
  expected_content_hash:sha(text),captured_at:iso(-1000),source_description:'SYNTHETIC stock sheet (NOT OPERATIONAL)',content_base64:Buffer.from(text).toString('base64'),...over})}::jsonb,${key('art')})`.then(one));
const sheet=async(kind,{who='head',X=A,s=SA,...over}={})=>{const text=JSON.stringify(doc(kind,over)),i=await openIntent(who,X,s,sha(text));return (await register(who,X,s,i.intent_id,text)).artifact_id;};
const CQ=(observations,over={})=>({location_id:LA,snapshot_at:iso(-20),observations,evidence_ids:[uuid()],...over});
const AQ=(count_id,discrepancy_ids,over={})=>({count_id,discrepancy_ids,review_id:uuid(),reason:'synthetic: counted twice, the same both times',...over});

// ======================================================================== no live marker
await test('EK-02',async(o,ok)=>{
  o.armed=Boolean((await admin`SELECT foundation.live_synthetic_marker() m`)[0].m);ok(!o.armed,'the database is not armed yet');
  const q=CQ([{account_id:uuid(),observed_qty:'0',uom_id:uuid()}]),a=AQ(uuid(),[uuid()]),HOLD='55000:HELD: SYNTHETIC_CONTEXT_REQUIRED: ';
  const cases={count_shape:[()=>count('shop',A,{...q,observations:[]}),BADC],adjust_shape:[()=>adjust('head',A,{...a,reason:''}),BADA],count:[()=>count('shop',A,q),HOLD+'RecordCount acts only inside'],adjust:[()=>adjust('head',A,a),HOLD+'ApproveCountAdjustment acts only inside'],ungranted:[()=>count('nob',A,q),HOLD+'RecordCount']};
  for(const [k,[f,want]] of Object.entries(cases)){const x=await nw(f);o[k]=x.out;ok(x.out.startsWith(want)&&empty(x.changed),k+': refused, nothing written');}
});
await H.normalMode();

// ---------------------------------------------------------------- units, items, profiles, periods, accounts and their roles, method, stock
for(const a of ['RegisterItem','PublishConversion'])await A.grant('setter',a);await B.grant('other','RegisterItem');
const unit=(T,c,d,p)=>admin`SELECT api._publish_synthetic_unit(${T}::uuid, ${c}, ${d}, ${p}::integer) AS id`.then(r=>r[0].id);
const U={kg:await unit(A.T,'kg','MASS',3),g:await unit(A.T,'g','MASS',0),bag:await unit(A.T,'bag50','MASS',2),third:await unit(A.T,'third','MASS',0),back:await unit(A.T,'back','MASS',0),late:await unit(A.T,'late','MASS',0)},UB=await unit(B.T,'kg','MASS',3);
const regItem=async(who,T,name,uom)=>(await as(who,tx=>tx`SELECT * FROM api.register_item(${S(who)}, ${T}::uuid, ${tx.json({item_name:name,item_kind:'GOODS',base_uom_id:uom})}, ${key('i')})`))[0].item_id;
const I={};for(const k of ['flour','sugar','rice','ghee','salt','oil','yeast','mixer','paused','never','dust','late'])I[k]=await regItem('setter',A.T,'Synthetic '+k,U.kg);const IB=await regItem('other',B.T,'Synthetic other tenant flour',UB);
const conv=(from,to,n,d,over={})=>as('setter',tx=>tx`SELECT * FROM api.publish_conversion(${S('setter')}, ${A.T}::uuid, ${tx.json({from_uom_id:from,to_uom_id:to,numerator:n,denominator:d,rounding:'HALF_EVEN',effective_from:iso(-1000),...over})}, ${key('c')})`);
await conv(U.bag,U.kg,'50','1',{item_id:I.flour});await conv(U.bag,U.kg,'40','1');await conv(U.g,U.kg,'1','1000');await conv(U.third,U.kg,'1','3');await conv(U.kg,U.back,'1','50');await conv(U.late,U.kg,'5','1',{effective_from:iso(30*DAY)});
const [{n:NUM115}]=await admin`SELECT handler_migration n FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile'`;
await admin`SELECT iam._promote_grantable_action('SetBusinessItemProfile','set_business_item_profile',${NUM115},'999') FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile' AND state='HELD'`;
for(const b of [BA,BA2,BX])await grantAt(A,'setter','SetBusinessItemProfile',b.scope);await grantAt(B,'other','SetBusinessItemProfile',BB.scope);
const setProfile=(who,T,q)=>as(who,tx=>tx`SELECT * FROM api.set_business_item_profile(${S(who)}, ${T}::uuid, ${tx.json(q)}, ${key('p')})`);
const profile=(b,item,over={},who='setter',T=A.T,uom=U.kg)=>setProfile(who,T,{business_id:b.id,item_id:item,expected_revision:0,effective_from:iso(300),roles:['RAW_MATERIAL'],can_buy:true,can_sell:false,can_stock:true,can_manufacture:false,can_rent:false,can_maintain:false,accounting_class:'INVENTORY',
  tracking_mode:'BULK',expiry_required:false,valuation_method:'MOVING_AVERAGE',negative_stock_allowed:false,stock_uom_id:uom,purchase_uom_id:uom,sales_uom_id:uom,...over});
for(const k of ['flour','sugar','rice','ghee','salt','oil','yeast','paused','never','dust'])await profile(BA,I[k]);await profile(BX,I.flour);await profile(BB,IB,{},'other',B.T,UB);
await profile(BA,I.mixer,{roles:['EQUIPMENT'],can_stock:false,can_maintain:true,accounting_class:'ASSET'});await profile(BA2,I.flour);
const NOW0=new Date(),first=k=>new Date(Date.UTC(NOW0.getUTCFullYear(),NOW0.getUTCMonth()+k,1)).toISOString().slice(0,10),last=k=>new Date(Date.UTC(NOW0.getUTCFullYear(),NOW0.getUTCMonth()+k+1,0)).toISOString().slice(0,10);
for(const [X,E] of [[A,EA],[A,EA2],[B,EB]])await admin`SELECT api._publish_synthetic_fiscal_period(${X.T}::uuid,${E.E}::uuid,${first(0)}::date,${last(0)}::date)`;
const account=(T,E,code,kind='ASSET')=>admin`SELECT api._publish_synthetic_account(${T}::uuid,${E}::uuid,${code},${kind},NULL::text) AS id`.then(r=>r[0].id);
const ACC={INV:await account(A.T,EA.E,'1300'),INV2:await account(A.T,EA.E,'1310'),DIFF:await account(A.T,EA.E,'5200','EXPENSE'),DIFF2:await account(A.T,EA.E,'5210','EXPENSE'),EQ:await account(A.T,EA.E,'3900','EQUITY'),INVX:await account(A.T,EA2.E,'1300'),EQX:await account(A.T,EA2.E,'3900','EQUITY')},
  ACCB={INV:await account(B.T,EB.E,'1300'),DIFF:await account(B.T,EB.E,'5200','EXPENSE'),EQ:await account(B.T,EB.E,'3900','EQUITY')};
for(const e of [EA,EA2])await grantAt(A,'setter','SetAccountRole',e.L);await grantAt(B,'other','SetAccountRole',EB.L);
const role=(who,X,E,role_key,account_id,over={})=>as(who,tx=>tx`SELECT * FROM api.set_account_role(${S(who)},${X.T}::uuid,${tx.json({entity_id:E.E,role_key,account_id,expected_revision:0,effective_from:iso(-1000),...over})},${key('role')})`);
// a later account of a role: reviewed by two others first (C-312), then in force after `ms`
const RO=accountRoles(H);await RO.open(A,['setter']);
const reRole=async(E,role_key,account_id,ms,over={})=>{const q={entity_id:E.E,role_key,account_id,expected_revision:1,effective_from:iso(ms),...over};await RO.change('setter',A,q);await sleep(Math.max(0,Date.parse(q.effective_from)-Date.now()+50));};
await role('setter',A,EA,'STOCK_COUNT_DIFFERENCE',ACC.DIFF);await role('other',B,EB,'STOCK_COUNT_DIFFERENCE',ACCB.DIFF);
const method=async(X,version,from='2025-01-01T00:00:00Z')=>{const id=uuid();await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
  await tx`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
    VALUES (${id},${X.T},'method_version_ref',${version},${X.R},'v1',${uuid()},${'d'.repeat(64)},${uuid()},${from},NULL)`;});return id;};
const MREF=await method(A,'moving-average/1'),MREFB=await method(B,'moving-average/1');
const stockIn=async(item,qty,val,{X=A,E=EA,Bz=BA,loc=LA,inv=ACC.INV,eq=ACC.EQ,uom=U.kg,pol=POL,m=MREF,dir='RECEIPT'}={})=>{const id=uuid();
  await admin`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state) VALUES (${id},${X.T},1,now(),now(),'inv.movement',${id},${'0'.repeat(64)},${P.setter},now(),now(),'RECORDED')`;
  return (await admin`SELECT api._post_stock_movement(${X.T}::uuid,${id}::uuid,'m1',${pol}::uuid,now(),${admin.json({direction:dir,entity_id:E.E,business_id:Bz.id,location_id:loc,item_id:item,qty:String(qty),uom_id:uom,inventory_account_id:inv,offset_account_id:eq,method_version_ref:m,...(dir==='RECEIPT'?{value:String(val)}:{})})}::jsonb,NULL::uuid) r`)[0].r;};
await sleep(900);
const stockOut=(item,qty,over={})=>stockIn(item,qty,0,{dir:'ISSUE',...over});
await stockIn(I.flour,100,5000);await stockIn(I.flour,20,1300,{loc:LAb});await stockIn(I.sugar,50,4525);await stockIn(I.rice,40,2400);await stockIn(I.ghee,10,9000);await stockIn(I.salt,30,300);await stockIn(I.oil,100,20000);await stockIn(I.yeast,3,10);await stockIn(I.paused,5,50);
await setProfile('setter',A.T,{business_id:BA.id,item_id:I.paused,expected_revision:1,effective_from:iso(300),state:'SUSPENDED'});
const [{id:DEFB}]=await admin`SELECT d.id FROM api._default_approval_route(${B.T}::uuid) d`;
await stockIn(IB,10,70,{X:B,E:EB,Bz:BB,loc:LB,inv:ACCB.INV,eq:ACCB.EQ,uom:UB,pol:DEFB,m:MREFB});await stockIn(I.flour,10,800,{E:EA2,Bz:BX,loc:LX,inv:ACC.INVX,eq:ACC.EQX});await stockIn(I.salt,5,60,{loc:LA2});await sleep(500);
const accOf=async(item,loc=LA)=>(await admin`SELECT id FROM inv.stock_account WHERE item_id=${item} AND location_id=${loc}`)[0]?.id;
const C={};for(const k of ['flour','sugar','rice','ghee','salt','oil','yeast','paused'])C[k]=await accOf(I[k]);const CLB={flour:await accOf(I.flour,LAb)},C2={salt:await accOf(I.salt,LA2)},CX=await accOf(I.flour,LX),CB=await accOf(IB,LB);

const O=(account_id,qty,over={})=>({account_id,observed_qty:String(qty),uom_id:U.kg,...over});
const Q=async(obs,{no={},...over}={})=>{const evidence_ids=over.evidence_ids??[await sheet('COUNT',no)];return CQ(obs,{snapshot_at:iso(-5),...over,evidence_ids});};
const discs=async v=>admin`SELECT d.id, o.line_no::int n, trim_scale(d.signed_base_delta)::text q FROM inv.count_discrepancy d JOIN inv.count_observation o ON o.id=d.observation_id WHERE o.parent_id=${v.result_id} ORDER BY o.line_no`;
const proj=async v=>(await admin`SELECT result_projection p FROM ops.command_receipt WHERE id=${v.command_receipt_id}`)[0].p;
const planOf=(q,X=A)=>admin`SELECT api._count_adjustment_plan(${X.T}::uuid,api._count_adjustment_request(${admin.json(q)}::jsonb)) AS p`.then(r=>r[0].p);
const vote=(r,X,id,d='APPROVE')=>as(r,tx=>tx`SELECT * FROM api.cast_review(${S(r)},${X.T}::uuid,${id}::uuid,${d},'synthetic independent review')`);
// asks for an approval of exactly q and returns q with its review
const allow=async(q,amount,{X=A,requester=X===A?'head':'owner',reviewers=['rev1','rev2'],digest,currency='XTS'}={})=>{const g=digest??(await planOf(q,X)).effect_digest;
  const id=one(await as(requester,tx=>tx`SELECT * FROM api.request_effect_approval(${S(requester)},${X.T}::uuid,${X.R}::uuid,'ApproveCountAdjustment',${String(amount)},${currency},${g},${new Date(Date.now()+DAY)},NULL)`)).request_id;let d;for(const r of reviewers)d=one(await vote(r,X,id));return {...q,review_id:d.decision_id};};
const at=async(account)=>(await admin`SELECT trim_scale(coalesce(sum(CASE WHEN m.to_account_id=${account} THEN m.qty ELSE -m.qty END),0))::text q FROM inv.movement m WHERE ${account} IN (m.to_account_id,m.from_account_id)`)[0].q;
const books=v=>admin`SELECT m.movement_slot s, trim_scale(m.qty)::text q, m.to_account_id IS NOT NULL inb, coalesce(m.to_account_id,m.from_account_id) acc, m.occurred_at ats, trim_scale(c.base_value)::text v, c.method_version_ref m, j.policy_version_id p,
    (SELECT string_agg(CASE WHEN l.debit_base>0 THEN 'D' ELSE 'C' END||':'||l.account_id::text||':'||trim_scale(l.debit_base+l.credit_base)::text||':'||(l.business_id=s.business_id AND l.site_id=s.id)::text,',' ORDER BY l.debit_base DESC) FROM fin.journal_line l WHERE l.journal_id=j.id) jl
  FROM ops.command_receipt r JOIN inv.movement m ON m.occurrence_id=r.occurrence_id JOIN inv.stock_account a ON a.id=coalesce(m.from_account_id,m.to_account_id) JOIN org.location lo ON lo.id=a.location_id JOIN org.site s ON s.id=lo.site_id JOIN fin.cost_layer c ON c.movement_id=m.id
    JOIN fin.journal j ON j.occurrence_id=m.occurrence_id AND j.effect_slot='inv.movement:'||m.movement_slot WHERE r.id=${v.command_receipt_id} ORDER BY m.movement_slot`;

// ======================================================================== the worked example of a count
let W;
await test('EK-03',async(o,ok)=>{
  // flour 100 kg on the books, 98.5 counted in kg; sugar 50, exactly 50 counted in grams; rice 40, one bag of 40 and nothing more; ghee 10, 10.25 counted
  const q=await Q([O(C.flour,'98.5'),O(C.sugar,'50000',{uom_id:U.g}),O(C.rice,1,{uom_id:U.bag}),O(C.ghee,'10.25')]),k=key('first');let v;
  const x=await nw(async()=>{v=await count('shop',A,q,k);});o.out=x.out;o.changed=x.changed;W={q,k,v};ok(x.out==='OK'&&v.replayed===false&&Number(v.audit_seq)>0,'recorded');
  ok(effect(x.changed)==='count_session:1,count_observation:4,serial_count_snapshot:4,count_discrepancy:2,command_receipt:1,occurrence:1,audit_record:1','exactly: 1 count, 4 lines with their snapshots, 2 discrepancies, 1 command receipt, occurrence and audit row; no stock, no journal, no approval');
  ok(Object.keys(x.changed).every(t=>[...WRITES,'iam.scope_decision','iam.authority_decision'].includes(t)),'and nothing else ('+Object.keys(x.changed).join(',')+')');
  o.lines=await admin`SELECT o.line_no::int n, trim_scale(o.observed_qty)::text q, trim_scale(o.base_qty)::text b, trim_scale(s.expected_base_qty)::text e, s.tracking_kind t, s.account_id=o.account_id same, s.base_uom_id=${U.kg} kg, s.account_version=a.version av, s.captured_at>=c.snapshot_at cap, s.movement_watermark=(api._stock_account_state(${A.T}::uuid,o.account_id)).watermark wm, trim_scale(d.signed_base_delta)::text d, d.kind k, d.comparison_version::int cv, d.basis_hash bh
      FROM inv.count_observation o JOIN inv.count_session c ON c.id=o.parent_id JOIN inv.serial_count_snapshot s ON s.observation_id=o.id JOIN inv.stock_account a ON a.id=o.account_id LEFT JOIN inv.count_discrepancy d ON d.observation_id=o.id AND d.snapshot_id=s.id WHERE o.parent_id=${v.result_id} ORDER BY o.line_no`;
  ok(o.lines.map(l=>[l.n,l.q,l.b,l.e,l.d].join('=')).join()==='1=98.5=98.5=100=-1.5,2=50000=50=50=,3=1=40=40=,4=10.25=10.25=10=0.25','counted, in the base unit, what the books held, the difference');
  ok(o.lines.every(l=>l.t==='NON_SERIAL'&&l.same&&l.kg&&l.av&&l.cap&&l.wm&&(l.d===null||(l.k==='QUANTITY'&&l.cv===1&&/^[0-9a-f]{64}$/.test(l.bh)))),'each line with the watermark of its own account');
  const [r]=await admin`SELECT c.state, c.location_id=${LA} loc, c.snapshot_at=${q.snapshot_at}::timestamptz snap, c.observer_id=${P.shop} obs, c.evidence_id=${q.evidence_ids[0]} ev, c.sheet_no sn, o.origin_namespace ns, o.origin_id=c.id::text oid, o.occurred_at=c.snapshot_at occ, o.actor_id=${P.shop} actor, r.scope_id=${SA.scope} scope, r.contract_version cv, a.scope_id=${SA.scope} ascope, a.seq::text seq
      FROM inv.count_session c JOIN ops.command_receipt r ON r.id=${v.command_receipt_id} JOIN ops.occurrence o ON o.id=r.occurrence_id JOIN aud.audit_record a ON a.subject_id=c.id WHERE c.id=${v.result_id}`;o.row=r;
  ok(r.state==='OBSERVED'&&r.loc&&r.snap&&r.obs&&r.ev&&r.sn.startsWith('SH-')&&r.ns==='inv.count_session'&&r.oid&&r.occ&&r.actor&&r.scope&&r.cv==='c31.record-count.synthetic.r1'&&r.ascope&&r.seq===String(v.audit_seq),'the count: place, moment, person, sheet, everything at the shop\'s scope');
  const p=o.proj=await proj(v),d=await discs(v);ok(Object.keys(p).sort().join()==='count_id,discrepancy_ids,site_id,state'&&p.count_id===v.result_id&&p.discrepancy_ids.join()===d.map(z=>z.id).join(),'the stored result names the count and what differs, no quantity');
  ok(Object.keys(v).sort().join()==='audit_seq,command_receipt_id,replayed,result_id','the caller is told no quantity of the books');
  o.stock=[await at(C.flour),await at(C.ghee)].join();ok(o.stock==='100,10','the books are as before');
});

// ======================================================================== shape of a count
await test('EK-04',async(o,ok)=>{
  const g=await Q([O(C.salt,30)]),l=g.observations[0],cut=(x,k)=>Object.fromEntries(Object.entries(x).filter(([z])=>z!==k)),ln=over=>({...g,observations:[{...l,...over}]});
  const bad={array:[],extra:{...g,note:'x'},book:ln({expected_qty:'5'}),no_place:cut(g,'location_id'),no_moment:cut(g,'snapshot_at'),no_sheet:cut(g,'evidence_ids'),place:{...g,location_id:'x'},moment:{...g,snapshot_at:'2026-13-01T00:00:00Z'},moment_zone:{...g,snapshot_at:'2026-01-01T00:00:00'},moment_type:{...g,snapshot_at:5},
    sheets_none:{...g,evidence_ids:[]},sheets_type:{...g,evidence_ids:g.evidence_ids[0]},sheets_bad:{...g,evidence_ids:['x']},none:{...g,observations:[]},type:{...g,observations:{}},many:{...g,observations:Array.from({length:1001},()=>({...l,account_id:uuid()}))},line_type:{...g,observations:['x']},same_account:{...g,observations:[l,{...l,observed_qty:'1'}]},
    no_account:{...g,observations:[cut(l,'account_id')]},account:ln({account_id:7}),unit:ln({uom_id:null}),no_qty:{...g,observations:[cut(l,'observed_qty')]},minus:ln({observed_qty:'-1'}),number:ln({observed_qty:1}),lead:ln({observed_qty:'01'}),exp:ln({observed_qty:'1e3'}),decimals:ln({observed_qty:'1.0000000000001'}),big:ln({observed_qty:'1'+'0'.repeat(26)})};
  o.bad={};for(const [k,q] of Object.entries(bad)){const x=await nw(()=>count('shop',A,q));o.bad[k]=x.out;ok(x.out===BADC&&empty(x.changed),k+': 23514, nothing written');}
  for(const [k,ik] of [['key_empty',''],['key_space','a b'],['key_null',null]]){o[k]=await refusal(()=>count('shop',A,g,ik));ok(o[k]===BADC,k+': refused');}
  o.held={};for(const [k,q] of [['serial_ids',ln({serial_ids:[uuid()]})],['evidence_ref',ln({evidence_ref:uuid()})],['a second evidence_id',{...g,evidence_ids:[...g.evidence_ids,uuid()]}]]){const x=await nw(()=>count('shop',A,q));o.held[k]=x.out;ok(x.out.startsWith('55000:HELD: COUNT_MEMBER_HELD: RecordCount r1 does not carry '+k)&&effect(x.changed)===NONE,k+': HELD by name');}
  const k=key('same'),v1=await count('shop',A,ln({observed_qty:'30.00',serial_ids:null}),k),v2=await count('shop',A,ln({observed_qty:'30'}),k);o.equal=v2.replayed;ok(v2.replayed&&v1.result_id===v2.result_id,'30.00 and 30, an absent and a null member: one request');ok((await discs(v1)).length===0,'the same as the books: no discrepancy');
});

// ======================================================================== authority of a count
await test('EK-05',async(o,ok)=>{
  const q=await Q([O(C.salt,30)]);
  const u=await nw(()=>w.begin(tx=>tx`SELECT * FROM api.record_count(${S('shop')},${A.T}::uuid,${tx.json(q)},${key('u')})`));o.unbound=u.out;ok(u.out===UNBOUND&&empty(u.changed),'an unbound subject: 42501');
  o.unbound_shape=await refusal(()=>w.begin(tx=>tx`SELECT * FROM api.record_count(${S('shop')},${A.T}::uuid,'[]'::jsonb,${key('u')})`));ok(o.unbound_shape===UNBOUND,'also before the shape');
  for(const [k,f] of [['no_grant',()=>count('setter',A,q)],['root_only',()=>count('nob',A,q)],['other_shop',()=>count('shop2',A,q)],['unknown_sheet',()=>count('shop',A,{...q,evidence_ids:[uuid()]})],['unknown_sheet_no_grant',()=>count('setter',A,{...q,evidence_ids:[uuid()]})],['tenant_b',()=>count('other',B,q)],['b_in_a',()=>count('other',A,q)]]){
    const x=await nw(f);o[k]=x.out;ok(x.out===AUTH&&empty(x.changed),k+': one and the same 42501, nothing written');}
  o.halted={};for(const [k,who,fn,z] of [['count','shop','record_count',q],['adjust','head','approve_count_adjustment',AQ(uuid(),[uuid()])]]){let r;await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE sas.tenant SET state='SUSPENDED' WHERE id=${A.T}`;await tx`SET LOCAL session_replication_role=origin`;
    r=await refusal(async()=>{await as(who,t=>t`SELECT * FROM api.${t(fn)}(${S(who)},${A.T}::uuid,${t.json(z)},${key('t')})`,{begin:f=>tx.savepoint(f)});});throw ROLL;}).catch(e=>{if(e!==ROLL)throw e;});o.halted[k]=r;ok(r==='55000:HELD: tenant not ACTIVE',k+': a stopped tenant: HELD');}
  {let r;await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`DELETE FROM sas.action_work_class WHERE action_key='RecordCount'`;await tx`SET LOCAL session_replication_role=origin`;
    r=await refusal(async()=>{await as('shop',z=>z`SELECT * FROM api.record_count(${S('shop')},${A.T}::uuid,${z.json(q)},${key('wc')})`,{begin:f=>tx.savepoint(f)});});throw ROLL;}).catch(e=>{if(e!==ROLL)throw e;});o.no_class_record_count=r;ok(r.startsWith('55000:HELD: resource admission'),'RecordCount asks the resource gate');}
  {let r;await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`DELETE FROM sas.action_work_class WHERE action_key='ApproveCountAdjustment'`;await tx`SET LOCAL session_replication_role=origin`;
    r=await refusal(async()=>{await as('head',z=>z`SELECT * FROM api.approve_count_adjustment(${S('head')},${A.T}::uuid,${z.json(AQ(uuid(),[uuid()]))},${key('wc')})`,{begin:f=>tx.savepoint(f)});});throw ROLL;}).catch(e=>{if(e!==ROLL)throw e;});o.no_class_approve_count_adjustment=r;ok(r.startsWith('55000:HELD: resource admission'),'ApproveCountAdjustment asks the resource gate');}
  o.after=(await nw(()=>count('shop',A,q))).out;ok(o.after==='OK','the same request by the shop\'s own keeper');
});

// ======================================================================== sheet, place, moment and lines of a count
await test('EK-06',async(o,ok)=>{
  let x;const run=async(obs,over)=>{const q=await Q(obs,over);return nw(()=>withDetail(()=>count('head',A,q)));},ok30=()=>[O(C.salt,30)];
  for(const [k,over,want] of [['issue_sheet',{evidence_ids:[await sheet('ISSUE')]},'23514:stock_sheet_of_another_kind'],['used',{evidence_ids:W.q.evidence_ids},'23505:stock_sheet_already_used'],['other_shop',{location_id:LA2},'23503:stock_location_unknown'],['unknown_place',{location_id:uuid()},'23503:stock_location_unknown'],
    ['future',{snapshot_at:iso(60_000)},'23514:count_moment_in_future'],['before_shop',{snapshot_at:iso(-DAY)},'23514:stock_site_not_active']]){x=await run(ok30(),over);o[k]=x.out;ok(x.out===want&&effect(x.changed)===NONE,k+': '+want);}
  x=await run(ok30(),{no:{sheet_no:'NO-1'}});ok(x.out==='OK','the number NO-1');x=await run(ok30(),{no:{sheet_no:'NO-1'}});o.number=x.out;ok(x.out==='23505:stock_sheet_no_already_recorded','the same number again at the same shop');
  x=await run([O(C2.salt,5)],{location_id:LA2,no:{s:SA2,sheet_no:'NO-1'}});o.number_elsewhere=x.out;ok(x.out==='OK','at another shop it is another sheet');
  const m=iso(-30);x=await run(ok30(),{snapshot_at:m});ok(x.out==='OK','one moment');x=await run(ok30(),{snapshot_at:m});o.moment=x.out;ok(x.out==='23505:count_already_recorded_for_moment','the same place at the same moment twice');
  for(const [k,l,want] of [['unknown_account',O(uuid(),1),'23503:count_account_unknown'],['other_place',O(CLB.flour,1),'23503:count_account_unknown'],['other_entity',O(CX,1),'23503:count_account_unknown'],['tenant_b',O(CB,1),'23503:count_account_unknown'],['unit',O(C.sugar,1,{uom_id:uuid()}),'23503:stock_unit_unknown'],['decimals',O(C.sugar,'0.0001'),'23514:stock_qty_precision'],
    ['no_way_back',O(C.sugar,1,{uom_id:U.back}),'23514:stock_conversion_missing'],['third',O(C.sugar,1,{uom_id:U.third}),'23514:stock_conversion_inexact']]){x=await run([O(C.salt,30),l]);o[k]=x.out;ok(x.out===want+' [2]'&&effect(x.changed)===NONE,k+': '+want+', line 2 named, nothing written');}
  // goods that move after the counting
  const q=await Q([O(C.salt,30),O(C.oil,100)]),q2=await Q([O(C.salt,30)],{snapshot_at:iso(-3)});await stockOut(I.oil,1,{eq:ACC.DIFF});x=await nw(()=>withDetail(()=>count('shop',A,q)));o.moved=x.out;ok(x.out.startsWith('55000:HELD: COUNT_STOCK_MOVED')&&x.out.endsWith('[2]')&&effect(x.changed)===NONE,'one of the goods moved after the moment: HELD, its line named, nothing written');
  x=await nw(()=>count('shop',A,q2));o.others_moved=x.out;ok(x.out==='OK','goods of another stock moved: no matter');
  x=await run([O(C.oil,99)]);o.again=x.out;ok(x.out==='OK','counted again after the movement');
  x=await run([O(C.paused,4)]);o.paused=x.out;ok(x.out==='OK','an item set aside can still be counted');
  // a movement written before the moment but dated after it, and one dated before but written after it
  const late=async f=>{let r;const z=await Q([O(C.yeast,3)]);await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await f(tx,z);await tx`SET LOCAL session_replication_role=origin`;r=await refusal(()=>as('shop',t=>t`SELECT * FROM api.record_count(${S('shop')},${A.T}::uuid,${t.json(z)},${key('l')})`,{begin:g=>tx.savepoint(g)}));throw ROLL;}).catch(e=>{if(e!==ROLL)throw e;});return r;};
  o.dated_after=await late((tx,z)=>tx`UPDATE inv.movement SET occurred_at=${z.snapshot_at}::timestamptz+interval '1 second' WHERE to_account_id=${C.yeast}`);o.written_after=await late((tx,z)=>tx`UPDATE inv.movement SET created_at=${z.snapshot_at}::timestamptz+interval '1 second', updated_at=${z.snapshot_at}::timestamptz+interval '1 second' WHERE to_account_id=${C.yeast}`);o.at_moment=await late((tx,z)=>tx`UPDATE inv.movement SET occurred_at=${z.snapshot_at}::timestamptz WHERE to_account_id=${C.yeast}`);
  ok(o.dated_after.startsWith('55000:HELD: COUNT_STOCK_MOVED')&&o.written_after.startsWith('55000:HELD: COUNT_STOCK_MOVED')&&o.at_moment==='OK','dated after the moment or written after it: HELD; exactly at the moment: before it');
});

// ======================================================================== the worked example of a difference
let WA;
await test('EK-07',async(o,ok)=>{
  // flour: the shop's stock is 122 kg for 6300 (52.5 a kilo), 1.5 kg are missing: 78.75. ghee: 10 kg for 9000, 0.25 kg too much: 225
  const d=await discs(W.v),q0=AQ(W.v.result_id,d.map(z=>z.id).reverse());let x=await nw(()=>adjust('head',A,q0));o.unapproved=x.out;ok(x.out.startsWith('55000:HELD: COUNT_APPROVAL_HELD')&&effect(x.changed)===NONE,'without an approval: HELD, nothing written');
  const q=await allow(q0,'303.75'),k=key('a1');let v;x=await nw(async()=>{v=await adjust('head',A,q,k);});o.out=x.out;o.changed=x.changed;WA={q,k,v};
  ok(x.out==='OK'&&effect(x.changed)==='count_adjustment:1,count_adjustment_line:2,movement:2,cost_layer:2,journal:2,journal_line:4,command_receipt:1,occurrence:1,audit_record:1,effect_enforcement:1','one adjustment of two lines, each with its movement and journal, the approval spent once');
  const m=o.moves=await books(v);ok(m.map(r=>[r.s,r.inb,r.q,r.v].join('=')).join()==='inv.count_discrepancy:1=false=1.5=78.75,inv.count_discrepancy:4=true=0.25=225','fewer: out at the average; more: in at the average');
  ok(m[0].jl===`D:${ACC.DIFF}:78.75:true,C:${ACC.INV}:78.75:true`&&m[1].jl===`D:${ACC.INV}:225:true,C:${ACC.DIFF}:225:true`,'Dr difference / Cr inventory, and the other way round, on the business and the shop');
  ok(m.every(r=>r.p===POL&&r.m===MREF&&r.ats.toISOString()===W.q.snapshot_at)&&m[0].acc===C.flour&&m[1].acc===C.ghee,'dated the moment of the count, on exactly the counted accounts, under the policy of the approval');
  o.stock=[await at(C.flour),await at(CLB.flour),await at(C.ghee)].join();ok(o.stock==='98.5,20,10.25','the books hold what was counted, the other place is as before');
  o.pool=(await admin`SELECT trim_scale(qty)::text q, trim_scale(value)::text v FROM api._stock_pool_totals(${A.T}::uuid,${EA.E}::uuid,${BA.id}::uuid,${I.ghee}::uuid,${SA.id}::uuid)`)[0];ok(o.pool.q==='10.25'&&o.pool.v==='9225','the average is still 900 a kilo');
  o.lines=await admin`SELECT l.discrepancy_id=ANY(${d.map(z=>z.id)}::uuid[]) mine, l.approved_basis_hash=d.basis_hash bh, l.signed_base_delta=d.signed_base_delta sd, l.review_id=${q.review_id} rv, j.occurrence_id=m.occurrence_id AND j.effect_slot='inv.movement:'||m.movement_slot pair FROM inv.count_adjustment_line l JOIN inv.count_discrepancy d ON d.id=l.discrepancy_id JOIN inv.movement m ON m.id=l.movement_id JOIN fin.journal j ON j.id=l.journal_id WHERE l.adjustment_id=${v.result_id}`;
  ok(o.lines.length===2&&o.lines.every(l=>l.mine&&l.bh&&l.sd&&l.rv&&l.pair),'each line: its discrepancy, the approved basis, its review, its own movement and journal');
  const p=o.proj=await proj(v);ok(p.adjustment_id===v.result_id&&p.state==='APPROVED'&&p.count_id===W.v.result_id&&p.total==='303.75'&&p.approved_ceiling==='303.75'&&p.policy_version_id===POL&&p.movement_ids.length===2,'the stored result: both differences without sign');
  const [r]=await admin`SELECT a.state, a.reason=${q.reason} why, c.scope_id=${A.R} root, c.contract_version cv, u.seq::text seq, o.actor_id=${P.head} who FROM inv.count_adjustment a JOIN ops.command_receipt c ON c.occurrence_id=a.occurrence_id JOIN ops.occurrence o ON o.id=a.occurrence_id JOIN aud.audit_record u ON u.subject_id=a.id WHERE a.id=${v.result_id}`;ok(r.state==='APPROVED'&&r.why&&r.root&&r.cv==='c209.approve-count-adjustment.synthetic.r1'&&r.seq===String(v.audit_seq)&&r.who,'its row, receipt and audit record');
});

// ======================================================================== the approval of a difference
const counted=async(obs,who='shop',over={})=>{const v=await count(who,A,await Q(obs,over));return {v,d:(await discs(v)).map(z=>z.id)};};
await test('EK-08',async(o,ok)=>{
  const HOLD='55000:HELD: COUNT_APPROVAL_HELD',try1=(q,who='head')=>nw(()=>adjust(who,A,q));let x;
  // sugar 90.5 a kilo, 1 missing; rice 60 a kilo, 1 too much: 150.5 without sign, 30.5 with it
  const {v,d}=await counted([O(C.sugar,49),O(C.rice,41)]),q=AQ(v.result_id,d);
  x=await try1(await allow(q,'200',{reviewers:['rev1']}));o.one_vote=x.out;ok(x.out.startsWith(HOLD),'one of two votes: HELD');
  x=await try1(await allow(q,'200',{digest:'f'.repeat(64)}));o.digest=x.out;ok(x.out.startsWith(HOLD),'an approval of something else');
  x=await try1(await allow(q,'150.49'));o.above=x.out;ok(x.out.startsWith('55000:HELD: COUNT_ABOVE_APPROVAL_HELD: the differences are worth 150.5 now, more than the approved 150.49')&&effect(x.changed)===NONE,'a gain does not hide a loss: one cent more than approved is HELD, nothing written, nothing spent');
  const a=await allow(q,'150.5');
  for(const [k,over] of [['reason',{reason:q.reason+'.'}],['part',{discrepancy_ids:[d[0]]}],['review',{review_id:uuid()}],['review_of_another',{review_id:WA.q.review_id}]]){x=await try1({...a,...over});o['other_'+k]=x.out;ok(x.out.startsWith(HOLD)&&effect(x.changed)===NONE,'another '+k+' than approved: HELD');}
  x=await try1(a,'shop');o.counter=x.out;ok(x.out==='23514:count_adjustment_by_the_counter'&&effect(x.changed)===NONE,'the person who counted cannot book the difference');
  x=await try1(a,'rev1');o.reviewer=x.out;ok(x.out==='C1E01:enforcement_held:APPROVAL_INVALID','nor a reviewer');
  x=await try1({...a,discrepancy_ids:[...d].reverse()});o.exact=x.out;ok(x.out==='OK','worth exactly the approved amount, the discrepancies in another order: booked');
  await grantAt(A,'rev1','RecordCount',SA.scope);await grantAt(A,'rev1','OpenEvidenceIntent',SA.scope);const own=await count('rev1',A,await Q([O(C.sugar,48)])),dq=AQ(own.result_id,(await discs(own)).map(z=>z.id));x=await try1(await allow(dq,'200'));o.voter_counted=x.out;ok(x.out==='23514:count_adjustment_approved_by_the_counter'&&effect(x.changed)===NONE,'an approval by the person who counted does not carry it');
  const c2=await counted([O(C.sugar,48)]);x=await try1(await allow(AQ(c2.v.result_id,c2.d),'200',{currency:'XXX'}));o.currency=x.out;ok(x.out==='C1E01:enforcement_held:APPROVAL_INVALID','an approval in another currency');
  const no=await allow(AQ(c2.v.result_id,c2.d,{reason:'synthetic: refused'}),'200',{reviewers:[]}).catch(()=>null);o.no=no;ok(no===null,'no vote at all: there is no review to name');
});

// ======================================================================== the rest of a difference
for(const a of ['ReverseStockMovement','DefineFiscalPeriod'])await A.grant('clerk',a);
{const r=await refusal(()=>as('owner',tx=>tx`SELECT api.register_action(${S('owner')},${A.T}::uuid,${A.R}::uuid,'ReverseStockMovement'::text,'NONMONETARY'::text)`));if(r!=='OK')throw new Error('register_action: '+r);}
const askReverse=async m=>{const pl={movement_id:m,reason:'synthetic: counted wrongly',evidence_id:W.q.evidence_ids[0]};
  const r=await as('clerk',tx=>tx`SELECT * FROM api.request_action(${S('clerk')},${A.T}::uuid,${A.R}::uuid,'ReverseStockMovement'::text,${tx.json(pl)}::jsonb,'synthetic correction'::text,'{}'::uuid[],NULL::bigint,${new Date(Date.now()+DAY)}::timestamptz,${key('ask')}::text)`.then(one));let d;
  for(const who of ['rev1','rev2']){const [i]=await admin`SELECT r.version::int v, r.payload_hash::text h, s.id stage, s.stage_key sk, s.policy_version_id route FROM pol.action_request r JOIN pol.approval_stage_assignment s ON (s.tenant_id,s.request_id)=(r.tenant_id,r.id) WHERE r.id=${r.request_id} ORDER BY s.stage_order LIMIT 1`;
    d=await as(who,tx=>tx`SELECT * FROM api.review_action(${S(who)},${A.T}::uuid,${r.request_id}::uuid,'APPROVE','synthetic independent review','{}'::uuid[],${i.v}::bigint,${i.sk},${i.h},${i.route}::uuid,${i.stage}::uuid,${key('rv')})`.then(one));}
  return {...pl,review_id:d.review_id};};
const applyReverse=(q,k=key('rev'))=>as('clerk',tx=>tx`SELECT * FROM api.reverse_stock_movement(${S('clerk')},${A.T}::uuid,${tx.json(q)},${k})`.then(one));
const reverseAll=async v=>{for(const m of (await proj(v)).movement_ids)await applyReverse(await askReverse(m));};
await test('EK-09',async(o,ok)=>{
  const {v,d}=await counted([O(C.oil,98),O(C.sugar,48)]),g=AQ(v.result_id,d),cut=k=>Object.fromEntries(Object.entries(g).filter(([z])=>z!==k));let x;
  const bad={array:[],extra:{...g,value:'5'},no_count:cut('count_id'),no_ids:cut('discrepancy_ids'),no_review:cut('review_id'),no_reason:cut('reason'),count:{...g,count_id:'x'},review:{...g,review_id:null},ids_none:{...g,discrepancy_ids:[]},ids_type:{...g,discrepancy_ids:d[0]},ids_bad:{...g,discrepancy_ids:['x']},ids_twice:{...g,discrepancy_ids:[d[0],d[0]]},
    ids_many:{...g,discrepancy_ids:Array.from({length:1001},()=>uuid())},reason:{...g,reason:''},blank:{...g,reason:' \n '},reason_long:{...g,reason:'x'.repeat(4001)},reason_type:{...g,reason:5}};
  o.bad={};for(const [k,q] of Object.entries(bad)){x=await nw(()=>adjust('head',A,q));o.bad[k]=x.out;ok(x.out===BADA&&empty(x.changed),k+': 23514, nothing written');}
  o.unbound=await refusal(()=>w.begin(tx=>tx`SELECT * FROM api.approve_count_adjustment(${S('head')},${A.T}::uuid,'[]'::jsonb,${key('u')})`));ok(o.unbound===UNBOUND,'an unbound subject first');
  for(const [k,f] of [['no_grant',()=>adjust('setter',A,g)],['site_only',()=>adjust('shop2',A,g)],['b_in_a',()=>adjust('other',A,g)]]){x=await nw(f);o[k]=x.out;ok(x.out===AUTH&&empty(x.changed),k+': 42501');}
  for(const [k,q,want] of [['unknown_count',{...g,count_id:uuid()},'23503:count_unknown'],['unknown_id',{...g,discrepancy_ids:[d[0],uuid()]},'23503:count_discrepancy_unknown'],['of_another_count',{...g,discrepancy_ids:[(await discs(W.v))[0].id]},'23503:count_discrepancy_unknown']]){x=await nw(()=>adjust('head',A,q));o[k]=x.out;ok(x.out===want&&effect(x.changed)===NONE,k+': '+want);}
  o.tenant_b=(await nw(()=>adjust('other',B,g))).out;ok(o.tenant_b==='23503:count_unknown','a count of tenant A is unknown in tenant B');
  // one discrepancy now, the other later; none twice
  const one1=await allow(AQ(v.result_id,[d[1]]),'100');x=await nw(()=>adjust('head',A,one1));o.part=x.out;ok(x.out==='OK','one difference of the count');
  x=await nw(()=>adjust('head',A,one1));o.twice=x.out;ok(x.out==='23505:count_discrepancy_already_adjusted'&&effect(x.changed)===NONE,'not a second time');
  // goods moved between the count and the approval's use
  const rest=await allow(AQ(v.result_id,[d[0]]),'1000');await stockIn(I.oil,1,200);x=await nw(()=>withDetail(()=>adjust('head',A,rest)));o.moved=x.out;ok(x.out.startsWith('55000:HELD: COUNT_STOCK_MOVED')&&x.out.endsWith('[1]')&&effect(x.changed)===NONE,'the counted stock moved since: HELD, count again');
  // two counts of one stock: the first booked difference makes the second old
  const c1=await counted([O(C.salt,29)]),c2=await counted([O(C.salt,28)]),a2=await allow(AQ(c2.v.result_id,c2.d),'100');x=await nw(async()=>adjust('head',A,await allow(AQ(c1.v.result_id,c1.d),'100')));ok(x.out==='OK','the first count');x=await nw(()=>adjust('head',A,a2));o.second_count=x.out;ok(x.out.startsWith('55000:HELD: COUNT_STOCK_MOVED'),'the second one is old now');
  // nothing on the books: no average
  await stockOut(I.yeast,3,{eq:ACC.DIFF});const c3=await counted([O(C.yeast,1)]);x=await nw(async()=>withDetail(async()=>adjust('head',A,await allow(AQ(c3.v.result_id,c3.d),'100'))));o.no_average=x.out;ok(x.out.startsWith('55000:HELD: COUNT_SURPLUS_NO_AVERAGE'),'goods where the books hold none: HELD');
  // more at an emptied place while the shop still holds some elsewhere: the shop's average
  await stockIn(I.yeast,4,'10');await stockOut(I.yeast,4,{eq:ACC.DIFF});await stockIn(I.yeast,3,'10',{loc:LAb});const c4=await counted([O(C.yeast,1)]),v4=await adjust('head',A,await allow(AQ(c4.v.result_id,c4.d),'100'));o.other_place=(await books(v4)).map(m=>m.v).join();ok(o.other_place==='3.33333333','10 for 3 kilos: 3.33333333');
  await stockOut(I.yeast,1);await stockOut(I.yeast,3,{loc:LAb});await stockIn(I.yeast,3,'20',{loc:LAb});const c5=await counted([O(C.yeast,1)]),v5=await adjust('head',A,await allow(AQ(c5.v.result_id,c5.d),'100'));o.half_up=(await books(v5)).map(m=>m.v).join();ok(o.half_up==='6.66666667','20 for 3 kilos: 6.66666667, half-up');
  // the other shop paid another price: the surplus is worth the average of the shop it was found in
  await stockIn(I.sugar,10,2000,{loc:LA2});const cs=await counted([O(C.sugar,48.5)]),vs=await adjust('head',A,await allow(AQ(cs.v.result_id,cs.d),'100'));o.own_shop=(await books(vs)).map(m=>m.v).join();ok(o.own_shop==='45.25','0.5 kilo at 90.5, not at an average of both shops');
  // a surplus worth less than the smallest amount the books hold
  await stockIn(I.dust,1000,'0.001');await sleep(20);const cd=await counted([O(await accOf(I.dust),'1000.001')]);x=await nw(async()=>withDetail(async()=>adjust('head',A,await allow(AQ(cd.v.result_id,cd.d),'100'))));o.worthless=x.out;ok(x.out.startsWith('55000:HELD: COUNT_SURPLUS_ZERO_VALUE'),'a millionth a kilo: a gram has no value to book, HELD');
  // everything gone
  const c6=await counted([O(C.yeast,0)]),v6=await adjust('head',A,await allow(AQ(c6.v.result_id,c6.d),'100'));o.zero=[await at(C.yeast),(await books(v6))[0].v];ok(o.zero[0]==='0','nothing found: the place is empty in the books');
  const c7=await counted([O(C.paused,4)]);x=await nw(async()=>adjust('head',A,await allow(AQ(c7.v.result_id,c7.d),'100')));o.paused=[x.out,await at(C.paused)];ok(x.out==='OK'&&o.paused[1]==='4','an item set aside: its difference goes through (194, K-171 (2))');
  // the account of the day of the count
  const c8=await counted([O(C.sugar,47)]);await reRole(EA,'STOCK_COUNT_DIFFERENCE',ACC.DIFF2,1500);const v8=await adjust('head',A,await allow(AQ(c8.v.result_id,c8.d),'200')),c9=await counted([O(C.sugar,46)]),v9=await adjust('head',A,await allow(AQ(c9.v.result_id,c9.d),'100'));
  o.account=[(await books(v8))[0].jl.startsWith(`D:${ACC.DIFF}:`),(await books(v9))[0].jl.startsWith(`D:${ACC.DIFF2}:`)];ok(o.account.every(Boolean),'the account of the day of the count');
  const cx=await count('head',A,await Q([O(CX,9)],{location_id:LX,no:{s:SX}}));x=await nw(async()=>adjust('clerk',A,await allow(AQ(cx.result_id,(await discs(cx)).map(z=>z.id)),'100')));o.no_role=x.out;ok(x.out.startsWith('55000:HELD: ACCOUNT_ROLE_UNASSIGNED: STOCK_COUNT_DIFFERENCE'),'an entity without the account: HELD');
});

// ======================================================================== no reversal
await test('EK-10',async(o,ok)=>{
  const [m]=(await proj(WA.v)).movement_ids;const x=await nw(async()=>applyReverse(await askReverse(m)));o.reverse=x.out;ok(x.out!=='OK'&&!x.changed['inv.movement'],'C-210 does not take a count difference back');
  const c=await counted([O(C.flour,100)]),v=await adjust('head',A,await allow(AQ(c.v.result_id,c.d),'100'));o.back=[await at(C.flour),(await books(v))[0].q];ok(o.back.join()==='100,1.5','a new count corrects it');
});

// ======================================================================== replay and concurrency
await test('EK-11',async(o,ok)=>{
  let r;let x=await nw(async()=>{r=await count('shop',A,W.q,W.k);});ok(x.out==='OK'&&r.replayed===true&&r.result_id===W.v.result_id&&r.command_receipt_id===W.v.command_receipt_id&&r.audit_seq===W.v.audit_seq&&effect(x.changed)===NONE,'a count again with the same key: the stored result, nothing written, although the goods moved since');
  x=await nw(async()=>{r=await adjust('head',A,WA.q,WA.k);});ok(x.out==='OK'&&r.replayed===true&&r.result_id===WA.v.result_id&&r.command_receipt_id===WA.v.command_receipt_id&&r.audit_seq===WA.v.audit_seq&&effect(x.changed)===NONE,'a difference the same');
  // the tenant context of the caller survives: a first call, a replay and the plan of a difference
  const ctx=(who,f)=>as(who,async tx=>{await tx`SELECT set_config('c10.aud_tenant','kept',true)`;await f(tx);return (await tx`SELECT current_setting('c10.aud_tenant') v`)[0].v;},admin);
  o.context=[await ctx('shop',tx=>tx`SELECT * FROM api.record_count(${S('shop')},${A.T}::uuid,${tx.json(W.q)},${W.k})`),await ctx('head',tx=>tx`SELECT * FROM api.approve_count_adjustment(${S('head')},${A.T}::uuid,${tx.json(WA.q)},${WA.k})`)];
  ok(o.context.join()==='kept,kept','the caller\'s own context is given back by a replay');
  for(const [k,f,want] of [['count_payload',()=>count('shop',A,{...W.q,observations:W.q.observations.slice(0,1)},W.k),'different_payload'],['count_actor',()=>count('clerk',A,W.q,W.k),'another_actor'],['adjust_payload',()=>adjust('head',A,{...WA.q,reason:'x'},WA.k),'different_payload'],['adjust_actor',()=>adjust('clerk',A,WA.q,WA.k),'another_actor']]){x=await nw(f);o[k]=x.out;ok(x.out.startsWith('23505:idempotency_key_reused_')&&x.out.endsWith(want)&&effect(x.changed)===NONE,k+': '+want);}
  const pool=item=>`inv.pool:${A.T}:${EA.E}:${BA.id}:${item}:${SA.id}`,gate=async(item,f)=>{const s=session();let p;await s.begin(async tx=>{await tx`SELECT pg_advisory_xact_lock(hashtextextended(${pool(item)},0))`;p=Promise.all(f.map(value));await sleep(900);});await s.end();return p;},brief=t=>t.result_id?'OK':t.slice(0,32);
  const q=await Q([O(C.rice,41)]),k1=key('two'),t1=await gate(I.rice,[()=>count('shop',A,q,k1),()=>count('shop',A,q,k1)]);o.one_key=t1.map(brief);ok(t1[0].result_id&&t1[0].result_id===t1[1].result_id&&t1.filter(t=>t.replayed).length===1,'two calls at once with one key: one count');
  const same=await sheet('COUNT',{who:'shop'}),t2=(await gate(I.rice,[()=>count('shop',A,CQ([O(C.rice,41)],{evidence_ids:[same],snapshot_at:iso(-20)})),()=>count('clerk',A,CQ([O(C.rice,40)],{evidence_ids:[same],snapshot_at:iso(-21)}))])).map(brief).sort();o.one_sheet=t2;ok(t2.join()==='23505:stock_sheet_already_used,OK','one sheet used twice at once: one count');
  const c=await counted([O(C.rice,40)]),a=await allow(AQ(c.v.result_id,c.d),'100'),t3=(await gate(I.rice,[()=>adjust('head',A,a),()=>adjust('clerk',A,a)])).map(brief).sort();o.one_difference=t3;ok(t3.join()==='23505:count_discrepancy_already_,OK'&&await at(C.rice)==='40','one approved difference booked twice at once: once');
  x=await nw(async()=>{r=await adjust('head',A,{...WA.q,discrepancy_ids:[...WA.q.discrepancy_ids].reverse()},WA.k);});o.other_order=x.out;ok(x.out==='OK'&&r.replayed===true&&r.result_id===WA.v.result_id,'the same differences in another order are the same request');
  const cc=await counted([O(C.rice,39)]),aa=await allow(AQ(cc.v.result_id,cc.d),'100'),kk=key('twice'),t4=await gate(I.rice,[()=>adjust('head',A,aa,kk),()=>adjust('head',A,aa,kk)]);o.one_adjust_key=t4.map(brief);ok(t4[0].result_id&&t4[0].result_id===t4[1].result_id&&t4.filter(t=>t.replayed).length===1,'one difference booked by two calls at once with one key: once, both get the answer');
  // a difference waits for a movement in progress and then sees that its count is old
  {const cm=await counted([O(C.rice,38)]),am=await allow(AQ(cm.v.result_id,cm.d),'100'),s=session();let p;await s.begin(async tx=>{const id=uuid();await tx`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state) VALUES (${id},${A.T},1,now(),now(),'inv.movement',${id},${'0'.repeat(64)},${P.setter},now(),now(),'RECORDED')`;
    await tx`SELECT api._post_stock_movement(${A.T}::uuid,${id}::uuid,'m1',${POL}::uuid,now(),${tx.json({direction:'RECEIPT',entity_id:EA.E,business_id:BA.id,location_id:LA,item_id:I.rice,qty:'1',uom_id:U.kg,inventory_account_id:ACC.INV,offset_account_id:ACC.EQ,method_version_ref:MREF,value:'60'})}::jsonb,NULL::uuid)`;p=value(()=>adjust('head',A,am));await sleep(900);});await s.end();
    o.adjust_waits=brief(await p);ok(o.adjust_waits==='55000:HELD: COUNT_STOCK_MOVED: g','a delivery booked in the same moment: the difference is held, not booked on old figures');}
  // the count waits for a movement in progress and then sees it
  const cq=await Q([O(C.rice,40)]),s=session();let p;await s.begin(async tx=>{const id=uuid();await tx`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state) VALUES (${id},${A.T},1,now(),now(),'inv.movement',${id},${'0'.repeat(64)},${P.setter},now(),now(),'RECORDED')`;
    await tx`SELECT api._post_stock_movement(${A.T}::uuid,${id}::uuid,'m1',${POL}::uuid,now(),${tx.json({direction:'RECEIPT',entity_id:EA.E,business_id:BA.id,location_id:LA,item_id:I.rice,qty:'1',uom_id:U.kg,inventory_account_id:ACC.INV,offset_account_id:ACC.EQ,method_version_ref:MREF,value:'60'})}::jsonb,NULL::uuid)`;p=value(()=>count('shop',A,cq));await sleep(900);});await s.end();
  const late=await p;o.beside=late.result_id?'OK':late;ok(o.beside.startsWith('55000:HELD: COUNT_STOCK_MOVED'),'goods were being moved while the count was entered: it waits, sees them and is HELD');
  // two sheets of one place at one moment, entered together: the first holds the moment while the second arrives
  const mm=iso(-15),ma=await Q([O(C.salt,29)],{snapshot_at:mm}),mb=await Q([O(C.salt,29)],{snapshot_at:mm}),ms=session();let mp;await ms.begin(async tx=>{await tx`SELECT pg_advisory_xact_lock_shared(hashtextextended(${'mdm.business_item_profile:'+A.T+':'+BA.id+':'+I.salt},0))`;
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${'inv.pool:'+A.T+':'+EA.E+':'+BA.id+':'+I.salt+':'+SA.id},0))`;mp=Promise.all([ma,mb].map(z=>value(()=>count('shop',A,z))));await sleep(900);});await ms.end();
  o.one_moment=(await mp).map(brief).sort();ok(o.one_moment.filter(z=>z==='OK').length===1&&o.one_moment.some(z=>z.startsWith('23505:count_already_recorded')),'two counts of one place and moment entered together: one, the other is named');
  const qs=[];for(let i=0;i<8;i++)qs.push(await Q(i%2?[O(C.salt,29),O(C.rice,41)]:[O(C.rice,41),O(C.salt,29)]));const t5=await Promise.all(qs.map((z,i)=>value(()=>count(i%3?'shop':'clerk',A,{...z,snapshot_at:iso(-20-7*i)}))));o.crossing=t5.map(brief);ok(t5.every(t=>t.result_id),'eight counts of the same goods in crossing order: no deadlock, all recorded');
  {const qc=await Q([O(C.sugar,'0.1')]),kc=key('ctx'),first=await ctx('shop',tx=>tx`SELECT * FROM api.record_count(${S('shop')},${A.T}::uuid,${tx.json(qc)},${kc})`),vc=await count('shop',A,qc,kc),ad=await allow(AQ(vc.result_id,(await discs(vc)).map(z=>z.id)),'100000');
    o.context_first=[first,await ctx('head',tx=>tx`SELECT api._count_adjustment_plan(${A.T}::uuid,api._count_adjustment_request(${tx.json(ad)}::jsonb))`),await ctx('head',tx=>tx`SELECT * FROM api.approve_count_adjustment(${S('head')},${A.T}::uuid,${tx.json(ad)},${key('ctx')})`)];
    ok(vc.replayed===true&&o.context_first.join()==='kept,kept,kept','and by a first count, the plan of a difference and a first difference');}
});

// ======================================================================== isolation and one writer
await test('EK-12',async(o,ok)=>{
  const vb=await count('other',B,CQ([O(CB,9,{uom_id:UB})],{location_id:LB,snapshot_at:iso(-5),evidence_ids:[await sheet('COUNT',{who:'other',X:B,s:SB})]}));const ab=await allow(AQ(vb.result_id,(await discs(vb)).map(z=>z.id)),'7',{X:B,reviewers:['rev1']});o.self=(await nw(()=>adjust('other',B,ab))).out;ok(o.self==='23514:count_adjustment_by_the_counter','tenant B: the counter does not book');const v=await adjust('owner',B,ab).catch(e=>fmt(e));o.b=v.result_id?(await proj(v)).total:v;const [dr]=await admin`SELECT x.policy_version_id p, x.default_route_id d FROM pol.effect_enforcement x WHERE x.tenant_id=${B.T}`;o.dr=dr;ok(o.b==='7'&&dr?.p===null&&dr?.d===DEFB,'tenant B books its own difference, on the default route with one reviewer');
  for(const t of TABLES){const T=t.split('.')[1],seen=X=>admin.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${X.T},true)`;await tx`SET LOCAL ROLE c10_definer`;return (await tx`SELECT count(*)::int n, count(*) FILTER (WHERE tenant_id<>${X.T})::int f FROM inv.${tx(T)}`)[0];});const a=await seen(A),b=await seen(B);o[T]=[a.n,b.n];ok(a.n>1&&a.f===0&&b.n===1&&b.f===0,t+': each tenant\'s context sees its own rows only');
    const [row]=await admin`SELECT * FROM inv.${admin(T)} LIMIT 1`,re={...row,id:uuid()};if('discrepancy_ids' in re)re.discrepancy_ids=admin.json(re.discrepancy_ids);const e=await refusal(()=>admin`INSERT INTO inv.${admin(T)} ${admin(re)}`);ok(e===`55000:HELD: inv.${T} is produced only by its B04 ${['count_session','count_observation','count_adjustment'].includes(T)?'S5':'S6'} writer (D-30)`,T+': the owner\'s own insert is refused ('+e+')');
    ok((await refusal(()=>w`INSERT INTO inv.${w(T)} (id) VALUES (${uuid()})`)).startsWith('42501:')&&(await refusal(()=>w`SELECT 1 FROM inv.${w(T)}`)).startsWith('42501:'),T+': the application neither writes nor reads, so the counter cannot look up the books');
    for(const f of [()=>admin`DELETE FROM inv.${admin(T)} WHERE id=${row.id}`,()=>admin`UPDATE inv.${admin(T)} SET id=${uuid()} WHERE id=${row.id}`]){const z=await refusal(f);ok(z===`23514:${T} identity is immutable`,T+': no change, no delete ('+z+')');}}
});

// ======================================================================== the books at the end
await test('EK-13',async(o,ok)=>{
  o.ledger=await admin`SELECT l.site_id, trim_scale(sum(l.debit_base-l.credit_base))::text acc, (SELECT trim_scale(sum(CASE WHEN m.to_account_id IS NOT NULL THEN c.base_value ELSE -c.base_value END))::text FROM inv.movement m JOIN fin.cost_layer c ON c.movement_id=m.id JOIN inv.stock_account a ON a.id=coalesce(m.to_account_id,m.from_account_id) JOIN org.location lo ON lo.id=a.location_id WHERE lo.site_id=l.site_id) stock
    FROM fin.journal_line l JOIN fin.account ac ON ac.id=l.account_id WHERE ac.account_kind='ASSET' GROUP BY l.site_id`;ok(o.ledger.length===4&&o.ledger.every(x=>x.acc===x.stock),'at every shop the inventory account equals the value of its stock');
  const [b]=await admin`SELECT (SELECT count(*)::int FROM fin.journal j WHERE (SELECT sum(debit_base)-sum(credit_base) FROM fin.journal_line l WHERE l.journal_id=j.id)<>0) uneven,
      (SELECT count(*)::int FROM inv.count_adjustment a WHERE jsonb_array_length(a.discrepancy_ids)<>(SELECT count(*) FROM inv.count_adjustment_line l WHERE l.adjustment_id=a.id) OR (SELECT count(*) FROM inv.movement m WHERE m.occurrence_id=a.occurrence_id)<>jsonb_array_length(a.discrepancy_ids)) short,
      (SELECT count(*)::int FROM inv.count_adjustment_line l JOIN inv.count_discrepancy d ON d.id=l.discrepancy_id JOIN inv.count_observation o ON o.id=d.observation_id JOIN inv.count_session c ON c.id=o.parent_id JOIN inv.movement m ON m.id=l.movement_id
         WHERE m.qty<>abs(d.signed_base_delta) OR o.account_id IS DISTINCT FROM CASE WHEN d.signed_base_delta>0 THEN m.to_account_id ELSE m.from_account_id END OR m.occurred_at<>c.snapshot_at) misfit,
      (SELECT count(*)::int FROM inv.count_discrepancy d JOIN inv.count_observation o ON o.id=d.observation_id JOIN inv.serial_count_snapshot s ON s.id=d.snapshot_id WHERE o.base_qty-s.expected_base_qty<>d.signed_base_delta OR s.observation_id<>o.id OR s.account_id<>o.account_id) wrong_delta,
      (SELECT count(*)::int FROM inv.count_observation o JOIN inv.serial_count_snapshot s ON s.observation_id=o.id WHERE o.base_qty<>s.expected_base_qty AND NOT EXISTS (SELECT FROM inv.count_discrepancy d WHERE d.observation_id=o.id)) silent,
      (SELECT count(*)::int FROM (SELECT a.id FROM inv.movement m JOIN inv.stock_account a ON a.id IN (m.from_account_id,m.to_account_id) GROUP BY a.id HAVING sum(CASE WHEN m.to_account_id=a.id THEN m.qty ELSE -m.qty END)<0) z) below`;o.fit=b;ok(Object.values(b).every(n=>n===0),'every journal is even, every difference has exactly its movement, no difference is silent, no place is below zero');
});

// ======================================================================== size
await test('EK-14',async(o,ok)=>{
  // 300 stocks of one place: 300 items received through the engine
  const ids=[];const one300=[];for(let i=0;i<300;i++)ids.push(await regItem('setter',A.T,'Synthetic bulk '+i,U.kg));for(const i of ids)await profile(BA,i,{effective_from:iso(150)});await sleep(500);for(const i of ids){await stockIn(i,10,100);one300.push(await accOf(i));}
  let t=Date.now();const v=await count('shop',A,await Q(one300.map(a=>O(a,9))));o.count_ms=Date.now()-t;const d=(await discs(v)).map(z=>z.id);ok(d.length===300,'300 stocks counted, 300 differences');
  const a=await allow(AQ(v.result_id,d),'3000');t=Date.now();const r=await adjust('head',A,a);o.adjust_ms=Date.now()-t;ok((await proj(r)).movement_ids.length===300&&(await proj(r)).total==='3000'&&o.count_ms<60000&&o.adjust_ms<60000,'and booked in one adjustment');
});

notRun('EK-15','Not built in r1: serials in a count; goods of another owner; more than one sheet; a limit below which no second person is asked (K-152 (4)); a surplus where the books hold nothing; the list of accounts to count for a screen; real count sheets.',
  ['the serial card','the setting for a limit with the card that first needs it','K-141 rounding and revaluation','a read of the connect lane that shows accounts without quantities','Operational Activation']);

await finish('b04_ek_postgres');
