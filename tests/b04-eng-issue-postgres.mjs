// B04 engine, E5 #173 goods leave the stock: the stock sheet (migration 158 PROVISIONAL, K-152 (3)), C-206 IssueStock r1 and C-033 RecordDisposition r1
// (migration 159 PROVISIONAL, K-152 (1)-(5), (8)), receipt key b04_ei_postgres. Center H-20.3, H-21.2 (a), H-21.5, K-130, K-149 (1). Real PostgreSQL,
// SYNTHETIC data only, a throwaway database migrated through the whole chain (tests/postgres.py B04 loop, key ei).
//   EI-01  structure: signatures, ACL, private helpers, K-1 / K-5, the two tables, the reversal list.
//   EI-02  no live marker: the sheet's intent, the sheet, the issue and the waste are HELD; malformed 23514 first; nothing written.
//   EI-03  the sheet: only at a SITE scope, only with its own key, exact format, one per intent; no other pair changed.
//   EI-04  the worked example of an issue: every row, account, business and site; the average of the moment; the rest stays.
//   EI-05  the issue: every malformed member 23514; equal amounts are one request; members r1 does not carry are HELD by name.
//   EI-06  the issue: authority at the sheet's site; unbound, none, another shop, tenant root only, unknown sheet; a stopped tenant.
//   EI-07  the issue: its sheet, its purpose, its place and its day; the policy version of its journal.
//   EI-08  the issue, line by line: item, unit, decimals, conversion, never more than is there; the line is named; nothing written.
//   EI-09  the worked example of a waste with another person's approval.
//   EI-10  the waste's approval: exactly these goods, place, kind, reason and sheet; its amount is a ceiling; no reviewer as actor.
//   EI-11  the waste: shape, held members, authority, sheet, place, quantity.
//   EI-12  reversal of both: goods back at the value they left with; the sheet's number may be used again; nothing twice.
//   EI-13  replay, another payload, another actor; two at once on one stock; crossing items.
//   EI-14  isolation, one writer, nothing changed afterwards.
//   EI-15  the account and the method the pool stands on survive a change of role; the other side follows the day; per-site pools.
//   EI-16  stock and ledger agree at the end, per shop; every row has its movements.
//   EI-17  a long issue: 300 lines.
//   EI-18  NOT_RUN: what r1 holds, with its re-entry.
// Fixture rows that no admitted writer can produce yet (legal entity, business, site, location, valuation method) are direct synthetic rows, and goods
// enter the stock through the engine itself (the owner's session calls api._post_stock_movement), disclosed here. C-311 is promoted in this throwaway
// database only.
// Usage: node tests/b04-eng-issue-postgres.mjs local <unix-socket-dir> <database>
import {createHash} from 'node:crypto';
import postgres from 'postgres';
import {harness,uuid,refusal,fmt,one,DAY,UNBOUND,AUTH,ROUTE_MEMBERS,accountRoles} from './lib-b04.mjs';
import {decideFor} from './lib-settings-flow.mjs';

const [, , , socketDir, database]=process.argv;
const H=await harness('b04ei',['shop','shop2','head','clerk','setter','nob','other']);
const {admin,w,P,S,key,as,census,delta,nw,test,notRun,setup,finish}=H;
const empty=c=>Object.keys(c).length===0,sleep=ms=>new Promise(r=>setTimeout(r,ms)),sha=s=>createHash('sha256').update(s).digest('hex');
const withDetail=async f=>{try{await f();return 'OK';}catch(e){return fmt(e)+(e?.detail?' ['+e.detail+']':'');}};
const value=async f=>{try{return await f();}catch(e){return fmt(e);}};
const session=()=>postgres({host:socketDir,user:'postgres',database,max:1,onnotice:()=>{}});
const ROLL=new Error('rollback');
const BADI='23514:issue_stock_request_invalid',BADW='23514:record_disposition_request_invalid';
const WRITES=['inv.stock_issue','inv.disposition','inv.movement','inv.stock_account','fin.cost_layer','fin.journal','fin.journal_line','ops.command_receipt','ops.occurrence','aud.audit_record','pol.effect_enforcement'];
const effect=c=>WRITES.filter(t=>c[t]).map(t=>t+':'+c[t]).join(),NONE='';

const worlds=await setup({a:[...ROUTE_MEMBERS,'shop','shop2','head','clerk','setter','nob'],b:[...ROUTE_MEMBERS,'other']},
  {beforePin:async o=>({pi:await H.routePolicy(o.a,'IssueStock'),pw:await H.routePolicy(o.a,'RecordDisposition')})});   // tenant B never adopts a setting: its goods leave on the default route (132)
const A=worlds.a,B=worlds.b,POLI=worlds.extra.pi.policyVersionId,POLW=worlds.extra.pw.policyVersionId;
const issue=(who,X,q,ik=key('is'),conn=w)=>as(who,tx=>tx`SELECT * FROM api.issue_stock(${S(who)},${X.T}::uuid,${tx.json(q)},${ik})`.then(one),conn);
const waste=(who,X,q,ik=key('wa'),conn=w)=>as(who,tx=>tx`SELECT * FROM api.record_disposition(${S(who)},${X.T}::uuid,${tx.json(q)},${ik})`.then(one),conn);
const iso=(ms=0)=>new Date(Date.now()+ms).toISOString();

// ======================================================================== structure
await test('EI-01',async(o,ok)=>{
  const fn=async sig=>(await admin`SELECT p.prosecdef def, pg_get_userbyid(p.proowner) owner, p.proconfig::text cfg, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app,
      has_function_privilege('c10_app_reader',p.oid,'EXECUTE') reader, EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) pub,
      pg_get_function_result(p.oid) ret FROM pg_proc p WHERE p.oid=${sig}::regprocedure`)[0];
  const CFG='{"search_path=pg_catalog, pg_temp"}',RET='TABLE(result_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)';
  for(const [k,sig,ret] of [['issue','api.issue_stock(text,uuid,jsonb,text)',RET],['waste','api.record_disposition(text,uuid,jsonb,text)',RET],
    ['intent','api.open_evidence_intent(text,uuid,jsonb,text)','TABLE(intent_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)'],['sheet','api.register_evidence_artifact(text,uuid,jsonb,text)','TABLE(artifact_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)']]){
    const c=o[k]=await fn(sig);ok(c.def&&c.owner==='c10_definer'&&c.cfg===CFG&&c.app&&!c.reader&&!c.pub&&c.ret===ret,k+': signature and result kept, definer-owned, pinned search_path, EXECUTE for the application writer only');}
  for(const sig of ['api._stock_sheet_place(uuid,uuid,text,uuid,timestamptz,timestamptz)','api._stock_base_quantity(uuid,uuid,uuid,numeric,timestamptz,timestamptz)','api._lock_stock_pools(uuid,uuid,uuid,uuid,uuid[])','api._stock_pool_basis(uuid,uuid,uuid,uuid,uuid)',
    'api._approved_ceiling(uuid,uuid,text,uuid,text,text)','api._issue_stock_request(jsonb)','api._disposition_request(jsonb)','api._disposition_plan(uuid,jsonb,timestamptz)','api._reversible_stock_sources()']){
    const c=await fn(sig);ok(c.owner==='c10_definer'&&c.cfg===CFG&&!c.app&&!c.reader&&!c.pub,sig+': private');}
  for(const f of ['ops.stock_sheet_schema()','ops.stock_sheet_violation(bytea)','inv.guard_stock_document_insert()']){const c=await fn(f);ok(!c.app&&!c.reader&&!c.pub,f+': not for the application');}
  o.k1=await admin`SELECT g.action_key a, g.subject_kind sk, g.state s, g.first_owner_default f, (SELECT h.from_state||'>'||h.to_state||':'||h.from_migration FROM iam.grantable_action_history h WHERE h.action_key=g.action_key) hist,
      (SELECT c.work_class||':'||c.handlers::text FROM sas.action_work_class c WHERE c.action_key=g.action_key) k5 FROM iam.grantable_action g WHERE g.action_key IN ('IssueStock','RecordDisposition','RegisterStockSheetEvidence','RegisterEvidenceArtifact') ORDER BY 1`;
  const [i,d,e,n]=o.k1;ok(i.s==='SUPPORTED'&&i.sk==='MONETARY'&&!i.f&&i.hist==='HELD>SUPPORTED:071'&&i.k5==='MANDATORY:{issue_stock}','K-1 IssueStock promoted from 071, no default grant, K-5 MANDATORY');
  ok(d.s==='SUPPORTED'&&d.sk==='MONETARY'&&!d.f&&d.hist==='HELD>SUPPORTED:070'&&d.k5==='MANDATORY:{record_disposition}','K-1 RecordDisposition promoted from 070, the same');
  ok(e.a==='RegisterEvidenceArtifact'&&e.s==='HELD'&&n.s==='SUPPORTED'&&n.sk==='NONMONETARY'&&!n.f&&n.k5==='MANDATORY:{register_evidence_artifact}','the sheet has its own key; RegisterEvidenceArtifact itself stays HELD');
  for(const t of ['inv.stock_issue','inv.disposition']){const [x]=await admin`SELECT c.relrowsecurity AND c.relforcerowsecurity rls, has_table_privilege('c10_definer',c.oid,'INSERT') ins, has_table_privilege('c10_definer',c.oid,'UPDATE,DELETE,TRUNCATE') OR has_any_column_privilege('c10_definer',c.oid,'UPDATE') upd,
      has_table_privilege('c10_app_writer',c.oid,'SELECT,INSERT,UPDATE,DELETE') OR has_table_privilege('c10_app_reader',c.oid,'SELECT') OR has_any_column_privilege('c10_app_writer',c.oid,'SELECT,INSERT,UPDATE') app,
      (SELECT count(*)::int FROM pg_constraint k WHERE k.conrelid=c.oid AND pg_get_constraintdef(k.oid)='CHECK (false)') holds,
      (SELECT array_agg(regexp_replace(t.tgname::text,'^preserve_.*','preserve')||':'||t.tgenabled::text ORDER BY t.tgname) FROM pg_trigger t WHERE t.tgrelid=c.oid AND NOT t.tgisinternal) trg,
      (SELECT array_agg(p.polname::text||':'||pg_get_userbyid(p.polroles[1])||':'||(coalesce(pg_get_expr(p.polqual,p.polrelid),pg_get_expr(p.polwithcheck,p.polrelid)) LIKE '%rls_tenant%live_synthetic_marker%')::text ORDER BY p.polname) FROM pg_policy p WHERE p.polrelid=c.oid) pol,
      (SELECT count(*)::int FROM pg_index i JOIN pg_attribute a ON a.attrelid=c.oid AND a.attname='evidence_id' WHERE i.indrelid=c.oid AND i.indisunique AND i.indkey[1]=a.attnum AND i.indnkeyatts=2 AND i.indpred IS NULL) one_sheet FROM pg_class c WHERE c.oid=${t}::regclass`;o[t]=x;
    ok(x.rls&&x.ins&&!x.upd&&!x.app&&x.holds===0&&x.trg.join()==='guard_b04_producer:O,preserve:O'&&x.pol.join()==='c10_definer_insert:c10_definer:true,c10_definer_select:c10_definer:true'&&x.one_sheet===1,t+': forced row security, producer guard, append-only guard, tenant and live marker in both policies, one row per sheet, nothing for the application');}
  o.sources=(await admin`SELECT api._reversible_stock_sources() s`)[0].s.join();ok(o.sources==='mdm.opening_posting,pur.receipt_evidence,inv.stock_issue,inv.disposition,pur.supplier_return','the reversal knows both, and a return to a supplier since 268');
  o.kinds=(await admin`SELECT pg_get_constraintdef(oid) d FROM pg_constraint WHERE conrelid='inv.stock_issue'::regclass AND conname='stock_issue_purpose_ref_kind_check'`)[0].d;ok(['pur.purchase_request','com.customer_order','mfg.work_order','job.project','job.service_job','tre.budget_envelope','org.site'].every(k=>o.kinds.includes(`'${k}'`)),'the six purposes of 089 and the seventh');
});

