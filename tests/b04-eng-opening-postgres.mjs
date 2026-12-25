// B04 engine E3 (card #171, migration 119 PROVISIONAL): C-22 ApproveOpening r1, the opening STOCK posting, receipt key b04_eo_postgres.
// The H-21.5 engine integrity suite for the first PUBLIC writer on the 113 / 116 engines (C10-OWNER-MASTER H-20.2, H-20.3, H-21.2(a), H-21.4
// E3, H-21.5, K-130, K-133). Real PostgreSQL, SYNTHETIC data only, a throwaway database migrated through the whole chain (tests/postgres.py
// B04 loop, slice key eo). Every posting below is committed by the restricted application role (the EJ-13 commit-time check, card #344).
//   EO-01  structure: api.approve_opening keeps its 064 signature, owner, ACL and pinned search_path; api._opening_posting_plan is private
//          (definer only); K-1 ApproveOpening is SUPPORTED through the K-130 history (from 064), K-5 MANDATORY; StageOpening (064) stays
//          HELD; the registry guard is enabled; no stock, journal or staging table changed its holds, guards or policies.
//   EO-02  no live marker: a malformed request is 23514 first; a well-formed one is the 064 hold OPENING_POSTING_HELD word for word, with or
//          without a grant; nothing written.
//   EO-03  the worked example: three staged rows at three sites of two businesses of one legal entity are posted in one command: one
//          movement, one cost layer and one two-line balanced journal per row (Dr inventory / Cr opening equity), every line carrying the
//          row's own business and site, all dated the batch's as_of; on-hand per location and value per business pool; one RECORDED receipt
//          naming the movements and journals, one audit row, one enforcement under the routed policy version.
//   EO-04  authorization before field refusal: an unbound subject, a member without the grant, a grant below the tenant root: 42501 with a
//          known and with an unknown batch alike (no existence oracle); only then 23503 for the unknown batch; shape is 23514 first.
//   EO-05  maker-checker: the stager cannot approve its own batch nor be one of its reviewers; the requester cannot review; a half-reviewed
//          approval and an executor who reviewed are refused; nothing written in any case; the stager may ask for the approval.
//   EO-06  the approval is bound to the plan: an understated amount, another digest, another batch's approval, a REJECT decision, another
//          tenant's ApproveOpening decision: refused, nothing written.
//   EO-07  single effect: a retry with the same key returns the stored result and writes nothing; a changed payload or another actor on
//          the key is 23505; a second posting of the batch under another key is 23505; two concurrent calls post once; the same key in
//          another tenant is another command; the caller's tenant context is the same after a posting and after a replay.
//   EO-08  the plan refuses the whole batch and names the row: a quarantined batch, an unknown blank, a row that is not a stock row
//          (missing, extra or mistyped fact), amounts (zero, negative, too many places, unit precision), unknown site, location, item, unit
//          or account, an offset account that is not EQUITY, an inventory account that is not an ASSET, a business of another entity, no
//          item profile, an item that is equipment in that business while it is stock in another (K-133); a site paused at as_of or since, a
//          location not yet in force at as_of; an item suspended after the approval; more than 1000 rows and two methods in force are HELD; the lines come in source row order; the digest binds what the lines resolve to; nothing written.
//   EO-09  one transaction: when the LAST row is refused by the engine after earlier rows were written (an inexact or missing conversion; no
//          open fiscal period), nothing of the batch survives, seen by an independent session; the approval stays unused.
//   EO-10  first movement: a pool that already holds a movement refuses the batch (23514, rows named); two rows of one pool in one batch
//          both post; with "cost per site" (K-147, the default since K-148) each site is its own pool, so a second site opens later in its own batch; a
//          first movement that is still uncommitted makes the opening wait and then refuses it, per business and per site; the opening takes
//          the profile locks before any pool lock.
//   EO-11  exact conversion: a row written in grams is stored in the item's stock unit exactly.
//   EO-12  tenant isolation: another tenant's approver cannot post or see this tenant's batch; each tenant posts its own; the definer in
//          the other tenant's context sees none of it.
//   EO-13  one writer: the application role cannot call the plan, the stock engine or the journal engine; a staged batch and its rows cannot be updated.
//   EO-14  synthetic never promoted: with the marker dead the command is the 064 hold again and nothing is written.
//   EO-15  the moving-average worked example on an opened pool: opened 100 at 50, receive 100 at 70, issue 50: 3000 issued, 150 units worth
//          9000 left.
//   EO-16  NOT_RUN with re-entry: opening lines other than stock, tracked stock, reversal of an opening, the 058 effect slots.
// Fixture rows that no admitted writer can produce yet (legal entities, businesses, sites, locations, the method definition) are direct
// synthetic rows, disclosed here (the b04-eng-stock shape); units, items, conversions, the evidence intent, the source document and the
// staged batch go through their own writers, the item profile through C-311 after its in-test promotion (the 115 IP-15b precedent).
// Usage: node tests/b04-eng-opening-postgres.mjs local <unix-socket-dir> <database>
import {createHash} from 'node:crypto';
import postgres from 'postgres';
import {readdirSync,readFileSync} from 'node:fs';
import {harness,uuid,refusal,fmt,one,DAY,UNBOUND,AUTH,ROUTE_MEMBERS} from './lib-b04.mjs';
import {decideFor} from './lib-settings-flow.mjs';

const [, , , socketDir, database]=process.argv;
const H=await harness('b04eo',['stager','boss','boss2','setter','nob','other','bstager']);
const {admin,w,P,S,key,as,census,delta,nw,test,notRun,setup,finish}=H;
const empty=c=>Object.keys(c).length===0;
const sha=s=>createHash('sha256').update(s).digest('hex');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const past=(ms=1000)=>new Date(Math.floor((Date.now()-ms)/1000)*1000).toISOString().replace('.000Z','Z');
const future=(ms=3_600_000)=>new Date(Math.ceil((Date.now()+ms)/1000)*1000).toISOString().replace('.000Z','Z');
const withDetail=async f=>{try{await f();return 'OK';}catch(e){return fmt(e)+(e?.detail?' ['+e.detail+']':'');}};
const withDetailValue=async f=>{try{return await f();}catch(e){return fmt(e)+(e?.detail?' ['+e.detail+']':'');}};
const session=()=>postgres({host:socketDir,user:'postgres',database,max:1,onnotice:()=>{}});
const HOLD='55000:HELD: OPENING_POSTING_HELD: ApproveOpening (native INV/FIN opening posting is B04; no committed effect slot in B03); re-entry B04 admitted, the INV/FIN effect kinds admitted in T412, C035 closed and the C006 B04 part';
const EFFECT=['inv.stock_account','inv.movement','fin.cost_layer','fin.journal','fin.journal_line','ops.command_receipt','aud.audit_record','pol.effect_enforcement'];
const noEffect=c=>EFFECT.every(t=>!c[t]);

const worlds=await setup({a:[...ROUTE_MEMBERS,'stager','boss','boss2','setter','nob'],b:[...ROUTE_MEMBERS,'other','bstager']},
  {beforePin:async o=>({pa:await H.routePolicy(o.a,'ApproveOpening'),pb:await H.routePolicy(o.b,'ApproveOpening')})});
const A=worlds.a,B=worlds.b,POLICY=worlds.extra.pa.policyVersionId,POLICY_B=worlds.extra.pb.policyVersionId;
const approve=(who,X,q,ik,conn=w)=>as(who,tx=>tx`SELECT * FROM api.approve_opening(${S(who)},${X.T}::uuid,${tx.json(q)},${ik})`.then(one),conn);

