// B04 engine: nothing leaves the stock with a date before a count that is already settled (migration 219 PROVISIONAL, Center K-183 (9)), receipt key
// b04_bc_postgres. Center H-20.3, H-21.5, H-21.34. Real PostgreSQL, SYNTHETIC data only, a throwaway database migrated through the whole chain
// (tests/postgres.py B04 loop, key bc).
//   BC-01  structure: the question is a private function; the engine keeps its signature, owner and ACL.
//   BC-02  the example of the ruling: 40 on the books, 38 counted and posted, then a forgotten sheet of 2 of the day before the count: HELD, nothing
//          written; goods that leave after the count leave; a new count corrects the books.
//   BC-03  a count that agreed with the books is settled at once.
//   BC-04  a difference that is not posted: the late sheet still comes in, and the difference is then refused, because the count is old.
//   BC-05  only the same goods at the same place: another place, other goods and another lot are not touched; one counted line holds the whole sheet.
//   BC-06  the moment: exactly at the count is before it, a moment later is after it.
//   BC-07  two counts: the settled one holds what is older than it, not what came after it; also the difference of the older count, less or more.
//   BC-08  materials that come back from production, waste, a repeated request; a reversal and a late receipt are HELD since 231.
//   BC-09  a late sheet beside an adjustment that is not finished waits for it and is then HELD.
//   BC-10  NOT_RUN: what this card leaves, with its re-entry.
// Fixture rows that no admitted writer can produce yet (legal entity, business, site, location, time zone, valuation method) are direct synthetic
// rows, disclosed here. Materials that come back from production are entered through the engine itself with the slot of B05 (its command is on a later
// branch). C-311 is promoted in this throwaway database only.
// Usage: node tests/b04-eng-before-count-postgres.mjs local <unix-socket-dir> <database>
import {createHash} from 'node:crypto';
import postgres from 'postgres';
import {harness,uuid,refusal,fmt,one,DAY,ROUTE_MEMBERS} from './lib-b04.mjs';
import {decideFor} from './lib-settings-flow.mjs';

const [, , , socketDir, database]=process.argv;
const H=await harness('b04bc',['buyer','shop','head','clerk','setter','other']);
const {admin,w,P,S,key,as,nw,test,notRun,setup,finish}=H;
const sleep=ms=>new Promise(r=>setTimeout(r,ms)),sha=s=>createHash('sha256').update(s).digest('hex');
const value=async f=>{try{return await f();}catch(e){return fmt(e);}};
const session=()=>postgres({host:socketDir,user:'postgres',database,max:1,onnotice:()=>{}});
const ROLL=new Error('rollback');
const WRITES=['pur.receipt_evidence','inv.stock_issue','inv.disposition','inv.stock_lot','inv.movement','inv.stock_account','fin.cost_layer','fin.journal','fin.journal_line','ops.command_receipt','ops.occurrence','aud.audit_record','pol.effect_enforcement'];
const worlds=await setup({a:[...ROUTE_MEMBERS,'buyer','shop','head','clerk','setter'],b:[...ROUTE_MEMBERS,'other']},
  {beforePin:async o=>{const r={};for(const a of ['AuthorizePurchase','RecordReceiptEvidence','IssueStock','RecordDisposition','ApproveCountAdjustment'])r[a]=await H.routePolicy(o.a,a);for(const a of ['AuthorizePurchase','IssueStock'])r['b'+a]=await H.routePolicy(o.b,a);return r;}});
const A=worlds.a,B=worlds.b,POL=worlds.extra.IssueStock.policyVersionId;
const call=(fn,pre)=>(who,X,q,ik=key(pre),conn=w)=>as(who,tx=>tx`SELECT * FROM ${tx('api')}.${tx(fn)}(${S(who)},${X.T}::uuid,${tx.json(q)},${ik})`.then(one),conn);
const receive=call('record_receipt_evidence','gr'),issue=call('issue_stock','is'),waste=call('record_disposition','wa'),count=call('record_count','co'),adjust=call('approve_count_adjustment','ad');
const iso=(ms=0)=>new Date(Date.now()+ms).toISOString();

// ---------------------------------------------------------------- entities, businesses, sites, places
const entity=async X=>{const E=uuid(),L=uuid();
  await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
    VALUES (${E},${X.T},1,now(),now(),'Synthetic legal entity',NULL,'XTS','ACTIVE',${'le-'+E.slice(0,8)},'XX',now()-interval '600 days')`;
  await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${L},${X.T},'ENTITY',${E},now()-interval '600 days')`;return {E,L};};
const PROFILE=uuid();
await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${PROFILE},1,now(),now(),${'b04bc-'+PROFILE.slice(0,8)},
  ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
    parameters:{profile_key:'b04bc-'+PROFILE.slice(0,8),required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:uuid()}})},'READY')`;
await A.grant('owner','CreateSite');await B.grant('other','CreateSite');await A.grant('owner','CreateLocation');await B.grant('other','CreateLocation');
const FROM=new Date('2025-01-01T00:00:00Z');
const business=async(X,E)=>{const Bz=uuid(),SC=uuid();
  await admin.begin(async tx=>{
    await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key) VALUES (${Bz},${X.T},1,now(),now(),'Synthetic business',${PROFILE},'ACTIVE',${'setup-b04bc-'+Bz.slice(0,8)})`;
    await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to) VALUES (${uuid()},${X.T},1,now(),now(),${Bz},${E},${FROM},NULL)`;
    await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from,valid_to) VALUES (${SC},${X.T},'BUSINESS',${E},${Bz},${FROM},NULL)`;});
  return {id:Bz,scope:SC,E};};