// ---------------------------------------------------------------- entities, businesses, sites, places
const entity=async X=>{const E=uuid(),L=uuid();
  await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
    VALUES (${E},${X.T},1,now(),now(),'Synthetic legal entity',NULL,'XTS','ACTIVE',${'le-'+E.slice(0,8)},'XX',now()-interval '600 days')`;
  await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${L},${X.T},'ENTITY',${E},now()-interval '600 days')`;return {E,L};};
const PROFILE=uuid();
await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${PROFILE},1,now(),now(),${'b04ei-'+PROFILE.slice(0,8)},
  ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
    parameters:{profile_key:'b04ei-'+PROFILE.slice(0,8),required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:uuid()}})},'READY')`;
await A.grant('owner','CreateSite');await B.grant('other','CreateSite');await A.grant('owner','CreateLocation');await B.grant('other','CreateLocation');
const FROM=new Date('2025-01-01T00:00:00Z');
const business=async(X,E)=>{const Bz=uuid(),SC=uuid();
  await admin.begin(async tx=>{
    await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key) VALUES (${Bz},${X.T},1,now(),now(),'Synthetic business',${PROFILE},'ACTIVE',${'setup-b04ei-'+Bz.slice(0,8)})`;
    await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to) VALUES (${uuid()},${X.T},1,now(),now(),${Bz},${E},${FROM},NULL)`;
    await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from,valid_to) VALUES (${SC},${X.T},'BUSINESS',${E},${Bz},${FROM},NULL)`;});
  return {id:Bz,scope:SC,E};};
const site=async(X,who,Bz)=>{const SI=uuid(),SC=uuid(),d=await decideFor(admin,X,P)(who,'CreateSite');
  await admin`INSERT INTO org.site (id,tenant_id,version,created_at,updated_at,business_id,site_code,name,site_kind,state,effective_from,actor_id,authority_decision_id,idempotency_key,payload_hash)
    VALUES (${SI},${X.T},1,now()-interval '10 minutes',now()-interval '10 minutes',${Bz.id},${'ei-'+SI.slice(0,8)},'Synthetic shop','SHOP','ACTIVE',now()-interval '10 minutes',${P[who]},${d},${'k-ei-'+SI.slice(0,8)},${'0'.repeat(64)})`;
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
const SHEET=['OpenEvidenceIntent','RegisterStockSheetEvidence'],ALL=[...SHEET,'IssueStock'];
for(const s of [SA,SA2,SB2,SX])for(const a of ALL)await grantAt(A,'head',a,s.scope);
await B.grant('rev1','ReviewAction');for(const a of ALL){await grantAt(A,'shop',a,SA.scope);await grantAt(A,'clerk',a,SA.scope);await grantAt(A,'shop2',a,SA2.scope);await grantAt(B,'other',a,SB.scope);}
await grantAt(A,'nob','OpenEvidenceIntent',EA.L);await grantAt(A,'nob','OpenEvidenceIntent',SA.scope);await A.grant('nob','IssueStock');
for(const k of ['head','clerk','rev1'])await A.grant(k,'RecordDisposition');await grantAt(A,'shop','RecordDisposition',SA.scope);await B.grant('other','RecordDisposition');await B.grant('owner','RecordDisposition');

// ---------------------------------------------------------------- the sheet
let nn=0;
const doc=(kind,over={})=>({schema:'e5.stock-sheet.synthetic.r1',label:'SYNTHETIC stock sheet (NOT OPERATIONAL)',sheet_no:'SH-'+(++nn),sheet_kind:kind,...over});
const openIntent=(who,X,s,hash,over={})=>as(who,tx=>tx`SELECT * FROM api.open_evidence_intent(${S(who)},${X.T}::uuid,${tx.json({scope_id:s.scope,intent_kind:'STOCK_SHEET',intent_key:'sh-'+uuid().slice(0,12),target_key:'stock_sheet',version_key:'e5-r1',target_digest:hash,expires_at:iso(3_600_000),...over})}::jsonb,${key('int')})`.then(one));
const register=(who,X,s,intent,text,over={})=>as(who,tx=>tx`SELECT * FROM api.register_evidence_artifact(${S(who)},${X.T}::uuid,${tx.json({scope_id:s.scope,kind:'STOCK_SHEET',subject_kind:'STOCK_SHEET_INTENT',subject_id:intent,quarantined_object_ref:`${X.T}/${uuid()}`,
  expected_content_hash:sha(text),captured_at:iso(-1000),source_description:'SYNTHETIC stock sheet (NOT OPERATIONAL)',content_base64:Buffer.from(text).toString('base64'),...over})}::jsonb,${key('art')})`.then(one));
const sheet=async(kind,{who='head',X=A,s=SA,...over}={})=>{const text=JSON.stringify(doc(kind,over)),i=await openIntent(who,X,s,sha(text));return (await register(who,X,s,i.intent_id,text)).artifact_id;};
const IQ=(lines,over={})=>({location_id:LA,purpose_ref:SA.id,lines,actual_at:iso(-200),evidence_id:uuid(),...over});
const WQ=(item_id,qty,over={})=>({item_id,uom_id:uuid(),location_id:LA,qty:String(qty),disposition_kind:'DAMAGED',reason:'synthetic: fell on the floor',evidence_ids:[uuid()],...over});

// ======================================================================== no live marker
await test('EI-02',async(o,ok)=>{
  o.armed=Boolean((await admin`SELECT foundation.live_synthetic_marker() m`)[0].m);ok(!o.armed,'the database is not armed yet');
  const q=IQ([{line_key:'1',item_id:uuid(),qty:'1',uom_id:uuid()}]),d=WQ(uuid(),1),t=JSON.stringify(doc('ISSUE')),HOLD='55000:HELD: SYNTHETIC_CONTEXT_REQUIRED: ';
  const cases={issue_shape:[()=>issue('shop',A,{...q,lines:[]}),BADI],waste_shape:[()=>waste('head',A,{...d,qty:'0'}),BADW],issue:[()=>issue('shop',A,q),HOLD+'IssueStock acts only inside'],waste:[()=>waste('head',A,d),HOLD+'RecordDisposition acts only inside'],
    ungranted:[()=>issue('nob',A,q),HOLD+'IssueStock'],intent:[()=>openIntent('shop',A,SA,sha(t)),HOLD+'OpenEvidenceIntent STOCK_SHEET / stock_sheet'],sheet:[()=>register('shop',A,SA,uuid(),t),HOLD+'RegisterEvidenceArtifact STOCK_SHEET / STOCK_SHEET_INTENT']};
  for(const [k,[f,want]] of Object.entries(cases)){const x=await nw(f);o[k]=x.out;ok(x.out.startsWith(want)&&empty(x.changed),k+': refused, nothing written');}
});
await H.normalMode();

// ---------------------------------------------------------------- units, items, profiles, periods, accounts and their roles, method, stock
for(const a of ['RegisterItem','PublishConversion'])await A.grant('setter',a);await B.grant('other','RegisterItem');
const unit=(T,c,d,p)=>admin`SELECT api._publish_synthetic_unit(${T}::uuid, ${c}, ${d}, ${p}::integer) AS id`.then(r=>r[0].id);
const U={kg:await unit(A.T,'kg','MASS',3),g:await unit(A.T,'g','MASS',0),bag:await unit(A.T,'bag50','MASS',2),third:await unit(A.T,'third','MASS',0),back:await unit(A.T,'back','MASS',0),late:await unit(A.T,'late','MASS',0)},UB=await unit(B.T,'kg','MASS',3);
const regItem=async(who,T,name,uom)=>(await as(who,tx=>tx`SELECT * FROM api.register_item(${S(who)}, ${T}::uuid, ${tx.json({item_name:name,item_kind:'GOODS',base_uom_id:uom})}, ${key('i')})`))[0].item_id;
const I={};for(const k of ['flour','sugar','rice','ghee','salt','oil','yeast','mixer','paused','never','late'])I[k]=await regItem('setter',A.T,'Synthetic '+k,U.kg);const IB=await regItem('other',B.T,'Synthetic other tenant flour',UB);
const conv=(from,to,n,d,over={})=>as('setter',tx=>tx`SELECT * FROM api.publish_conversion(${S('setter')}, ${A.T}::uuid, ${tx.json({from_uom_id:from,to_uom_id:to,numerator:n,denominator:d,rounding:'HALF_EVEN',effective_from:iso(-1000),...over})}, ${key('c')})`);
await conv(U.bag,U.kg,'50','1',{item_id:I.flour});await conv(U.bag,U.kg,'40','1');await conv(U.g,U.kg,'1','1000');await conv(U.third,U.kg,'1','3');await conv(U.kg,U.back,'1','50');await conv(U.late,U.kg,'5','1',{effective_from:iso(30*DAY)});
const [{n:NUM115}]=await admin`SELECT handler_migration n FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile'`;
await admin`SELECT iam._promote_grantable_action('SetBusinessItemProfile','set_business_item_profile',${NUM115},'999') FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile' AND state='HELD'`;
for(const b of [BA,BA2,BX])await grantAt(A,'setter','SetBusinessItemProfile',b.scope);await grantAt(B,'other','SetBusinessItemProfile',BB.scope);
const setProfile=(who,T,q)=>as(who,tx=>tx`SELECT * FROM api.set_business_item_profile(${S(who)}, ${T}::uuid, ${tx.json(q)}, ${key('p')})`);
const profile=(b,item,over={},who='setter',T=A.T,uom=U.kg)=>setProfile(who,T,{business_id:b.id,item_id:item,expected_revision:0,effective_from:iso(300),roles:['RAW_MATERIAL'],can_buy:true,can_sell:false,can_stock:true,can_manufacture:false,can_rent:false,can_maintain:false,accounting_class:'INVENTORY',
  tracking_mode:'BULK',expiry_required:false,valuation_method:'MOVING_AVERAGE',negative_stock_allowed:false,stock_uom_id:uom,purchase_uom_id:uom,sales_uom_id:uom,...over});
for(const k of ['flour','sugar','rice','ghee','salt','oil','yeast','paused','never'])await profile(BA,I[k]);await profile(BX,I.flour);await profile(BB,IB,{},'other',B.T,UB);
await profile(BA,I.mixer,{roles:['EQUIPMENT'],can_stock:false,can_maintain:true,accounting_class:'ASSET'});await profile(BA2,I.flour);
const NOW0=new Date(),first=k=>new Date(Date.UTC(NOW0.getUTCFullYear(),NOW0.getUTCMonth()+k,1)).toISOString().slice(0,10),last=k=>new Date(Date.UTC(NOW0.getUTCFullYear(),NOW0.getUTCMonth()+k+1,0)).toISOString().slice(0,10);
for(const [X,E] of [[A,EA],[A,EA2],[B,EB]])await admin`SELECT api._publish_synthetic_fiscal_period(${X.T}::uuid,${E.E}::uuid,${first(0)}::date,${last(0)}::date)`;
const account=(T,E,code,kind='ASSET')=>admin`SELECT api._publish_synthetic_account(${T}::uuid,${E}::uuid,${code},${kind},NULL::text) AS id`.then(r=>r[0].id);
const ACC={INV:await account(A.T,EA.E,'1300'),INV2:await account(A.T,EA.E,'1310'),COGS:await account(A.T,EA.E,'5000','EXPENSE'),COGS2:await account(A.T,EA.E,'5010','EXPENSE'),WASTE:await account(A.T,EA.E,'5100','EXPENSE'),EQ:await account(A.T,EA.E,'3900','EQUITY'),INVX:await account(A.T,EA2.E,'1300'),EQX:await account(A.T,EA2.E,'3900','EQUITY')},
  ACCB={INV:await account(B.T,EB.E,'1300'),COGS:await account(B.T,EB.E,'5000','EXPENSE'),WASTE:await account(B.T,EB.E,'5100','EXPENSE'),EQ:await account(B.T,EB.E,'3900','EQUITY')};
for(const e of [EA,EA2])await grantAt(A,'setter','SetAccountRole',e.L);await grantAt(B,'other','SetAccountRole',EB.L);
const role=(who,X,E,role_key,account_id,over={})=>as(who,tx=>tx`SELECT * FROM api.set_account_role(${S(who)},${X.T}::uuid,${tx.json({entity_id:E.E,role_key,account_id,expected_revision:0,effective_from:iso(-1000),...over})},${key('role')})`);
// a later account of a role: reviewed by two others first (C-312), then in force after `ms`
const RO=accountRoles(H);await RO.open(A,['setter']);
const reRole=async(E,role_key,account_id,ms,over={})=>{const q={entity_id:E.E,role_key,account_id,expected_revision:1,effective_from:iso(ms),...over};await RO.change('setter',A,q);await sleep(Math.max(0,Date.parse(q.effective_from)-Date.now()+50));};
await role('setter',A,EA,'INVENTORY',ACC.INV);await role('setter',A,EA,'COST_OF_GOODS',ACC.COGS);await role('setter',A,EA,'STOCK_WASTE',ACC.WASTE);await role('other',B,EB,'COST_OF_GOODS',ACCB.COGS);await role('other',B,EB,'STOCK_WASTE',ACCB.WASTE);
const method=async(X,version,from='2025-01-01T00:00:00Z')=>{const id=uuid();await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
  await tx`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
    VALUES (${id},${X.T},'method_version_ref',${version},${X.R},'v1',${uuid()},${'d'.repeat(64)},${uuid()},${from},NULL)`;});return id;};