// ======================================================================== structure (no marker needed)
await test('EO-01',async(o,ok)=>{
  const fn=async sig=>(await admin`SELECT p.prosecdef def, pg_get_userbyid(p.proowner) owner, p.proconfig::text cfg,
      has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app, has_function_privilege('c10_app_reader',p.oid,'EXECUTE') reader,
      EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) pub,
      pg_get_function_result(p.oid) ret FROM pg_proc p WHERE p.oid=${sig}::regprocedure`)[0];
  o.command=await fn('api.approve_opening(text,uuid,jsonb,text)');
  ok(o.command?.def&&o.command.owner==='c10_definer'&&o.command.cfg==='{"search_path=pg_catalog, pg_temp"}'&&o.command.app&&!o.command.reader&&!o.command.pub
    &&o.command.ret==='TABLE(batch_id uuid, movement_ids uuid[], journal_ids uuid[], state text, audit_seq bigint, replayed boolean)',
    'the command: the 064 signature and result, definer-owned, pinned search_path, EXECUTE for the application writer only');
  o.plan=await fn('api._opening_posting_plan(uuid,uuid)');
  ok(o.plan?.def&&o.plan.owner==='c10_definer'&&o.plan.cfg==='{"search_path=pg_catalog, pg_temp"}'&&!o.plan.app&&!o.plan.reader&&!o.plan.pub,'the plan: private, definer only');
  o.k1=await admin`SELECT g.action_key k, g.subject_kind sk, g.handler h, g.state s, g.handler_migration m,
      (SELECT x.from_state||'>'||x.to_state||':'||x.from_migration FROM iam.grantable_action_history x WHERE x.action_key=g.action_key) hist,
      (SELECT c.work_class||':'||c.handlers::text FROM sas.action_work_class c WHERE c.action_key=g.action_key) k5
    FROM iam.grantable_action g WHERE g.action_key IN ('ApproveOpening','StageOpening','StageOpeningR1') ORDER BY 1`;
  const [ap,st,sr]=o.k1;
  ok(ap?.s==='SUPPORTED'&&ap.sk==='MONETARY'&&ap.h==='approve_opening'&&ap.hist==='HELD>SUPPORTED:064'&&ap.k5==='MANDATORY:{approve_opening}','K-1 ApproveOpening SUPPORTED through the K-130 history from 064, K-5 MANDATORY');
  ok(st?.s==='HELD'&&st.hist===null&&st.k5===null&&sr?.s==='SUPPORTED'&&sr.m==='106','StageOpening (064) stays HELD; StageOpeningR1 (106) unchanged');
  o.guard=(await admin`SELECT tgenabled::text e FROM pg_trigger WHERE tgrelid='iam.grantable_action'::regclass AND tgname='preserve_grantable_action'`)[0]?.e;
  ok(o.guard==='O','the registry guard is enabled after the promotion');
  o.plain=await refusal(()=>admin`UPDATE iam.grantable_action SET state='HELD' WHERE action_key='ApproveOpening'`);ok(o.plain!=='OK','a plain UPDATE of the registry is still refused');
  // the holds of other cards (open items, movement reversals) are lifted by their own migrations, so they are not pinned here (C10-REVIEW on #415);
  // what this card answers for: its own migration lifts none, the tables it posts to are open, and lots stay held
  const own=readdirSync(new URL('../migrations/',import.meta.url)).filter(f=>f.endsWith('_b04_eng_opening_posting.sql'));
  const code=own.map(f=>readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8')).join('\n').replace(/^\s*--.*$/gm,'');o.lifts=code.match(/\b(ALTER\s+TABLE|DROP\s+\w+)/gi);
  ok(own.length===1&&code.includes('_opening_posting_plan')&&o.lifts===null,'the migration of this card changes no table and drops nothing: no hold is lifted by it');
  o.holds=(await admin`SELECT c.conrelid::regclass::text||'.'||c.conname t FROM pg_constraint c WHERE pg_get_constraintdef(c.oid)='CHECK (false)' AND c.conrelid::regclass::text IN
      ('inv.stock_account','inv.movement','fin.cost_layer','fin.journal','fin.journal_line','inv.stock_lot','mdm.opening_batch','mdm.import_row') ORDER BY 1`).map(r=>r.t);
  ok(o.holds.length===0||JSON.stringify(o.holds)===JSON.stringify(['inv.stock_lot.stock_lot_unadmitted']),'the tables an opening writes are open; lots stay physically held until the lot card opens them ('+o.holds.join(',')+')');
  o.staging=(await admin`SELECT c.relname t, has_table_privilege('c10_definer',c.oid,'UPDATE') u, has_table_privilege('c10_definer',c.oid,'DELETE') d
    FROM pg_class c WHERE c.oid IN ('mdm.opening_batch'::regclass,'mdm.import_row'::regclass) ORDER BY 1`);
  ok(o.staging.every(x=>!x.u&&!x.d),'the staged batch and its rows stay append-only for the definer');
});

// ======================================================================== no live marker
const [{m:pre}]=await admin`SELECT foundation.live_synthetic_marker() AS m`;
await A.grant('boss','ApproveOpening');await A.grant('boss2','ApproveOpening');await B.grant('other','ApproveOpening');
await test('EO-02',async(o,ok)=>{
  o.armed_before=Boolean(pre);ok(!pre,'the database is not armed yet');
  const a=await nw(()=>approve('boss',A,{batch_id:uuid()},key('u')));o.shape=a.out;ok(a.out==='23514:opening_approval_request_invalid'&&empty(a.changed),'malformed: 23514 first');
  const b=await nw(()=>approve('boss',A,{batch_id:uuid(),review_receipt_id:uuid()},key('u')));o.granted=b.out;ok(b.out===HOLD&&empty(b.changed),'no live marker, with the grant: the 064 hold word for word, nothing written');
  const c=await nw(()=>approve('nob',A,{batch_id:uuid(),review_receipt_id:uuid()},key('u')));o.ungranted=c.out;ok(c.out===HOLD&&empty(c.changed),'no live marker, without a grant: the same hold');
});

const mode=await H.normalMode();
const MK=(await admin`SELECT foundation.live_synthetic_marker() AS m`)[0].m;

// ---------------------------------------------------------------- fixtures: entity (with its ENTITY leaf scope), business, site, location
const entity=async X=>{const E=uuid(),L=uuid();
  await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
    VALUES (${E},${X.T},1,now(),now(),'Synthetic legal entity',NULL,'XTS','ACTIVE',${'le-'+E.slice(0,8)},'XX',now()-interval '600 days')`;
  await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${L},${X.T},'ENTITY',${E},now()-interval '600 days')`;return {E,L};};
const PROFILE=uuid();
await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${PROFILE},1,now(),now(),${'b04eo-'+PROFILE.slice(0,8)},
  ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
    parameters:{profile_key:'b04eo-'+PROFILE.slice(0,8),required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:uuid()}})},'READY')`;
await A.grant('owner','CreateSite');await B.grant('other','CreateSite');await A.grant('owner','CreateLocation');await B.grant('other','CreateLocation');
const business=async(X,E)=>{const Bz=uuid(),SC=uuid();
  await admin.begin(async tx=>{
    await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key)
      VALUES (${Bz},${X.T},1,now(),now(),'Synthetic business',${PROFILE},'ACTIVE',${'setup-b04eo-'+Bz.slice(0,8)})`;
    await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to)
      VALUES (${uuid()},${X.T},1,now(),now(),${Bz},${E},${new Date('2025-01-01T00:00:00Z')},NULL)`;
    await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from,valid_to) VALUES (${SC},${X.T},'BUSINESS',${E},${Bz},${new Date('2025-01-01T00:00:00Z')},NULL)`;});
  return {id:Bz,scope:SC};};
const site=async(X,who,Bz)=>{const SI=uuid(),code='eo-'+SI.slice(0,8),d=await decideFor(admin,X,P)(who,'CreateSite');
  await admin`INSERT INTO org.site (id,tenant_id,version,created_at,updated_at,business_id,site_code,name,site_kind,state,effective_from,actor_id,authority_decision_id,idempotency_key,payload_hash)
    VALUES (${SI},${X.T},1,now()-interval '10 minutes',now()-interval '10 minutes',${Bz.id},${code},'Synthetic shop','SHOP','ACTIVE',now()-interval '10 minutes',${P[who]},${d},${'k-eo-'+SI.slice(0,8)},${'0'.repeat(64)})`;return {id:SI,code};};
const occ=async(T=A.T,tx=admin)=>{const id=uuid();await tx`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
  VALUES (${id},${T},1,now(),now(),'inv.movement',${id},${'0'.repeat(64)},${P.setter},now(),now(),'RECORDED')`;return id;};
const location=async(X,who,SI)=>{const L=uuid(),code='L-'+L.slice(0,8),d=await decideFor(admin,X,P)(who,'CreateLocation'),O=await occ(X.T);
  await admin`INSERT INTO org.location (id,tenant_id,version,created_at,updated_at,site_id,location_code,kind,state,parent_location_id,effective_from,actor_id,authority_decision_id,occurrence_id)
    VALUES (${L},${X.T},1,now()-interval '10 minutes',now()-interval '10 minutes',${SI.id},${code},'STORE','ACTIVE',NULL,now()-interval '10 minutes',${P[who]},${d},${O})`;return {id:L,code};};
const EA=await entity(A),EA2=await entity(A),EB=await entity(B);
const BA=await business(A,EA.E),SA=await site(A,'owner',BA),SA2=await site(A,'owner',BA),LA=await location(A,'owner',SA),LA2=await location(A,'owner',SA2);
const BA2=await business(A,EA.E),SB2=await site(A,'owner',BA2),LB2=await location(A,'owner',SB2);          // a second business of the same entity
const BX=await business(A,EA2.E),SX=await site(A,'owner',BX),LX=await location(A,'owner',SX);             // a business of another entity (no fiscal period)
const BB=await business(B,EB.E),SB=await site(B,'other',BB),LB=await location(B,'other',SB);
const period=(T,E,s,e)=>admin`SELECT api._publish_synthetic_fiscal_period(${T}::uuid,${E}::uuid,${s}::date,${e}::date) AS id`.then(r=>r[0].id);
const account=(T,E,code,kind='ASSET')=>admin`SELECT api._publish_synthetic_account(${T}::uuid,${E}::uuid,${code},${kind},NULL::text) AS id`.then(r=>r[0].id);
const NOW0=new Date(),first=k=>new Date(Date.UTC(NOW0.getUTCFullYear(),NOW0.getUTCMonth()+k,1)).toISOString().slice(0,10),last=k=>new Date(Date.UTC(NOW0.getUTCFullYear(),NOW0.getUTCMonth()+k+1,0)).toISOString().slice(0,10);
await period(A.T,EA.E,first(-1),last(1));await period(B.T,EB.E,first(-1),last(1));
const ACC={INV:await account(A.T,EA.E,'1300'),EQ:await account(A.T,EA.E,'3900','EQUITY'),EXP:await account(A.T,EA.E,'5000','EXPENSE'),GRNI:await account(A.T,EA.E,'2100','LIABILITY')};
await account(A.T,EA2.E,'1300');await account(A.T,EA2.E,'3900','EQUITY');const ACCB={INV:await account(B.T,EB.E,'1300'),EQ:await account(B.T,EB.E,'3900','EQUITY')};
await A.grant('setter','RegisterItem');await A.grant('setter','PublishConversion');await B.grant('other','RegisterItem');
const unit=(T,c,d,p)=>admin`SELECT api._publish_synthetic_unit(${T}::uuid, ${c}, ${d}, ${p}::integer) AS id`.then(r=>r[0].id);
const U={kg:await unit(A.T,'kg','MASS',3),g:await unit(A.T,'g','MASS',0),pc:await unit(A.T,'pc','COUNT',0),third:await unit(A.T,'third','COUNT',0)},UB=await unit(B.T,'kg','MASS',3);
const regItem=async(who,T,name,uom)=>{const id=(await as(who,tx=>tx`SELECT * FROM api.register_item(${S(who)}, ${T}::uuid, ${tx.json({item_name:name,item_kind:'GOODS',base_uom_id:uom})}, ${key('i')})`))[0].item_id;
  return {id,code:(await admin`SELECT item_code c FROM mdm.item WHERE id=${id}`)[0].c};};
