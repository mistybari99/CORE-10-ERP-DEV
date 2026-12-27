// B04 engine E8 (card #176, migration 123 PROVISIONAL): C-210 ReverseStockMovement r1, receipt key b04_er_postgres. The H-21.5 engine integrity
// suite for the command that takes a posted stock movement back by link (C10-OWNER-MASTER H-20.3, H-21.4 E8, H-21.5, K-130). Real PostgreSQL,
// SYNTHETIC data only, a throwaway database migrated through the whole chain (tests/postgres.py B04 loop, slice key er). Every reversal
// below is committed by the restricted application role.
//   ER-01  structure: api.reverse_stock_movement keeps its 088 signature, owner, ACL and pinned search_path; the list of sources is private;
//          K-1 SUPPORTED through the K-130 history (from 070), K-5 MANDATORY; inv.movement_reversal lost only its CHECK (false) and got one
//          guarded producer; it stays append-only with forced row security.
//   ER-02  no live marker: a malformed request is 23514 first; a well-formed one is the 088 hold word for word; nothing written.
//   ER-03  the worked example: an opening row entered at ten times its value is reversed: one opposite movement of the whole quantity at the
//          original's value, one journal with debit and credit exchanged on the same accounts, business and site, both linked; stock and
//          ledger at zero; one reversal row, one COMMITTED receipt, the request ADOPTED. The original rows are untouched. The right sheet is
//          then staged and posted: the item opens again.
//   ER-04  authorization before field refusal: unbound, no grant, a grant below the tenant root: 42501, the same for a known and an unknown
//          movement; then 23514 / 23503.
//   ER-05  the review: no approval, half the quorum, a rejection, an approval of another action, another payload (movement, reason, evidence),
//          another member applying it, an own review, a spent approval: each refused, nothing written.
//   ER-06  single effect: a retry replays; the key with another payload or actor 23505; a second approved request for the same movement 23505;
//          two callers at once: one reversal.
//   ER-07  the engine's rules hold through the command: units already used (HELD revaluation), a movement below the shelf, no open period, a
//          reversal of a reversal; nothing written, and the approval is not spent.
//   ER-08  the source: a movement of a document whose card has not admitted it is HELD; an unknown movement and an unknown evidence 23503.
//   ER-09  a correction stays possible: site paused and profile suspended since; with one cost per site the other site is untouched.
//   ER-10  tenant isolation: another tenant's movement, review and evidence are unknown.
//   ER-11  one writer: the application role, the owner and the definer without the movement cannot write a reversal row; no update or delete.
//   ER-12  synthetic never promoted: with the marker dead the 088 hold again, nothing written.
//   ER-13  NOT_RUN with re-entry.
//   ER-14  a workspace that never adopted an approval setting (253, K-210): one independent reviewer, for 24 hours, until a setting is adopted; the
//          journal of the reversal names the default route.
// Fixtures: the b04-eng-opening shape (direct synthetic rows for what no admitted writer produces yet; the item profile through C-311 after
// its in-test promotion; opening sheets through their own writers). Movements of other sources come from the private engine, disclosed.
// Usage: node tests/b04-eng-reversal-postgres.mjs local <unix-socket-dir> <database>
import {createHash} from 'node:crypto';
import postgres from 'postgres';
import {harness,uuid,refusal,fmt,one,DAY,UNBOUND,AUTH,ROUTE_MEMBERS} from './lib-b04.mjs';
import {decideFor} from './lib-settings-flow.mjs';

const [, , , socketDir, database]=process.argv;
const H=await harness('b04er',['stager','boss','clerk','clerk2','setter','nob','other','bstager']);
const {admin,w,P,S,key,as,census,delta,nw,test,notRun,setup,finish}=H;
const empty=c=>Object.keys(c).length===0;
const sha=s=>createHash('sha256').update(s).digest('hex');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const past=(ms=1000)=>new Date(Math.floor((Date.now()-ms)/1000)*1000).toISOString().replace('.000Z','Z');
const future=(ms=3_600_000)=>new Date(Math.ceil((Date.now()+ms)/1000)*1000).toISOString().replace('.000Z','Z');
const HOLD='55000:HELD: STOCK_SOURCE_NOT_ADMITTED: ReverseStockMovement moves, reserves, issues or reverses stock and no stock can exist: no stock movement producer is admitted (opening import C22 is HELD; RecordReceiptEvidence is HELD in B04-S7) and the INV_MOVEMENT / INV_RESERVATION effect kinds are not opened on 058; re-entry the first admitted stock movement producer with its INV effect kind K-3 handover on 058, and the Q-2(i) native journal route for any FIN effect (MC04 combined ruling 2026-12-11)';
const INVALID='23514:reverse_stock_movement_request_invalid';
const EFFECT=['inv.stock_account','inv.movement','inv.movement_reversal','fin.cost_layer','fin.journal','fin.journal_line','ops.command_receipt','aud.audit_record','ops.occurrence','pol.review_intent_consumption'];
const noEffect=c=>EFFECT.every(t=>!c[t]);

const worlds=await setup({a:[...ROUTE_MEMBERS,'stager','boss','clerk','clerk2','setter','nob'],b:[...ROUTE_MEMBERS,'other','bstager'],c:[...ROUTE_MEMBERS,'other','bstager']},
  {beforePin:async o=>({pa:await H.routePolicy(o.a,'ApproveOpening'),pb:await H.routePolicy(o.b,'ApproveOpening')})});
const A=worlds.a,B=worlds.b,POLICY=worlds.extra.pa.policyVersionId;
const approve=(who,X,q,ik)=>as(who,tx=>tx`SELECT * FROM api.approve_opening(${S(who)},${X.T}::uuid,${tx.json(q)},${ik})`.then(one));
const reverse=(who,X,q,ik=key('rev'))=>as(who,tx=>tx`SELECT * FROM api.reverse_stock_movement(${S(who)},${X.T}::uuid,${tx.json(q)},${ik})`.then(one));