const MREF=await method(A,'moving-average/1'),MREFB=await method(B,'moving-average/1');
const stockIn=async(item,qty,val,{X=A,E=EA,Bz=BA,loc=LA,inv=ACC.INV,eq=ACC.EQ,uom=U.kg,pol=POLI,m=MREF}={})=>{const id=uuid();
  await admin`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state) VALUES (${id},${X.T},1,now(),now(),'inv.movement',${id},${'0'.repeat(64)},${P.setter},now(),now(),'RECORDED')`;
  return (await admin`SELECT api._post_stock_movement(${X.T}::uuid,${id}::uuid,'m1',${pol}::uuid,now(),${admin.json({direction:'RECEIPT',entity_id:E.E,business_id:Bz.id,location_id:loc,item_id:item,qty:String(qty),uom_id:uom,inventory_account_id:inv,offset_account_id:eq,method_version_ref:m,value:String(val)})}::jsonb,NULL::uuid) r`)[0].r;};
await sleep(900);
await stockIn(I.flour,100,5000);await stockIn(I.flour,20,1300,{loc:LAb});await stockIn(I.sugar,50,4525);await stockIn(I.rice,40,2400);await stockIn(I.ghee,10,9000);await stockIn(I.salt,30,300);await stockIn(I.oil,100,20000);await stockIn(I.yeast,3,'10');await stockIn(I.paused,5,50);const BEFORE_PAUSE=iso();
await setProfile('setter',A.T,{business_id:BA.id,item_id:I.paused,expected_revision:1,effective_from:iso(300),state:'SUSPENDED'});
const [{id:DEFB}]=await admin`SELECT d.id FROM api._default_approval_route(${B.T}::uuid) d`;
await stockIn(IB,10,70,{X:B,E:EB,Bz:BB,loc:LB,inv:ACCB.INV,eq:ACCB.EQ,uom:UB,pol:DEFB,m:MREFB});
await stockIn(I.flour,10,800,{E:EA2,Bz:BX,loc:LX,inv:ACC.INVX,eq:ACC.EQX});await sleep(500);

const L=(item_id,qty,over={})=>({line_key:'L'+(++nn),item_id,qty:String(qty),uom_id:U.kg,...over});
const Q=async(lines,{no={},...over}={})=>IQ(lines,{evidence_id:over.evidence_id??await sheet('ISSUE',no),...over});
const D=async(item,qty,{no={},...over}={})=>WQ(item,qty,{uom_id:U.kg,evidence_ids:over.evidence_ids??[await sheet('WASTE',no)],...over});
const proj=async v=>(await admin`SELECT result_projection p FROM ops.command_receipt WHERE id=${v.command_receipt_id}`)[0].p;
const planOf=(q,X=A)=>admin`SELECT api._disposition_plan(${X.T}::uuid,api._disposition_request(${admin.json(q)}::jsonb),clock_timestamp()) AS p`.then(r=>r[0].p);
const vote=(r,X,id,d='APPROVE')=>as(r,tx=>tx`SELECT * FROM api.cast_review(${S(r)},${X.T}::uuid,${id}::uuid,${d},'synthetic independent review')`);
const allow=async(q,amount,{X=A,requester=X===A?'head':'owner',reviewers=['rev1','rev2'],digest,currency='XTS'}={})=>{const g=digest??(await planOf(q,X)).effect_digest;
  const id=one(await as(requester,tx=>tx`SELECT * FROM api.request_effect_approval(${S(requester)},${X.T}::uuid,${X.R}::uuid,'RecordDisposition',${String(amount)},${currency},${g},${new Date(Date.now()+DAY)},NULL)`)).request_id;for(const r of reviewers)await vote(r,X,id);return id;};
const at=async(item,loc=LA)=>(await admin`SELECT trim_scale(coalesce(sum(CASE WHEN m.to_account_id=a.id THEN m.qty ELSE -m.qty END),0))::text q FROM inv.movement m JOIN inv.stock_account a ON a.id IN (m.to_account_id,m.from_account_id) WHERE a.item_id=${item} AND a.location_id=${loc}`)[0].q;
const books=v=>admin`SELECT m.movement_slot s, trim_scale(m.qty)::text q, m.from_account_id IS NOT NULL AND m.to_account_id IS NULL out, m.occurred_at ats, a.location_id loc, trim_scale(c.base_value)::text v, c.method_version_ref m, j.policy_version_id p,
    (SELECT string_agg(CASE WHEN l.debit_base>0 THEN 'D' ELSE 'C' END||':'||l.account_id::text||':'||trim_scale(l.debit_base+l.credit_base)::text||':'||(l.business_id=s.business_id AND l.site_id=s.id)::text,',' ORDER BY l.debit_base DESC) FROM fin.journal_line l WHERE l.journal_id=j.id) jl
  FROM ops.command_receipt r JOIN inv.movement m ON m.occurrence_id=r.occurrence_id JOIN inv.stock_account a ON a.id=coalesce(m.from_account_id,m.to_account_id) JOIN org.location lo ON lo.id=a.location_id JOIN org.site s ON s.id=lo.site_id JOIN fin.cost_layer c ON c.movement_id=m.id
    JOIN fin.journal j ON j.occurrence_id=m.occurrence_id AND j.effect_slot='inv.movement:'||m.movement_slot WHERE r.id=${v.command_receipt_id} ORDER BY m.movement_slot`;

// ======================================================================== the sheet
await test('EI-03',async(o,ok)=>{
  const text=JSON.stringify(doc('ISSUE')),h=sha(text);
  for(const [k,f,want] of [['entity_scope',()=>openIntent('nob',A,{scope:EA.L},h),'23514:evidence_intent_stock_sheet_scope_not_site'],['target',()=>openIntent('shop',A,SA,h,{target_key:'goods_receipt'}),'23514:evidence_intent_stock_sheet_target_invalid'],
    ['other_shop',()=>openIntent('shop',A,SA2,h),AUTH],['receipt_kind',()=>openIntent('shop',A,SA,h,{intent_kind:'GOODS_RECEIPT'}),'23514:evidence_intent_goods_receipt_target_invalid'],['unknown_kind',()=>openIntent('shop',A,SA,h,{intent_kind:'STOCK_NOTE'}),'23514:evidence_intent_kind_unknown']]){
    const x=await nw(f);o[k]=x.out;ok(x.out===want&&empty(x.changed),k+': '+want);}
  const i=await openIntent('shop',A,SA,h);
  o.wrong_key=(await nw(()=>register('nob',A,SA,i.intent_id,text))).out;ok(o.wrong_key===AUTH,'the sheet needs its own key at that site');
  o.pair=(await nw(()=>register('shop',A,SA,i.intent_id,text,{subject_kind:'GOODS_RECEIPT_INTENT'}))).out;ok(o.pair.startsWith('55000:HELD: EVIDENCE_PAIR_NOT_ADMITTED'),'the sheet with another subject kind stays held');
  const good=doc('ISSUE',{sheet_no:'SH-x'}),bad={size:'',not_json:'{',not_object:'[]',duplicate:JSON.stringify(good).replace('{','{"label":"twice",'),extra:JSON.stringify({...good,qty:'5'}),missing:JSON.stringify({...good,sheet_no:undefined}),schema:JSON.stringify({...good,schema:'e5.r2'}),
    label:JSON.stringify({...good,label:''}),sheet_no:JSON.stringify({...good,sheet_no:'a b'}),sheet_number:JSON.stringify({...good,sheet_no:7}),sheet_kind:JSON.stringify({...good,sheet_kind:'SALE'}),kind_type:JSON.stringify({...good,sheet_kind:null})};
  o.bad={};for(const [k,t] of Object.entries(bad)){const x=await nw(()=>withDetail(()=>register('shop',A,SA,i.intent_id,t)));o.bad[k]=x.out;
    ok((k==='size'?x.out==='23514:evidence_artifact_size_invalid':x.out===`23514:stock_sheet_invalid [${{duplicate:'duplicate_member',extra:'members',missing:'members',sheet_number:'sheet_no',kind_type:'sheet_kind'}[k]??k}]`)&&empty(x.changed),'sheet '+k+': refused');}
  const v=await register('shop',A,SA,i.intent_id,text);const [r]=await admin`SELECT a.state, a.content_hash=${h} hash, p.kind, p.subject_kind sk, p.intent_kind ik, p.scope_id=${SA.scope} scope, t.stock_sheet_intent_id=${i.intent_id} typed, t.subject_kind tsk, t.subject_ref=${i.intent_id} ref
      FROM ops.evidence_artifact a JOIN ops.artifact_provenance p ON p.artifact_id=a.id JOIN ops.artifact_typed_subject t ON t.provenance_id=p.id WHERE a.id=${v.artifact_id}`;
  o.row=r;ok(r.state==='QUARANTINED'&&r.hash&&r.kind==='STOCK_SHEET'&&r.sk==='STOCK_SHEET_INTENT'&&r.ik==='STOCK_SHEET'&&r.scope&&r.typed&&r.tsk==='STOCK_SHEET_INTENT'&&r.ref,'the sheet: quarantined bytes, its pair, its site, its intent');
  o.again=(await nw(()=>register('shop',A,SA,i.intent_id,text))).out;ok(o.again==='23505:evidence_intent_already_consumed','one sheet per intent');
  const j=await openIntent('shop',A,SA,h);o.digest=(await nw(()=>register('shop',A,SA,j.intent_id,JSON.stringify(good)))).out;ok(o.digest==='23514:evidence_intent_digest_mismatch','other bytes than the intent named: refused');
});