const I={};for(const [k,u] of [['flour','kg'],['sugar','kg'],['rice','kg'],['oil','kg'],['salt','kg'],['yeast','kg'],['mixer','pc'],['bare','kg'],['tray','pc'],['ghee','kg'],['milk','kg'],['nuts','kg'],['cocoa','kg'],['soda','kg'],['cup','pc'],['honey','kg'],['jam','kg'],['basil','kg'],['mint','kg'],['dill','kg'],['anise','kg'],['thyme','kg']])I[k]=await regItem('setter',A.T,'Synthetic '+k,U[u]);
const IB=await regItem('other',B.T,'Synthetic other tenant flour',UB);
const conv=(from,to,n,d)=>as('setter',tx=>tx`SELECT * FROM api.publish_conversion(${S('setter')}, ${A.T}::uuid, ${tx.json({from_uom_id:from,to_uom_id:to,numerator:n,denominator:d,
  rounding:'HALF_EVEN',effective_from:new Date(Date.now()-1000).toISOString()})}, ${key('c')})`);
await conv(U.g,U.kg,'1','1000');await conv(U.third,U.pc,'1','3');
// C-311 SetBusinessItemProfile, promoted in this throwaway database only (the 115 IP-15b precedent), granted at each business scope
const [{n:NUM115}]=await admin`SELECT handler_migration n FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile'`;
await admin`SELECT iam._promote_grantable_action('SetBusinessItemProfile','set_business_item_profile',${NUM115},'999')`;
const grantAt=(X,who,action,scope)=>admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
  VALUES (${uuid()},${X.T},1,${X.vf},${X.vf},${X.m[who]},${action},${scope},NULL,NULL,${X.vf},NULL,NULL,'ALLOW')`;
for(const b of [BA,BA2,BX])await grantAt(A,'setter','SetBusinessItemProfile',b.scope);await grantAt(B,'other','SetBusinessItemProfile',BB.scope);
const profile=(b,item,uom,over={},who='setter',T=A.T)=>as(who,tx=>tx`SELECT * FROM api.set_business_item_profile(${S(who)}, ${T}::uuid, ${tx.json({business_id:b.id,item_id:item.id,expected_revision:0,
  effective_from:new Date(Date.now()+300).toISOString(),roles:['RAW_MATERIAL'],can_buy:true,can_sell:false,can_stock:true,can_manufacture:false,can_rent:false,can_maintain:false,accounting_class:'INVENTORY',
  tracking_mode:'BULK',expiry_required:false,valuation_method:'MOVING_AVERAGE',negative_stock_allowed:false,stock_uom_id:uom,purchase_uom_id:uom,sales_uom_id:uom,...over})}, ${key('p')})`);
// one cost per site is the default (K-148); these four are kept at one cost for the business, which the first-movement cases need too
const ONE_COST=['flour','rice','jam','thyme'];
for(const k of ['flour','sugar','rice','oil','salt','yeast','ghee','milk','nuts','cocoa','soda','jam','basil','mint','dill','thyme'])await profile(BA,I[k],U.kg,ONE_COST.includes(k)?{stock_cost_per_site:false}:{});await profile(BA,I.anise,U.kg);
await profile(BA2,I.flour,U.kg);await profile(BA2,I.sugar,U.kg);await profile(BX,I.flour,U.kg);await profile(BA,I.tray,U.pc);await profile(BA,I.cup,U.pc);await profile(BA,I.honey,U.kg);
// the same thing: stock for sale in business BA, equipment (an asset, not stock) in business BA2 (K-133)
await profile(BA,I.mixer,U.pc,{roles:['SELLABLE'],can_sell:true});
await profile(BA2,I.mixer,U.pc,{roles:['EQUIPMENT'],can_stock:false,can_maintain:true,accounting_class:'ASSET'});
await profile(BB,IB,UB,{},'other',B.T);
// the moving-average method definition: a direct synthetic pol.registered_definition row (its public path is tests/b04-eng-valuation-method-postgres.mjs, 132; disclosed)
const MREF=uuid(),MREFB=uuid();
await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
  for(const [id,X] of [[MREF,A],[MREFB,B]])await tx`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
    VALUES (${id},${X.T},'method_version_ref','ApproveOpening/1',${X.R},'c10.stock-valuation-method.r1',${uuid()},${'d'.repeat(64)},${uuid()},'2025-01-01T00:00:00Z',NULL)`;});
// staging authority at the entity leaf (the b03-c21ff shape): stager and boss in A, bstager in B
for(const k of ['stager','boss'])for(const a of ['OpenEvidenceIntent','RegisterOpeningSourceEvidence','StageOpeningR1'])for(const e of [EA,EA2])await grantAt(A,k,a,e.L);
for(const a of ['OpenEvidenceIntent','RegisterOpeningSourceEvidence','StageOpeningR1'])await grantAt(B,'bstager',a,EB.L);
await A.grant('stager','ApproveOpening');await A.grant('stager','ReviewAction');await A.grant('boss','ReviewAction');
await sleep(3000);       // the profiles and conversions are in force before the first as_of

// ---------------------------------------------------------------- the opening document, staging, plan, approval, command
const COLS=[['site','KEY'],['loc','KEY'],['item','KEY'],['uom','KEY'],['qty','DECIMAL'],['value','DECIMAL'],['inv','KEY'],['off','KEY']];
const TARGET={site:'stock.site_code',loc:'stock.location_code',item:'stock.item_code',uom:'stock.uom_code',qty:'stock.qty',value:'stock.value',inv:'stock.inventory_account_code',off:'stock.offset_account_code'};
const row=(item,qty,value,o={})=>[o.site??(o.at?.site??SA).code,o.loc??(o.at?.loc??LA).code,o.item??item.code,o.uom??'kg',String(qty),String(value),o.inv??'1300',o.off??'3900'];
const AT=(site,loc)=>({at:{site,loc}});
const stage=async(rows,{X=A,leaf=EA.L,who='stager',cols=COLS,mappings,blank='REJECT_REQUIRED_BLANK',asOf}={})=>{
  const doc={schema:'c21.opening-source.synthetic.r1',label:'SYNTHETIC opening stock '+uuid().slice(0,8)+' (NOT OPERATIONAL)',header:cols.map(([column,kind])=>({column,kind})),rows};
  const body=JSON.stringify(doc),hash=sha(Buffer.from(body));
  const intent=await as(who,tx=>tx`SELECT * FROM api.open_evidence_intent(${S(who)},${X.T}::uuid,${tx.json({scope_id:leaf,intent_kind:'OPENING_IMPORT',intent_key:'eo-'+uuid().slice(0,8),
    target_key:'opening_batch',version_key:'c21-r1',target_digest:hash,expires_at:future()})}::jsonb,${key('intent')})`.then(one));
  const art=await as(who,tx=>tx`SELECT * FROM api.register_evidence_artifact(${S(who)},${X.T}::uuid,${tx.json({scope_id:leaf,kind:'OPENING_SOURCE_DOCUMENT',subject_kind:'OPENING_IMPORT_INTENT',
    subject_id:intent.intent_id,quarantined_object_ref:`${X.T}/${uuid()}`,expected_content_hash:hash,captured_at:past(),source_description:'SYNTHETIC opening stock document (NOT OPERATIONAL)',
    content_base64:Buffer.from(body).toString('base64')})}::jsonb,${key('art')})`.then(one));
  return as(who,tx=>tx`SELECT * FROM api.stage_opening(${S(who)},${X.T}::uuid,${tx.json({as_of:asOf??past(),artifact_id:art.artifact_id,source_hash:hash,
    row_mapping:{template_version_id:uuid(),header_row:1,source_timezone:'Asia/Dhaka',mappings:mappings??cols.map(([c])=>({source_column:c,target_key:TARGET[c]??c,required:true})),blank_policy:blank}})},${key('stage')})`.then(one));};
const planOf=(batch,X=A)=>admin`SELECT api._opening_posting_plan(${X.T}::uuid,${batch}::uuid) AS p`.then(r=>r[0].p);
const approval=async(X,plan,{requester='boss',reviewers=['rev1','rev2'],amount,digest}={})=>{
  const rq=one(await as(requester,tx=>tx`SELECT * FROM api.request_effect_approval(${S(requester)},${X.T}::uuid,${X.R}::uuid,'ApproveOpening',${amount??plan.total},${plan.currency},${digest??plan.effect_digest},${new Date(Date.now()+DAY)},NULL)`));
  for(const r of reviewers)await as(r,tx=>tx`SELECT * FROM api.cast_review(${S(r)},${X.T}::uuid,${rq.request_id}::uuid,'APPROVE','synthetic independent review')`);
  const [d]=await admin`SELECT id FROM pol.review_decision WHERE tenant_id=${X.T} AND request_id=${rq.request_id} AND decision='APPROVE' ORDER BY reviewed_at DESC LIMIT 1`;
  return {request:rq.request_id,review:d?.id};};
// stage, plan, independently reviewed approval: everything up to the command
const ready=async(rows,so={},ao={})=>{const X=so.X??A;const st=await stage(rows,so);const plan=await planOf(st.batch_id,X);const ap=await approval(X,plan,ao);return {st,plan,ap,q:{batch_id:st.batch_id,review_receipt_id:ap.review}};};
const onhand=async(loc,item)=>(await admin`SELECT coalesce(sum(CASE WHEN m.to_account_id IS NOT NULL THEN m.qty ELSE -m.qty END),0)::text q FROM inv.movement m
  JOIN inv.stock_account a ON a.id=coalesce(m.to_account_id,m.from_account_id) WHERE a.location_id=${loc.id} AND a.item_id=${item.id}`)[0].q;
const pool=async(Bz,item,E=EA.E)=>(await admin`SELECT coalesce(sum(CASE WHEN m.to_account_id IS NOT NULL THEN m.qty ELSE -m.qty END),0)::text q,
    coalesce(sum(CASE WHEN m.to_account_id IS NOT NULL THEN c.base_value ELSE -c.base_value END),0)::text v
  FROM inv.movement m JOIN inv.stock_account a ON a.id=coalesce(m.to_account_id,m.from_account_id) JOIN fin.cost_layer c ON c.movement_id=m.id
  JOIN org.location l ON l.id=a.location_id JOIN org.site s ON s.id=l.site_id WHERE a.title_entity_id=${E} AND s.business_id=${Bz.id} AND a.item_id=${item.id}`)[0];
const seen=async T=>admin.begin(async t=>{await t`SET LOCAL ROLE c10_definer`;await t`SELECT set_config('c10.aud_tenant',${T},true)`;
  return (await t`SELECT (SELECT count(*)::int FROM inv.movement) m,(SELECT count(*)::int FROM fin.journal) j,(SELECT count(*)::int FROM mdm.opening_batch) b`)[0];});

// ======================================================================== the worked example
let FIRST;
await test('EO-03',async(o,ok)=>{
  o.mode=mode.optional;ok(Boolean(MK),'the database is armed');
  const rows=[row(I.flour,'10','800'),row(I.sugar,'25.5','2040',AT(SA2,LA2)),row(I.flour,'4','330',AT(SB2,LB2))];
  const r=await ready(rows);FIRST=r;o.plan={total:r.plan.total,currency:r.plan.currency,lines:r.plan.lines.length,method:r.plan.method_version_ref===MREF};
  ok(r.st.state==='VALIDATED'&&r.plan.total==='3170'&&r.plan.currency==='XTS'&&r.plan.lines.length===3&&o.plan.method&&/^[0-9a-f]{64}$/.test(r.plan.effect_digest),'staged VALIDATED; the plan: three lines, total 3170 XTS, the method in force, a digest');
  const [who]=await w`SELECT current_user::text u`;const [role]=await admin`SELECT NOT rolsuper AND NOT rolbypassrls AND NOT pg_has_role(oid,'c10_definer','member') ok FROM pg_roles WHERE rolname=${who.u}`;
  ok(role.ok,'the caller\'s session role is the restricted application role');
  let v;const x=await nw(async()=>{v=await approve('boss',A,r.q,key('post'));});o.out=x.out;o.changed=x.changed;o.result={state:v?.state,m:v?.movement_ids?.length,j:v?.journal_ids?.length,replayed:v?.replayed};FIRST.v=v;FIRST.key=H.run;
  ok(x.out==='OK'&&v.state==='POSTED'&&v.batch_id===r.st.batch_id&&v.movement_ids.length===3&&v.journal_ids.length===3&&v.replayed===false&&Number(v.audit_seq)>0,'POSTED: three movements and three journals returned in row order');
  const c=x.changed;ok(c['inv.movement']===3&&c['fin.cost_layer']===3&&c['fin.journal']===3&&c['fin.journal_line']===6&&c['inv.stock_account']===3&&c['ops.occurrence']===1&&c['ops.command_receipt']===1
    &&c['aud.audit_record']===1&&c['pol.effect_enforcement']===1,'exactly: 3 movements, 3 cost layers, 3 journals of 2 lines, 3 stock accounts, 1 occurrence, 1 receipt, 1 audit row, 1 enforcement');
  ok(Object.keys(c).every(t=>[...EFFECT,'ops.occurrence','iam.scope_decision','iam.authority_decision'].includes(t)),'and nothing else ('+Object.keys(c).join(',')+')');
  const want=[[BA,SA,LA,I.flour,'10','800'],[BA,SA2,LA2,I.sugar,'25.5','2040'],[BA2,SB2,LB2,I.flour,'4','330']];o.rows=[];
  for(let i=0;i<3;i++){const [bz,si,lo,it,qty,val]=want[i];
    const [m]=await admin`SELECT m.qty::text q, m.uom_id=${U.kg} kg, m.occurred_at=${r.plan.as_of}::timestamptz dated, m.movement_slot slot, a.location_id=${lo.id} loc, a.item_id=${it.id} item, a.title_entity_id=${EA.E} ent,
        a.lot_id, c.base_value::text v, c.method_version_ref=${MREF} mref FROM inv.movement m JOIN inv.stock_account a ON a.id=m.to_account_id JOIN fin.cost_layer c ON c.movement_id=m.id WHERE m.id=${v.movement_ids[i]}`;
    const [j]=await admin`SELECT j.posted_at=${r.plan.as_of}::timestamptz dated, j.policy_version_id=${POLICY} policy, j.effect_kind k, j.effect_slot s, j.entity_id=${EA.E} ent, j.synthetic_marker_id=${MK} mk FROM fin.journal j WHERE j.id=${v.journal_ids[i]}`;
    const ls=await admin`SELECT account_id, debit_base::text dr, credit_base::text cr, business_id=${bz.id} biz, site_id=${si.id} site FROM fin.journal_line WHERE journal_id=${v.journal_ids[i]} ORDER BY line_no`;
    o.rows.push({m,j,ls});
    ok(m&&Number(m.q)===Number(qty)&&m.kg&&m.dated&&m.slot==='opening:row:'+(i+1)&&m.loc&&m.item&&m.ent&&m.lot_id===null&&Number(m.v)===Number(val)&&m.mref,`row ${i+1}: the movement and its cost layer (quantity, unit, place, item, value, as_of)`);
    ok(j&&j.dated&&j.policy&&j.k==='FIN_JOURNAL'&&j.s==='inv.movement:opening:row:'+(i+1)&&j.ent&&j.mk,`row ${i+1}: its journal (as_of, the routed policy version, slot, marker)`);
    ok(ls.length===2&&ls[0].account_id===ACC.INV&&Number(ls[0].dr)===Number(val)&&Number(ls[0].cr)===0&&ls[1].account_id===ACC.EQ&&Number(ls[1].cr)===Number(val)&&Number(ls[1].dr)===0
      &&ls.every(l=>l.biz&&l.site),`row ${i+1}: Dr inventory / Cr opening equity, balanced, both lines carry the row's business and site`);}
  o.onhand={LA:await onhand(LA,I.flour),LA2:await onhand(LA2,I.sugar),LB2:await onhand(LB2,I.flour)};
  ok(Number(o.onhand.LA)===10&&Number(o.onhand.LA2)===25.5&&Number(o.onhand.LB2)===4,'on hand at each location');
  o.pools={ba:await pool(BA,I.flour),ba2:await pool(BA2,I.flour)};
  ok(Number(o.pools.ba.q)===10&&Number(o.pools.ba.v)===800&&Number(o.pools.ba2.q)===4&&Number(o.pools.ba2.v)===330,'each business is its own pool of the same item: 10 worth 800 and 4 worth 330');
  const [t]=await admin`SELECT sum(debit_base)::text dr, sum(credit_base)::text cr, sum(debit_base) FILTER (WHERE account_id=${ACC.INV})::text inv FROM fin.journal_line WHERE journal_id IN ${admin(v.journal_ids)}`;o.totals=t;
  ok(Number(t.dr)===3170&&Number(t.cr)===3170&&Number(t.inv)===3170,'the journals: debits = credits = 3170 = the inventory account = the plan total');
  const [rc]=await admin`SELECT c.state, c.effect_refs, c.committed_at, c.contract_version cv, c.action_key ak, c.actor_id=${P.boss} actor, c.scope_id=${A.R} root, oc.occurred_at=${r.plan.as_of}::timestamptz dated, c.result_projection p FROM ops.command_receipt c
    JOIN ops.occurrence oc ON oc.id=c.occurrence_id WHERE oc.origin_namespace='mdm.opening_posting' AND oc.origin_id=${r.st.batch_id}`;o.receipt={state:rc?.state,cv:rc?.cv};
  ok(rc&&rc.state==='RECORDED'&&JSON.stringify(rc.effect_refs)==='[]'&&rc.committed_at===null&&rc.cv==='c22.approve-opening.synthetic.r1'&&rc.ak==='ApproveOpening'&&rc.actor&&rc.root&&rc.dated
    &&JSON.stringify(rc.p.movement_ids)===JSON.stringify(v.movement_ids)&&JSON.stringify(rc.p.journal_ids)===JSON.stringify(v.journal_ids)&&rc.p.state==='POSTED'&&rc.p.total==='3170','one RECORDED receipt under the r1 contract naming the movements and journals');
  const au=await admin`SELECT action_key, subject_table, subject_id, actor_id FROM aud.audit_record WHERE tenant_id=${A.T} AND action_key='ApproveOpening'`;o.audit=au.length;
  ok(au.length===1&&au[0].subject_table==='mdm.opening_batch'&&au[0].subject_id===r.st.batch_id&&au[0].actor_id===P.boss&&Number(v.audit_seq)>0,'one audit row for the command, by the approver, on the batch');
  const [e]=await admin`SELECT outcome, amount, currency, policy_version_id p FROM pol.effect_enforcement WHERE id=${rc.p.enforcement_id}`;o.enforcement=e;
  ok(e?.outcome==='PERMITTED_WITH_APPROVAL'&&e.amount==='3170'&&e.currency==='XTS'&&e.p===POLICY,'the enforcement: permitted with the approval, for the plan total, under the routed policy version');
});