// ======================================================================== structure (no marker needed)
await test('ER-01',async(o,ok)=>{
  const fn=async sig=>(await admin`SELECT p.prosecdef def, pg_get_userbyid(p.proowner) owner, p.proconfig::text cfg,
      has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app, has_function_privilege('c10_app_reader',p.oid,'EXECUTE') reader,
      EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) pub,
      pg_get_function_result(p.oid) ret FROM pg_proc p WHERE p.oid=${sig}::regprocedure`)[0];
  o.command=await fn('api.reverse_stock_movement(text,uuid,jsonb,text)');
  ok(o.command?.def&&o.command.owner==='c10_definer'&&o.command.cfg==='{"search_path=pg_catalog, pg_temp"}'&&o.command.app&&!o.command.reader&&!o.command.pub
    &&o.command.ret==='TABLE(result_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)','the command: the 088 signature and result, definer-owned, pinned search_path, EXECUTE for the application writer only');
  o.sources=await fn('api._reversible_stock_sources()');ok(o.sources?.owner==='c10_definer'&&!o.sources.app&&!o.sources.reader&&!o.sources.pub,'the list of sources: private');
  o.list=(await admin`SELECT api._reversible_stock_sources() s`)[0].s;ok(JSON.stringify(o.list)==='["mdm.opening_posting","pur.receipt_evidence","inv.stock_issue","inv.disposition","pur.supplier_return"]','the opening posting, the goods receipt since 137, issue and waste since 159, a return to a supplier since 256');
  [o.k1]=await admin`SELECT g.subject_kind sk, g.handler h, g.state s, (SELECT x.from_state||'>'||x.to_state||':'||x.from_migration FROM iam.grantable_action_history x WHERE x.action_key=g.action_key) hist,
      (SELECT c.work_class||':'||c.handlers::text FROM sas.action_work_class c WHERE c.action_key=g.action_key) k5 FROM iam.grantable_action g WHERE g.action_key='ReverseStockMovement'`;
  ok(o.k1?.s==='SUPPORTED'&&o.k1.sk==='NONMONETARY'&&o.k1.h==='reverse_stock_movement'&&o.k1.hist==='HELD>SUPPORTED:070'&&o.k1.k5==='MANDATORY:{reverse_stock_movement}','K-1 SUPPORTED through the K-130 history from 070, K-5 MANDATORY');
  o.others=(await admin`SELECT action_key||':'||state r FROM iam.grantable_action WHERE action_key IN ('ReserveStock','ReleaseReservation','ReverseJournal') ORDER BY 1`).map(r=>r.r);
  ok(o.others.length>0&&o.others.every(r=>r.endsWith(':HELD')),'the other stock commands and ReverseJournal stay HELD ('+o.others.join(',')+')');
  o.guard=(await admin`SELECT tgenabled::text e FROM pg_trigger WHERE tgrelid='iam.grantable_action'::regclass AND tgname='preserve_grantable_action'`)[0]?.e;ok(o.guard==='O','the registry guard is enabled after the promotion');
  [o.table]=await admin`SELECT c.relrowsecurity rls, c.relforcerowsecurity force, has_table_privilege('c10_definer',c.oid,'INSERT') ins, has_table_privilege('c10_definer',c.oid,'UPDATE') upd,
      has_table_privilege('c10_definer',c.oid,'DELETE') del, has_table_privilege('c10_app_writer',c.oid,'SELECT') app,
      (SELECT count(*)::int FROM pg_constraint k WHERE k.conrelid=c.oid AND pg_get_constraintdef(k.oid)='CHECK (false)') held,
      (SELECT array_agg(t.tgname::text||':'||t.tgenabled::text ORDER BY t.tgname) FROM pg_trigger t WHERE t.tgrelid=c.oid AND NOT t.tgisinternal) trg,
      (SELECT array_agg(p.polname::text||':'||p.polcmd::text||':'||(coalesce(pg_get_expr(p.polqual,p.polrelid),pg_get_expr(p.polwithcheck,p.polrelid)) LIKE '%live_synthetic_marker%')::text ORDER BY p.polname) FROM pg_policy p WHERE p.polrelid=c.oid) pol
    FROM pg_class c WHERE c.oid='inv.movement_reversal'::regclass`;
  const t=o.table;ok(t.rls&&t.force&&t.ins&&!t.upd&&!t.del&&!t.app&&t.held===0,'inv.movement_reversal: hold lifted, forced row security, INSERT for the definer only, no update or delete, nothing for the application');
  ok(JSON.stringify(t.trg)==='["guard_b04_producer:O","preserve_b04_movement_reversal_history:O"]'&&JSON.stringify(t.pol)==='["c10_definer_insert:a:true","c10_definer_select:r:true"]','one producer guard, the append-only guard, both policies on the live marker ('+JSON.stringify([t.trg,t.pol])+')');
});

// ======================================================================== no live marker
const [{m:pre}]=await admin`SELECT foundation.live_synthetic_marker() AS m`;
await A.grant('boss','ApproveOpening');await B.grant('other','ApproveOpening');
for(const k of ['clerk','clerk2'])await A.grant(k,'ReverseStockMovement');await B.grant('other','ReverseStockMovement');
await test('ER-02',async(o,ok)=>{
  ok(!pre,'the database is not armed yet');const q={movement_id:uuid(),reason:'synthetic',evidence_id:uuid(),review_id:uuid()};
  o.shapes={};for(const [n,r] of [['missing',{movement_id:q.movement_id,reason:q.reason,evidence_id:q.evidence_id}],['extra',{...q,qty:'1'}],['reason_empty',{...q,reason:''}],['reason_blank',{...q,reason:' \n '}],
      ['reason_long',{...q,reason:'x'.repeat(4001)}],['reason_number',{...q,reason:5}],['movement',{...q,movement_id:'nope'}],['evidence',{...q,evidence_id:null}],['review',{...q,review_id:'x'}],['array',[]]]){
    const x=await nw(()=>reverse('clerk',A,r));o.shapes[n]=x.out;ok(x.out===INVALID&&empty(x.changed),n+': 23514 first');}
  const badkey=await nw(()=>reverse('clerk',A,q,'a b'));ok(badkey.out===INVALID,'a malformed key: 23514');
  const b=await nw(()=>reverse('clerk',A,q));o.granted=b.out;ok(b.out===HOLD&&empty(b.changed),'no live marker, with the grant: the 088 hold word for word, nothing written');
  const c=await nw(()=>reverse('nob',A,q));ok(c.out===HOLD&&empty(c.changed),'no live marker, without a grant: the same hold');
});

const mode=await H.normalMode();
const MK=(await admin`SELECT foundation.live_synthetic_marker() AS m`)[0].m;

// ---------------------------------------------------------------- fixtures: entity (with its ENTITY leaf scope), business, site, location
const entity=async X=>{const E=uuid(),L=uuid();
  await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
    VALUES (${E},${X.T},1,now(),now(),'Synthetic legal entity',NULL,'XTS','ACTIVE',${'le-'+E.slice(0,8)},'XX',now()-interval '600 days')`;
  await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${L},${X.T},'ENTITY',${E},now()-interval '600 days')`;return {E,L};};
const PROFILE=uuid();
await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${PROFILE},1,now(),now(),${'b04er-'+PROFILE.slice(0,8)},
  ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
    parameters:{profile_key:'b04er-'+PROFILE.slice(0,8),required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:uuid()}})},'READY')`;
await A.grant('owner','CreateSite');await B.grant('other','CreateSite');await A.grant('owner','CreateLocation');await B.grant('other','CreateLocation');
const business=async(X,E)=>{const Bz=uuid(),SC=uuid();
  await admin.begin(async tx=>{
    await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key)
      VALUES (${Bz},${X.T},1,now(),now(),'Synthetic business',${PROFILE},'ACTIVE',${'setup-b04er-'+Bz.slice(0,8)})`;
    await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to)
      VALUES (${uuid()},${X.T},1,now(),now(),${Bz},${E},${new Date('2025-01-01T00:00:00Z')},NULL)`;
    await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from,valid_to) VALUES (${SC},${X.T},'BUSINESS',${E},${Bz},${new Date('2025-01-01T00:00:00Z')},NULL)`;});
  return {id:Bz,scope:SC};};