// ======================================================================== the worked example of an issue
let W;
await test('EI-04',async(o,ok)=>{
  // flour: 100 kg for 5000 and 20 kg for 1300 at the same shop = 122 kg for 6300, 52.5 a kilo; sugar 50 kg for 4525, 90.5 a kilo
  const q=await Q([L(I.flour,1,{uom_id:U.bag}),L(I.sugar,'2.5'),L(I.flour,'500',{uom_id:U.g})]),k=key('first');let v;
  const x=await nw(async()=>{v=await issue('shop',A,q,k);});o.out=x.out;o.changed=x.changed;W={q,k,v};ok(x.out==='OK'&&v.replayed===false&&Number(v.audit_seq)>0,'issued');
  ok(effect(x.changed)==='inv.stock_issue:1,inv.movement:3,fin.cost_layer:3,fin.journal:3,fin.journal_line:6,ops.command_receipt:1,ops.occurrence:1,aud.audit_record:1','exactly: 1 issue, 3 movements with cost layer and journal, 1 command receipt, occurrence and audit row, no approval spent');
  ok(Object.keys(x.changed).every(t=>[...WRITES,'iam.scope_decision','iam.authority_decision'].includes(t)),'and nothing else ('+Object.keys(x.changed).join(',')+')');
  const m=o.moves=await books(v);const J=(val)=>`D:${ACC.COGS}:${val}:true,C:${ACC.INV}:${val}:true`;
  ok(m.map(r=>[r.s,r.q,r.v].join('=')).join()==='inv.stock_issue:1=50=2625,inv.stock_issue:2=2.5=226.25,inv.stock_issue:3=0.5=26.25','50 kg, 2.5 kg and 0.5 kg at the average of the moment');
  ok(m.every(r=>r.out&&r.loc===LA&&r.m===MREF&&r.p===POLI&&r.ats.toISOString()===q.actual_at&&r.jl===J(r.v)),'Dr cost of goods / Cr inventory, on the business and the shop, dated the sheet\'s day, under the policy in force');
  const [r]=await admin`SELECT i.state, i.location_id=${LA} loc, i.purpose_ref=${SA.id} pr, i.purpose_ref_kind k, i.evidence_id=${q.evidence_id} ev, i.sheet_no sn, i.actual_at=${q.actual_at}::timestamptz ats, i.lines l, o.origin_namespace ns, o.origin_id=i.id::text oid, o.actor_id=${P.shop} actor, o.occurred_at=i.actual_at occ, c.scope_id=${SA.scope} scope,
      c.contract_version cv, a.scope_id=${SA.scope} ascope, a.seq::text seq FROM inv.stock_issue i JOIN ops.occurrence o ON o.id=i.occurrence_id JOIN ops.command_receipt c ON c.id=${v.command_receipt_id} AND c.occurrence_id=o.id JOIN aud.audit_record a ON a.subject_id=i.id WHERE i.id=${v.result_id}`;o.row=r;
  ok(r.state==='ISSUED'&&r.loc&&r.pr&&r.k==='org.site'&&r.ev&&r.sn.startsWith('SH-')&&r.ats&&r.ns==='inv.stock_issue'&&r.oid&&r.actor&&r.occ&&r.scope&&r.cv==='c206.issue-stock.synthetic.r1'&&r.ascope&&r.seq===String(v.audit_seq),'the issue: place, purpose, sheet, day, person, everything at the shop\'s scope');
  ok(r.l.map(z=>[z.line_no,z.line_key===q.lines[z.line_no-1].line_key,z.qty,z.base_qty,z.uom_id===q.lines[z.line_no-1].uom_id,z.base_uom_id===U.kg].join(':')).join()==='1:true:1:50:true:true,2:true:2.5:2.5:true:true,3:true:500:0.5:true:true','the lines as they were given, with their base quantity');
  const p=o.proj=await proj(v);ok(p.issue_id===v.result_id&&p.state==='ISSUED'&&p.total==='2877.5'&&p.currency==='XTS'&&p.movement_ids.length===3&&p.journal_ids.length===3&&p.site_id===SA.id,'the stored result names movements, journals and value');
  o.left=[await at(I.flour),await at(I.flour,LAb),await at(I.sugar)].join();ok(o.left==='49.5,20,47.5','what is left at each place');
});

// ======================================================================== shape of an issue
await test('EI-05',async(o,ok)=>{
  const g=await Q([L(I.salt,1)]),l=g.lines[0],cut=(x,k)=>Object.fromEntries(Object.entries(x).filter(([z])=>z!==k)),ln=over=>({...g,lines:[{...l,...over}]});
  const bad={array:[],extra:{...g,note:'x'},value:ln({value:'5'}),no_place:cut(g,'location_id'),no_purpose:cut(g,'purpose_ref'),no_day:cut(g,'actual_at'),no_sheet:cut(g,'evidence_id'),place_null:{...g,location_id:null},place:{...g,location_id:'x'},upper:{...g,evidence_id:g.evidence_id.toUpperCase().replace(/^./,'A')},day:{...g,actual_at:'2026-13-01T00:00:00Z'},
    day_zone:{...g,actual_at:'2026-01-01T00:00:00'},day_type:{...g,actual_at:5},lines_none:{...g,lines:[]},lines_type:{...g,lines:{}},lines_1001:{...g,lines:Array.from({length:1001},(_,i)=>({...l,line_key:'k'+i}))},line_type:{...g,lines:['x']},no_key:{...g,lines:[cut(l,'line_key')]},key_space:ln({line_key:'a b'}),
    same_key:{...g,lines:[l,l]},item:ln({item_id:7}),unit:ln({uom_id:null}),zero:ln({qty:'0'}),zeros:ln({qty:'0.000'}),minus:ln({qty:'-1'}),number:ln({qty:1}),lead:ln({qty:'01'}),exp:ln({qty:'1e3'}),decimals:ln({qty:'1.0000000000001'}),big:ln({qty:'1'+'0'.repeat(26)})};
  o.bad={};for(const [k,q] of Object.entries(bad)){const x=await nw(()=>issue('shop',A,q));o.bad[k]=x.out;ok(x.out===BADI&&empty(x.changed),k+': 23514, nothing written');}
  for(const [k,ik] of [['key_empty',''],['key_space','a b'],['key_null',null]]){o[k]=await refusal(()=>issue('shop',A,g,ik));ok(o[k]===BADI,k+': refused');}
  o.held={};for(const [k,val] of [['serial_ids',['s1']],['source_line_id',uuid()],['location_id',LAb]]){const x=await nw(()=>issue('shop',A,ln({[k]:val})));o.held[k]=x.out;ok(x.out.startsWith('55000:HELD: ISSUE_MEMBER_HELD: IssueStock r1 does not carry '+k)&&effect(x.changed)===NONE,k+': HELD by name');}
  {const x=await nw(()=>issue('shop',A,ln({lot_id:uuid()})));o.lot=x.out;ok(x.out==='23514:stock_lot_not_tracked'&&effect(x.changed)===NONE,'a lot of goods kept in bulk: refused, not dropped');}
  const k=key('same'),v1=await issue('shop',A,ln({qty:'1.50',lot_id:null}),k),v2=await issue('shop',A,ln({qty:'1.5'}),k);o.equal=v2.replayed;ok(v2.replayed&&v1.result_id===v2.result_id,'1.50 and 1.5, an absent and a null lot: one request');
});