// ======================================================================== authorization before field refusal
await test('EO-04',async(o,ok)=>{
  const real=FIRST.st.batch_id,q=b=>({batch_id:b,review_receipt_id:uuid()});
  const u=await nw(()=>w.begin(tx=>tx`SELECT * FROM api.approve_opening(${S('boss')},${A.T}::uuid,${tx.json(q(real))},${key('a')})`));o.unbound=u.out;ok(u.out===UNBOUND&&empty(u.changed),'an unbound subject: 42501');
  const s=await nw(()=>approve('nob',A,{batch_id:real},key('a')));o.shape=s.out;ok(s.out==='23514:opening_approval_request_invalid'&&empty(s.changed),'shape first: 23514 for anyone');
  for(const [k,b] of [['known',real],['unknown',uuid()]]){const x=await nw(()=>approve('nob',A,q(b),key('a')));o['nogrant_'+k]=x.out;
    ok(x.out===AUTH&&noEffect(x.changed),`no grant, ${k} batch: 42501 authority held, nothing posted`);}
  ok(o.nogrant_known===o.nogrant_unknown,'the refusal is the same for a known and an unknown batch (no existence oracle)');
  await grantAt(A,'nob','ApproveOpening',EA.L);
  const l=await nw(()=>approve('nob',A,q(real),key('a')));o.leaf_grant=l.out;ok(l.out===AUTH&&noEffect(l.changed),'a grant at the entity leaf only: 42501 (the action lives at the tenant root)');
  const f=await nw(()=>approve('boss2',A,q(uuid()),key('a')));o.unknown=f.out;ok(f.out==='23503:opening_batch_unknown'&&noEffect(f.changed),'with authority, an unknown batch: 23503');
  const postable=(await stage([row(I.salt,'1','10')])).batch_id;
  const rv=await nw(()=>approve('boss2',A,q(postable),key('a')));o.review=rv.out;
  ok(rv.out==='23514:opening_review_invalid'&&noEffect(rv.changed),'with authority and a postable batch, an unknown review: 23514');
});