const site=async(X,who,Bz)=>{const SI=uuid(),SC=uuid(),d=await decideFor(admin,X,P)(who,'CreateSite');
  await admin`INSERT INTO org.site (id,tenant_id,version,created_at,updated_at,business_id,site_code,name,site_kind,state,effective_from,actor_id,authority_decision_id,idempotency_key,payload_hash)
    VALUES (${SI},${X.T},1,now()-interval '10 minutes',now()-interval '10 minutes',${Bz.id},${'bc-'+SI.slice(0,8)},'Synthetic shop','SHOP','ACTIVE',now()-interval '10 minutes',${P[who]},${d},${'k-bc-'+SI.slice(0,8)},${'0'.repeat(64)})`;
  await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,site_id,valid_from,valid_to) VALUES (${SC},${X.T},'SITE',${Bz.E},${Bz.id},${SI},now()-interval '10 minutes',NULL)`;return {id:SI,scope:SC};};
const location=async(X,who,SI)=>{const L=uuid(),O=uuid(),d=await decideFor(admin,X,P)(who,'CreateLocation');
  await admin`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state) VALUES (${O},${X.T},1,now(),now(),'org.location',${O},${'0'.repeat(64)},${P.setter},now(),now(),'RECORDED')`;
  await admin`INSERT INTO org.location (id,tenant_id,version,created_at,updated_at,site_id,location_code,kind,state,parent_location_id,effective_from,actor_id,authority_decision_id,occurrence_id)
    VALUES (${L},${X.T},1,now()-interval '10 minutes',now()-interval '10 minutes',${SI.id},${'L-'+L.slice(0,8)},'STORE','ACTIVE',NULL,now()-interval '10 minutes',${P[who]},${d},${O})`;return L;};
const grantAt=(X,who,action,scope)=>admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
  VALUES (${uuid()},${X.T},1,${X.vf},${X.vf},${X.m[who]},${action},${scope},NULL,NULL,${X.vf},NULL,NULL,'ALLOW')`;
const BASE=['OpenEvidenceIntent','RegisterGoodsReceiptEvidence','RegisterStockSheetEvidence','RecordReceiptEvidence','IssueStock'];
const EA=await entity(A),EA2=await entity(A),EB=await entity(B);
const BA=await business(A,EA.E),BA2=await business(A,EA.E),BX=await business(A,EA2.E),BB=await business(B,EB.E);
const SA=await site(A,'owner',BA),SA2=await site(A,'owner',BA),SB2=await site(A,'owner',BA2),SX=await site(A,'owner',BX),SB=await site(B,'other',BB);
const LA=await location(A,'owner',SA),LAb=await location(A,'owner',SA),LA2=await location(A,'owner',SA2),LB2=await location(A,'owner',SB2),LX=await location(A,'owner',SX),LB=await location(B,'other',SB);
for(const s of [SA,SA2,SB2,SX])for(const a of BASE)await grantAt(A,'head',a,s.scope);for(const a of BASE)await grantAt(B,'other',a,SB.scope);await grantAt(A,'shop','RecordCount',SA.scope);
for(const a of ['RecordReceiptEvidence','RecordDisposition','ApproveCountAdjustment'])for(const k of ['head','clerk'])await A.grant(k,a);
await A.grant('buyer','AuthorizePurchase');for(const k of ['other','owner'])await B.grant(k,'AuthorizePurchase');