// ======================================================================== authority of an issue
await test('EI-06',async(o,ok)=>{
  const q=await Q([L(I.salt,1)]),waste1=await sheet('WASTE');
  const u=await nw(()=>w.begin(tx=>tx`SELECT * FROM api.issue_stock(${S('shop')},${A.T}::uuid,${tx.json(q)},${key('u')})`));o.unbound=u.out;ok(u.out===UNBOUND&&empty(u.changed),'an unbound subject: 42501');
  o.unbound_shape=await refusal(()=>w.begin(tx=>tx`SELECT * FROM api.issue_stock(${S('shop')},${A.T}::uuid,'[]'::jsonb,${key('u')})`));ok(o.unbound_shape===UNBOUND,'also before the shape');
  for(const [k,f] of [['no_grant',()=>issue('setter',A,q)],['root_only',()=>issue('nob',A,q)],['other_shop',()=>issue('shop2',A,q)],['unknown_sheet',()=>issue('shop',A,{...q,evidence_id:uuid()})],['unknown_sheet_no_grant',()=>issue('setter',A,{...q,evidence_id:uuid()})],['tenant_b',()=>issue('other',B,q)],['b_in_a',()=>issue('other',A,q)]]){
    const x=await nw(f);o[k]=x.out;ok(x.out===AUTH&&empty(x.changed),k+': one and the same 42501, nothing written');}
  let halted;await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE sas.tenant SET state='SUSPENDED' WHERE id=${A.T}`;await tx`SET LOCAL session_replication_role=origin`;
    halted=await refusal(async()=>{await as('shop',z=>z`SELECT * FROM api.issue_stock(${S('shop')},${A.T}::uuid,${z.json(q)},${key('t')})`,{begin:f=>tx.savepoint(f)});});throw ROLL;}).catch(e=>{if(e!==ROLL)throw e;});
  o.halted=halted;ok(halted==='55000:HELD: tenant not ACTIVE','a stopped tenant: HELD');
  {let r;await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`DELETE FROM sas.action_work_class WHERE action_key='IssueStock'`;await tx`SET LOCAL session_replication_role=origin`;
    r=await refusal(async()=>{await as('shop',z=>z`SELECT * FROM api.issue_stock(${S('shop')},${A.T}::uuid,${z.json(q)},${key('wc')})`,{begin:f=>tx.savepoint(f)});});throw ROLL;}).catch(e=>{if(e!==ROLL)throw e;});o.no_class_issue_stock=r;ok(r.startsWith('55000:HELD: resource admission'),'IssueStock asks the resource gate');}
  o.after=(await nw(()=>issue('shop',A,q))).out;ok(o.after==='OK','the same request by the shop\'s own keeper');delete o.waste1;ok(Boolean(waste1),'a waste sheet for later');
});

// ======================================================================== sheet, purpose, place and day of an issue
await test('EI-07',async(o,ok)=>{
  const run=async(lines,over)=>nw(async()=>issue('head',A,await Q(lines,over))),fresh=async(over,no={})=>{const q=await Q([L(I.salt,'0.1')],{no,...over});return nw(()=>issue('head',A,q));};let x;
  x=await fresh({evidence_id:await sheet('WASTE')});o.kind=x.out;ok(x.out==='23514:stock_sheet_of_another_kind'&&effect(x.changed)===NONE,'a waste sheet cannot serve an issue');
  x=await fresh({evidence_id:await sheet('COUNT')});o.count=x.out;ok(x.out==='23514:stock_sheet_of_another_kind','nor a count sheet');
  x=await fresh({evidence_id:W.q.evidence_id});o.used=x.out;ok(x.out==='23505:stock_sheet_already_used'&&effect(x.changed)===NONE,'one sheet, one issue');
  x=await fresh({},{sheet_no:'NO-1'});ok(x.out==='OK','the number NO-1');x=await fresh({},{sheet_no:'NO-1'});o.number=x.out;ok(x.out==='23505:stock_sheet_no_already_recorded','the same number again at the same shop');
  await stockIn(I.salt,5,60,{loc:LA2});x=await fresh({location_id:LA2,purpose_ref:SA2.id},{s:SA2,sheet_no:'NO-1'});o.number_elsewhere=x.out;ok(x.out==='OK','the same number at another shop is another sheet');
  for(const [k,p] of [['other_site',SA2.id],['unknown',uuid()],['business',BA.id]]){x=await fresh({purpose_ref:p});o['purpose_'+k]=x.out;ok(x.out.startsWith('55000:HELD: ISSUE_PURPOSE_HELD')&&effect(x.changed)===NONE,'purpose '+k+': HELD, one answer');}
  for(const [k,l,no] of [['other_shop',LA2],['tenant_b',LB],['unknown',uuid()]]){x=await fresh({location_id:l});o['place_'+k]=x.out;ok(x.out==='23503:stock_location_unknown','place '+k+': unknown at the sheet\'s shop');}
  x=await fresh({actual_at:iso(60_000)});o.future=x.out;ok(x.out==='23514:issue_date_in_future','never in the future');
  x=await fresh({actual_at:iso(-DAY)});o.before_site=x.out;ok(x.out==='23514:stock_site_not_active','a day on which the shop did not exist');
  x=await fresh({actual_at:iso(-300_000)});o.before_role=x.out;ok(x.out.startsWith('55000:HELD: ACCOUNT_ROLE_UNASSIGNED: COST_OF_GOODS'),'a day on which the account had no role: HELD, never a guess');
  const tamper=async f=>{const q=await Q([L(I.salt,'0.1')]);let r;await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await f(tx);await tx`SET LOCAL session_replication_role=origin`;
    r=await refusal(()=>tx.savepoint(z=>z`SELECT api._stock_sheet_place(${A.T}::uuid,${q.evidence_id}::uuid,'ISSUE',${LA}::uuid,${q.actual_at}::timestamptz,clock_timestamp())`));throw ROLL;}).catch(e=>{if(e!==ROLL)throw e;});return r;};
  o.untouched=await tamper(async()=>{});ok(o.untouched==='OK','the place as it is');
  o.paused_since=await tamper(tx=>tx`INSERT INTO org.site_lifecycle (id,tenant_id,site_id,seq,kind,effective_at,reason,disposition_plan_id,actor_id,authority_decision_id,observed_at,idempotency_key,payload_hash)
      VALUES (${uuid()},${A.T},${SA.id},1,'PAUSE',clock_timestamp(),'synthetic',${uuid()},${P.owner},${uuid()},clock_timestamp(),${'p-'+uuid().slice(0,8)},${'0'.repeat(64)})`);ok(o.paused_since==='23514:stock_site_not_active','the shop was open that day and is paused now');
  o.business_left=await tamper(tx=>tx`UPDATE org.business_entity SET valid_to=now()-interval '1 hour' WHERE tenant_id=${A.T} AND business_id=${BA.id}`);ok(o.business_left==='23514:stock_business_not_of_entity','the business had left the legal entity by that day');
  o.place_later=await tamper(tx=>tx`UPDATE org.location SET effective_from=now(), created_at=now(), updated_at=now() WHERE id=${LA}`);ok(o.place_later==='23503:stock_location_unknown','a place that came later than that day');
  {const q=IQ([L(I.flour,1)],{location_id:LX,purpose_ref:SX.id,evidence_id:await sheet('ISSUE',{s:SX})});x=await nw(()=>issue('head',A,q));o.x_role=x.out;ok(x.out.startsWith('55000:HELD: ACCOUNT_ROLE_UNASSIGNED: COST_OF_GOODS'),'an entity without the account: HELD');}
  {const q=IQ([{...L(IB,1),uom_id:UB}],{location_id:LB,purpose_ref:SB.id,evidence_id:await sheet('ISSUE',{who:'other',X:B,s:SB})});
    o.ended=(await refusal(()=>as('other',async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`INSERT INTO pol.settings_adoption (id,tenant_id,scope_id,action_key,publication_id,assigned_scope_id,assignment_digest,adopted_by,authority_decision_id,observed_at)
        VALUES (${uuid()},${B.T},${B.R},'IssueStock',${uuid()},${B.R},${'a'.repeat(64)},${P.adopter},${uuid()},'1')`;await tx`SET LOCAL session_replication_role=origin`;
      await tx`SELECT * FROM api.issue_stock(${S('other')},${B.T}::uuid,${tx.json(q)},${key('is')})`;},admin)));ok(o.ended.startsWith('55000:HELD: ISSUE_POLICY_HELD'),'a tenant whose setting for IssueStock is no longer in force: HELD, the default does not come back');
    const v=await issue('other',B,q),[j]=await admin`SELECT j.policy_version_id p, j.default_route_id d FROM fin.journal j JOIN ops.command_receipt c ON c.occurrence_id=j.occurrence_id WHERE c.id=${v.command_receipt_id}`;o.on_default=j;
    ok(j.p===null&&j.d===DEFB&&(await proj(v)).policy_version_id===DEFB,'a tenant that never adopted a setting: issued, the journal names the default route');}
});

// ======================================================================== the lines of an issue
await test('EI-08',async(o,ok)=>{
  const first=await at(I.salt);const by=async(l,line=2)=>{const q=await Q([L(I.salt,'0.1'),l]);return nw(()=>withDetail(()=>issue('shop',A,q)));};
  const cases={unknown_item:[L(uuid(),1),'23503:stock_item_unknown'],item_of_b:[L(IB,1),'23503:stock_item_unknown'],unknown_unit:[L(I.sugar,1,{uom_id:uuid()}),'23503:stock_unit_unknown'],unit_of_b:[L(I.sugar,1,{uom_id:UB}),'23503:stock_unit_unknown'],
    decimals:[L(I.sugar,'0.0001'),'23514:stock_qty_precision'],half_gram:[L(I.sugar,'0.5',{uom_id:U.g}),'23514:stock_qty_precision'],no_way_back:[L(I.sugar,1,{uom_id:U.back}),'23514:stock_conversion_missing'],later_factor:[L(I.sugar,1,{uom_id:U.late}),'23514:stock_conversion_missing'],third:[L(I.sugar,1,{uom_id:U.third}),'23514:stock_conversion_inexact'],beyond:[L(I.sugar,'9'.repeat(26),{uom_id:U.bag}),'23514:stock_conversion_inexact'],
    never_came:[L(I.never,1),'23514:stock_negative_not_allowed'],no_profile:[L(I.late,1),'23514:stock_negative_not_allowed'],asset:[L(I.mixer,1),'23514:stock_negative_not_allowed'],paused:[L(I.paused,1),'55000:ITEM_PROFILE_SUSPENDED'],too_much:[L(I.ghee,'10.001'),'23514:stock_negative_not_allowed'],
    elsewhere:[L(I.flour,'49.501'),'23514:stock_negative_not_allowed'],zero_value:[L(I.yeast,'0.001'),'OK']};
  for(const [k,[l,want]] of Object.entries(cases)){const x=await by(l);o[k]=x.out;if(want==='OK'){ok(x.out==='OK',k+': exact');continue;}ok(x.out===want+' [2]'&&effect(x.changed)===NONE,k+': '+want+', line 2 named, nothing written');}
  ok(await at(I.salt)===String(Number((Number(first)-0.1).toFixed(3))),'the good first line of a refused issue moved nothing');
  {const x=await nw(()=>withDetail(async()=>issue('shop',A,await Q([L(I.paused,1)],{actual_at:BEFORE_PAUSE}))));o.set_aside_since=x.out;ok(x.out==='55000:ITEM_PROFILE_SUSPENDED [1]'&&!x.changed['inv.movement'],'used before the item was set aside, written down after: refused too');}
  let q=await Q([L(I.ghee,6),L(I.ghee,'4.001')]);let x=await nw(()=>withDetail(()=>issue('shop',A,q)));o.together=x.out;ok(x.out==='23514:stock_negative_not_allowed [2]'&&effect(x.changed)===NONE,'two lines of one item count together');
  q=await Q([L(I.ghee,6),L(I.ghee,4)]);x=await nw(()=>issue('shop',A,q));o.all=x.out;ok(x.out==='OK'&&await at(I.ghee)==='0','exactly what is there');
  await stockIn(I.ghee,10,9500);q=await Q([L(I.sugar,3,{uom_id:U.third})]);const v=await issue('shop',A,q);o.thirds=(await books(v))[0].q;ok(o.thirds==='1','three thirds are one kilo');
});

// ======================================================================== the worked example of a waste
let WW;
await test('EI-09',async(o,ok)=>{
  // oil: 100 kg for 20000, 200 a kilo; 2.5 kg are spilled: 500
  const q=await D(I.oil,'2500',{uom_id:U.g,disposition_kind:'SPOILED',reason:'synthetic: the can was open'}),k=key('w1');let x=await nw(()=>waste('head',A,q));o.unapproved=x.out;ok(x.out.startsWith('55000:HELD: DISPOSITION_APPROVAL_HELD')&&effect(x.changed)===NONE,'without an approval: HELD, nothing written');
  const id=await allow(q,'600');let v;x=await nw(async()=>{v=await waste('head',A,q,k);});o.out=x.out;o.changed=x.changed;WW={q,k,v};
  ok(x.out==='OK'&&effect(x.changed)==='inv.disposition:1,inv.movement:1,fin.cost_layer:1,fin.journal:1,fin.journal_line:2,ops.command_receipt:1,ops.occurrence:1,aud.audit_record:1,pol.effect_enforcement:1','exactly one of each, and the approval spent once');
  const [m]=o.moves=await books(v);ok(m.s==='inv.disposition'&&m.q==='2.5'&&m.v==='500'&&m.out&&m.loc===LA&&m.p===POLW&&m.m===MREF&&m.jl===`D:${ACC.WASTE}:500:true,C:${ACC.INV}:500:true`,'2.5 kg, 500, Dr waste / Cr inventory, under the policy of the approval');
  const [r]=await admin`SELECT d.state, d.location_id=${LA} loc, d.item_id=${I.oil} item, trim_scale(d.qty)::text q, d.uom_id=${U.g} g, trim_scale(d.base_qty)::text b, d.disposition_kind k, d.reason why, d.evidence_id=${q.evidence_ids[0]} ev, d.sheet_no sn, d.approval_request_id=${id} ap, o.origin_namespace ns, o.actor_id=${P.head} actor, c.scope_id=${A.R} root, c.contract_version cv, a.seq::text seq
      FROM inv.disposition d JOIN ops.occurrence o ON o.id=d.occurrence_id JOIN ops.command_receipt c ON c.id=${v.command_receipt_id} AND c.occurrence_id=o.id JOIN aud.audit_record a ON a.subject_id=d.id WHERE d.id=${v.result_id}`;o.row=r;
  ok(r.state==='POSTED'&&r.loc&&r.item&&r.q==='2500'&&r.g&&r.b==='2.5'&&r.k==='SPOILED'&&r.why===q.reason&&r.ev&&r.sn.startsWith('SH-')&&r.ap&&r.ns==='inv.disposition'&&r.actor&&r.root&&r.cv==='c33.record-disposition.synthetic.r1'&&r.seq===String(v.audit_seq),'the waste: what, where, how much, why, on which sheet, by whose approval');
  const p=o.proj=await proj(v);ok(p.disposition_id===v.result_id&&p.value==='500'&&p.approved_ceiling==='600'&&p.approval_request_id===id&&p.policy_version_id===POLW&&p.movement_ids.length===1&&p.journal_ids.length===1,'the stored result');
  const [e]=await admin`SELECT amount, currency, approval_request_id=${id} rq, actor_id=${P.head} who, scope_id=${A.R} root FROM pol.effect_enforcement WHERE action_key='RecordDisposition' AND approval_request_id=${id}`;ok(e.amount==='600'&&e.currency==='XTS'&&e.rq&&e.who&&e.root,'enforced for the approved ceiling');
  ok(await at(I.oil)==='97.5','97.5 kg left');
});

// ======================================================================== the approval of a waste
await test('EI-10',async(o,ok)=>{
  const HOLD='55000:HELD: DISPOSITION_APPROVAL_HELD',try1=async(q,who='head')=>nw(()=>waste(who,A,q));let x;
  const q=await D(I.oil,1);await allow(q,'200',{reviewers:['rev1']});x=await try1(q);o.one_vote=x.out;ok(x.out.startsWith(HOLD),'one of two votes: HELD');
  await allow(q,'200',{digest:'f'.repeat(64)});x=await try1(q);o.digest=x.out;ok(x.out.startsWith(HOLD),'an approval of another waste');
  await allow(q,'199.99');x=await try1(q);o.above=x.out;ok(x.out.startsWith('55000:HELD: DISPOSITION_ABOVE_APPROVAL_HELD: the goods are worth 200 now, more than the approved 199.99')&&effect(x.changed)===NONE,'worth one cent more than approved: HELD, nothing written, nothing spent');
  await allow(q,'200');
  for(const [k,over] of [['qty',{qty:'1.001'}],['unit',{qty:'1000',uom_id:U.g}],['kind',{disposition_kind:'EXPIRED'}],['reason',{reason:q.reason+'.'}],['place',{location_id:LAb}],['item',{item_id:I.sugar}],['sheet',{evidence_ids:[await sheet('WASTE')]}]]){x=await try1({...q,...over});o['other_'+k]=x.out;ok(x.out.startsWith(HOLD)&&effect(x.changed)===NONE,'another '+k+' than approved: HELD');}
  x=await try1(q);o.exact=x.out;ok(x.out==='OK','worth exactly the approved amount: posted');
  // the price moves between approval and posting
  const up=await D(I.oil,1);await allow(up,'200');await stockIn(I.oil,10,4000);x=await try1(up);o.price_up=x.out;ok(x.out.startsWith('55000:HELD: DISPOSITION_ABOVE_APPROVAL_HELD'),'the average went up after the approval: HELD');
  await allow(up,'250');let v;x=await nw(async()=>{v=await waste('head',A,up);});o.renewed=[x.out,(await proj(v)).value,(await proj(v)).approved_ceiling];ok(x.out==='OK'&&Number(o.renewed[1])>200&&Number(o.renewed[1])<250&&o.renewed[2]==='250','a new approval with a higher ceiling: the value of the moment is posted, not the ceiling');
  const self=await D(I.oil,1);await allow(self,'300');x=await try1(self,'rev1');o.reviewer=x.out;ok(x.out==='C1E01:enforcement_held:APPROVAL_INVALID'&&effect(x.changed)===NONE,'a reviewer cannot post what they approved');
  x=await try1(self,'clerk');o.other_actor=x.out;ok(x.out==='OK','another person with the right can');
  const cur=await D(I.oil,1);await allow(cur,'300',{currency:'XXX'});x=await try1(cur);o.currency=x.out;ok(x.out==='C1E01:enforcement_held:APPROVAL_INVALID','an approval in another currency');
  await allow(cur,'300');await allow(cur,'301',{currency:'XXX'});x=await try1(cur);o.valid_one=x.out;ok(x.out==='OK','a newer approval that does not hold does not hide the older one that does');
  {let r;await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`DELETE FROM sas.action_work_class WHERE action_key='RecordDisposition'`;await tx`SET LOCAL session_replication_role=origin`;
    r=await refusal(async()=>{await as('head',z=>z`SELECT * FROM api.record_disposition(${S('head')},${A.T}::uuid,${z.json(q)},${key('wc')})`,{begin:f=>tx.savepoint(f)});});throw ROLL;}).catch(e=>{if(e!==ROLL)throw e;});o.no_class_record_disposition=r;ok(r.startsWith('55000:HELD: resource admission'),'RecordDisposition asks the resource gate');}
});

// ======================================================================== the rest of a waste
await test('EI-11',async(o,ok)=>{
  const g=await D(I.oil,1),cut=k=>Object.fromEntries(Object.entries(g).filter(([z])=>z!==k));
  const bad={array:[],extra:{...g,value:'5'},no_item:cut('item_id'),no_unit:cut('uom_id'),no_place:cut('location_id'),no_qty:cut('qty'),no_kind:cut('disposition_kind'),no_reason:cut('reason'),no_sheet:cut('evidence_ids'),item:{...g,item_id:'x'},zero:{...g,qty:'0.0'},minus:{...g,qty:'-1'},number:{...g,qty:1},kind:{...g,disposition_kind:'STOLEN'},kind_type:{...g,disposition_kind:null},
    reason:{...g,reason:''},blank:{...g,reason:' \n '},reason_long:{...g,reason:'x'.repeat(4001)},reason_type:{...g,reason:5},sheets_none:{...g,evidence_ids:[]},sheets_type:{...g,evidence_ids:g.evidence_ids[0]},sheets_bad:{...g,evidence_ids:['x']}};
  o.bad={};for(const [k,q] of Object.entries(bad)){const x=await nw(()=>waste('head',A,q));o.bad[k]=x.out;ok(x.out===BADW&&empty(x.changed),k+': 23514, nothing written');}
  let x;for(const [k,q] of [['a second evidence_id',{...g,evidence_ids:[...g.evidence_ids,uuid()]}]]){x=await nw(()=>waste('head',A,q));o[k]=x.out;ok(x.out.startsWith('55000:HELD: DISPOSITION_MEMBER_HELD: RecordDisposition r1 does not carry '+k)&&effect(x.changed)===NONE,k+': HELD by name');}
  x=await nw(()=>waste('head',A,{...g,lot_id:uuid()}));o.lot=x.out;ok(x.out==='23503:stock_lot_unknown'&&effect(x.changed)===NONE,'an unknown lot: refused, not dropped');
  o.unbound=await refusal(()=>w.begin(tx=>tx`SELECT * FROM api.record_disposition(${S('head')},${A.T}::uuid,'[]'::jsonb,${key('u')})`));ok(o.unbound===UNBOUND,'an unbound subject first');
  for(const [k,f] of [['no_grant',()=>waste('setter',A,g)],['site_only',()=>waste('shop',A,g)],['b_in_a',()=>waste('other',A,g)]]){x=await nw(f);o[k]=x.out;ok(x.out===AUTH&&empty(x.changed),k+': 42501');}
  const cases={unknown_sheet:[{evidence_ids:[uuid()]},'23503:stock_sheet_unknown'],issue_sheet:[{evidence_ids:[await sheet('ISSUE')]},'23514:stock_sheet_of_another_kind'],used:[{evidence_ids:WW.q.evidence_ids},'23505:stock_sheet_already_used'],place:[{location_id:LA2},'23503:stock_location_unknown'],unknown_item:[{item_id:uuid()},'23503:stock_item_unknown'],
    decimals:[{qty:'0.0001'},'23514:stock_qty_precision'],third:[{uom_id:U.third},'23514:stock_conversion_inexact'],no_way_back:[{uom_id:U.back},'23514:stock_conversion_missing']};
  for(const [k,[over,want]] of Object.entries(cases)){x=await nw(()=>waste('head',A,{...g,...over}));o[k]=x.out;ok(x.out===want&&effect(x.changed)===NONE,k+': '+want);}
  o.tenant_b=(await nw(()=>waste('other',B,g))).out;ok(o.tenant_b==='23503:stock_sheet_unknown','a sheet of tenant A is unknown in tenant B');
  for(const [k,q] of [['too_much',await D(I.ghee,'10.001')],['never_came',await D(I.never,1)],['empty_place',await D(I.ghee,1,{location_id:LAb})]]){await allow(q,'99999');x=await nw(()=>waste('head',A,q));o[k]=x.out;ok(x.out==='23514:stock_negative_not_allowed'&&effect(x.changed)===NONE,k+': never below zero, also when approved');}
  const n1=await D(I.salt,'0.1',{no:{sheet_no:'NO-1'}});await allow(n1,'50');x=await nw(()=>waste('head',A,n1));o.number_kind=x.out;ok(x.out==='OK','a waste sheet may carry a number an issue sheet carries');const n2=await D(I.salt,'0.1',{no:{sheet_no:'NO-1'}});x=await nw(()=>waste('head',A,n2));o.number=x.out;ok(x.out==='23505:stock_sheet_no_already_recorded','the same number again');
});

// ---------------------------------------------------------------- the reversal (123)
await A.grant('clerk','ReverseStockMovement');
{const r=await refusal(()=>as('owner',tx=>tx`SELECT api.register_action(${S('owner')},${A.T}::uuid,${A.R}::uuid,'ReverseStockMovement'::text,'NONMONETARY'::text)`));if(r!=='OK')throw new Error('register_action: '+r);}
const askReverse=async m=>{const pl={movement_id:m,reason:'synthetic: counted wrongly',evidence_id:W.q.evidence_id};
  const r=await as('clerk',tx=>tx`SELECT * FROM api.request_action(${S('clerk')},${A.T}::uuid,${A.R}::uuid,'ReverseStockMovement'::text,${tx.json(pl)}::jsonb,'synthetic correction'::text,'{}'::uuid[],NULL::bigint,${new Date(Date.now()+DAY)}::timestamptz,${key('ask')}::text)`.then(one));let d;
  for(const who of ['rev1','rev2']){const [i]=await admin`SELECT r.version::int v, r.payload_hash::text h, s.id stage, s.stage_key sk, s.policy_version_id route FROM pol.action_request r JOIN pol.approval_stage_assignment s ON (s.tenant_id,s.request_id)=(r.tenant_id,r.id) WHERE r.id=${r.request_id} ORDER BY s.stage_order LIMIT 1`;
    d=await as(who,tx=>tx`SELECT * FROM api.review_action(${S(who)},${A.T}::uuid,${r.request_id}::uuid,'APPROVE','synthetic independent review','{}'::uuid[],${i.v}::bigint,${i.sk},${i.h},${i.route}::uuid,${i.stage}::uuid,${key('rv')})`.then(one));}
  return {...pl,review_id:d.review_id};};
const applyReverse=(q,k=key('rev'))=>as('clerk',tx=>tx`SELECT * FROM api.reverse_stock_movement(${S('clerk')},${A.T}::uuid,${tx.json(q)},${k})`.then(one));
const reverseAll=async v=>{for(const m of (await proj(v)).movement_ids)await applyReverse(await askReverse(m));};
// ======================================================================== reversal
await test('EI-12',async(o,ok)=>{
  const q0=[await at(I.sugar)],v=await issue('shop',A,await Q([L(I.sugar,4)],{no:{sheet_no:'BACK-1'}})),[m0]=await books(v);const again=async()=>nw(async()=>issue('shop',A,await Q([L(I.sugar,3)],{no:{sheet_no:'BACK-1'}})));
  o.before=(await again()).out;ok(o.before==='23505:stock_sheet_no_already_recorded','while it stands its number is taken');
  await stockIn(I.sugar,10,2000);const r=await askReverse((await proj(v)).movement_ids[0]),x=await nw(()=>applyReverse(r));o.issue=x.out;ok(x.out==='OK'&&x.changed['inv.movement']===1&&x.changed['fin.journal']===1,'the issue goes back');
  const back=(await admin`SELECT trim_scale(m.qty)::text q, trim_scale(c.base_value)::text v, m.to_account_id IS NOT NULL i, (SELECT string_agg(CASE WHEN l.debit_base>0 THEN 'D' ELSE 'C' END||':'||l.account_id::text||':'||trim_scale(l.debit_base+l.credit_base)::text,',' ORDER BY l.debit_base DESC) FROM fin.journal_line l JOIN fin.journal j ON j.id=l.journal_id WHERE j.occurrence_id=m.occurrence_id) jl
      FROM inv.movement m JOIN fin.cost_layer c ON c.movement_id=m.id WHERE m.original_movement_id=${(await proj(v)).movement_ids[0]}`)[0];o.back=back;ok(back.i&&back.q==='4'&&back.v===m0.v&&back.jl===`D:${ACC.INV}:${m0.v},C:${ACC.COGS}:${m0.v}`,'at the value it left with, although the average is another now');
  ok(Number(await at(I.sugar))===Number(q0[0])+10,'the goods are back');o.after=(await again()).out;ok(o.after==='OK','its number may be entered again');
  o.twice=(await nw(async()=>applyReverse(await askReverse((await proj(v)).movement_ids[0])))).out;ok(o.twice!=='OK','not twice');
  const wv=await at(I.oil),y=await nw(async()=>applyReverse(await askReverse((await proj(WW.v)).movement_ids[0])));o.waste=y.out;ok(y.out==='OK'&&Number(await at(I.oil))===Number(wv)+2.5,'the waste goes back');
  o.replay=(await waste('head',A,WW.q,WW.k)).replayed;ok(o.replay===true,'its own key still answers with the stored result');
});

// ======================================================================== replay and concurrency
await test('EI-13',async(o,ok)=>{
  let r;let x=await nw(async()=>{r=await issue('shop',A,W.q,W.k);});ok(x.out==='OK'&&r.replayed===true&&r.result_id===W.v.result_id&&r.command_receipt_id===W.v.command_receipt_id&&r.audit_seq===W.v.audit_seq&&effect(x.changed)===NONE,'an issue again with the same key: the stored result, nothing written');
  x=await nw(async()=>{r=await waste('head',A,WW.q,WW.k);});ok(x.out==='OK'&&r.replayed===true&&r.result_id===WW.v.result_id&&r.command_receipt_id===WW.v.command_receipt_id&&r.audit_seq===WW.v.audit_seq&&effect(x.changed)===NONE,'a waste the same');
  // the tenant context of the caller survives: a first call, a replay and the plan of a waste
  const ctx=(who,f)=>as(who,async tx=>{await tx`SELECT set_config('c10.aud_tenant','kept',true)`;await f(tx);return (await tx`SELECT current_setting('c10.aud_tenant') v`)[0].v;},admin);
  o.context=[await ctx('shop',tx=>tx`SELECT * FROM api.issue_stock(${S('shop')},${A.T}::uuid,${tx.json(W.q)},${W.k})`),await ctx('head',tx=>tx`SELECT * FROM api.record_disposition(${S('head')},${A.T}::uuid,${tx.json(WW.q)},${WW.k})`)];
  ok(o.context.join()==='kept,kept','the caller\'s own context is given back by a replay');
  for(const [k,f,want] of [['issue_payload',()=>issue('shop',A,{...W.q,lines:W.q.lines.slice(0,1)},W.k),'different_payload'],['issue_actor',()=>issue('clerk',A,W.q,W.k),'another_actor'],['waste_payload',()=>waste('head',A,{...WW.q,qty:'2501'},WW.k),'different_payload'],['waste_actor',()=>waste('clerk',A,WW.q,WW.k),'another_actor']]){
    x=await nw(f);o[k]=x.out;ok(x.out.startsWith('23505:idempotency_key_reused_')&&x.out.endsWith(want)&&effect(x.changed)===NONE,k+': '+want);}
  const pool=item=>`inv.pool:${A.T}:${EA.E}:${BA.id}:${item}:${SA.id}`,gate=async(item,f)=>{const s=session();let p;await s.begin(async tx=>{await tx`SELECT pg_advisory_xact_lock(hashtextextended(${pool(item)},0))`;p=Promise.all(f.map(value));await sleep(900);});await s.end();return p;};
  const q=await Q([L(I.rice,1)]),k1=key('two'),b1=await census(),t1=await gate(I.rice,[()=>issue('shop',A,q,k1),()=>issue('shop',A,q,k1)]);o.one_key=t1.map(t=>t.result_id?'OK':t);
  ok(t1[0].result_id&&t1[0].result_id===t1[1].result_id&&t1.filter(t=>t.replayed).length===1&&delta(b1,await census())['inv.stock_issue']===1,'two calls at once with one key: one issue');
  const left=Number(await at(I.rice)),most=String(left-10),qa=await Q([L(I.rice,most)]),qb=await Q([L(I.rice,most)]),t2=(await gate(I.rice,[()=>issue('shop',A,qa),()=>issue('clerk',A,qb)])).map(t=>t.result_id?'OK':t).sort();o.two_people=t2;ok(t2.join()==='23514:stock_negative_not_allowed,OK'&&await at(I.rice)==='10','two people take more than half at once: one is issued, the other refused');
  const same=await sheet('ISSUE',{who:'shop'}),t3=(await gate(I.rice,[()=>issue('shop',A,IQ([L(I.rice,1)],{evidence_id:same})),()=>issue('clerk',A,IQ([L(I.rice,2)],{evidence_id:same}))])).map(t=>t.result_id?'OK':t).sort();o.one_sheet=t3;ok(t3.join()==='23505:stock_sheet_already_used,OK','one sheet used twice at once: one issue');
  const dq=await D(I.rice,1);await allow(dq,'500');const t4=(await gate(I.rice,[()=>waste('head',A,dq),()=>waste('clerk',A,dq)])).map(t=>t.result_id?'OK':t).sort();o.one_waste=t4;ok(t4.join()==='23505:stock_sheet_already_used,OK','one approved waste posted twice at once: once');
  const qe=await Q([L(I.sugar,'0.1'),L(I.rice,'0.1')]);
  // the settings of every item are held before any stock: whoever changes a setting never waits for someone who waits for them
  {const s=session(),z=session();let f,free;await s.begin(async tx=>{await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`mdm.business_item_profile:${A.T}:${BA.id}:`+[I.sugar,I.rice].sort()[1]},0))`;f=value(()=>issue('shop',A,qe));await sleep(1200);
    free=await z.begin(async t=>(await t`SELECT pg_try_advisory_xact_lock(hashtextextended(${`inv.pool:${A.T}:${EA.E}:${BA.id}:`+[I.sugar,I.rice].sort()[0]+':'+SA.id},0)) l`)[0].l);});await s.end();await z.end();o.settings_first=[free,(await f).result_id?'OK':await f];ok(o.settings_first.join()==='true,OK','while one item\'s setting is being changed, no stock is locked yet; then it goes through');}
  // every stock of the document is taken before the first line is posted, in one order whatever the order of the lines
  {const [lo,hi]=[I.sugar,I.rice].sort(),qf=await Q([L(hi,'0.1'),L(lo,'0.1')]),s=session(),z=session();let f,free;await s.begin(async tx=>{await tx`SELECT pg_advisory_xact_lock(hashtextextended(${pool(lo)},0))`;f=value(()=>issue('shop',A,qf));await sleep(1200);
    free=await z.begin(async t=>(await t`SELECT pg_try_advisory_xact_lock(hashtextextended(${pool(hi)},0)) l`)[0].l);});await s.end();await z.end();const r=await f;o.one_order=[free,r.result_id?'OK':r];ok(o.one_order.join()==='true,OK','while the first stock in that order is busy, the later one is not taken');}
  const qs=[];for(let i=0;i<8;i++)qs.push(await Q(i%2?[L(I.salt,'0.1'),L(I.sugar,'0.1')]:[L(I.sugar,'0.1'),L(I.salt,'0.1')]));const t5=await Promise.all(qs.map((z,i)=>value(()=>issue(i%3?'shop':'clerk',A,z))));o.crossing=t5.map(t=>t.result_id?'OK':t);ok(t5.every(t=>t.result_id),'eight issues of the same goods in crossing order: no deadlock, all recorded');
  {const qi=await Q([L(I.sugar,'0.1')]),dw=await D(I.sugar,'0.1');await allow(dw,'500');
    o.context_first=[await ctx('shop',tx=>tx`SELECT * FROM api.issue_stock(${S('shop')},${A.T}::uuid,${tx.json(qi)},${key('ctx')})`),await ctx('head',tx=>tx`SELECT api._disposition_plan(${A.T}::uuid,api._disposition_request(${tx.json(dw)}::jsonb),clock_timestamp())`),
      await ctx('head',tx=>tx`SELECT * FROM api.record_disposition(${S('head')},${A.T}::uuid,${tx.json(dw)},${key('ctx')})`)];ok(o.context_first.join()==='kept,kept,kept','and by a first issue, the plan of a waste and a first waste');}
});