// ======================================================================== maker-checker
await test('EO-05',async(o,ok)=>{
  const st=await stage([row(I.salt,'2','20')]),plan=await planOf(st.batch_id);
  const ap=await approval(A,plan);
  const a=await nw(()=>approve('stager',A,{batch_id:st.batch_id,review_receipt_id:ap.review},key('m')));o.stager_approves=a.out;
  ok(a.out==='23514:opening_stager_cannot_approve'&&noEffect(a.changed),'the stager cannot approve its own batch, even with the grant and a valid approval');
  const own=await stage([row(I.salt,'3','30')],{who:'boss'}),pown=await planOf(own.batch_id),apown=await approval(A,pown,{requester:'boss2'});
  const b=await nw(()=>approve('boss',A,{batch_id:own.batch_id,review_receipt_id:apown.review},key('m')));o.self=b.out;
  ok(b.out==='23514:opening_stager_cannot_approve'&&noEffect(b.changed),'an approver who staged the batch cannot post it either');
  const st2=await stage([row(I.salt,'4','40')]),p2=await planOf(st2.batch_id),ap2=await approval(A,p2,{reviewers:['stager','rev2']});
  const c=await nw(()=>approve('boss',A,{batch_id:st2.batch_id,review_receipt_id:ap2.review},key('m')));o.stager_reviews=c.out;
  ok(c.out==='23514:opening_stager_cannot_review'&&noEffect(c.changed),'the stager cannot be one of the reviewers');
  const st3=await stage([row(I.salt,'5','50')]),p3=await planOf(st3.batch_id);
  const rq=one(await as('boss',tx=>tx`SELECT * FROM api.request_effect_approval(${S('boss')},${A.T}::uuid,${A.R}::uuid,'ApproveOpening',${p3.total},${p3.currency},${p3.effect_digest},${new Date(Date.now()+DAY)},NULL)`));
  o.requester_reviews=await refusal(()=>as('boss',tx=>tx`SELECT * FROM api.cast_review(${S('boss')},${A.T}::uuid,${rq.request_id}::uuid,'APPROVE','own request')`));
  ok(o.requester_reviews==='23514:the requester cannot review their own request','the requester cannot review its own approval request');
  const half=await approval(A,p3,{reviewers:['rev1']});
  const d=await nw(()=>approve('boss',A,{batch_id:st3.batch_id,review_receipt_id:half.review},key('m')));o.half=d.out;
  ok(d.out.startsWith('C1E01:')&&d.out.includes('APPROVAL_INVALID')&&noEffect(d.changed),'one of two reviews: the enforcement refuses, nothing posted');
  const ex=await approval(A,p3,{requester:'boss2',reviewers:['boss','rev1']});
  const e=await nw(()=>approve('boss',A,{batch_id:st3.batch_id,review_receipt_id:ex.review},key('m')));o.executor_reviewed=e.out;
  ok(e.out.startsWith('C1E01:')&&e.out.includes('APPROVAL_INVALID')&&noEffect(e.changed),'an executor who reviewed the approval: refused, nothing posted');
  const st4=await stage([row(I.basil,'7','70')]),p4=await planOf(st4.batch_id),ap4=await approval(A,p4,{requester:'stager'});
  const sq=await nw(()=>approve('boss',A,{batch_id:st4.batch_id,review_receipt_id:ap4.review},key('m')));o.stager_requests=sq.out;
  ok(sq.out==='OK'&&sq.changed['inv.movement']===1,'the stager may ask for the approval; two others review it and another posts it');
  const good=await approval(A,p3,{requester:'boss2'});
  const g=await nw(()=>approve('boss2',A,{batch_id:st3.batch_id,review_receipt_id:good.review},key('m')));o.independent=g.out;
  ok(g.out==='OK'&&g.changed['inv.movement']===1,'requested and executed by one approver, reviewed by two others, staged by a third: posted');
});

// ======================================================================== the approval is bound to the plan
await test('EO-06',async(o,ok)=>{
  const st=await stage([row(I.yeast,'7','700')]),plan=await planOf(st.batch_id);
  const low=await approval(A,plan,{amount:'70'});
  const a=await nw(()=>approve('boss',A,{batch_id:st.batch_id,review_receipt_id:low.review},key('b')));o.understated=a.out;ok(a.out.startsWith('C1E01:')&&noEffect(a.changed),'an approval for an understated amount: refused');
  const dg=await approval(A,plan,{digest:'0'.repeat(64)});
  const b=await nw(()=>approve('boss',A,{batch_id:st.batch_id,review_receipt_id:dg.review},key('b')));o.digest=b.out;ok(b.out.startsWith('C1E01:')&&noEffect(b.changed),'an approval for another digest: refused');
  const other=await ready([row(I.tray,'6','60',{uom:'pc'})]);
  const c=await nw(()=>approve('boss',A,{batch_id:st.batch_id,review_receipt_id:other.ap.review},key('b')));o.other_batch=c.out;ok(c.out.startsWith('C1E01:')&&noEffect(c.changed),'the approval of another batch: refused');
  const bst=await stage([row(IB,'1','10',{site:SB.code,loc:LB.code})],{X:B,leaf:EB.L,who:'bstager'}),bap=await approval(B,await planOf(bst.batch_id,B),{requester:'other'});
  ok(Boolean(bap.review),'tenant B has an APPROVE decision of its own ApproveOpening request');
  const d=await nw(()=>approve('boss',A,{batch_id:st.batch_id,review_receipt_id:bap.review},key('b')));o.foreign=d.out;ok(d.out==='23514:opening_review_invalid'&&noEffect(d.changed),'another tenant\'s review decision: 23514');
  const rj=await approval(A,plan,{reviewers:[]}),[rd]=await as('rev1',tx=>tx`SELECT * FROM api.cast_review(${S('rev1')},${A.T}::uuid,${rj.request}::uuid,'REJECT','synthetic independent review')`).then(()=>admin`SELECT id FROM pol.review_decision WHERE request_id=${rj.request} AND decision='REJECT'`);
  const rx=await nw(()=>approve('boss',A,{batch_id:st.batch_id,review_receipt_id:rd.id},key('b')));o.reject=rx.out;ok(rx.out==='23514:opening_review_invalid'&&noEffect(rx.changed),'a REJECT decision is not a review receipt: 23514');
  const plan2=await planOf(st.batch_id);ok(plan2.effect_digest===plan.effect_digest&&plan2.total===plan.total,'the plan of an unposted batch is stable');
  const right=await approval(A,plan);
  const e=await nw(()=>approve('boss',A,{batch_id:st.batch_id,review_receipt_id:right.review},key('b')));o.exact=e.out;ok(e.out==='OK'&&e.changed['inv.movement']===1&&e.changed['pol.effect_enforcement']===1,'the approval of exactly this plan: posted');
  const f=await nw(()=>approve('boss',A,{batch_id:other.st.batch_id,review_receipt_id:other.ap.review},key('b')));o.other_posts=f.out;ok(f.out==='OK','the other batch posts under its own approval');
});

// ======================================================================== single effect
const SHARED=key('r');
await test('EO-07',async(o,ok)=>{
  const r=await ready([row(I.ghee,'9','900')]),k=SHARED;
  const v1=await approve('boss',A,r.q,k);
  let v2;const x=await nw(async()=>{v2=await approve('boss',A,r.q,k);});o.replay=x.out;
  ok(x.out==='OK'&&v2.replayed===true&&v2.state==='POSTED'&&JSON.stringify(v2.movement_ids)===JSON.stringify(v1.movement_ids)&&JSON.stringify(v2.journal_ids)===JSON.stringify(v1.journal_ids)&&v2.audit_seq===v1.audit_seq,'a retry with the same key: the stored result');
  ok(noEffect(x.changed)&&!x.changed['ops.occurrence'],'the retry writes no effect, receipt, audit row or occurrence');
  const y=await nw(()=>approve('boss',A,{...r.q,review_receipt_id:uuid()},k));o.changed_payload=y.out;ok(y.out==='23505:idempotency_key_reused_with_different_payload'&&noEffect(y.changed),'the key with another payload: 23505');
  const z=await nw(()=>approve('boss2',A,r.q,k));o.other_actor=z.out;ok(z.out==='23505:idempotency_key_reused_by_another_actor'&&noEffect(z.changed),'the key by another actor: 23505');
  const again=await withDetail(async()=>{const ap=await approval(A,r.plan,{requester:'boss2'});await approve('boss2',A,{batch_id:r.st.batch_id,review_receipt_id:ap.review},key('r'));});o.second_posting=again;
  ok(again==='23505:opening_batch_already_posted','a second posting of the batch under another key and a fresh approval: 23505');
  ok(Number((await pool(BA,I.ghee)).q)===9,'the pool holds the batch once');
  // the caller's own tenant context is what it was, after a posting and after a replay
  const cx=await ready([row(I.sugar,'1','80',AT(SB2,LB2))]),kx=key('ctx'),ctx=async()=>as('boss',async tx=>{await tx`SELECT set_config('c10.aud_tenant','sentinel',true)`;
    const x=one(await tx`SELECT * FROM api.approve_opening(${S('boss')},${A.T}::uuid,${tx.json(cx.q)},${kx})`);return [x.replayed,(await tx`SELECT current_setting('c10.aud_tenant',true) c`)[0].c].join();});
  o.context=[await ctx(),await ctx()];ok(o.context.join(' ')==='false,sentinel true,sentinel','the caller\'s tenant context is unchanged after a posting and after a replay');
  // two concurrent calls with one key: one posting, the other is its replay
  const c=await ready([row(I.milk,'8','80')]),kc=key('race');const before=await census();
  const both=await Promise.all([approve('boss',A,c.q,kc),approve('boss',A,c.q,kc)].map(p=>p.then(v=>v,e=>({error:fmt(e)}))));o.race=both.map(v=>v.error??(v.replayed?'replay':'posted'));
  const ch=delta(before,await census());
  ok(both.every(v=>!v.error)&&both.filter(v=>v.replayed).length===1&&JSON.stringify(both[0].movement_ids)===JSON.stringify(both[1].movement_ids),'two concurrent calls with one key: one posts, the other replays the same movements');
  ok(ch['inv.movement']===1&&ch['fin.journal']===1&&ch['ops.command_receipt']===1&&ch['aud.audit_record']===1,'one movement, one journal, one receipt, one audit row');
  // two concurrent calls with two keys and one approval: one posting
  const d=await ready([row(I.nuts,'5','55')]);const b2=await census();
  const two=await Promise.all([approve('boss',A,d.q,key('race')),approve('boss',A,d.q,key('race'))].map(p=>p.then(()=>'posted',e=>fmt(e))));o.race_keys=two.slice().sort();
  const ch2=delta(b2,await census());
  ok(two.filter(v=>v==='posted').length===1&&two.some(v=>v==='23505:opening_batch_already_posted')&&ch2['inv.movement']===1&&ch2['ops.command_receipt']===1,'two concurrent calls with two keys: exactly one posting, the other 23505');
});