const site=async(X,who,Bz)=>{const SI=uuid(),code='er-'+SI.slice(0,8),d=await decideFor(admin,X,P)(who,'CreateSite');
  await admin`INSERT INTO org.site (id,tenant_id,version,created_at,updated_at,business_id,site_code,name,site_kind,state,effective_from,actor_id,authority_decision_id,idempotency_key,payload_hash)
    VALUES (${SI},${X.T},1,now()-interval '10 minutes',now()-interval '10 minutes',${Bz.id},${code},'Synthetic shop','SHOP','ACTIVE',now()-interval '10 minutes',${P[who]},${d},${'k-er-'+SI.slice(0,8)},${'0'.repeat(64)})`;return {id:SI,code};};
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
const I={};for(const k of ['flour','sugar','rice','oil','salt','yeast','ghee','milk','nuts','cocoa','soda','jam','basil','mint','anise'])I[k]=await regItem('setter',A.T,'Synthetic '+k,U.kg);
const IB=await regItem('other',B.T,'Synthetic other tenant flour',UB);
const conv=(from,to,n,d)=>as('setter',tx=>tx`SELECT * FROM api.publish_conversion(${S('setter')}, ${A.T}::uuid, ${tx.json({from_uom_id:from,to_uom_id:to,numerator:n,denominator:d,
  rounding:'HALF_EVEN',effective_from:new Date(Date.now()-1000).toISOString()})}, ${key('c')})`);
