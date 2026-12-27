// B04 engine, card K-194 (5)(6): nothing comes into the stock with a date before a settled count, a supplier's delivery is recorded all the same, and
// what is older than such a count is not taken back after it (migration 231 PROVISIONAL), receipt key b04_cd_postgres. Center K-194, K-183 (9), H-20.3,
// H-21.34. Real PostgreSQL, SYNTHETIC data only, a throwaway database migrated through the whole chain (tests/postgres.py B04 loop, key cd).
//   CD-01  structure: two private functions; the engine and the commands keep signature, owner and ACL.
//   CD-02  the example: 10 arrive, are counted, and are written down after it: HELD without an approval; with one the books stay on the count.
//   CD-03  the bill of the supplier is matched with that delivery.
//   CD-04  the approval: of exactly this delivery, by another person, given after the count; the page that asks for it.
//   CD-05  a delivery that was counted in part, lots, a count that agreed, stock that is used up since.
//   CD-06  the moment, two counts, a count whose difference is not posted, a delivery after the count.
//   CD-07  a repeated request, the same note twice.
//   CD-08  goods bought without an order: the approval of the purchase names what was counted.
//   CD-09  the engine: everything else that comes in is HELD; the way of the delivery cannot be used for anything else.
//   CD-10  taken back: what is older than a settled count is HELD, both halves of such a delivery too; a whole sale taken back comes in.
//   CD-11  a delivery beside an adjustment that is not finished waits for it and is then HELD.
//   CD-12  another tenant; the books of everything above.
//   CD-13  NOT_RUN: what this card leaves, with its re-entry.
// Fixture rows that no admitted writer can produce yet (legal entity, business, site, location, time zone, valuation method) are direct synthetic
// rows, disclosed here. Goods made and goods of a sale are entered through the engine itself with the slot of their command. C-311 is promoted in this
// throwaway database only.
// Usage: node tests/b04-eng-counted-delivery-postgres.mjs local <unix-socket-dir> <database>
import {createHash} from 'node:crypto';
import postgres from 'postgres';
import {harness,uuid,refusal,fmt,one,DAY,ROUTE_MEMBERS} from './lib-b04.mjs';
import {decideFor} from './lib-settings-flow.mjs';

const [, , , socketDir, database]=process.argv;
const H=await harness('b04cd',['buyer','shop','head','clerk','setter','other']);
const {admin,w,P,S,key,as,nw,test,notRun,setup,finish}=H;
const sleep=ms=>new Promise(r=>setTimeout(r,ms)),sha=s=>createHash('sha256').update(s).digest('hex');
const value=async f=>{try{return await f();}catch(e){return fmt(e);}};
const session=()=>postgres({host:socketDir,user:'postgres',database,max:1,onnotice:()=>{}});
const WRITES=['pur.receipt_evidence','inv.stock_issue','inv.disposition','inv.stock_lot','inv.movement','inv.stock_account','fin.cost_layer','fin.journal','fin.journal_line','ops.command_receipt','ops.occurrence','aud.audit_record','pol.effect_enforcement'];
const worlds=await setup({a:[...ROUTE_MEMBERS,'buyer','shop','head','clerk','setter'],b:[...ROUTE_MEMBERS,'other']},
  {beforePin:async o=>{const r={};for(const a of ['AuthorizePurchase','RecordReceiptEvidence','RecordDirectPurchase','IssueStock','ApproveCountAdjustment'])r[a]=await H.routePolicy(o.a,a);for(const a of ['AuthorizePurchase','IssueStock'])r['b'+a]=await H.routePolicy(o.b,a);return r;}});
const A=worlds.a,B=worlds.b,POL=worlds.extra.IssueStock.policyVersionId;
const call=(fn,pre)=>(who,X,q,ik=key(pre),conn=w)=>as(who,tx=>tx`SELECT * FROM ${tx('api')}.${tx(fn)}(${S(who)},${X.T}::uuid,${tx.json(q)},${ik})`.then(one),conn);
const receive=call('record_receipt_evidence','gr'),issue=call('issue_stock','is'),count=call('record_count','co'),adjust=call('approve_count_adjustment','ad');
const iso=(ms=0)=>new Date(Date.now()+ms).toISOString();

// ---------------------------------------------------------------- entities, businesses, sites, places
const entity=async X=>{const E=uuid(),L=uuid();
  await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
    VALUES (${E},${X.T},1,now(),now(),'Synthetic legal entity',NULL,'XTS','ACTIVE',${'le-'+E.slice(0,8)},'XX',now()-interval '600 days')`;
  await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${L},${X.T},'ENTITY',${E},now()-interval '600 days')`;return {E,L};};