// ======================================================================== the plan refuses the whole batch and names the row
await test('EO-08',async(o,ok)=>{
  const good=row(I.salt,'1','10');
  const plain={
    site_unknown:[row(I.salt,'1','10',{site:'no-such-site'}),'23503:opening_site_unknown [row:2]'],
    location_of_another_site:[row(I.salt,'1','10',{loc:LA2.code}),'23503:opening_location_unknown [row:2]'],
    item_unknown:[row(I.salt,'1','10',{item:'I-nothing'}),'23503:opening_item_unknown [row:2]'],
    unit_unknown:[row(I.salt,'1','10',{uom:'stone'}),'23503:opening_unit_unknown [row:2]'],
    inventory_account_unknown:[row(I.salt,'1','10',{inv:'9999'}),'23503:opening_account_unknown [row:2]'],
    offset_account_unknown:[row(I.salt,'1','10',{off:'9999'}),'23503:opening_account_unknown [row:2]'],
    offset_not_equity:[row(I.salt,'1','10',{off:'5000'}),'23514:opening_offset_not_equity [row:2]'],
    qty_zero:[row(I.salt,'0','10'),'23514:opening_row_amount_invalid [row:2]'],
    qty_negative:[row(I.salt,'-1','10'),'23514:opening_row_amount_invalid [row:2]'],
    value_zero:[row(I.salt,'1','0'),'23514:opening_row_amount_invalid [row:2]'],
    value_seven_places:[row(I.salt,'1','1.1234567'),'23514:opening_row_amount_invalid [row:2]'],
    qty_finer_than_the_unit:[row(I.tray,'1.5','10',{uom:'pc'}),'23514:opening_qty_precision [row:2]'],
    total_too_long:[row(I.salt,'1','1000000000000000000'),'23514:opening_total_not_enforceable'],
    inventory_account_not_an_asset:[row(I.oil,'1','10',{inv:'5000'}),'23514:stock_account_invalid [row:2]'],
    business_of_another_entity:[row(I.flour,'1','10',AT(SX,LX)),'23514:stock_business_not_of_entity [row:2]'],
    no_item_profile:[row(I.bare,'1','10'),'55000:ITEM_PROFILE_MISSING [row:2]'],
    equipment_in_that_business:[row(I.mixer,'1','450',{uom:'pc',...AT(SB2,LB2)}),'23514:stock_item_not_stockable [row:2]'],
  };
  for(const [k,[bad,want]] of Object.entries(plain)){const st=await stage([good,bad]);
    const p=await withDetail(()=>planOf(st.batch_id));const x=await nw(()=>approve('boss',A,{batch_id:st.batch_id,review_receipt_id:uuid()},key('p')));o[k]=p;
    ok(st.state==='VALIDATED'&&p===want,k+': the plan refuses '+want+' (got '+p+')');ok(x.out===want.split(' [')[0]&&noEffect(x.changed),k+': the command refuses the same, nothing posted, the good row included');}
  // rows that are not opening stock rows
  const shapes={
    extra_fact:{cols:[...COLS,['note','TEXT']],rows:[[...good,'x']]},
    missing_fact:{cols:COLS.filter(([c])=>c!=='value'),rows:[good.filter((_,i)=>i!==5)]},
    mistyped_quantity:{cols:COLS.map(([c,k])=>c==='qty'?[c,'INTEGER']:[c,k]),rows:[good]},
    another_vocabulary:{cols:COLS,rows:[good],mappings:COLS.map(([c])=>({source_column:c,target_key:'gl.'+c,required:true}))},
  };
  for(const [k,s] of Object.entries(shapes)){const st=await stage(s.rows,{cols:s.cols,mappings:s.mappings});const p=await withDetail(()=>planOf(st.batch_id));o[k]=p;
    ok(st.state==='VALIDATED'&&p==='23514:opening_row_not_stock [row:1]',k+': 23514 opening_row_not_stock (got '+p+')');}
  const blank=await stage([good,[SA.code,LA.code,I.salt.code,'kg','','10','1300','3900']],{blank:'UNKNOWN_NOT_ZERO'});o.unknown_blank=await withDetail(()=>planOf(blank.batch_id));
  ok(blank.state==='VALIDATED'&&o.unknown_blank==='23514:opening_row_incomplete [row:2]','an unknown (blank) quantity is never zero: the row is incomplete and the batch refused');
  const quar=await stage([good,[SA.code,LA.code,I.salt.code,'kg','','10','1300','3900']]);o.quarantined=await withDetail(()=>planOf(quar.batch_id));
  ok(quar.state==='QUARANTINED'&&o.quarantined==='23514:opening_batch_not_validated','a QUARANTINED batch cannot be posted');
  const xq=await nw(()=>approve('boss',A,{batch_id:quar.batch_id,review_receipt_id:uuid()},key('p')));ok(xq.out==='23514:opening_batch_not_validated'&&noEffect(xq.changed),'the command refuses it too');
  o.salt=await pool(BA,I.salt);
  // what the rows resolve to, checked inside transactions that are rolled back
  const inTx=async(batch,change)=>{let v;const ROLL=new Error('rollback');await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await change(tx);await tx`SET LOCAL session_replication_role=origin`;
    v=await withDetailValue(()=>tx.savepoint(q=>q`SELECT api._opening_posting_plan(${A.T}::uuid,${batch}::uuid) AS p`.then(r=>r[0].p)));throw ROLL;}).catch(e=>{if(e!==ROLL)throw e;});return v;};
  const two=(await stage([good,row(I.sugar,'2','20')])).batch_id,base=await planOf(two);
  o.paused=await inTx(two,tx=>tx`INSERT INTO org.site_lifecycle (id,tenant_id,site_id,seq,kind,effective_at,reason,disposition_plan_id,actor_id,authority_decision_id,observed_at,idempotency_key,payload_hash)
    VALUES (${uuid()},${A.T},${SA.id},1,'PAUSE',now()-interval '5 minutes','synthetic pause',${uuid()},${P.owner},${uuid()},now(),${key('pause')},${'0'.repeat(64)})`);
  ok(o.paused==='23514:opening_site_not_active [row:1]','a site paused at the opening date: 23514 (got '+JSON.stringify(o.paused)+')');
  o.paused_since=await inTx(two,tx=>tx`INSERT INTO org.site_lifecycle (id,tenant_id,site_id,seq,kind,effective_at,reason,disposition_plan_id,actor_id,authority_decision_id,observed_at,idempotency_key,payload_hash)
    VALUES (${uuid()},${A.T},${SA.id},1,'PAUSE',now(),'synthetic pause',${uuid()},${P.owner},${uuid()},now(),${key('pause')},${'0'.repeat(64)})`);
  ok(o.paused_since==='23514:opening_site_not_active [row:1]','a site paused after the opening date: 23514 too');
  o.resumed_since=await inTx(two,async tx=>{await tx`INSERT INTO org.site_lifecycle (id,tenant_id,site_id,seq,kind,effective_at,reason,disposition_plan_id,actor_id,authority_decision_id,observed_at,idempotency_key,payload_hash)
      VALUES (${uuid()},${A.T},${SA.id},1,'PAUSE',now()-interval '5 minutes','synthetic pause',${uuid()},${P.owner},${uuid()},now(),${key('pause')},${'0'.repeat(64)})`;
    await tx`INSERT INTO org.site_lifecycle (id,tenant_id,site_id,seq,kind,effective_at,review_id,reconciliation_ids,actor_id,authority_decision_id,observed_at,idempotency_key,payload_hash)
      VALUES (${uuid()},${A.T},${SA.id},2,'RESUME',now(),${uuid()},${[uuid()]}::uuid[],${P.owner},${uuid()},now(),${key('resume')},${'0'.repeat(64)})`;});
  ok(o.resumed_since==='23514:opening_site_not_active [row:1]','a site paused at the opening date and open again now: 23514 too (got '+JSON.stringify(o.resumed_since)+')');
  // the item is suspended after the batch was reviewed: the posting is refused; resumed, the same approval posts
  const mint=await ready([row(I.mint,'1','10')]);await profile(BA,I.mint,U.kg,{expected_revision:1,...Object.fromEntries(['roles','can_buy','can_sell','can_stock','can_manufacture','can_rent','can_maintain','accounting_class',
    'tracking_mode','expiry_required','valuation_method','negative_stock_allowed','stock_uom_id','purchase_uom_id','sales_uom_id'].map(k=>[k,undefined])),state:'SUSPENDED'});await sleep(600);
  const ms=await nw(()=>approve('boss',A,mint.q,key('p')));o.suspended_since=[ms.out,await withDetail(()=>planOf(mint.st.batch_id))];
  ok(ms.out==='55000:ITEM_PROFILE_SUSPENDED'&&noEffect(ms.changed)&&o.suspended_since[1]==='55000:ITEM_PROFILE_SUSPENDED [row:1]','an item suspended after the approval: refused, nothing posted, the row named');
  await profile(BA,I.mint,U.kg,{expected_revision:2});await sleep(600);const mr=await nw(()=>approve('boss',A,mint.q,key('p')));o.resumed=mr.out;ok(mr.out==='OK'&&mr.changed['inv.movement']===1,'resumed: the same approval posts');
  o.location_later=await inTx(two,tx=>tx`UPDATE org.location SET effective_from=now(), created_at=now(), updated_at=now() WHERE id=${LA.id}`);ok(o.location_later==='23503:opening_location_unknown [row:1]','a location not yet in force at the opening date: 23503');
  o.two_methods=await inTx(two,tx=>tx`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
    VALUES (${uuid()},${A.T},'method_version_ref','ApproveOpening/2',${A.R},'c10.stock-valuation-method.r1',${uuid()},${'d'.repeat(64)},${uuid()},'2025-01-01T00:00:00Z',NULL)`);
  ok(String(o.two_methods).startsWith('55000:HELD: OPENING_METHOD_AMBIGUOUS'),'two valuation methods in force: HELD, the command never picks');
  // 132 (K-160 (2)): only a definition of the stock valuation schema is a valuation method
  const beside=await inTx(two,tx=>tx`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
    VALUES (${uuid()},${A.T},'method_version_ref','RegisterRuleDefinition/1',${A.R},'0.11-part02-e10-design-candidate',${uuid()},${'d'.repeat(64)},${uuid()},'2025-01-01T00:00:00Z',NULL)`);
  o.other_schema=[beside?.method_version_ref===MREF,await inTx(two,tx=>tx`UPDATE pol.registered_definition SET schema_version='0.11-part02-e10-design-candidate' WHERE id=${MREF}`)];
  ok(o.other_schema[0]&&String(o.other_schema[1]).startsWith('55000:HELD: OPENING_METHOD_NOT_REGISTERED'),'a method definition of another schema beside it changes nothing, and alone it is no valuation method');
  const swapped=await inTx(two,async tx=>{await tx`UPDATE mdm.item SET item_code='tmp-swap' WHERE id=${I.salt.id}`;await tx`UPDATE mdm.item SET item_code=${I.salt.code} WHERE id=${I.oil.id}`;});
  o.digest_binds=[swapped?.total===base.total,swapped?.effect_digest!==base.effect_digest];ok(o.digest_binds.every(Boolean),'the same total on another item is another digest: an approval binds what the lines resolve to');
  const many=await stage(Array.from({length:12},(_,i)=>row(I.salt,String(i+1),'10')));o.order=(await planOf(many.batch_id)).lines.map(l=>l.qty).join();
  ok(o.order==='1,2,3,4,5,6,7,8,9,10,11,12','twelve rows come in source order (row:10 after row:9)');
  const big=await stage(Array.from({length:1001},()=>good));o.size=await withDetail(()=>planOf(big.batch_id));ok(o.size.startsWith('55000:HELD: OPENING_SIZE_HELD'),'1001 rows: HELD');
});