// ======================================================================== isolation and one writer
await test('EI-14',async(o,ok)=>{
  const q=WQ(IB,1,{uom_id:UB,location_id:LB,evidence_ids:[await sheet('WASTE',{who:'other',X:B,s:SB})]});await allow(q,'7',{X:B,reviewers:['rev1']});const v=await waste('other',B,q);o.b=(await proj(v)).value;const [dr]=await admin`SELECT x.policy_version_id p, x.default_route_id d FROM pol.effect_enforcement x WHERE x.tenant_id=${B.T} AND x.action_key='RecordDisposition'`;o.dr=dr;ok(o.b==='7'&&dr.p===null&&dr.d===DEFB,'tenant B wastes its own goods, on the default route');
  const seen=T=>admin.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${T},true)`;await tx`SET LOCAL ROLE c10_definer`;return (await tx`SELECT count(*)::int d, count(*) FILTER (WHERE tenant_id<>${T})::int df, (SELECT count(*)::int FROM inv.stock_issue) i, (SELECT count(*)::int FROM inv.stock_issue WHERE tenant_id<>${T}) f FROM inv.disposition`)[0];});
  o.rows={a:await seen(A.T),b:await seen(B.T)};ok(o.rows.a.i>10&&o.rows.a.d>3&&o.rows.a.f===0&&o.rows.a.df===0&&o.rows.b.i===1&&o.rows.b.d===1&&o.rows.b.df===0,'each tenant\'s context sees its own rows only');
  for(const [t,id] of [['stock_issue',W.v.result_id],['disposition',WW.v.result_id]]){const [row]=await admin`SELECT * FROM inv.${admin(t)} WHERE id=${id}`;
    o[t]=await refusal(()=>admin`INSERT INTO inv.${admin(t)} ${admin({...row,id:uuid(),evidence_id:uuid(),...(t==='stock_issue'?{lines:admin.json(row.lines)}:{})})}`);ok(o[t]===`55000:HELD: inv.${t} is produced only by its B04 ${t==='stock_issue'?'S5':'S4'} writer (D-30)`,t+': the owner\'s own insert is refused');
    ok((await refusal(()=>w`INSERT INTO inv.${w(t)} (id) VALUES (${uuid()})`)).startsWith('42501:')&&(await refusal(()=>w`SELECT 1 FROM inv.${w(t)}`)).startsWith('42501:'),t+': the application neither writes nor reads');
    for(const f of [()=>admin`DELETE FROM inv.${admin(t)} WHERE id=${id}`,()=>admin`UPDATE inv.${admin(t)} SET version=2 WHERE id=${id}`]){const e=await refusal(f);ok(e===`23514:${t} identity is immutable`,t+': no change, no delete ('+e+')');}}
});

// ======================================================================== accounts, method, pools
await test('EI-15',async(o,ok)=>{
  // the INVENTORY role moves to another account; the goods still leave from the account they stand on; the other side follows the day
  const before=iso(-100);await reRole(EA,'INVENTORY',ACC.INV2,1500);await reRole(EA,'COST_OF_GOODS',ACC.COGS2,1500);
  const v1=await issue('shop',A,await Q([L(I.flour,1)],{actual_at:before})),v2=await issue('shop',A,await Q([L(I.flour,1)],{actual_at:iso(-50)})),[a]=await books(v1),[b]=await books(v2);o.jl=[a.jl,b.jl];
  ok(a.jl.startsWith(`D:${ACC.COGS}:`)&&a.jl.includes(`C:${ACC.INV}:`)&&b.jl.startsWith(`D:${ACC.COGS2}:`)&&b.jl.includes(`C:${ACC.INV}:`),'out of the account the pool stands on; cost to the account of that day');
  // another method version in force: the pool goes on under its own
  let other;await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
      VALUES (${uuid()},${A.T},'method_version_ref','moving-average/2',${A.R},'v1',${uuid()},${'e'.repeat(64)},${uuid()},'2025-01-01T00:00:00Z',NULL)`;await tx`SET LOCAL session_replication_role=origin`;other=(await tx`SELECT method_version_ref m, inventory_account_id i FROM api._stock_pool_basis(${A.T}::uuid,${EA.E}::uuid,${BA.id}::uuid,${I.flour}::uuid,${SA.id}::uuid)`)[0];throw ROLL;}).catch(e=>{if(e!==ROLL)throw e;});
  o.basis=other;ok(other.m===MREF&&other.i===ACC.INV,'the pool\'s own method and account');
  const [none]=await admin`SELECT method_version_ref m, inventory_account_id i FROM api._stock_pool_basis(${A.T}::uuid,${EA.E}::uuid,${BA.id}::uuid,${I.never}::uuid,${SA.id}::uuid)`;ok(none.m===null&&none.i===null,'an item that never moved has none');
  // an emptied stock starts again on another account: from then on goods leave from that one
  await issue('shop',A,await Q([L(I.yeast,await at(I.yeast))]));o.emptied=await at(I.yeast);await stockIn(I.yeast,4,8,{inv:ACC.INV2});const [y]=await books(await issue('shop',A,await Q([L(I.yeast,1)])));ok(o.emptied==='0'&&y.v==='2'&&y.jl.includes(`C:${ACC.INV2}:2:`),'the account of the latest movement, not of the first');
  // two shops, two averages (K-147)
  await stockIn(I.rice,10,1000,{loc:LA2,inv:ACC.INV2});const v3=await issue('head',A,await Q([L(I.rice,1)],{location_id:LA2,purpose_ref:SA2.id,no:{s:SA2}})),v4=await issue('head',A,await Q([L(I.rice,1)]));o.per_site=[(await books(v3))[0].v,(await books(v4))[0].v];ok(o.per_site.join()==='100,60','each shop at its own average');
  o.per_site_account=[(await books(v3))[0].jl.includes(`C:${ACC.INV2}:`),(await books(v4))[0].jl.includes(`C:${ACC.INV}:`)];ok(o.per_site_account.every(Boolean),'and out of the account its own stock stands on');
});