const PROFILE=uuid();
await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${PROFILE},1,now(),now(),${'b04cd-'+PROFILE.slice(0,8)},
  ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
    parameters:{profile_key:'b04cd-'+PROFILE.slice(0,8),required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:uuid()}})},'READY')`;
await A.grant('owner','CreateSite');await B.grant('other','CreateSite');await A.grant('owner','CreateLocation');await B.grant('other','CreateLocation');
const FROM=new Date('2025-01-01T00:00:00Z');
const business=async(X,E)=>{const Bz=uuid(),SC=uuid();
  await admin.begin(async tx=>{
    await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key) VALUES (${Bz},${X.T},1,now(),now(),'Synthetic business',${PROFILE},'ACTIVE',${'setup-b04cd-'+Bz.slice(0,8)})`;
    await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to) VALUES (${uuid()},${X.T},1,now(),now(),${Bz},${E},${FROM},NULL)`;
    await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from,valid_to) VALUES (${SC},${X.T},'BUSINESS',${E},${Bz},${FROM},NULL)`;});
  return {id:Bz,scope:SC,E};};
const site=async(X,who,Bz)=>{const SI=uuid(),SC=uuid(),d=await decideFor(admin,X,P)(who,'CreateSite');
  await admin`INSERT INTO org.site (id,tenant_id,version,created_at,updated_at,business_id,site_code,name,site_kind,state,effective_from,actor_id,authority_decision_id,idempotency_key,payload_hash)
    VALUES (${SI},${X.T},1,now()-interval '10 minutes',now()-interval '10 minutes',${Bz.id},${'cd-'+SI.slice(0,8)},'Synthetic shop','SHOP','ACTIVE',now()-interval '10 minutes',${P[who]},${d},${'k-cd-'+SI.slice(0,8)},${'0'.repeat(64)})`;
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
const I={};for(const k of ['flour','rice','ghee','oil','tea','salt','sugar','milk','curd','paint','nuts'])I[k]=await regItem('setter',A.T,'Synthetic '+k,U.kg);const IB=await regItem('other',B.T,'Synthetic other tenant milk',UB);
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
const paper=async(X,s,who,kind,intent,target,version,body)=>{const text=JSON.stringify(body),i=await as(who,tx=>tx`SELECT * FROM api.open_evidence_intent(${S(who)},${X.T}::uuid,${tx.json({scope_id:s.scope,intent_kind:intent,intent_key:'cd-'+uuid().slice(0,12),target_key:target,version_key:version,target_digest:sha(text),expires_at:iso(3_600_000)})}::jsonb,${key('int')})`.then(one));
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
await grantAt(A,'head','RecordCount',SA.scope);
for(const [i,q] of [[I.flour,40],[I.rice,30],[I.ghee,10],[I.oil,20],[I.tea,50],[I.salt,60],[I.sugar,25],[I.curd,20],[I.paint,20],[I.nuts,20]])await take('LA',i,50,[[q]]);
await take('LAb',I.flour,50,[[15]]);await take('LA',I.milk,20,[[10,'M-1',day(30)],[10,'M-2']]);
const M1=(await admin`SELECT id FROM inv.stock_lot WHERE item_id=${I.milk} AND lot_code='M-1'`)[0].id,M2=(await admin`SELECT id FROM inv.stock_lot WHERE item_id=${I.milk} AND lot_code='M-2'`)[0].id;
await sleep(250);const BEFORE=iso();await sleep(250);   // the day of every forgotten sheet: the goods were there, nothing was counted yet

await A.grant('clerk','ReverseStockMovement');await A.grant('head','RecordDirectPurchase');await grantAt(A,'clerk','MatchSupplierInvoice',EA.L);
{const r=await refusal(()=>as('owner',tx=>tx`SELECT api.register_action(${S('owner')},${A.T}::uuid,${A.R}::uuid,'ReverseStockMovement'::text,'NONMONETARY'::text)`));if(r!=='OK')throw new Error('register_action: '+r);}
ACC.AP=await account(A.T,EA.E,'2000','LIABILITY');await role('setter',A,EA,'SUPPLIER_PAYABLE',ACC.AP);await sleep(300);
const WAY='55000:HELD: RECEIPT_BEFORE_COUNT_HELD: ',still=c=>!Object.keys(c).some(t=>WRITES.includes(t));
const gplan=(q,X=A)=>admin`SELECT api._goods_receipt_plan(${X.T}::uuid,api._goods_receipt_request(${admin.json(q)}::jsonb),clock_timestamp()) AS p`.then(r=>r[0].p);
const dplan=q=>admin`SELECT api._direct_purchase_plan(${A.T}::uuid,api._direct_purchase_request(${admin.json(q)}::jsonb),clock_timestamp()) AS p`.then(r=>r[0].p);
const approve=async(action,p,{who='head',by=['rev1','rev2']}={})=>{const id=one(await as(who,tx=>tx`SELECT * FROM api.request_effect_approval(${S(who)},${A.T}::uuid,${A.R}::uuid,${action},${p.total},${p.currency},${p.effect_digest},${new Date(Date.now()+DAY)},NULL)`)).request_id;
  for(const r of by)await vote(r,A,id);return id;};
const projection=async v=>(await admin`SELECT result_projection p FROM ops.command_receipt WHERE id=${v.command_receipt_id}`)[0].p;
const balance=async a=>(await admin`SELECT trim_scale(coalesce(sum(debit_base-credit_base),0))::text b FROM fin.journal_line WHERE account_id=${a}`)[0].b;
const pool=async item=>(await admin`SELECT trim_scale(coalesce(sum(CASE WHEN m.to_account_id IS NOT NULL THEN m.qty ELSE -m.qty END),0))::text q, trim_scale(coalesce(sum(CASE WHEN m.to_account_id IS NOT NULL THEN c.base_value ELSE -c.base_value END),0))::text v
  FROM inv.movement m JOIN inv.stock_account a ON a.id=coalesce(m.to_account_id,m.from_account_id) JOIN org.location l ON l.id=a.location_id JOIN fin.cost_layer c ON c.movement_id=m.id WHERE a.item_id=${item} AND l.site_id=${SA.id}`)[0];
const moves=async v=>admin`SELECT m.id, m.movement_slot slot, trim_scale(m.qty)::text q, m.to_account_id IS NOT NULL inb, m.occurred_at at, trim_scale(c.base_value)::text val FROM ops.command_receipt r JOIN inv.movement m ON m.occurrence_id=r.occurrence_id JOIN fin.cost_layer c ON c.movement_id=m.id WHERE r.id=${v.command_receipt_id} ORDER BY m.created_at`;
const engine=(slot,item,direction,when,over={},more=[])=>nw(async()=>{const id=uuid();await admin.begin(async tx=>{await tx`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state) VALUES (${id},${A.T},1,now(),now(),'inv.movement',${id},${'0'.repeat(64)},${P.setter},now(),now(),'RECORDED')`;
  for(const [s,i,d,t,o] of [...more,[slot,item,direction,when,over]])await tx`SELECT api._post_stock_movement(${A.T}::uuid,${id}::uuid,${s},${POL}::uuid,${t}::timestamptz,${tx.json({direction:d,entity_id:EA.E,business_id:BA.id,location_id:LA,item_id:i,qty:'1',uom_id:U.kg,inventory_account_id:ACC.INV,offset_account_id:ACC.COGS,method_version_ref:MREF,...(d==='RECEIPT'?{value:'50'}:{}),...o})}::jsonb,NULL::uuid)`;});});
const counted=async(item,n,lot=null)=>{const c=await tally([[await accAt(item,LA,lot),n]]);if(c.d.length)await settle(c);await sleep(15);return c;};

// ======================================================================== structure
await test('CD-01',async(o,ok)=>{
  const fn=async sig=>(await admin`SELECT p.prosecdef def, p.provolatile vol, pg_get_userbyid(p.proowner) owner, p.proconfig::text cfg, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') wr, has_function_privilege('c10_app_reader',p.oid,'EXECUTE') rd,
      EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) pub FROM pg_proc p WHERE p.oid=${sig}::regprocedure`)[0];
  for(const [sig,vol,wr] of [['api._stock_first_count(uuid,uuid,timestamptz)','s',false],['api._lines_counted_before(uuid,uuid,jsonb,timestamptz)','s',false],['api._post_stock_movement(uuid,uuid,text,uuid,timestamptz,jsonb,uuid)','v',false],
    ['api._goods_receipt_plan(uuid,jsonb,timestamptz)','v',false],['api._direct_purchase_plan(uuid,jsonb,timestamptz)','v',false],['api.record_receipt_evidence(text,uuid,jsonb,text)','v',true],['api.record_direct_purchase(text,uuid,jsonb,text)','v',true]]){const f=o[sig]=await fn(sig);
    ok(f.def&&f.owner==='c10_definer'&&f.cfg==='{"search_path=pg_catalog, pg_temp"}'&&f.wr===wr&&!f.rd&&!f.pub&&f.vol===vol,sig+': '+(wr?'the writer only':'private'));}
});

// ======================================================================== the example of the ruling
let ONE;
await test('CD-02',async(o,ok)=>{
  // 50 on the books; 10 more arrived and nobody wrote them down; 60 are counted and the difference of 10 is posted; then the note is entered
  const c=await counted(I.tea,60),q=await RQ('LA',I.tea,56,[[10]],{actual_at:BEFORE});o.counted=await onBooks(I.tea);ok(o.counted==='60','50 on the books, 60 counted, the difference posted');
  const p=await gplan(q);o.paper=p.counted_before;ok(p.counted_before.length===1&&p.counted_before[0].line_no===1&&p.counted_before[0].item_id===I.tea&&Math.abs(Number(p.counted_before[0].counted_at)/1000-Date.parse(c.snap))<1,'the paper names the line, the goods and the moment they were counted');
  let x=await nw(()=>receive('head',A,q));o.alone=x.out;ok(x.out.startsWith(WAY)&&still(x.changed),'without an approval: HELD, nothing written');
  const b4={g:await balance(ACC.GRNI),d:await balance(ACC.DIFF),i:await balance(ACC.INV)},req=await approve('RecordReceiptEvidence',p),k=key('gr');let v;x=await nw(async()=>{v=await receive('head',A,q,k);});o.changed=x.changed;ONE={q,k,v,req,c};
  ok(x.out==='OK'&&x.changed['pur.receipt_evidence']===1&&x.changed['inv.movement']===2&&x.changed['fin.journal']===2&&x.changed['pol.effect_enforcement']===1,'with it: one delivery, two movements, two journals, one approval spent | '+x.out);
  const m=o.moves=await moves(v);ok(m[0].slot==='pur.receipt_line:1'&&m[0].inb&&m[0].q==='10'&&m[0].val==='560'&&m[0].at.toISOString()===BEFORE&&m[1].slot==='pur.receipt_counted:1'&&!m[1].inb&&m[1].q==='10'&&m[1].at.toISOString()===c.snap,'10 in on the day they came at 560, 10 out at the moment of the count');
  // 60 worth 3000 (the surplus came in at the average of 50), 10 at 56 come in: 70 worth 3560; 10 of them go out: 508.57142857
  ok(m[1].val==='508.57142857','at the average of the stock: '+m[1].val);
  const af={g:await balance(ACC.GRNI),d:await balance(ACC.DIFF),i:await balance(ACC.INV)},df=k=>Math.round((Number(af[k])-Number(b4[k]))*1e8)/1e8;o.moved=[df('g'),df('d'),df('i')];
  ok(await onBooks(I.tea)==='60'&&o.moved.join()==='-560,508.57142857,51.42857143','the books still say 60; owed for the goods 560, the count difference is taken back');
  const r=o.stored=await projection(v);ok(r.counted_before.length===1&&r.count_movement_ids.join()===m[1].id&&r.movement_ids.join()===m[0].id&&r.count_journal_ids.length===1&&r.approval_request_id===req,'the stored answer names both');
  x=await nw(()=>take('LA',I.tea,56,[[5]]));ok(x.out==='OK'&&await onBooks(I.tea)==='65','what arrives after the count comes in as always, without an approval');
});

await test('CD-03',async(o,ok)=>{
  const [l]=await admin`SELECT rl.id, rl.po_line_id FROM pur.receipt_line rl WHERE rl.parent_id=${ONE.v.result_id}`,g=await balance(ACC.GRNI);
  const v=await as('clerk',tx=>tx`SELECT * FROM api.match_supplier_invoice(${S('clerk')},${A.T}::uuid,${tx.json({po_id:ONE.q.po_id,supplier_id:SUP,invoice_number:'INV-CD-1',invoice_date:iso().slice(0,10),currency:'XTS',receipt_ids:[ONE.v.result_id],
    invoice_lines:[{po_line_id:l.po_line_id,qty:'10',unit_price:'56',tax_amount:'0',receipt_allocations:[{receipt_line_id:l.id,quantity:'10',uom_id:U.kg}]}]})},${key('inv')})`.then(one));
  const p=o.bill=await projection(v);ok(p.state==='MATCHED'&&p.totals.gross==='560'&&Number(await balance(ACC.GRNI))-Number(g)===560&&await balance(ACC.AP)==='-560','the bill of 560 stands against the whole delivery');
});

await test('CD-04',async(o,ok)=>{
  const early=await RQ('LA',I.salt,50,[[4]],{actual_at:BEFORE}),pe=await gplan(early);ok(!('counted_before' in pe),'before any count the paper is as it was');
  const basis=q=>value(()=>as('head',tx=>tx`SELECT * FROM api.ui_b04_effect_basis(${S('head')},${A.T}::uuid,${A.R}::uuid,'RecordReceiptEvidence',${tx.json(q)})`).then(one));
  o.none=await basis(early);ok(o.none==='23514:receipt_needs_no_approval','the page asks for no approval where none is needed');
  await counted(I.salt,64);const p=await gplan(early),b=o.basis=await basis(early);ok(b.effect_digest===p.effect_digest&&b.amount==='200'&&p.effect_digest!==pe.effect_digest,'after the count it does, for the paper that names it');
  await approve('RecordReceiptEvidence',pe);let x=await nw(()=>receive('head',A,early));o.old_paper=x.out;ok(x.out.startsWith(WAY)&&still(x.changed),'an approval of the paper of before the count is not enough');
  await approve('RecordReceiptEvidence',p,{by:['rev1']});x=await nw(()=>receive('head',A,early));o.one_vote=x.out;ok(x.out.startsWith(WAY),'nor one that is not finished');
  const own=await refusal(async()=>vote('head',A,await approve('RecordReceiptEvidence',p,{by:[]})));o.own=own;ok(own!=='OK','nor the vote of the person who asks');
  const more={...early,receipt_lines:[{...early.receipt_lines[0],qty_received:'5'}]};await approve('RecordReceiptEvidence',p);x=await nw(()=>receive('head',A,more));o.more=x.out;ok(x.out.startsWith(WAY),'another quantity is another delivery');
  x=await nw(()=>receive('clerk',A,early));o.other_person=x.out;ok(x.out!=='OK'&&still(x.changed),'nor can somebody else use it');
  x=await nw(()=>receive('head',A,early));o.right=x.out;ok(x.out==='OK'&&await onBooks(I.salt)==='64','with the right one it is written, the books stay at 64');
});

await test('CD-05',async(o,ok)=>{
  const put=async(q,want)=>{const p=await gplan(q);ok(JSON.stringify((p.counted_before??[]).map(z=>z.line_no))===JSON.stringify(want),'lines that were counted: '+JSON.stringify(p.counted_before??[]));await approve('RecordReceiptEvidence',p);return receive('head',A,q);};
  // the same goods: 3 at the counted place, 2 at another one
  await counted(I.flour,43);const q=await RQ('LA',I.flour,50,[[3],[2,undefined,undefined,{location_id:LAb}],[1,undefined,undefined,{condition:'REJECTED'}]],{actual_at:BEFORE});let v=await put(q,[1]);
  o.part=(await moves(v)).map(m=>m.slot);ok(o.part.join()==='pur.receipt_line:1,pur.receipt_counted:1,pur.receipt_line:2'&&await onBooks(I.flour)==='43'&&await onBooks(I.flour,LAb)==='17','the counted place stays at 43, the other one gets its 2');
  // lots: M-1 was counted, M-2 not, M-9 is new
  await counted(I.milk,12,M1);v=await put(await RQ('LA',I.milk,20,[[2,'M-1',day(30)],[1,'M-2'],[4,'M-9']],{actual_at:BEFORE}),[1]);const M9=(await admin`SELECT id FROM inv.stock_lot WHERE item_id=${I.milk} AND lot_code='M-9'`)[0].id;
  o.lots=[await onBooks(I.milk,LA,M1),await onBooks(I.milk,LA,M2),await onBooks(I.milk,LA,M9)];ok(o.lots.join()==='12,11,4','the counted lot stays, the two others come in');
  // a count that agreed: nothing was posted, and still it saw the goods
  const c=await counted(I.rice,30);ok(c.d.length===0,'30 on the books and 30 counted');let x=await nw(async()=>receive('head',A,await RQ('LA',I.rice,50,[[6]],{actual_at:BEFORE})));ok(x.out.startsWith(WAY),'a count that agreed holds it too');
  await put(await RQ('LA',I.rice,50,[[6]],{actual_at:BEFORE}),[1]);ok(await onBooks(I.rice)==='30','and with the approval the books stay at 30');
  // everything was used after the count
  await counted(I.ghee,12);await use([L(I.ghee,12)]);ok((await pool(I.ghee)).q==='0','12 counted and used up');v=await put(await RQ('LA',I.ghee,50,[[2]],{actual_at:BEFORE}),[1]);o.empty=await pool(I.ghee);ok(o.empty.q==='0'&&o.empty.v==='0','the delivery comes in and goes out: nothing is left, and no value either');
});

await test('CD-06',async(o,ok)=>{
  const at=async ms=>(await gplan(await RQ('LA',I.sugar,50,[[1]],{actual_at:new Date(ms).toISOString()}))).counted_before?.map(z=>Math.round(Number(z.counted_at)/1000))??null;
  const c1=await counted(I.sugar,26),t1=Date.parse(c1.snap);await sleep(30);const c2=await tally([[await accAt(I.sugar),30]]),t2=Date.parse(c2.snap);
  o.first=[await at(t1-1),await at(t1),await at(t1+1)];ok(o.first[0]?.join()===String(t1)&&o.first[1]?.join()===String(t1)&&o.first[2]===null,'before it and exactly at its moment: counted; a millisecond later: not, and a count with an open difference does not count');
  await settle(c2);o.both=[await at(t1-1),await at(t1+1)];ok(o.both[0]?.join()===String(t1)&&o.both[1]?.join()===String(t2),'two settled counts: the first one that saw the goods is named');
  await sleep(20);const x=await nw(async()=>receive('head',A,await RQ('LA',I.sugar,50,[[1]],{actual_at:new Date(t2+1).toISOString()})));ok(x.out==='OK'&&await onBooks(I.sugar)==='31','a delivery of after both is ordinary');
});

await test('CD-07',async(o,ok)=>{
  let v,x=await nw(async()=>{v=await receive('head',A,ONE.q,ONE.k);});o.again=x.out;ok(x.out==='OK'&&v.replayed===true&&v.result_id===ONE.v.result_id&&still(x.changed),'the same request again: the stored answer, nothing written');
  x=await nw(()=>receive('head',A,ONE.q));o.twice=x.out;ok(x.out==='23505:receipt_note_already_used'&&still(x.changed),'the same note under a new key: refused');
  x=await nw(()=>receive('head',A,{...ONE.q,actual_at:iso(-5)},ONE.k));o.payload=x.out;ok(x.out==='23505:idempotency_key_reused_with_different_payload','the same key for another delivery: refused');
});

await test('CD-08',async(o,ok)=>{
  const slip=total=>paper(A,SA,'head','GOODS_RECEIPT_NOTE','GOODS_RECEIPT','goods_receipt','c25-r1',{schema:'k138.direct-purchase-note.synthetic.r1',label:'SYNTHETIC market slip (NOT OPERATIONAL)',note_no:'M-'+(++nn),supplier_id:SUP,total:String(total)});
  const buy=(q,k=key('dp'))=>as('head',tx=>tx`SELECT * FROM api.record_direct_purchase(${S('head')},${A.T}::uuid,${tx.json(q)},${k})`.then(one));
  const bill=async(item,qty)=>({supplier_id:SUP,evidence_id:await slip(qty*60),bought_at:BEFORE,lines:[{line_key:'a',item_id:item,uom_id:U.kg,qty:String(qty),unit_price:'60',location_id:LA},{line_key:'b',item_id:I.nuts,uom_id:U.kg,qty:'1',unit_price:'0.5',location_id:LA}]});
  const q=await bill(I.curd,3);q.lines=q.lines.slice(0,1);const p0=await dplan(q);ok(!('counted_before' in p0),'bought before the count, approved before the count');await approve('RecordDirectPurchase',p0);
  await counted(I.curd,23);let x=await nw(()=>buy(q));o.old=x.out;ok(x.out.startsWith('55000:HELD: DIRECT_PURCHASE_NEEDS_APPROVAL')&&still(x.changed),'then counted: the approval no longer says what this purchase does');
  const p=await dplan(q);o.paper=p.counted_before;ok(p.counted_before?.length===1&&p.effect_digest!==p0.effect_digest,'the paper of the purchase names the count');await approve('RecordDirectPurchase',p);
  let v;const k=key('dp');x=await nw(async()=>{v=await buy(q,k);});o.bought=x.out;const m=await admin`SELECT m.movement_slot s FROM pur.receipt_evidence e JOIN inv.movement m ON m.occurrence_id=e.occurrence_id WHERE e.id=${v?.receipt_id??uuid()} ORDER BY m.created_at`;
  ok(x.out==='OK'&&m.map(z=>z.s).join()==='pur.receipt_line:1,pur.receipt_counted:1'&&x.changed['pol.effect_enforcement']===1&&await onBooks(I.curd)==='23','bought with that one approval; the books stay at 23 | '+x.out);
  x=await nw(async()=>{v=await buy(q,k);});ok(x.out==='OK'&&v.replayed===true&&still(x.changed),'the same request again: the stored answer');
});

await test('CD-09',async(o,ok)=>{
  await counted(I.nuts,20);
  for(const slot of ['mfg.yield_output_line:1','mfg.transform_output_line:1','mfg.input_return:1','inv.transfer_event_line:1','com.return_line:1','pur.receipt_line:1','opening:1','m1']){
    let x=await engine(slot,I.nuts,'RECEIPT',BEFORE);o[slot]=x.out;ok(x.out.startsWith(HOLD)&&shelf(x.changed),slot+' of before the count: HELD');
    x=await engine(slot,I.nuts,'RECEIPT',iso());ok(x.out==='OK',slot+' of today: taken in | '+x.out);}
  let x=await engine('m1',I.nuts,'ISSUE',BEFORE);ok(x.out.startsWith(HOLD),'and what goes out, as before');
  const C={counted:true},inn=['pur.receipt_line:1',I.nuts,'RECEIPT',BEFORE,C],bad='23514:stock_counted_line_invalid',shape='23514:stock_request_invalid',off={offset_account_id:ACC.DIFF,...C};
  const cases={'a line that was not counted':[['pur.receipt_line:1',I.nuts,'RECEIPT',iso(),C],bad],'another slot':[['mfg.input_return:1',I.nuts,'RECEIPT',BEFORE,C],shape],'an issue as such':[['inv.stock_issue:1',I.nuts,'ISSUE',BEFORE,C],shape],
    'not true':[['pur.receipt_line:1',I.nuts,'RECEIPT',BEFORE,{counted:false}],shape],'out without its line in':[['pur.receipt_counted:1',I.nuts,'ISSUE',BEFORE,off],bad],'out for another line':[['pur.receipt_counted:2',I.nuts,'ISSUE',BEFORE,off],bad,[inn]],
    'more out than in':[['pur.receipt_counted:1',I.nuts,'ISSUE',BEFORE,{...off,qty:'2'}],bad,[inn]],'other goods out':[['pur.receipt_counted:1',I.salt,'ISSUE',BEFORE,off],bad,[inn]],'in under the name of the way out':[['pur.receipt_counted:1',I.nuts,'RECEIPT',BEFORE,C],shape]};
  for(const [k,[a,want,more]] of Object.entries(cases)){x=await engine(...a,more);o[k]=x.out;ok(x.out===want&&shelf(x.changed),k+': refused, nothing written | '+x.out);}
  const n=await onBooks(I.nuts);x=await engine('pur.receipt_counted:1',I.nuts,'ISSUE',BEFORE,off,[inn]);o.pair=x.out;ok(x.out==='OK'&&await onBooks(I.nuts)===n,'the pair is taken and changes no quantity');
});

const askBack=async(m,ev)=>{const pl={movement_id:m,reason:'synthetic: written twice',evidence_id:ev},ask=await as('clerk',tx=>tx`SELECT * FROM api.request_action(${S('clerk')},${A.T}::uuid,${A.R}::uuid,'ReverseStockMovement'::text,${tx.json(pl)}::jsonb,'synthetic correction'::text,'{}'::uuid[],NULL::bigint,${new Date(Date.now()+DAY)}::timestamptz,${key('ask')}::text)`.then(one));let d;
  for(const who of ['rev1','rev2']){const [i]=await admin`SELECT r.version::int v, r.payload_hash::text h, s.id stage, s.stage_key sk, s.policy_version_id route FROM pol.action_request r JOIN pol.approval_stage_assignment s ON (s.tenant_id,s.request_id)=(r.tenant_id,r.id) WHERE r.id=${ask.request_id} ORDER BY s.stage_order LIMIT 1`;
    d=await as(who,tx=>tx`SELECT * FROM api.review_action(${S(who)},${A.T}::uuid,${ask.request_id}::uuid,'APPROVE','synthetic independent review','{}'::uuid[],${i.v}::bigint,${i.sk},${i.h},${i.route}::uuid,${i.stage}::uuid,${key('rv')})`.then(one));}
  return ()=>as('clerk',tx=>tx`SELECT * FROM api.reverse_stock_movement(${S('clerk')},${A.T}::uuid,${tx.json({...pl,review_id:d.review_id})},${key('rev')})`);};
await test('CD-10',async(o,ok)=>{
  const q1=await IQ([L(I.oil,2)]),v1=await issue('head',A,q1),[m1]=await moves(v1),r1=await askBack(m1.id,q1.evidence_id),q2=await IQ([L(I.oil,1)]),v2=await issue('head',A,q2),[m2]=await moves(v2),r2=await askBack(m2.id,q2.evidence_id);
  let x=await nw(r2);o.no_count=x.out;ok(x.out==='OK'&&await onBooks(I.oil)==='18','no count yet: a wrong sheet is taken back');
  await sleep(10);await counted(I.oil,17);x=await nw(r1);o.after_count=x.out;ok(x.out.startsWith(HOLD)&&still(x.changed)&&await onBooks(I.oil)==='17','a sheet of before the settled count: HELD, also with an approval given before it; nothing is spent');
  const q3=await IQ([L(I.oil,3)],{actual_at:iso(-1)}),v3=await issue('head',A,q3),[m3]=await moves(v3);x=await nw(await askBack(m3.id,q3.evidence_id));o.later=x.out;ok(x.out==='OK'&&await onBooks(I.oil)==='17','a sheet of after it is taken back');
  const m=await moves(ONE.v);for(const [k,z] of [['in',m[0]],['out',m[1]]]){x=await nw(await askBack(z.id,ONE.q.evidence_ids[0]));o['delivery_'+k]=x.out;ok(x.out.startsWith(HOLD)&&still(x.changed),'neither half of the counted delivery is taken back alone: '+k);}
  // the whole sale that is taken back: its goods are here again today
  const back=slot=>nw(async()=>{const id=uuid();await admin.begin(async tx=>{await tx`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state) VALUES (${id},${A.T},1,now(),now(),'com.order_cancellation',${id},${'0'.repeat(64)},${P.setter},now(),now(),'RECORDED')`;
    await tx`SELECT api._post_stock_movement(${A.T}::uuid,${id}::uuid,${slot},${POL}::uuid,clock_timestamp(),NULL,${m1.id}::uuid)`;});});
  x=await back('mfg.yield_output_line:1');o.yield_back=x.out;ok(x.out.startsWith(HOLD),'made goods of before the count: not taken back');x=await back('com.order_cancellation:1');o.sale_back=x.out;ok(x.out==='OK'&&await onBooks(I.oil)==='19','the goods of a sale come back');
});

await test('CD-11',async(o,ok)=>{
  const c=await tally([[await accAt(I.paint),28]]),aq=await allowed(c),q=await RQ('LA',I.paint,50,[[8]],{actual_at:BEFORE}),s1=session(),s2=session();let go,first,waiting=true;const hold=new Promise(r=>{go=r;});
  try{
    let booked;const ready=new Promise(r=>{booked=r;});
    first=as('clerk',async tx=>{await tx`SELECT * FROM api.approve_count_adjustment(${S('clerk')},${A.T}::uuid,${tx.json(aq)},${key('ad')})`;booked();await hold;},s1).then(()=>'OK',e=>{booked();return fmt(e);});await ready;
    const second=refusal(()=>receive('head',A,q,key('gr'),s2)).then(r=>{waiting=false;return r;});
    await sleep(700);o.waited=waiting;ok(waiting,'the delivery waits while the difference is being posted');go();o.first=await first;o.second=await second;
    ok(o.first==='OK'&&o.second.startsWith(HOLD)&&await onBooks(I.paint)==='28','then the goods are counted, and the delivery that did not know it is HELD');
  }finally{go();await s1.end();await s2.end();}
  await approve('RecordReceiptEvidence',await gplan(q));const x=await nw(()=>receive('head',A,q));o.again=x.out;ok(x.out==='OK'&&await onBooks(I.paint)==='28','asked for and sent again: written, the books stay at 28');
});

await test('CD-12',async(o,ok)=>{
  const a=await accAt(I.tea),ask=async(T,x)=>{let r;await admin.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${T},true)`;r=(await tx`SELECT api._stock_first_count(${T}::uuid,${x}::uuid,${BEFORE}::timestamptz) x`)[0].x;});return r;};
  o.stranger=[(await ask(A.T,a))!==null,await ask(B.T,a),await ask(A.T,null)];ok(o.stranger[0]&&o.stranger[1]===null&&o.stranger[2]===null,'a count of tenant A says nothing to tenant B; a stock without an account was never counted');
  const [j]=await admin`SELECT count(*)::int n, count(*) FILTER (WHERE d<>c)::int bad FROM (SELECT sum(debit_base) d, sum(credit_base) c FROM fin.journal_line GROUP BY journal_id) z`;o.journals=j;ok(j.n>30&&j.bad===0,'every journal balances');
  const [i]=await admin`SELECT trim_scale(sum(CASE WHEN m.to_account_id IS NOT NULL THEN c.base_value ELSE -c.base_value END))::text v FROM inv.movement m JOIN fin.cost_layer c ON c.movement_id=m.id WHERE m.tenant_id=${A.T}`;o.stock=i.v;ok(i.v===await balance(ACC.INV),'the stock account is the value of the stock');
  const [p]=await admin`SELECT count(*)::int n FROM inv.movement m WHERE m.movement_slot LIKE 'pur.receipt_counted:%' AND NOT EXISTS (SELECT FROM inv.movement i WHERE i.occurrence_id=m.occurrence_id AND i.to_account_id=m.from_account_id AND i.qty=m.qty AND i.movement_slot='pur.receipt_line:'||split_part(m.movement_slot,':',2))`;ok(p.n===0,'every way out has its line in');
});

notRun('CD-13','Not here: goods that were made before a settled count and written down after it, and a delivery that is taken back after a count, are the card of migration 255 (tests/b04-eng-counted-rest-postgres.mjs); no console op or page (C10-CONNECT, C10-SCREENS).',['the member counted_at in the console operation request_stock_reversal (C10-CONNECT)','the button for a delivery taken back after a count (C10-SCREENS)']);

await finish('b04_cd_postgres');