// ======================================================================== one transaction
await test('EO-09',async(o,ok)=>{
  const first=row(I.oil,'3','30');
  const cases={
    inexact_conversion:[[row(I.cup,'4','40',{uom:'pc'}),row(I.cup,'1','10',{uom:'third'})],{},'23514:stock_conversion_inexact'],
    missing_conversion:[[first,row(I.oil,'1','10',{uom:'pc'})],{},'23514:stock_conversion_missing'],
  };
  const watcher=session();
  try{
    for(const [k,[rows,so,want]] of Object.entries(cases)){const r=await ready(rows,so);const before=await census();
      const out=await refusal(()=>approve('boss',A,r.q,key('t')));o[k]=out;
      const seenAfter=(await watcher`SELECT (SELECT count(*)::int FROM ops.occurrence WHERE origin_namespace='mdm.opening_posting' AND origin_id=${r.st.batch_id}) occ,
        (SELECT count(*)::int FROM pol.effect_enforcement WHERE approval_request_id=${r.ap.request}) enf`)[0];
      ok(out===want,k+': '+want+' (got '+out+')');
      ok(noEffect(delta(before,await census()))&&seenAfter.occ===0&&seenAfter.enf===0,k+': nothing survives: no movement of the earlier row, no journal, receipt, audit row, occurrence or enforcement');}
    // the same thing is stock in business BA and equipment in business BA2 (K-133): the BA row alone posts
    const st=await ready([row(I.mixer,'2','900',{uom:'pc'})]);const v=await nw(()=>approve('boss',A,st.q,key('t')));o.stock_in_ba=v.out;
    ok(v.out==='OK'&&Number((await pool(BA,I.mixer)).q)===2&&Number((await pool(BA2,I.mixer)).q)===0,'the mixer opens as stock in the business where it is stock; nothing in the business where it is equipment');
    // a legal entity with no open fiscal period: the journal is refused after the stock rows were written; nothing survives
    const np=await ready([row(I.flour,'1','10',AT(SX,LX))],{leaf:EA2.L});const b0=await census();
    const out=await refusal(()=>approve('boss',A,np.q,key('t')));o.no_period=out;
    ok(out.startsWith('23514:')&&noEffect(delta(b0,await census())),'no open fiscal period at as_of: 23514 from the journal engine, nothing survives ('+out+')');
    // the approval of a refused posting is still unused: after the cause is removed the same approval posts
    const later=await ready([first,row(I.oil,'2','20',AT(SA2,LA2))]);const a1=await approve('boss',A,later.q,key('t'));
    ok(a1.state==='POSTED'&&Number((await pool(BA,I.oil)).q)===5,'oil opens once the batch is clean: 3 + 2 in one pool');
  }finally{await watcher.end();}
});

// ======================================================================== first movement of the pool
await test('EO-10',async(o,ok)=>{
  const r=await ready([row(I.rice,'1','10'),row(I.flour,'1','90'),row(I.flour,'2','180',AT(SA2,LA2))]);
  const x=await nw(()=>withDetail(()=>approve('boss',A,r.q,key('f'))).then(v=>{if(v!=='OK')throw Object.assign(new Error(v),{plain:true});}));o.not_first=x.out;
  ok(x.out.includes('23514:opening_stock_not_first [row:2,row:3]')&&noEffect(x.changed),'flour was opened before: 23514 naming rows 2 and 3; the rice row does not post either');
  ok(Number((await pool(BA,I.rice)).q)===0&&Number((await pool(BA,I.flour)).q)===10,'both pools unchanged');
  const two=await ready([row(I.rice,'60','3000'),row(I.rice,'40','2000',AT(SA2,LA2))]);const v=await nw(()=>approve('boss',A,two.q,key('f')));o.two_rows=v.out;
  const p=await pool(BA,I.rice);o.rice=p;
  ok(v.out==='OK'&&Number(p.q)===100&&Number(p.v)===5000&&Number(await onhand(LA,I.rice))===60&&Number(await onhand(LA2,I.rice))===40,'two rows of one pool at two sites open together: 100 worth 5000');
  // one cost for the business (rice): a second site cannot open later; cost per site (honey, the default, K-148): each site is its own pool
  const late=await ready([row(I.rice,'5','250',AT(SA2,LA2))]);o.late_business_pool=await withDetail(()=>approve('boss',A,late.q,key('f')));
  ok(o.late_business_pool==='23514:opening_stock_not_first [row:1]','one cost for the business: another site of an opened item cannot open later');
  const h1=await ready([row(I.honey,'10','1000')]);await approve('boss',A,h1.q,key('f'));
  const h2=await ready([row(I.honey,'10','1400',AT(SA2,LA2))]);const hv=await nw(()=>approve('boss',A,h2.q,key('f')));o.second_site_pool=hv.out;
  ok(hv.out==='OK'&&Number(await onhand(LA,I.honey))===10&&Number(await onhand(LA2,I.honey))===10,'cost per site: the second site opens later in its own batch');
  const h3=await ready([row(I.honey,'1','100',AT(SA2,LA2)),row(I.jam,'1','10')]);o.site_pool_again=await withDetail(()=>approve('boss',A,h3.q,key('f')));
  ok(o.site_pool_again==='23514:opening_stock_not_first [row:1]','but not twice: only the row of the opened site pool is named');
  // a wrong opening is put right: once every movement of the pool is reversed it opens again; while one stands it does not
  const w1=await ready([row(I.thyme,'10','8000'),row(I.thyme,'1','800',AT(SA2,LA2))]);const wv=await approve('boss',A,w1.q,key('f'));
  const undo=async(m)=>{const oc=await occ();return admin`SELECT api._post_stock_movement(${A.T}::uuid,${oc}::uuid,'m1',${POLICY}::uuid,now(),NULL::jsonb,${m}::uuid)`;};
  await undo(wv.movement_ids[0]);const w2=await ready([row(I.thyme,'10','800')]);o.half_reversed=await withDetail(()=>approve('boss',A,w2.q,key('f')));
  ok(o.half_reversed==='23514:opening_stock_not_first [row:1]','one of two opening movements reversed: the pool still holds the other, 23514');
  await undo(wv.movement_ids[1]);const w3=await nw(()=>approve('boss',A,w2.q,key('f')));o.reopened=[w3.out,await pool(BA,I.thyme)];
  ok(w3.out==='OK'&&Number(o.reopened[1].q)===10&&Number(o.reopened[1].v)===800,'every movement reversed: the right sheet posts, 10 worth 800');
  const w4=await ready([row(I.thyme,'1','80')]);o.reopened_stands=await withDetail(()=>approve('boss',A,w4.q,key('f')));ok(o.reopened_stands==='23514:opening_stock_not_first [row:1]','and it stands: another one is refused');
  // the first movement of the pool is written by somebody else and not yet committed: the opening waits for it and is then refused
  const waiting=async()=>{for(let i=0;i<100;i++){if((await admin`SELECT count(*)::int n FROM pg_locks WHERE locktype='advisory' AND NOT granted AND database=(SELECT oid FROM pg_database WHERE datname=current_database())`)[0].n>0)return true;await sleep(50);}return false;};
  for(const [it,scope] of [['jam','one cost for the business'],['anise','cost per site']]){const wq=await ready([row(I[it],'3','30')]),s1=session();let late1,waited=false;
    try{await s1.begin(async tx=>{const oc=await occ(A.T,tx);await tx`SELECT api._post_stock_movement(${A.T}::uuid,${oc}::uuid,'m1',${POLICY}::uuid,now(),${tx.json({direction:'RECEIPT',entity_id:EA.E,business_id:BA.id,location_id:LA.id,item_id:I[it].id,
        qty:'1',uom_id:U.kg,inventory_account_id:ACC.INV,offset_account_id:ACC.GRNI,method_version_ref:MREF,value:'10'})}::jsonb,NULL::uuid)`;
        late1=refusal(()=>approve('boss',A,wq.q,key('f')));waited=await waiting();});
      o['waited_'+it]=[waited,await late1];}finally{await s1.end();}
    ok(o['waited_'+it][0]&&o['waited_'+it][1]==='23514:opening_stock_not_first'&&Number((await pool(BA,I[it])).q)===1,scope+': an uncommitted first movement makes the opening wait for the pool, then it is refused; the pool holds the other movement only');}
  // the profile lock comes before the pool lock: while somebody holds the profile, the opening waits and holds no pool (dill has one cost
  // per site, so the engine's pool key carries the site)
  const dq=await ready([row(I.dill,'2','20')]),s2=session();let post,dw=false,held=null;
  const lockOf=k=>admin`SELECT count(*)::int n FROM pg_locks WHERE locktype='advisory' AND granted AND objsubid=1 AND ((classid::bigint<<32)|objid::bigint)=hashtextextended(${k},0)`.then(r=>r[0].n);
  try{await s2.begin(async tx=>{await tx`SELECT pg_advisory_xact_lock(hashtextextended(${'mdm.business_item_profile:'+A.T+':'+BA.id+':'+I.dill.id},0))`;
      post=refusal(()=>approve('boss',A,dq.q,key('f')));dw=await waiting();held=await lockOf('inv.pool:'+A.T+':'+EA.E+':'+BA.id+':'+I.dill.id+':'+SA.id);});
    o.profile_first=[dw,held,await post];}finally{await s2.end();}
  ok(dw&&held===0&&o.profile_first[2]==='OK','the opening waits on the profile lock without holding the pool lock, then posts');
});