await conv(U.g,U.kg,'1','1000');await conv(U.third,U.pc,'1','3');
// C-311 SetBusinessItemProfile, promoted in this throwaway database only (the 115 IP-15b precedent), granted at each business scope
const [{n:NUM115}]=await admin`SELECT handler_migration n FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile'`;
await admin`SELECT iam._promote_grantable_action('SetBusinessItemProfile','set_business_item_profile',${NUM115},'999') FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile' AND state='HELD'`;
const grantAt=(X,who,action,scope)=>admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
  VALUES (${uuid()},${X.T},1,${X.vf},${X.vf},${X.m[who]},${action},${scope},NULL,NULL,${X.vf},NULL,NULL,'ALLOW')`;
for(const b of [BA,BA2,BX])await grantAt(A,'setter','SetBusinessItemProfile',b.scope);await grantAt(B,'other','SetBusinessItemProfile',BB.scope);
const profile=(b,item,uom,over={},who='setter',T=A.T)=>as(who,tx=>tx`SELECT * FROM api.set_business_item_profile(${S(who)}, ${T}::uuid, ${tx.json({business_id:b.id,item_id:item.id,expected_revision:0,
  effective_from:new Date(Date.now()+300).toISOString(),roles:['RAW_MATERIAL'],can_buy:true,can_sell:false,can_stock:true,can_manufacture:false,can_rent:false,can_maintain:false,accounting_class:'INVENTORY',
  tracking_mode:'BULK',expiry_required:false,valuation_method:'MOVING_AVERAGE',negative_stock_allowed:false,stock_uom_id:uom,purchase_uom_id:uom,sales_uom_id:uom,...over})}, ${key('p')})`);
for(const k of ['flour','sugar','rice','oil','salt','yeast','ghee','milk','nuts','cocoa','soda','jam','basil','mint'])await profile(BA,I[k],U.kg,k==='nuts'?{stock_cost_per_site:false}:{});await profile(BA,I.anise,U.kg);   // per site is the default (K-148); nuts: one cost for the business
await profile(BB,IB,UB,{},'other',B.T);
// the moving-average method definition: a direct synthetic pol.registered_definition row (its public path is tests/b04-eng-valuation-method-postgres.mjs, 133; disclosed)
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
const EV={};                 // one registered evidence artifact per tenant (the first staged document)
const stage=async(rows,{X=A,leaf=EA.L,who='stager',cols=COLS,mappings,blank='REJECT_REQUIRED_BLANK',asOf}={})=>{
  const doc={schema:'c21.opening-source.synthetic.r1',label:'SYNTHETIC opening stock '+uuid().slice(0,8)+' (NOT OPERATIONAL)',header:cols.map(([column,kind])=>({column,kind})),rows};
  const body=JSON.stringify(doc),hash=sha(Buffer.from(body));
  const intent=await as(who,tx=>tx`SELECT * FROM api.open_evidence_intent(${S(who)},${X.T}::uuid,${tx.json({scope_id:leaf,intent_kind:'OPENING_IMPORT',intent_key:'er-'+uuid().slice(0,8),
    target_key:'opening_batch',version_key:'c21-r1',target_digest:hash,expires_at:future()})}::jsonb,${key('intent')})`.then(one));
  const art=await as(who,tx=>tx`SELECT * FROM api.register_evidence_artifact(${S(who)},${X.T}::uuid,${tx.json({scope_id:leaf,kind:'OPENING_SOURCE_DOCUMENT',subject_kind:'OPENING_IMPORT_INTENT',
    subject_id:intent.intent_id,quarantined_object_ref:`${X.T}/${uuid()}`,expected_content_hash:hash,captured_at:past(),source_description:'SYNTHETIC opening stock document (NOT OPERATIONAL)',
    content_base64:Buffer.from(body).toString('base64')})}::jsonb,${key('art')})`.then(one));
  EV[X.T]??=art.artifact_id;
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
// ---------------------------------------------------------------- the reversal request (052): registered at the tenant root, reviewed, applied
{const k="owner",X=A;const r=await refusal(()=>as(k,tx=>tx`SELECT api.register_action(${S(k)},${X.T}::uuid,${X.R}::uuid,'ReverseStockMovement'::text,'NONMONETARY'::text)`));
  if(r!=='OK')throw new Error('register_action: '+r);
  const r2=await refusal(()=>as(k,tx=>tx`SELECT api.register_action(${S(k)},${X.T}::uuid,${X.R}::uuid,'DefineFiscalPeriod'::text,'NONMONETARY'::text)`));if(r2!=='OK')throw new Error('register_action: '+r2);}
await A.grant('clerk','DefineFiscalPeriod');await A.grant('clerk','ReviewAction');
const ask=(who,pl,action='ReverseStockMovement',X=A)=>as(who,tx=>tx`SELECT * FROM api.request_action(${S(who)},${X.T}::uuid,${X.R}::uuid,${action}::text,${tx.json(pl)}::jsonb,
  'synthetic correction'::text,'{}'::uuid[],NULL::bigint,${new Date(Date.now()+DAY)}::timestamptz,${key('ask')}::text)`.then(one));
const review=async(who,id,decision='APPROVE',X=A)=>{const [i]=await admin`SELECT r.version::int v, r.payload_hash::text h, s.id stage, s.stage_key sk, s.policy_version_id route
    FROM pol.action_request r JOIN pol.approval_stage_assignment s ON (s.tenant_id,s.request_id)=(r.tenant_id,r.id) WHERE r.id=${id} ORDER BY s.stage_order LIMIT 1`;
  return as(who,tx=>tx`SELECT * FROM api.review_action(${S(who)},${X.T}::uuid,${id}::uuid,${decision},'synthetic independent review','{}'::uuid[],${i.v}::bigint,${i.sk},${i.h},${i.route}::uuid,${i.stage}::uuid,${key('rv')})`.then(one));};
const body=(m,over={})=>({movement_id:m,reason:'synthetic: typed ten times the value',evidence_id:EV[A.T],...over});
const approvedFor=async(pl,{who='clerk',action='ReverseStockMovement'}={})=>{const r=await ask(who,pl,action);await review('rev1',r.request_id);const d=await review('rev2',r.request_id);return {request:r.request_id,review:d.review_id,q:{...pl,review_id:d.review_id}};};
const opened=async(rows)=>{const r=await ready(rows);const v=await approve('boss',A,r.q,key('open'));return {...r,v,m:v.movement_ids,j:v.journal_ids};};
const engine=(tx,over,{ns='inv.movement',X=A}={})=>(async()=>{const id=uuid();
  await tx`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
    VALUES (${id},${X.T},1,now(),now(),${ns},${id},${'0'.repeat(64)},${P.setter},now(),now(),'RECORDED')`;
  return (await tx`SELECT api._post_stock_movement(${X.T}::uuid,${id}::uuid,'m1',${POLICY}::uuid,now(),${tx.json({entity_id:EA.E,business_id:BA.id,location_id:LA.id,uom_id:U.kg,inventory_account_id:ACC.INV,
    offset_account_id:over.direction==='RECEIPT'?ACC.GRNI:ACC.EXP,method_version_ref:MREF,...over})}::jsonb,NULL::uuid) AS r`)[0].r;})();
const reqState=async id=>(await admin`SELECT state FROM pol.action_request WHERE id=${id}`)[0].state;
const ledger=async()=>(await admin`SELECT (SELECT (sum(l.debit_base)-sum(l.credit_base))::text FROM fin.journal_line l JOIN fin.journal j ON j.id=l.journal_id WHERE l.account_id=${ACC.INV} AND j.tenant_id=${A.T}) acc,
    (SELECT sum(CASE WHEN m.to_account_id IS NOT NULL THEN c.base_value ELSE -c.base_value END)::text FROM inv.movement m JOIN fin.cost_layer c ON c.movement_id=m.id WHERE m.tenant_id=${A.T}) stock`)[0];

// ======================================================================== the worked example
let FIRST;
await test('ER-03',async(o,ok)=>{
  const wrong=await opened([row(I.flour,'10','8000'),row(I.sugar,'5','400',AT(SA2,LA2))]);const [m0]=wrong.m,[j0]=wrong.j;
  const rows0=await admin`SELECT row_to_json(m)::text m, (SELECT row_to_json(j)::text FROM fin.journal j WHERE j.id=${j0}) j FROM inv.movement m WHERE m.id=${m0}`;
  const pl=body(m0),ap=await approvedFor(pl),k=key('rev');FIRST={wrong,ap,k,pl};
  let v;const x=await nw(async()=>{v=await reverse('clerk',A,ap.q,k);});o.out=x.out;o.changed=x.changed;FIRST.v=v;
  ok(x.out==='OK'&&v.replayed===false&&Number(v.audit_seq)>0,'reversed');
  const c=x.changed;ok(c['inv.movement']===1&&c['inv.movement_reversal']===1&&c['fin.cost_layer']===1&&c['fin.journal']===1&&c['fin.journal_line']===2&&c['ops.command_receipt']===1&&c['ops.occurrence']===2
    &&c['aud.audit_record']===2&&c['pol.review_intent_consumption']===1&&!c['inv.stock_account'],'exactly: 1 movement, 1 cost layer, 1 journal of 2 lines, 1 reversal row, 1 receipt, 1 consumption, 2 occurrences and 2 audit rows (adoption, reversal)');
  ok(Object.keys(c).every(t=>[...EFFECT,'iam.scope_decision','iam.authority_decision'].includes(t)),'and nothing else ('+Object.keys(c).join(',')+')');
  const [rv]=await admin`SELECT r.*, oc.origin_namespace ns, oc.origin_id oid, oc.actor_id oa FROM inv.movement_reversal r JOIN ops.occurrence oc ON oc.id=r.occurrence_id WHERE r.id=${v.result_id}`;
  ok(rv?.movement_id===m0&&rv.reason===pl.reason&&rv.evidence_id===pl.evidence_id&&rv.review_id===ap.review&&rv.state==='REVERSED'&&rv.ns==='inv.movement_reversal'&&rv.oid===m0&&rv.oa===P.clerk,'the reversal row: movement, reason, evidence, review, its occurrence');
  const [m]=await admin`SELECT m.id, m.qty::text q, m.uom_id=${U.kg} kg, m.from_account_id f, m.to_account_id t, m.movement_slot slot, m.occurred_at>(SELECT occurred_at FROM inv.movement WHERE id=${m0}) AND m.occurred_at=(SELECT x.occurred_at FROM ops.occurrence x WHERE x.id=m.occurrence_id) later,
      (SELECT to_account_id FROM inv.movement WHERE id=${m0}) o_to, c.base_value::text v, c.method_version_ref=${MREF} mref FROM inv.movement m JOIN fin.cost_layer c ON c.movement_id=m.id WHERE m.original_movement_id=${m0}`;o.movement=m;
  ok(m&&Number(m.q)===10&&m.kg&&m.f===m.o_to&&m.t===null&&m.slot==='reversal'&&m.later&&Number(m.v)===8000&&m.mref,'the opposite movement: the whole 10 kg out of the same place at the original 8000, linked to the original');
  const [j]=await admin`SELECT j.id, j.original_journal_id oj, j.effect_slot s, j.policy_version_id p, j.entity_id=${EA.E} ent FROM fin.journal j WHERE j.occurrence_id=${rv.occurrence_id}`;
  const ls=await admin`SELECT account_id a, debit_base::text dr, credit_base::text cr, business_id=${BA.id} biz, site_id=${SA.id} site FROM fin.journal_line WHERE journal_id=${j?.id??uuid()} ORDER BY debit_base DESC`;o.lines=ls;
  const [route]=await admin`SELECT policy_version_id p FROM pol.approval_stage_assignment WHERE request_id=${ap.request}`;
  ok(j?.oj===j0&&j.s==='inv.movement:reversal'&&j.ent&&j.p===route.p,'its journal: linked to the original journal, in the slot of the movement, under the policy version that approved it');
  ok(ls.length===2&&ls[0].a===ACC.EQ&&Number(ls[0].dr)===8000&&ls[1].a===ACC.INV&&Number(ls[1].cr)===8000&&ls.every(l=>l.biz&&l.site),'Dr opening equity / Cr inventory 8000, same business and site');
  const p=await pool(BA,I.flour);ok(Number(p.q)===0&&Number(p.v)===0&&Number(await onhand(LA,I.flour))===0,'no flour and no value left');
  ok(Number((await pool(BA,I.sugar)).q)===5,'the other row of the same sheet is untouched');
  const rows1=await admin`SELECT row_to_json(m)::text m, (SELECT row_to_json(j)::text FROM fin.journal j WHERE j.id=${j0}) j FROM inv.movement m WHERE m.id=${m0}`;ok(JSON.stringify(rows0)===JSON.stringify(rows1),'the original movement and journal are exactly as they were');
  const [rc]=await admin`SELECT action_key ak, state, request_ref, effect_refs, scope_id=${A.R} root FROM ops.command_receipt WHERE id=${v.command_receipt_id}`;
  ok(rc?.ak==='ReverseStockMovement'&&rc.state==='COMMITTED'&&rc.request_ref===ap.request&&JSON.stringify(rc.effect_refs)===JSON.stringify([v.result_id])&&rc.root&&await reqState(ap.request)==='ADOPTED','one COMMITTED receipt bound to the request and the reversal; the request is ADOPTED');
  const au=await admin`SELECT actor_id a, seq::text s FROM aud.audit_record WHERE action_key='ReverseStockMovement' AND subject_table='inv.movement_reversal' AND subject_id=${v.result_id}`;ok(au.length===1&&au[0].a===P.clerk&&au[0].s===String(v.audit_seq),'one audit row of the command, by the person who applied it');
  // the right sheet: the item opens again, because every movement of its pool is taken back
  const right=await opened([row(I.flour,'10','800')]);const p2=await pool(BA,I.flour);o.right=p2;ok(right.v.state==='POSTED'&&Number(p2.q)===10&&Number(p2.v)===800,'the right sheet is staged, approved and posted: 10 kg worth 800');
  const again=await ready([row(I.flour,'1','80')]);o.third=await refusal(()=>approve('boss',A,again.q,key('open')));ok(o.third==='23514:opening_stock_not_first','with an opening that stands, another one is refused as before');
  const l=await ledger();o.ledger=l;ok(Number(l.acc)===Number(l.stock),'the inventory account equals the stock value');
});

// ======================================================================== authorization before field refusal
await test('ER-04',async(o,ok)=>{
  const real=FIRST.wrong.m[1],q=m=>({...body(m),review_id:uuid()});
  const u=await nw(()=>w.begin(tx=>tx`SELECT * FROM api.reverse_stock_movement(${S('clerk')},${A.T}::uuid,${tx.json(q(real))},${key('a')})`));o.unbound=u.out;ok(u.out===UNBOUND&&empty(u.changed),'an unbound subject: 42501');
  for(const [k,m] of [['known',real],['unknown',uuid()]]){const x=await nw(()=>reverse('nob',A,q(m)));o['nogrant_'+k]=x.out;ok(x.out===AUTH&&noEffect(x.changed),`no grant, ${k} movement: 42501`);}
  await grantAt(A,'nob','ReverseStockMovement',BA.scope);const l=await nw(()=>reverse('nob',A,q(real)));o.business_grant=l.out;ok(l.out===AUTH&&noEffect(l.changed),'a grant at the business only: 42501 (the action lives at the tenant root)');
  const ROLL=new Error('rollback');const b4=await census();let sus;
  await as('clerk',async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE sas.tenant SET state='SUSPENDED' WHERE id=${A.T}`;await tx`SET LOCAL session_replication_role=origin`;
    sus=await refusal(()=>tx.savepoint(z=>z`SELECT * FROM api.reverse_stock_movement(${S('clerk')},${A.T}::uuid,${z.json(q(real))},${key('t')})`));throw ROLL;},admin).catch(e=>{if(e!==ROLL)throw e;});
  o.tenant_suspended=sus;ok(sus==='55000:HELD: tenant not ACTIVE'&&noEffect(delta(b4,await census())),'a suspended tenant: HELD');
  const r=await nw(()=>reverse('clerk',A,q(real)));o.review=r.out;ok(r.out==='23514:stock_reversal_review_invalid'&&noEffect(r.changed),'with authority, an unknown review: 23514');
});