// ---------------------------------------------------------------- time zones of the businesses (direct rows, disclosed above)
// two zones 24 hours apart: the same clock, the next day; the pair is chosen so that no midnight falls into the run
const PAIR=new Date().getUTCHours()===10?['Pacific/Honolulu','Pacific/Kiritimati']:['Pacific/Pago_Pago','Pacific/Tongatapu'];const [WEST,EAST]=PAIR;
const localDay=tz=>new Intl.DateTimeFormat('en-CA',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const D0=localDay(WEST),day=k=>new Date(Date.parse(D0+'T00:00:00Z')+k*DAY).toISOString().slice(0,10);   // day(0): today in WEST; day(1): today in EAST
const zone=async(X,Bz,tz,who,prior=null)=>{const id=uuid(),O=uuid(),d=await decideFor(admin,X,P)(who,'CreateSite');await admin.begin(async tx=>{
  await tx`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state) VALUES (${O},${X.T},1,now(),now(),'org.locale_policy',${O},${'0'.repeat(64)},${P[who]},now(),now(),'RECORDED')`;
  if(prior)await tx`SET LOCAL session_replication_role=replica`;   // a later version needs a review (C-303); this suite has none and writes the row directly
  await tx`INSERT INTO org.locale_policy (id,tenant_id,occurrence_id,version,created_at,state,scope_id,business_id,entity_id,locale,timezone,currency,jurisdiction,effective_from,review_id,language_profile_key,language_resource_manifest_digest,
      terminology_bundle_digest,fallback_profile_keys,change_mode,prior_id,actor_id,authority_decision_id)
    SELECT ${id},${X.T},${O},${prior?2:1},now(),'EFFECTIVE',${Bz.scope},${Bz.id},${Bz.E},p.formatter,${tz},'XTS','XX',${prior?tx`now()`:FROM},${prior?uuid():null},p.profile_key,p.manifest_digest,p.terminology_bundle_digest,p.fallback_profile_keys,
      ${prior?'BUSINESS_TIMEZONE':'BOOTSTRAP'},${prior},${P[who]},${d} FROM org.language_profile p ORDER BY p.profile_key LIMIT 1`;});return id;};
const ZA=await zone(A,BA,WEST,'owner');await zone(A,BA2,EAST,'owner');await zone(B,BB,WEST,'other');   // BX has none

await H.normalMode();

// ---------------------------------------------------------------- items, profiles, accounts, method, supplier
for(const a of ['RegisterItem','PublishConversion','RegisterParty'])await A.grant('setter',a);for(const a of ['RegisterItem','RegisterParty'])await B.grant('other',a);
const unit=(T,c,d,p)=>admin`SELECT api._publish_synthetic_unit(${T}::uuid, ${c}, ${d}, ${p}::integer) AS id`.then(r=>r[0].id);
const U={kg:await unit(A.T,'kg','MASS',3),g:await unit(A.T,'g','MASS',0)},UB=await unit(B.T,'kg','MASS',3);
const regItem=async(who,T,name,uom)=>(await as(who,tx=>tx`SELECT * FROM api.register_item(${S(who)}, ${T}::uuid, ${tx.json({item_name:name,item_kind:'GOODS',base_uom_id:uom})}, ${key('i')})`))[0].item_id;
const I={};for(const k of ['flour','rice','ghee','oil','tea','salt','sugar','milk'])I[k]=await regItem('setter',A.T,'Synthetic '+k,U.kg);const IB=await regItem('other',B.T,'Synthetic other tenant milk',UB);
const conv=(from,to,n,d,over={})=>as('setter',tx=>tx`SELECT * FROM api.publish_conversion(${S('setter')}, ${A.T}::uuid, ${tx.json({from_uom_id:from,to_uom_id:to,numerator:n,denominator:d,rounding:'HALF_EVEN',effective_from:iso(-1000),...over})}, ${key('c')})`);
await conv(U.g,U.kg,'1','1000');
const [{n:NUM115}]=await admin`SELECT handler_migration n FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile'`;
await admin`SELECT iam._promote_grantable_action('SetBusinessItemProfile','set_business_item_profile',${NUM115},'999') FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile' AND state='HELD'`;
for(const b of [BA,BA2,BX])await grantAt(A,'setter','SetBusinessItemProfile',b.scope);await grantAt(B,'other','SetBusinessItemProfile',BB.scope);
const setProfile=(who,T,q)=>as(who,tx=>tx`SELECT * FROM api.set_business_item_profile(${S(who)}, ${T}::uuid, ${tx.json(q)}, ${key('p')})`);
const profile=(b,item,over={},who='setter',T=A.T,uom=U.kg)=>setProfile(who,T,{business_id:b.id,item_id:item,expected_revision:0,effective_from:iso(300),roles:['RAW_MATERIAL'],can_buy:true,can_sell:false,can_stock:true,can_manufacture:false,can_rent:false,can_maintain:false,accounting_class:'INVENTORY',
  tracking_mode:'BULK',expiry_required:false,valuation_method:'MOVING_AVERAGE',negative_stock_allowed:false,stock_uom_id:uom,purchase_uom_id:uom,sales_uom_id:uom,...over});
const LOT={tracking_mode:'LOT'};
for(const k of Object.keys(I))await profile(BA,I[k],k==='milk'?LOT:{});
await profile(BB,IB,{},'other',B.T,UB);
const NOW0=new Date(),first=k=>new Date(Date.UTC(NOW0.getUTCFullYear(),NOW0.getUTCMonth()+k,1)).toISOString().slice(0,10),last=k=>new Date(Date.UTC(NOW0.getUTCFullYear(),NOW0.getUTCMonth()+k+1,0)).toISOString().slice(0,10);
for(const [X,E] of [[A,EA],[A,EA2],[B,EB]])await admin`SELECT api._publish_synthetic_fiscal_period(${X.T}::uuid,${E.E}::uuid,${first(0)}::date,${last(0)}::date)`;
const account=(T,E,code,kind='ASSET')=>admin`SELECT api._publish_synthetic_account(${T}::uuid,${E}::uuid,${code},${kind},NULL::text) AS id`.then(r=>r[0].id);
const acc=async(X,E)=>({INV:await account(X.T,E.E,'1300'),GRNI:await account(X.T,E.E,'2100','LIABILITY'),COGS:await account(X.T,E.E,'5100','EXPENSE'),WASTE:await account(X.T,E.E,'5200','EXPENSE'),DIFF:await account(X.T,E.E,'5300','EXPENSE')});
const ACC=await acc(A,EA),ACCX=await acc(A,EA2),ACCB=await acc(B,EB);
for(const e of [EA,EA2])await grantAt(A,'setter','SetAccountRole',e.L);await grantAt(B,'other','SetAccountRole',EB.L);
const role=(who,X,E,role_key,account_id,over={})=>as(who,tx=>tx`SELECT * FROM api.set_account_role(${S(who)},${X.T}::uuid,${tx.json({entity_id:E.E,role_key,account_id,expected_revision:0,effective_from:iso(-1000),...over})},${key('role')})`);
for(const [who,X,E,a] of [['setter',A,EA,ACC],['setter',A,EA2,ACCX],['other',B,EB,ACCB]])for(const [r,k] of [['INVENTORY','INV'],['GOODS_RECEIVED_NOT_INVOICED','GRNI'],['COST_OF_GOODS','COGS'],['STOCK_WASTE','WASTE'],['STOCK_COUNT_DIFFERENCE','DIFF']])await role(who,X,E,r,a[k]);
const method=async(X,version,from='2025-01-01T00:00:00Z')=>{const id=uuid();await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
  await tx`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
    VALUES (${id},${X.T},'method_version_ref',${version},${X.R},'c10.stock-valuation-method.r1',${uuid()},${'d'.repeat(64)},${uuid()},${from},NULL)`;});return id;};