// ======================================================================== exact conversion
await test('EO-11',async(o,ok)=>{
  const r=await ready([row(I.cocoa,'2500','500',{uom:'g',...AT(SA2,LA2)})]);const x=await nw(()=>approve('boss',A,r.q,key('g')));o.out=x.out;
  const [m]=await admin`SELECT m.qty::text q, m.uom_id=${U.kg} kg FROM inv.movement m JOIN inv.stock_account a ON a.id=m.to_account_id WHERE a.location_id=${LA2.id} AND a.item_id=${I.cocoa.id}`;o.stored=m;
  ok(x.out==='OK'&&m&&Number(m.q)===2.5&&m.kg,'2500 g of an item kept in kg: stored as exactly 2.5 kg');
  const p=await pool(BA,I.cocoa);ok(Number(p.q)===2.5&&Number(p.v)===500,'the pool: 2.5 kg worth 500');
});

// ======================================================================== tenant isolation
await test('EO-12',async(o,ok)=>{
  const mine=await stage([row(I.salt,'1','10')]);
  const a=await nw(()=>approve('other',B,{batch_id:mine.batch_id,review_receipt_id:uuid()},key('x')));o.foreign_batch=a.out;ok(a.out==='23503:opening_batch_unknown'&&noEffect(a.changed),'tenant B\'s approver, tenant A\'s batch: unknown');
  const b=await nw(()=>approve('other',A,{batch_id:mine.batch_id,review_receipt_id:uuid()},key('x')));o.foreign_tenant=b.out;ok(b.out===AUTH&&noEffect(b.changed),'tenant B\'s approver in tenant A: 42501');
  o.foreign_plan=await withDetail(()=>planOf(mine.batch_id,B));ok(o.foreign_plan==='23503:opening_batch_unknown','the plan of tenant A\'s batch asked for tenant B: unknown');
  const rb=[SB.code,LB.code,IB.code,'kg','12','240','1300','3900'];
  const r=await ready([rb],{X:B,leaf:EB.L,who:'bstager'},{requester:'other'});
  // tenant B uses the very key tenant A posted with: another tenant's command, never its replay
  const v=await nw(()=>approve('other',B,r.q,SHARED));o.tenant_b=v.out;
  const [j]=await admin`SELECT j.tenant_id=${B.T} t, j.policy_version_id=${POLICY_B} p FROM fin.journal j JOIN ops.occurrence oc ON oc.id=j.occurrence_id WHERE oc.origin_id=${r.st.batch_id}`;
  ok(v.out==='OK'&&j?.t&&j.p,'tenant B posts its own opening under its own policy version');
  const sa=await seen(A.T),sb=await seen(B.T);o.seen={a:sa,b:sb};
  ok(sb.m===1&&sb.j===1&&sa.m>1&&sa.j===sa.m,'the definer in tenant B\'s context sees one movement and one journal: none of tenant A\'s');
  const cross=await stage([[SB.code,LA.code,I.salt.code,'kg','1','10','1300','3900']]);o.cross=await withDetail(()=>planOf(cross.batch_id));
  ok(o.cross==='23503:opening_site_unknown [row:1]','another tenant\'s site code in tenant A\'s batch: unknown');
});

// ======================================================================== one writer
await test('EO-13',async(o,ok)=>{
  o.plan=await refusal(()=>w`SELECT api._opening_posting_plan(${A.T}::uuid,${FIRST.st.batch_id}::uuid)`);ok(o.plan.startsWith('42501:'),'the application role cannot call the plan');
  o.engine=await refusal(()=>w`SELECT api._post_stock_movement(${A.T}::uuid,${uuid()}::uuid,'x',${POLICY}::uuid,now(),'{}'::jsonb,NULL::uuid)`);ok(o.engine.startsWith('42501:'),'nor the stock engine');
  o.journal=await refusal(()=>w`SELECT api._post_native_journal(${A.T}::uuid,${EA.E}::uuid,${uuid()}::uuid,'FIN_JOURNAL','x',${POLICY}::uuid,now(),'[]'::jsonb,NULL::uuid)`);ok(o.journal.startsWith('42501:'),'nor the journal engine');
  o.batch=await refusal(()=>admin`UPDATE mdm.opening_batch SET state='QUARANTINED' WHERE id=${FIRST.st.batch_id}`);o.rows=await refusal(()=>admin`DELETE FROM mdm.import_row WHERE batch_id=${FIRST.st.batch_id}`);
  ok(o.batch!=='OK'&&o.rows!=='OK','a posted batch and its rows cannot be updated or deleted, by the owner either');
  o.movement=await refusal(()=>admin`UPDATE inv.movement SET qty=qty WHERE id=${FIRST.v.movement_ids[0]}`);ok(o.movement!=='OK','an opening movement cannot be updated');
});

// ======================================================================== synthetic never promoted
await test('EO-14',async(o,ok)=>{
  const r=await ready([row(I.soda,'6','60')]);
  await admin.unsafe('ALTER ROLE c10_synthetic_provisioner LOGIN');
  try{
    o.dead=(await admin`SELECT foundation.live_synthetic_marker() m`)[0].m===null;ok(o.dead,'marker dead');
    const x=await nw(()=>approve('boss',A,r.q,key('d')));o.dead_call=x.out;ok(x.out===HOLD&&noEffect(x.changed),'marker dead: the 064 hold again, nothing written');
  }finally{await admin.unsafe('ALTER ROLE c10_synthetic_provisioner NOLOGIN');}
  const v=await nw(()=>approve('boss',A,r.q,key('d')));o.live_again=v.out;ok(v.out==='OK'&&Number((await pool(BA,I.soda)).q)===6,'marker live again: the same approval posts');
});

// ======================================================================== the moving-average worked example on an opened pool
await test('EO-15',async(o,ok)=>{
  const p0=await pool(BA,I.rice);ok(Number(p0.q)===100&&Number(p0.v)===5000,'opened: 100 worth 5000 (50 each)');
  const eng=(dir,qty,value)=>occ().then(oc=>admin`SELECT api._post_stock_movement(${A.T}::uuid,${oc}::uuid,'m1',${POLICY}::uuid,now(),${admin.json({direction:dir,entity_id:EA.E,business_id:BA.id,location_id:LA.id,
    item_id:I.rice.id,qty:String(qty),uom_id:U.kg,inventory_account_id:ACC.INV,offset_account_id:dir==='RECEIPT'?ACC.GRNI:ACC.EXP,method_version_ref:MREF,...(dir==='RECEIPT'?{value:String(value)}:{})})}::jsonb,NULL::uuid) AS r`.then(r=>r[0].r));
  await eng('RECEIPT','100','7000');const out=await eng('ISSUE','50');o.issue=out.value;
  const p=await pool(BA,I.rice);o.pool=p;
  ok(Number(out.value)===3000&&Number(p.q)===150&&Number(p.v)===9000,'receive 100 at 70, issue 50: 3000 issued, 150 units worth 9000 left');
  const [bal]=await admin`SELECT (sum(l.debit_base)-sum(l.credit_base))::text b FROM fin.journal_line l JOIN fin.journal j ON j.id=l.journal_id WHERE l.account_id=${ACC.INV} AND j.tenant_id=${A.T}`;
  const [val]=await admin`SELECT sum(CASE WHEN m.to_account_id IS NOT NULL THEN c.base_value ELSE -c.base_value END)::text v FROM inv.movement m JOIN fin.cost_layer c ON c.movement_id=m.id WHERE m.tenant_id=${A.T}`;o.ledger={inventory_account:bal.b,stock_value:val.v};
  ok(Number(bal.b)===Number(val.v),'the inventory account equals the value of all stock of the tenant');
});

notRun('EO-16','Opening lines other than untracked stock are not built: receivables and payables need fin.open_item (CHECK (false)), cash and other ledger opening lines need an account-role map that does not exist; lots and expiry are E7; the 058 effect slots INV_MOVEMENT / FIN_JOURNAL stay closed.',
  ['fin.open_item producer admitted (W2 / W3) and an approved account-role map: opening receivable, payable, cash and ledger lines in the same command','E7 TR-D lot / expiry with FEFO (card #175): tracked opening stock','K-3 handover of INV_MOVEMENT / FIN_JOURNAL on ops.guard_b03_effect_insert (095): COMMITTED receipts with committed effect slots']);

await finish('b04_eo_postgres');