// ======================================================================== the review
await test('ER-05',async(o,ok)=>{
  const {m:[m]}=await opened([row(I.rice,'4','200')]);const pl=body(m);
  const r=await ask('clerk',pl);o.self=await refusal(()=>review('clerk',r.request_id));ok(o.self!=='OK','the requester cannot review the own request ('+o.self+')');
  const h1=await review('rev1',r.request_id);const half=await nw(()=>reverse('clerk',A,{...pl,review_id:h1.review_id}));o.half=half.out;ok(half.out==='23514:request_not_approved'&&noEffect(half.changed),'one of two reviewers: not approved');
  const d2=await review('rev2',r.request_id),good={...pl,review_id:d2.review_id};
  const no=await ask('clerk',pl);const rj=await review('rev1',no.request_id,'REJECT');const x=await nw(()=>reverse('clerk',A,{...pl,review_id:rj.review_id}));o.rejected=x.out;ok(x.out==='23514:stock_reversal_review_invalid'&&noEffect(x.changed),'a rejection is no approval');
  const oth=await approvedFor(pl,{action:'DefineFiscalPeriod'});const y=await nw(()=>reverse('clerk',A,oth.q));o.other_action=y.out;ok(y.out==='23514:stock_reversal_review_invalid'&&noEffect(y.changed),'an approval of another action');
  // an approval that was given below the tenant root (this tenant registered the action at the root, so its request is moved in a rolled-back transaction)
  const ROLL=new Error('rollback'),lo=await approvedFor(pl);let low;
  await as('clerk',async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE pol.action_request SET scope_id=${BA.scope} WHERE id=${lo.request}`;await tx`SET LOCAL session_replication_role=origin`;
    low=await refusal(()=>tx.savepoint(z=>z`SELECT * FROM api.reverse_stock_movement(${S('clerk')},${A.T}::uuid,${z.json(lo.q)},${key('l')})`));throw ROLL;},admin).catch(e=>{if(e!==ROLL)throw e;});
  o.below_root=low;ok(low==='23514:stock_reversal_review_invalid','an approval given at the business scope: 23514');
  const op=(await admin`SELECT d.id FROM pol.review_decision d JOIN pol.action_request q ON q.id=d.request_id WHERE q.action_key='ApproveOpening' AND q.tenant_id=${A.T} LIMIT 1`)[0].id;
  const z=await nw(()=>reverse('clerk',A,{...pl,review_id:op}));o.opening_review=z.out;ok(z.out==='23514:stock_reversal_review_invalid'&&noEffect(z.changed),'the approval of an opening');
  const st2=await stage([row(I.salt,'1','1')]);const ev2=(await admin`SELECT a.id FROM ops.evidence_artifact a WHERE a.tenant_id=${A.T} AND a.id<>${pl.evidence_id} LIMIT 1`)[0].id;
  for(const [n,ch] of [['movement',{movement_id:FIRST.wrong.m[1]}],['reason',{reason:'another reason'}],['evidence',{evidence_id:ev2}]]){const c=await nw(()=>reverse('clerk',A,{...good,...ch}));o['other_'+n]=c.out;
    ok(c.out==='23514:adopt_effect_digest_mismatch'&&noEffect(c.changed),`another ${n} than the approved one: 23514`);}
  const w2=await nw(()=>reverse('clerk2',A,good));o.other_member=w2.out;ok(w2.out==='42501:adopter_not_requester'&&noEffect(w2.changed),'another member with the grant cannot apply it');
  ok(await reqState(r.request_id)==='APPROVED','the approval is not spent by any refusal');
  const v=await reverse('clerk',A,good);ok(v.replayed===false,'the requester applies it');
  const sp=await nw(()=>reverse('clerk',A,good));o.spent=sp.out;ok(sp.out==='23505:request_already_adopted'&&noEffect(sp.changed),'a spent approval under another key: 23505');
});

// ======================================================================== single effect
await test('ER-06',async(o,ok)=>{
  let v;const x=await nw(async()=>{v=await reverse('clerk',A,FIRST.ap.q,FIRST.k);});
  ok(x.out==='OK'&&v.replayed===true&&v.result_id===FIRST.v.result_id&&v.command_receipt_id===FIRST.v.command_receipt_id&&v.audit_seq===FIRST.v.audit_seq&&noEffect(x.changed),'a retry with the same key: the stored result, nothing written');
  const y=await nw(()=>reverse('clerk',A,{...FIRST.ap.q,reason:'x'},FIRST.k));o.payload=y.out;ok(y.out==='23505:idempotency_key_reused_with_different_payload'&&noEffect(y.changed),'the key with another payload: 23505');
  const z=await nw(()=>reverse('clerk2',A,FIRST.ap.q,FIRST.k));o.actor=z.out;ok(z.out==='23505:idempotency_key_reused_by_another_actor'&&noEffect(z.changed),'the key by another actor: 23505');
  const ap2=await approvedFor(body(FIRST.wrong.m[0],{reason:'again'}));const a=await nw(()=>reverse('clerk',A,ap2.q));o.second=a.out;ok(a.out==='23505:stock_movement_already_reversed'&&noEffect(a.changed),'a second approved request for the same movement: 23505');
  ok(await reqState(ap2.request)==='APPROVED','and its approval is not spent');
  const kx=key('ctx'),{m:[mc]}=await opened([row(I.oil,'2','20')]),cx=await approvedFor(body(mc));
  const ctx=()=>as('clerk',async tx=>{await tx`SELECT set_config('c10.aud_tenant','sentinel',true)`;const r=one(await tx`SELECT * FROM api.reverse_stock_movement(${S('clerk')},${A.T}::uuid,${tx.json(cx.q)},${kx})`);return [r.replayed,(await tx`SELECT current_setting('c10.aud_tenant',true) c`)[0].c].join();});
  o.context=[await ctx(),await ctx()];ok(o.context.join(' ')==='false,sentinel true,sentinel','the caller\'s tenant context is unchanged after a reversal and after a replay');
  const race=async(it,mk)=>{const {m:[m]}=await opened([row(it,'3','30')]);const calls=await mk(m);const b=await census();const r=await Promise.all(calls.map(f=>f().then(v=>v.replayed?'replay':'reversed',e=>fmt(e))));return [r.sort(),delta(b,await census())];};
  const [r1,c1]=await race(I.yeast,async m=>{const q=(await approvedFor(body(m))).q,k=key('race');return [()=>reverse('clerk',A,q,k),()=>reverse('clerk',A,q,k)];});o.race_key=r1;
  ok(r1.join()==='replay,reversed'&&c1['inv.movement']===1&&c1['inv.movement_reversal']===1&&c1['ops.command_receipt']===1,'two calls at once with one key: one reversal, one replay');
  const [r2,c2]=await race(I.ghee,async m=>{const q=(await approvedFor(body(m))).q,q2=(await approvedFor(body(m,{reason:'second'}),{who:'clerk2'})).q;return [()=>reverse('clerk',A,q),()=>reverse('clerk2',A,q2)];});o.race_two=r2;
  ok(r2.join()==='23505:stock_movement_already_reversed,reversed'&&c2['inv.movement']===1&&c2['pol.review_intent_consumption']===1,'two approved requests of two people at once: one reversal, the other 23505');
});

// ======================================================================== the engine's rules
await test('ER-07',async(o,ok)=>{
  // 10 kg at 100, 4 used: the pool cannot give back 10
  const {m:[used]}=await opened([row(I.milk,'10','1000')]);await admin.begin(tx=>engine(tx,{direction:'ISSUE',item_id:I.milk.id,qty:'4'}));
  const au=await approvedFor(body(used));const x=await nw(()=>reverse('clerk',A,au.q));o.used=x.out;
  ok(x.out.startsWith('55000:HELD: STOCK_REVERSAL_REVALUE_HELD')&&noEffect(x.changed)&&await reqState(au.request)==='APPROVED','units already used: HELD, nothing written, the approval not spent');
  // enough in the business, but not on that shelf
  const two=await opened([row(I.nuts,'10','1000'),row(I.nuts,'10','1000',AT(SA2,LA2))]);await admin.begin(tx=>engine(tx,{direction:'ISSUE',item_id:I.nuts.id,qty:'1'}));
  const sh=await nw(async()=>{const a=await approvedFor(body(two.m[0]));await reverse('clerk',A,a.q);});o.shelf=sh.out;ok(sh.out.startsWith('55000:HELD: STOCK_REVERSAL_REVALUE_HELD')&&!sh.changed['inv.movement'],'more in the business than on this shelf: HELD');
  const other=await approvedFor(body(two.m[1]));const oth=await reverse('clerk',A,other.q);ok(oth.replayed===false&&Number((await pool(BA,I.nuts)).q)===9&&Number((await pool(BA,I.nuts)).v)===900,'the row of the other shop is taken back: 9 kg worth 900 left');
  // a reversal is never reversed
  const back=(await admin`SELECT id FROM inv.movement WHERE original_movement_id=${FIRST.wrong.m[0]}`)[0].id;const ar=await approvedFor(body(back));
  const rr=await nw(()=>reverse('clerk',A,ar.q));o.reversal=rr.out;ok(rr.out==='23514:stock_reversal_of_reversal'&&noEffect(rr.changed),'a reversal of a reversal: 23514');
  // no open period today: the fiscal periods end yesterday, inside a transaction that is rolled back
  const {m:[mp]}=await opened([row(I.cocoa,'2','20')]);const cp=await approvedFor(body(mp)),ROLL=new Error('rollback');let closed;
  const before=await census();
  await as('clerk',async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`DELETE FROM fin.fiscal_period WHERE tenant_id=${A.T} AND entity_id=${EA.E}`;await tx`SET LOCAL session_replication_role=origin`;
    closed=await refusal(()=>tx.savepoint(q=>q`SELECT * FROM api.reverse_stock_movement(${S('clerk')},${A.T}::uuid,${q.json(cp.q)},${key('p')})`.then(()=>'OK')));throw ROLL;},admin).catch(e=>{if(e!==ROLL)throw e;});
  o.no_period=closed;ok(/period/.test(closed)&&empty(delta(before,await census())),'no open fiscal period today: refused ('+closed+')');
  const l=await ledger();o.ledger=l;ok(Number(l.acc)===Number(l.stock),'the inventory account equals the stock value');
});

// ======================================================================== the source, the movement, the evidence
await test('ER-08',async(o,ok)=>{
  const g=await admin.begin(tx=>engine(tx,{direction:'RECEIPT',item_id:I.soda.id,qty:'5',value:'50'},{ns:'inv.stock_transfer'}));const ag=await approvedFor(body(g.movement_id));
  const x=await nw(()=>reverse('clerk',A,ag.q));o.receipt=x.out;ok(x.out.startsWith('55000:HELD: STOCK_REVERSAL_SOURCE_HELD')&&noEffect(x.changed)&&await reqState(ag.request)==='APPROVED','a movement of a command that is not on the list: HELD until its own card admits it (receipts: b04-eng-receipt, issue and waste: b04-eng-issue)');
  const au=await approvedFor(body(uuid()));const u=await nw(()=>reverse('clerk',A,au.q));o.unknown=u.out;ok(u.out==='23503:stock_movement_unknown'&&noEffect(u.changed),'an unknown movement: 23503');
  const {m:[m]}=await opened([row(I.jam,'1','10')]);const ae=await approvedFor(body(m,{evidence_id:uuid()}));const e=await nw(()=>reverse('clerk',A,ae.q));o.evidence=e.out;ok(e.out==='23503:stock_reversal_evidence_unknown'&&noEffect(e.changed),'an unknown evidence artifact: 23503');
});

// ======================================================================== a correction stays possible
await test('ER-09',async(o,ok)=>{
  // the profile is suspended and the site paused after the posting; the reversal still runs
  const {m:[m]}=await opened([row(I.basil,'2','20')]);await profile(BA,I.basil,U.kg,{expected_revision:1,...Object.fromEntries(['roles','can_buy','can_sell','can_stock','can_manufacture','can_rent','can_maintain','accounting_class',
    'tracking_mode','expiry_required','valuation_method','negative_stock_allowed','stock_uom_id','purchase_uom_id','sales_uom_id'].map(k=>[k,undefined])),state:'SUSPENDED'}).catch(e=>{o.suspend_error=fmt(e);});await sleep(600);
  o.profile=(await admin`SELECT state FROM mdm.business_item_profile WHERE business_id=${BA.id} AND item_id=${I.basil.id} ORDER BY revision DESC LIMIT 1`)[0].state;ok(o.profile==='SUSPENDED','the profile is suspended ('+(o.suspend_error??'')+')');
  const a=await approvedFor(body(m)),ROLL=new Error('rollback');let paused;
  await as('clerk',async tx=>{await tx`SET LOCAL session_replication_role=replica`;
    await tx`INSERT INTO org.site_lifecycle (id,tenant_id,site_id,seq,kind,effective_at,reason,disposition_plan_id,actor_id,authority_decision_id,observed_at,idempotency_key,payload_hash)
      VALUES (${uuid()},${A.T},${SA.id},1,'PAUSE',now(),'synthetic pause',${uuid()},${P.owner},${uuid()},now(),${key('pause')},${'0'.repeat(64)})`;await tx`SET LOCAL session_replication_role=origin`;
    paused=await refusal(()=>tx.savepoint(q=>q`SELECT * FROM api.reverse_stock_movement(${S('clerk')},${A.T}::uuid,${q.json(a.q)},${key('p')})`.then(()=>'OK')));throw ROLL;},admin).catch(e=>{if(e!==ROLL)throw e;});
  o.paused=paused;ok(paused==='OK','site paused and profile suspended: the reversal still runs ('+paused+')');
  const v=await reverse('clerk',A,a.q);ok(v.replayed===false&&Number((await pool(BA,I.basil)).q)===0,'and with the profile suspended it commits');
  // one cost per site: only the shop of the movement changes
  const s=await opened([row(I.anise,'10','1000'),row(I.anise,'10','2000',AT(SA2,LA2))]);const as2=await approvedFor(body(s.m[1]));await reverse('clerk',A,as2.q);
  o.site=[await onhand(LA,I.anise),await onhand(LA2,I.anise),await pool(BA,I.anise)];ok(Number(o.site[0])===10&&Number(o.site[1])===0&&Number(o.site[2].v)===1000,'cost per site: the other shop keeps its 10 worth 1000');
  const re=await opened([row(I.anise,'10','200',AT(SA2,LA2))]);ok(re.v.state==='POSTED'&&Number((await pool(BA,I.anise)).v)===1200,'and that shop alone opens again');
  const no=await ready([row(I.anise,'1','10')]);o.standing=await refusal(()=>approve('boss',A,no.q,key('o')));ok(o.standing==='23514:opening_stock_not_first','the shop whose opening stands does not');
});

// ======================================================================== tenant isolation
await test('ER-10',async(o,ok)=>{
  const {m:[m]}=await opened([row(I.mint,'3','30')]);const a=await approvedFor(body(m));
  const x=await nw(()=>reverse('other',B,a.q));o.foreign=x.out;ok(x.out==='23514:stock_reversal_review_invalid'&&noEffect(x.changed),'tenant B with tenant A\'s review: unknown');
  const y=await nw(()=>reverse('other',A,a.q));o.foreign_tenant=y.out;ok(y.out===AUTH&&noEffect(y.changed),'tenant B\'s person in tenant A: 42501');
  const rb=[SB.code,LB.code,IB.code,'kg','12','240','1300','3900'];const r=await ready([rb],{X:B,leaf:EB.L,who:'bstager'},{requester:'other'});const vb=await approve('other',B,r.q,key('b'));
  const af=await approvedFor(body(vb.movement_ids[0]));const z=await nw(()=>reverse('clerk',A,af.q));o.foreign_movement=z.out;ok(z.out==='23503:stock_movement_unknown'&&noEffect(z.changed),'tenant B\'s movement in a request of tenant A: unknown');
  const ae=await approvedFor(body(m,{evidence_id:EV[B.T]}));const e=await nw(()=>reverse('clerk',A,ae.q));o.foreign_evidence=e.out;ok(EV[B.T]&&e.out==='23503:stock_reversal_evidence_unknown'&&noEffect(e.changed),'tenant B\'s evidence: unknown');
  const seenR=async T=>admin.begin(async t=>{await t`SET LOCAL ROLE c10_definer`;await t`SELECT set_config('c10.aud_tenant',${T},true)`;return (await t`SELECT count(*)::int n FROM inv.movement_reversal`)[0].n;});
  o.rows={a:await seenR(A.T),b:await seenR(B.T)};ok(o.rows.a>0&&o.rows.b===0,'the definer in tenant B\'s context sees no reversal row of tenant A');
});

// ======================================================================== one writer
await test('ER-11',async(o,ok)=>{
  const [r]=await admin`SELECT * FROM inv.movement_reversal WHERE id=${FIRST.v.result_id}`;const m=FIRST.wrong.m[1];
  const ins=(q,mv=m,oc=r.occurrence_id)=>q`INSERT INTO inv.movement_reversal (id,tenant_id,occurrence_id,version,created_at,state,movement_id,reason,evidence_id,review_id) VALUES (${uuid()},${A.T},${oc},1,now(),'REVERSED',${mv},'x',${r.evidence_id},${r.review_id})`;
  o.app=await refusal(()=>ins(w));ok(o.app.startsWith('42501:'),'the application role: no privilege');
  o.owner=await refusal(()=>ins(admin));ok(o.owner==='55000:HELD: inv.movement_reversal is produced only by its B04 S4 writer (D-30)','the owner: the producer guard');
  const def=f=>refusal(()=>admin.begin(async t=>{await t`SET LOCAL ROLE c10_definer`;await t`SELECT set_config('c10.aud_tenant',${A.T},true)`;await f(t);}));
  o.definer=await def(t=>ins(t));ok(o.definer==='23514:movement_reversal_without_movement','the definer with a movement that has no reversal: 23514');
  o.definer_occ=await def(t=>ins(t,r.movement_id,FIRST.occ??uuid()));ok(o.definer_occ==='23514:movement_reversal_without_movement','nor under another occurrence');
  o.update=await refusal(()=>admin`UPDATE inv.movement_reversal SET reason='y' WHERE id=${r.id}`);o.delete=await refusal(()=>admin`DELETE FROM inv.movement_reversal WHERE id=${r.id}`);ok(o.update!=='OK'&&o.delete!=='OK','no update, no delete, by the owner either');
  o.list=await refusal(()=>w`SELECT api._reversible_stock_sources()`);ok(o.list.startsWith('42501:'),'the application role cannot read the list of sources');
});

// ======================================================================== synthetic never promoted
await test('ER-12',async(o,ok)=>{
  const a=await approvedFor(body(FIRST.wrong.m[1]));await admin.unsafe('ALTER ROLE c10_synthetic_provisioner LOGIN');
  try{o.dead=(await admin`SELECT foundation.live_synthetic_marker() m`)[0].m===null;ok(o.dead,'marker dead');const x=await nw(()=>reverse('clerk',A,a.q));o.dead_call=x.out;ok(x.out===HOLD&&noEffect(x.changed),'marker dead: the 088 hold again, nothing written');
  }finally{await admin.unsafe('ALTER ROLE c10_synthetic_provisioner NOLOGIN');}
  const v=await reverse('clerk',A,a.q);ok(v.replayed===false&&Number((await pool(BA,I.sugar)).q)===0,'marker live again: the same approval reverses');
});

// ======================================================================== a workspace without an approval setting (253, K-210)
await test('ER-14',async(o,ok)=>{
  const C=worlds.c,ACT='ReverseStockMovement',EC=await entity(C);
  for(const a of ['ApproveOpening',ACT,'CreateSite','CreateLocation','RegisterItem'])await C.grant('other',a);
  for(const k of ['rev1','other'])await C.grant(k,'ReviewAction');
  for(const a of ['OpenEvidenceIntent','RegisterOpeningSourceEvidence','StageOpeningR1'])await grantAt(C,'bstager',a,EC.L);
  const BC=await business(C,EC.E),SC=await site(C,'other',BC),LC=await location(C,'other',SC);await grantAt(C,'other','SetBusinessItemProfile',BC.scope);
  await period(C.T,EC.E,first(-1),last(1));await account(C.T,EC.E,'1300');await account(C.T,EC.E,'3900','EQUITY');
  const UC=await unit(C.T,'kg','MASS',3),IC=await regItem('other',C.T,'Synthetic flour without a setting',UC);await profile(BC,IC,UC,{},'other',C.T);
  await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
    VALUES (${uuid()},${C.T},'method_version_ref','ApproveOpening/1',${C.R},'c10.stock-valuation-method.r1',${uuid()},${'d'.repeat(64)},${uuid()},'2025-01-01T00:00:00Z',NULL)`;});
  await sleep(3000);
  const r=await ready([[SC.code,LC.code,IC.code,'kg','12','240','1300','3900']],{X:C,leaf:EC.L,who:'bstager'},{requester:'other',reviewers:['rev1']}),m=(await approve('other',C,r.q,key('c'))).movement_ids[0];
  const pl={movement_id:m,reason:'synthetic: typed for another shop',evidence_id:EV[C.T]},q=await ask('other',pl,ACT,C);
  const [st]=await admin`SELECT id, stage_key sk, required_reviewer_count::int n, default_route_id d, policy_version_id p FROM pol.approval_stage_assignment WHERE request_id=${q.request_id}`;ok(st.n===1&&st.d&&!st.p,'one independent reviewer, on the default route');
  const vote=async who=>{const [i]=await admin`SELECT version::int v, payload_hash::text h FROM pol.action_request WHERE id=${q.request_id}`;return as(who,tx=>tx`SELECT * FROM api.review_action(${S(who)},${C.T}::uuid,${q.request_id}::uuid,'APPROVE','synthetic independent review',
    '{}'::uuid[],${i.v}::bigint,${st.sk},${i.h},${st.d}::uuid,${st.id}::uuid,${key('rv')})`.then(one));};
  o.own=await refusal(()=>vote('other'));ok(o.own==='42501:reviewer_not_independent','whoever asks does not review');
  const good={...pl,review_id:(await vote('rev1')).review_id},BACK=new Error('back');
  const inside=async change=>{let out;await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await change(tx);await tx`SET LOCAL session_replication_role=origin`;
    out=await refusal(()=>as('other',t=>t`SELECT * FROM api.reverse_stock_movement(${S('other')},${C.T}::uuid,${t.json(good)},${key('in')})`,{begin:g=>tx.savepoint(g)}));throw BACK;}).catch(e=>{if(e!==BACK)throw e;});return out;};
  o.superseded=await inside(tx=>tx`INSERT INTO pol.settings_adoption SELECT (jsonb_populate_record(a,jsonb_build_object('id',${uuid()}::text,'publication_id',${uuid()}::text,'tenant_id',${C.T}::text))).* FROM pol.settings_adoption a WHERE a.tenant_id=${A.T} LIMIT 1`);
  ok(o.superseded.startsWith('55000:HELD: APPROVAL_ROUTE_SUPERSEDED'),'a setting was adopted since: this approval is no longer used');
  o.late=await inside(tx=>tx`UPDATE pol.review_decision SET reviewed_at=reviewed_at-interval '1441 minutes' WHERE request_id=${q.request_id}`);ok(o.late==='23514:review_window_closed','a day later it has run out');
  const other=await nw(()=>reverse('other',C,{...good,reason:'another reason'}));o.other=other.out;ok(other.out!=='OK'&&noEffect(other.changed),'exactly what was approved');
  const v=await reverse('other',C,good),[j]=await admin`SELECT j.default_route_id d, j.policy_version_id p, (SELECT sum(l.debit_base)::text FROM fin.journal_line l WHERE l.journal_id=j.id) v FROM fin.journal j JOIN inv.movement_reversal r ON r.occurrence_id=j.occurrence_id WHERE r.id=${v.result_id}`;
  o.journal=j;ok(j.d===st.d&&j.p===null&&Number(j.v)===240,'its journal names the default route, at the value of the entry');
  const p=await pool(BC,IC,EC.E);ok(Number(p.q)===0&&Number(p.v)===0,'nothing is left of the wrong entry');
  o.twice=await refusal(()=>reverse('other',C,good));ok(o.twice.startsWith('23505:'),'once');
});

notRun('ER-13','Reversal of goods receipts, issues, waste and counts, of tracked stock, and a reversal by a site\'s own grant are not built: each source is admitted by its own card in api._reversible_stock_sources(); lots are E7; the 052 request route lives at the tenant root.',
  ['E4 / E5 / E6 (cards #172 to #174): the document rule for its movements, then its source in the list','E7 (card #175): lot and serial custody of a reversed movement','the 052 route below the tenant root (B02 lane): a shop\'s own correction request','a revaluation (K-141): taking back a receipt whose units were used']);

await finish('b04_er_postgres');