const MREF=await method(A,'ApproveOpening/1');await method(B,'ApproveOpening/1');
const party=(who,X)=>as(who,tx=>tx`SELECT * FROM api.register_party(${S(who)},${X.T}::uuid,${tx.json({party_name:'Synthetic mill',party_kind:'ORGANIZATION',roles:[{scope_id:X.R,role_key:'supplier'}]})},${key('party')})`).then(r=>r[0].party_id);
const SUP=await party('setter',A),SUPB=await party('other',B);
await sleep(900);

const vote=(r,X,id,d='APPROVE')=>as(r,tx=>tx`SELECT * FROM api.cast_review(${S(r)},${X.T}::uuid,${id}::uuid,${d},'synthetic independent review')`);
const order=async(lines,{X=A,who='buyer',E=EA,sup=SUP,uom=U.kg}={})=>{let n=0;const ls=lines.map(([item,qty,price,u])=>({line_key:'L'+(++n),item_id:item,uom_id:u??uom,qty:String(qty),unit_price:String(price)}));
  const limit=[...lines].reduce((a,[,q,p])=>a+Math.ceil(Number(q)*Number(p)+1),0),q={entity_id:E.E,supplier_id:sup,currency:'XTS',approved_limit:String(limit),lines:ls};
  const [{p}]=await admin`SELECT api._purchase_order_plan(${X.T}::uuid,api._purchase_order_request(${admin.json(q)}::jsonb)) AS p`;const asker=X===A?'buyer':'owner';
  const id=one(await as(asker,tx=>tx`SELECT * FROM api.request_effect_approval(${S(asker)},${X.T}::uuid,${X.R}::uuid,'AuthorizePurchase',${p.approved_limit},${p.currency},${p.effect_digest},${new Date(Date.now()+DAY)},NULL)`)).request_id;
  for(const r of ['rev1','rev2'])await vote(r,X,id);const v=await as(who,tx=>tx`SELECT * FROM api.authorize_purchase(${S(who)},${X.T}::uuid,${tx.json(q)},${key('po')})`.then(one));
  const l=await admin`SELECT id FROM pur.purchase_line WHERE po_id=${v.result_id} ORDER BY line_no`;return {id:v.result_id,l:l.map(x=>x.id)};};
// ---------------------------------------------------------------- places, papers, requests
const PL={LA:{X:A,E:EA,s:SA,who:'head'},LAb:{X:A,E:EA,s:SA,who:'head'},LA2:{X:A,E:EA,s:SA2,who:'head'},LB2:{X:A,E:EA,s:SB2,who:'head'},LX:{X:A,E:EA2,s:SX,who:'head'},LB:{X:B,E:EB,s:SB,who:'other'}},LOC={LA,LAb,LA2,LB2,LX,LB};
let nn=0;
const paper=async(X,s,who,kind,intent,target,version,body)=>{const text=JSON.stringify(body),i=await as(who,tx=>tx`SELECT * FROM api.open_evidence_intent(${S(who)},${X.T}::uuid,${tx.json({scope_id:s.scope,intent_kind:intent,intent_key:'bc-'+uuid().slice(0,12),target_key:target,version_key:version,target_digest:sha(text),expires_at:iso(3_600_000)})}::jsonb,${key('int')})`.then(one));
  return (await as(who,tx=>tx`SELECT * FROM api.register_evidence_artifact(${S(who)},${X.T}::uuid,${tx.json({scope_id:s.scope,kind,subject_kind:intent+'_INTENT',subject_id:i.intent_id,quarantined_object_ref:`${X.T}/${uuid()}`,expected_content_hash:sha(text),captured_at:iso(-1000),
    source_description:'SYNTHETIC paper (NOT OPERATIONAL)',content_base64:Buffer.from(text).toString('base64')})}::jsonb,${key('art')})`.then(one))).artifact_id;};