// ======================================================================== the books at the end
await test('EI-16',async(o,ok)=>{
  o.ledger=await admin`SELECT l.site_id, trim_scale(sum(l.debit_base-l.credit_base))::text acc, (SELECT trim_scale(sum(CASE WHEN m.to_account_id IS NOT NULL THEN c.base_value ELSE -c.base_value END))::text FROM inv.movement m JOIN fin.cost_layer c ON c.movement_id=m.id JOIN inv.stock_account a ON a.id=coalesce(m.to_account_id,m.from_account_id) JOIN org.location lo ON lo.id=a.location_id WHERE lo.site_id=l.site_id) stock
    FROM fin.journal_line l JOIN fin.account ac ON ac.id=l.account_id WHERE ac.account_kind='ASSET' GROUP BY l.site_id`;ok(o.ledger.length===4&&o.ledger.every(x=>x.acc===x.stock),'at every shop the inventory account equals the value of its stock');
  const [b]=await admin`SELECT (SELECT count(*)::int FROM fin.journal j WHERE (SELECT sum(debit_base)-sum(credit_base) FROM fin.journal_line l WHERE l.journal_id=j.id)<>0) uneven, (SELECT count(*)::int FROM inv.stock_issue i WHERE jsonb_array_length(i.lines)<>(SELECT count(*) FROM inv.movement m WHERE m.occurrence_id=i.occurrence_id)) short,
      (SELECT count(*)::int FROM inv.stock_issue i, jsonb_array_elements(i.lines) l WHERE NOT EXISTS (SELECT FROM inv.movement m JOIN inv.stock_account a ON a.id=m.from_account_id WHERE m.occurrence_id=i.occurrence_id AND m.movement_slot='inv.stock_issue:'||(l->>'line_no') AND m.qty=(l->>'base_qty')::numeric AND a.item_id=(l->>'item_id')::uuid AND a.location_id=i.location_id AND m.occurred_at=i.actual_at)) misfit,
      (SELECT count(*)::int FROM inv.disposition d WHERE (SELECT count(*) FROM inv.movement m JOIN inv.stock_account a ON a.id=m.from_account_id WHERE m.occurrence_id=d.occurrence_id AND m.qty=d.base_qty AND a.item_id=d.item_id AND a.location_id=d.location_id)<>1) waste,
      (SELECT count(*)::int FROM (SELECT a.id FROM inv.movement m JOIN inv.stock_account a ON a.id IN (m.from_account_id,m.to_account_id) GROUP BY a.id HAVING sum(CASE WHEN m.to_account_id=a.id THEN m.qty ELSE -m.qty END)<0) z) below`;o.fit=b;ok(Object.values(b).every(n=>n===0),'every journal is even, every line has exactly its movement, no place is below zero');
});

// ======================================================================== size
await test('EI-17',async(o,ok)=>{
  const items=[I.sugar,I.salt,I.oil];const q=await Q(Array.from({length:300},(_,i)=>L(items[i%3],'0.01')));const t=Date.now();const v=await issue('shop',A,q);o.ms=Date.now()-t;ok((await proj(v)).movement_ids.length===300&&o.ms<60000,'an issue of 300 lines');
});

notRun('EI-18','Not built in r1: issues for an order, a work order, a project or a service job; reservations; serials on an issue or a waste; more than one place on a sheet; more than one sheet; a waste limit below which no second person is asked (K-152 (4)); a rounding of values; real stock sheets.',
  ['the card of each purpose (B05, C-206)','C-030 reservations','the serial card','the setting for a waste limit with the card that first needs it','the approved rounding rule and its account (K-141)','Operational Activation']);

await finish('b04_ei_postgres');