const note=(po,p=PL.LA)=>paper(p.X,p.s,p.who,'GOODS_RECEIPT_NOTE','GOODS_RECEIPT','goods_receipt','c25-r1',{schema:'c25.goods-receipt-note.synthetic.r1',label:'SYNTHETIC delivery note (NOT OPERATIONAL)',note_no:'DN-'+(++nn),po_id:po});
const sheet=(kind,p=PL.LA)=>paper(p.X,p.s,p.who,'STOCK_SHEET','STOCK_SHEET','stock_sheet','e5-r1',{schema:'e5.stock-sheet.synthetic.r1',label:'SYNTHETIC stock sheet (NOT OPERATIONAL)',sheet_no:'SH-'+(++nn),sheet_kind:kind});
// one standing order of 100000 per entity, item and price; [item, qty, price, lot_code, expiry_date, over] makes one receipt line
const ORD={};const orderOf=async(item,price,p)=>ORD[p.E.E+item+price]??=await order([[item,100000,price,p.X===B?UB:U.kg]],p.X===B?{X:B,who:'other',E:EB,sup:SUPB,uom:UB}:{E:p.E});
const RQ=async(at,item,price,lines,over={})=>{const p=PL[at],o=await orderOf(item,price,p);return {po_id:o.id,actual_at:iso(-200),evidence_ids:[await note(o.id,p)],...over,
  receipt_lines:lines.map(([qty,lot_code,expiry_date,x={}])=>({po_line_id:o.l[0],qty_received:String(qty),uom_id:p.X===B?UB:U.kg,location_id:LOC[at],condition:'ACCEPTED',...(lot_code===undefined?{}:{lot_code}),...(expiry_date===undefined?{}:{expiry_date}),...x}))};};
const take=async(at,item,price,lines,over)=>receive(PL[at].who,PL[at].X,await RQ(at,item,price,lines,over));
const L=(item_id,qty,over={})=>({line_key:'L'+(++nn),item_id,qty:String(qty),uom_id:U.kg,...over});
const IQ=async(lines,{at='LA',...over}={})=>({location_id:LOC[at],purpose_ref:PL[at].s.id,lines,actual_at:iso(-20),evidence_id:await sheet('ISSUE',PL[at]),...over});
const use=async(lines,over={})=>issue(PL[over.at??'LA'].who,PL[over.at??'LA'].X,await IQ(lines,over));
const WQ=async(lot_id,qty,{at='LA',...over}={})=>({lot_id,location_id:LOC[at],qty:String(qty),disposition_kind:'DAMAGED',reason:'synthetic: fell on the floor',evidence_ids:[await sheet('WASTE',PL[at])],...over});

const accAt=async(item,loc=LA,lot=null)=>(await admin`SELECT id FROM inv.stock_account WHERE item_id=${item} AND location_id=${loc} AND lot_id IS NOT DISTINCT FROM ${lot}::uuid`)[0]?.id;
const onBooks=async(item,loc=LA,lot=null)=>{const a=await accAt(item,loc,lot);return (await admin`SELECT trim_scale(coalesce(sum(CASE WHEN m.to_account_id=${a}::uuid THEN m.qty ELSE -m.qty END),0))::text q FROM inv.movement m WHERE ${a}::uuid IN (m.to_account_id,m.from_account_id)`)[0].q;};
const discs=async v=>(await admin`SELECT d.id FROM inv.count_discrepancy d JOIN inv.count_observation o ON o.id=d.observation_id WHERE o.parent_id=${v.result_id} ORDER BY o.line_no`).map(r=>r.id);
// counts goods at a place: [account, quantity]; the moment is now unless it is given
const tally=async(obs,{at='LA',snap=iso(-3)}={})=>{const v=await count('head',A,{location_id:LOC[at],snapshot_at:snap,observations:obs.map(([account_id,q])=>({account_id,observed_qty:String(q),uom_id:U.kg})),evidence_ids:[await sheet('COUNT',PL[at])]});return {v,d:await discs(v),snap};};
const plan=q=>admin`SELECT api._count_adjustment_plan(${A.T}::uuid,api._count_adjustment_request(${admin.json(q)}::jsonb)) AS p`.then(r=>r[0].p);
const allowed=async c=>{const q={count_id:c.v.result_id,discrepancy_ids:c.d,review_id:uuid(),reason:'synthetic: counted twice'},g=(await plan(q)).effect_digest;
  const id=one(await as('clerk',tx=>tx`SELECT * FROM api.request_effect_approval(${S('clerk')},${A.T}::uuid,${A.R}::uuid,'ApproveCountAdjustment','99999','XTS',${g},${new Date(Date.now()+DAY)},NULL)`)).request_id;let d;for(const r of ['rev1','rev2'])d=one(await vote(r,A,id));return {...q,review_id:d.decision_id};};
const settle=async c=>adjust('clerk',A,await allowed(c));
const HOLD='55000:HELD: STOCK_BEFORE_COUNT_HELD: ',shelf=c=>!WRITES.some(t=>c[t]&&!/^(ops|aud)\./.test(t));
const late=async(lines,when,over={})=>{const q=await IQ(lines,{actual_at:when,...over}),k=key('late');return {q,k,...await nw(()=>issue('head',A,q,k))};};
await grantAt(A,'head','RecordCount',SA.scope);
for(const [i,q] of [[I.flour,40],[I.rice,30],[I.ghee,10],[I.oil,20],[I.tea,50],[I.salt,60],[I.sugar,25]])await take('LA',i,50,[[q]]);
await take('LAb',I.flour,50,[[15]]);await take('LA',I.milk,20,[[10,'M-1',day(30)],[10,'M-2']]);
const M1=(await admin`SELECT id FROM inv.stock_lot WHERE item_id=${I.milk} AND lot_code='M-1'`)[0].id,M2=(await admin`SELECT id FROM inv.stock_lot WHERE item_id=${I.milk} AND lot_code='M-2'`)[0].id;
await sleep(250);const BEFORE=iso();await sleep(250);   // the day of every forgotten sheet: the goods were there, nothing was counted yet

// ======================================================================== structure
await test('BC-01',async(o,ok)=>{
  const fn=async sig=>(await admin`SELECT p.prosecdef def, p.provolatile vol, pg_get_userbyid(p.proowner) owner, p.proconfig::text cfg, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') OR has_function_privilege('c10_app_reader',p.oid,'EXECUTE') app,
      EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) pub FROM pg_proc p WHERE p.oid=${sig}::regprocedure`)[0];
  for(const [sig,vol] of [['api._stock_counted_after(uuid,uuid,timestamptz)','s'],['api._post_stock_movement(uuid,uuid,text,uuid,timestamptz,jsonb,uuid)','v']]){const f=o[sig]=await fn(sig);
    ok(f.def&&f.owner==='c10_definer'&&f.cfg==='{"search_path=pg_catalog, pg_temp"}'&&!f.app&&!f.pub&&f.vol===vol,sig+': private, definer-owned, pinned search_path');}
});

// ======================================================================== the example of the ruling
let ONE;
await test('BC-02',async(o,ok)=>{
  const c=await tally([[await accAt(I.flour),38]]);await settle(c);o.counted=await onBooks(I.flour);ok(o.counted==='38','40 on the books, 38 counted, the difference posted');
  let x=await late([L(I.flour,2)],BEFORE);o.late=x.out;o.changed=x.changed;ONE=x;ok(x.out.startsWith(HOLD)&&shelf(x.changed),'the forgotten sheet of 2, dated before the count: HELD, no stock, no journal');
  o.after_late=await onBooks(I.flour);ok(o.after_late==='38','the books still say what is there');
  x=await late([L(I.flour,3)],iso(-1));o.today=x.out;ok(x.out==='OK'&&await onBooks(I.flour)==='35','goods that left after the count leave as always');
  await sleep(10);const n=await tally([[await accAt(I.flour),36]]);await settle(n);o.corrected=await onBooks(I.flour);ok(o.corrected==='36','a new count corrects the books');
});

await test('BC-03',async(o,ok)=>{
  const c=await tally([[await accAt(I.rice),30]]);o.differences=c.d.length;ok(c.d.length===0,'30 on the books and 30 counted: nothing to post');
  const x=await late([L(I.rice,1)],BEFORE);o.late=x.out;ok(x.out.startsWith(HOLD)&&shelf(x.changed)&&await onBooks(I.rice)==='30','a sheet dated before it is HELD all the same');
});

await test('BC-04',async(o,ok)=>{
  const c=await tally([[await accAt(I.ghee),8]]),q=await allowed(c);ok(c.d.length===1,'10 on the books, 8 counted, not posted yet');
  let x=await late([L(I.ghee,2)],BEFORE);o.late=x.out;o.books=await onBooks(I.ghee);ok(x.out==='OK'&&o.books==='8','the forgotten sheet explains the difference and comes in: the books say 8');
  x=await nw(()=>adjust('clerk',A,q));o.difference=x.out;ok(x.out.startsWith('55000:HELD: COUNT_STOCK_MOVED')&&shelf(x.changed),'the difference is not posted on top of it: the count is old');
});

await test('BC-05',async(o,ok)=>{
  let x=await late([L(I.flour,1)],BEFORE,{at:'LAb'});o.other_place=x.out;ok(x.out==='OK','the same goods at another place that was not counted');
  x=await late([L(I.oil,1)],BEFORE);o.other_goods=x.out;ok(x.out==='OK','other goods at the counted place');
  x=await late([L(I.oil,1),L(I.rice,1)],BEFORE);o.mixed=x.out;ok(x.out.startsWith(HOLD)&&shelf(x.changed)&&await onBooks(I.oil)==='19','one counted line among others: the whole sheet is HELD, nothing of it is written');
  const c=await tally([[await accAt(I.milk,LA,M1),9]]);await settle(c);
  x=await late([L(I.milk,1,{lot_id:M1})],BEFORE);o.lot=x.out;ok(x.out.startsWith(HOLD),'the counted lot');
  const eng=async(lot,when)=>value(async()=>{const id=uuid();await admin.begin(async tx=>{await tx`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state) VALUES (${id},${A.T},1,now(),now(),'inv.movement',${id},${'0'.repeat(64)},${P.setter},now(),now(),'RECORDED')`;
    await tx`SELECT api._post_stock_movement(${A.T}::uuid,${id}::uuid,'m1',${POL}::uuid,${when}::timestamptz,${tx.json({direction:'ISSUE',entity_id:EA.E,business_id:BA.id,location_id:LA,item_id:I.milk,lot_id:lot,qty:'1',uom_id:U.kg,inventory_account_id:ACC.INV,offset_account_id:ACC.COGS,method_version_ref:MREF})}::jsonb,NULL::uuid)`;});return 'OK';});
  o.engine=[await eng(M1,BEFORE),await eng(M2,BEFORE)];ok(o.engine[0].startsWith(HOLD)&&o.engine[1]==='OK','in the engine: the counted lot is HELD, the other lot of the same goods is not');
  const acR=await accAt(I.rice),ask=async(T,a)=>{let r;await admin.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${T},true)`;r=(await tx`SELECT api._stock_counted_after(${T}::uuid,${a}::uuid,${BEFORE}::timestamptz) x`)[0].x;});return r;};
  o.stranger=[await ask(A.T,acR),await ask(B.T,acR),await ask(A.T,null)];ok(o.stranger.join()==='true,false,false','a count of tenant A says nothing to tenant B; a stock without an account was never counted');
});

await test('BC-06',async(o,ok)=>{
  const c=await tally([[await accAt(I.tea),49]]);await settle(c);await sleep(20);const t=Date.parse(c.snap),z=k=>new Date(t+k).toISOString();
  let x=await late([L(I.tea,1)],z(0));o.at=x.out;ok(x.out.startsWith(HOLD),'dated exactly at the moment of the count: before it');
  x=await late([L(I.tea,1)],z(-1));o.just_before=x.out;ok(x.out.startsWith(HOLD),'a millisecond before it');
  x=await late([L(I.tea,1)],z(1));o.just_after=x.out;ok(x.out==='OK','a millisecond after it: these goods were still there when counted');
});

await test('BC-07',async(o,ok)=>{
  const a=await accAt(I.salt);await settle(await tally([[a,58]]));await sleep(30);const between=iso();await sleep(30);
  const c2=await tally([[a,55]]);ok(c2.d.length===1,'a second count, its difference not posted');
  let x=await late([L(I.salt,3)],between);o.between=x.out;ok(x.out==='OK'&&await onBooks(I.salt)==='55','a sheet dated between the two comes in');
  x=await late([L(I.salt,1)],BEFORE);o.before_both=x.out;ok(x.out.startsWith(HOLD),'one dated before the settled count is HELD');
  await sleep(10);const c3=await tally([[a,55]]);ok(c3.d.length===0,'a third count agrees');x=await late([L(I.salt,1)],between);o.between_again=x.out;ok(x.out.startsWith(HOLD),'now what lies between is older than a settled count');
  // the older count found less, or more, and nobody posted it; a newer one agrees with the books: the newer one decides
  for(const [k,n] of [['older_less',50],['older_more',60]]){await sleep(10);const old=await tally([[a,n]]),q=await allowed(old);await sleep(10);const now=await tally([[a,55]]);ok(old.d.length===1&&now.d.length===0,k+': an older difference, a newer count that agrees');
    x=await nw(()=>adjust('clerk',A,q));o[k]=x.out;ok(x.out.startsWith(HOLD)&&shelf(x.changed)&&await onBooks(I.salt)==='55',k+': the older difference is HELD, the books stay on the newer count');}
});

await A.grant('clerk','ReverseStockMovement');
{const r=await refusal(()=>as('owner',tx=>tx`SELECT api.register_action(${S('owner')},${A.T}::uuid,${A.R}::uuid,'ReverseStockMovement'::text,'NONMONETARY'::text)`));if(r!=='OK')throw new Error('register_action: '+r);}
await test('BC-08',async(o,ok)=>{
  const a=await accAt(I.sugar),q=await IQ([L(I.sugar,5)]),k=key('early'),v=await issue('head',A,q,k);await sleep(10);await settle(await tally([[a,19]]));ok(await onBooks(I.sugar)==='19','25 received, 5 used, 19 counted');
  let r,x=await nw(async()=>{r=await issue('head',A,q,k);});o.repeat=x.out;ok(x.out==='OK'&&r.replayed===true&&r.result_id===v.result_id&&shelf(x.changed),'the sheet entered before the count, sent again: the stored answer, not a refusal');
  const eng=(slot,direction,when)=>nw(async()=>{const id=uuid();await admin.begin(async tx=>{await tx`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state) VALUES (${id},${A.T},1,now(),now(),'inv.movement',${id},${'0'.repeat(64)},${P.setter},now(),now(),'RECORDED')`;
    await tx`SELECT api._post_stock_movement(${A.T}::uuid,${id}::uuid,${slot},${POL}::uuid,${when}::timestamptz,${tx.json({direction,entity_id:EA.E,business_id:BA.id,location_id:LA,item_id:I.sugar,qty:'1',uom_id:U.kg,inventory_account_id:ACC.INV,offset_account_id:ACC.COGS,method_version_ref:MREF,...(direction==='RECEIPT'?{value:'50'}:{})})}::jsonb,NULL::uuid)`;});});
  x=await eng('mfg.input_return:1','RECEIPT',BEFORE);o.back=x.out;ok(x.out.startsWith(HOLD)&&shelf(x.changed),'materials that came back before the count: they were counted, HELD');
  x=await eng('mfg.input_return:1','RECEIPT',iso());o.back_today=x.out;ok(x.out==='OK','that come back after it: taken in');
  x=await eng('mfg.wip_input_line:1.1','ISSUE',BEFORE);o.used=x.out;ok(x.out.startsWith(HOLD),'materials taken into production before it: HELD');
  // waste is dated the moment it is written, so a settled count never stands after it
  const wq={item_id:I.sugar,location_id:LA,qty:'1',uom_id:U.kg,disposition_kind:'DAMAGED',reason:'synthetic: fell on the floor',evidence_ids:[await sheet('WASTE')]},[{g}]=await admin`SELECT api._disposition_plan(${A.T}::uuid,api._disposition_request(${admin.json(wq)}::jsonb),clock_timestamp())->>'effect_digest' g`;
  const wid=one(await as('clerk',tx=>tx`SELECT * FROM api.request_effect_approval(${S('clerk')},${A.T}::uuid,${A.R}::uuid,'RecordDisposition','99999','XTS',${g},${new Date(Date.now()+DAY)},NULL)`)).request_id;for(const who of ['rev1','rev2'])await vote(who,A,wid);
  x=await nw(()=>waste('head',A,wq));o.waste=x.out;ok(x.out==='OK','waste after the count is written as always');
  // a sheet of before the count that was wrong is taken back today
  const [{m}]=await admin`SELECT m.id m FROM ops.command_receipt r JOIN inv.movement m ON m.occurrence_id=r.occurrence_id WHERE r.id=${v.command_receipt_id}`;
  const pl={movement_id:m,reason:'synthetic: written twice',evidence_id:q.evidence_id},ask=await as('clerk',tx=>tx`SELECT * FROM api.request_action(${S('clerk')},${A.T}::uuid,${A.R}::uuid,'ReverseStockMovement'::text,${tx.json(pl)}::jsonb,'synthetic correction'::text,'{}'::uuid[],NULL::bigint,${new Date(Date.now()+DAY)}::timestamptz,${key('ask')}::text)`.then(one));let d;
  for(const who of ['rev1','rev2']){const [i]=await admin`SELECT r.version::int v, r.payload_hash::text h, s.id stage, s.stage_key sk, s.policy_version_id route FROM pol.action_request r JOIN pol.approval_stage_assignment s ON (s.tenant_id,s.request_id)=(r.tenant_id,r.id) WHERE r.id=${ask.request_id} ORDER BY s.stage_order LIMIT 1`;
    d=await as(who,tx=>tx`SELECT * FROM api.review_action(${S(who)},${A.T}::uuid,${ask.request_id}::uuid,'APPROVE','synthetic independent review','{}'::uuid[],${i.v}::bigint,${i.sk},${i.h},${i.route}::uuid,${i.stage}::uuid,${key('rv')})`.then(one));}
  x=await nw(()=>as('clerk',tx=>tx`SELECT * FROM api.reverse_stock_movement(${S('clerk')},${A.T}::uuid,${tx.json({...pl,review_id:d.review_id})},${key('rev')})`));o.reversal=x.out;ok(x.out.startsWith(HOLD)&&shelf(x.changed),'what was written before the count is not taken back after it: HELD (231, Center K-194 (6))');
  x=await nw(()=>take('LA',I.sugar,50,[[2]],{actual_at:BEFORE}));o.late_receipt=x.out;ok(x.out.startsWith('55000:HELD: RECEIPT_BEFORE_COUNT_HELD')&&shelf(x.changed),'goods received before the count and entered late need an approval of their own: HELD (231, K-194 (5); tests/b04-eng-counted-delivery-postgres.mjs)');
});

await test('BC-09',async(o,ok)=>{
  const c=await tally([[await accAt(I.oil),18]]),q=await allowed(c),lq=await IQ([L(I.oil,1)],{actual_at:BEFORE});const s1=session(),s2=session();let go,first,waiting=true;const hold=new Promise(r=>{go=r;});
  try{
    let booked;const ready=new Promise(r=>{booked=r;});
    first=as('clerk',async tx=>{await tx`SELECT * FROM api.approve_count_adjustment(${S('clerk')},${A.T}::uuid,${tx.json(q)},${key('ad')})`;booked();await hold;},s1).then(()=>'OK',e=>{booked();return fmt(e);});await ready;
    const second=refusal(()=>as('head',tx=>tx`SELECT * FROM api.issue_stock(${S('head')},${A.T}::uuid,${tx.json(lq)},${key('is')})`,s2)).then(r=>{waiting=false;return r;});
    await sleep(700);o.waited=waiting;ok(waiting,'the sheet waits while the difference is being posted');go();o.first=await first;o.second=await second;
    ok(o.first==='OK'&&o.second.startsWith(HOLD)&&await onBooks(I.oil)==='18','then the count is settled and the sheet is HELD');
  }finally{go();await s1.end();await s2.end();}
});

notRun('BC-10','Not here: goods made before a settled count and written down after it have their own way since 255 (Center K-204 (6), K-215).',['the suite of 255, tests/b04-eng-counted-rest-postgres.mjs']);

await finish('b04_bc_postgres');
