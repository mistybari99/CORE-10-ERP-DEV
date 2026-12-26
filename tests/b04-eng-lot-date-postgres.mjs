// B04 engine, C-319 the expiry date of a lot corrected, and waste and count of an item set aside (migration 194 PROVISIONAL, Center K-171 (1) (2)), receipt key
// b04_ld_postgres. K-153, K-149 (3), H-20.3. Real PostgreSQL, SYNTHETIC data only, a throwaway database migrated through the whole chain (key ld).
//   LD-01  structure: the table behind its guard, private helpers, one command and one read for the application, the registry.
//   LD-02  who may ask: authority first and alike for what exists and what does not; a stopped tenant; the resource gate.
//   LD-03  the request: its shape, the lot, the date it stands on, a date that is a must, the paper.
//   LD-04  the second person: never without; the requester alone carries out exactly what was approved, once; every row; again with its key.
//   LD-05  a date typed too early: the goods can be used again, in the right order, and are no waste of kind EXPIRED.
//   LD-06  a date typed too late: the goods are not used any more and leave as EXPIRED; what was posted before stays.
//   LD-07  a further receipt of the lot: with the corrected date, not with the old one; the first receipt keeps what its paper said.
//   LD-08  a date given, changed and taken away: every date stays readable, by the Owner and who may correct, by nobody else.
//   LD-09  at the same time: two corrections; a correction and an issue, a waste and a receipt, each waits for the other.
//   LD-10  below the command: one writer, a chain without gaps, nothing changed or removed.
//   LD-11  an item set aside: waste and count differences go through with their approval, issue and receipt do not.
//   LD-12  stock and ledger agree at the end; no correction moved anything.
//   LD-13  NOT_RUN: what this card leaves open, with its re-entry.
//   LD-14  a workspace that never adopted an approval setting: one independent reviewer (K-179 (1)).
// Fixture rows that no admitted writer can produce here (legal entity, business and its time zone, site, location, valuation method) are direct synthetic rows,
// disclosed here; every lot enters through C-025. C-311 is promoted in this throwaway database only.
// Usage: node tests/b04-eng-lot-date-postgres.mjs local <unix-socket-dir> <database>
import {createHash} from 'node:crypto';
import postgres from 'postgres';
import {harness,uuid,refusal,fmt,one,DAY,ROUTE_MEMBERS,accountRoles} from './lib-b04.mjs';
import {decideFor} from './lib-settings-flow.mjs';

const [, , , socketDir, database]=process.argv;
const H=await harness('b04ld',['buyer','shop','head','clerk','setter','other']);
const {admin,w,P,S,key,as,nw,test,notRun,setup,finish}=H;
const empty=c=>Object.keys(c).length===0,sleep=ms=>new Promise(r=>setTimeout(r,ms)),sha=s=>createHash('sha256').update(s).digest('hex');
const withDetail=async f=>{try{await f();return 'OK';}catch(e){return fmt(e)+(e?.detail?' ['+e.detail+']':'');}};
const value=async f=>{try{return await f();}catch(e){return fmt(e);}},okOr=t=>t?.result_id?'OK':t;
const session=()=>postgres({host:socketDir,user:'postgres',database,max:1,onnotice:()=>{}});
const ROLL=new Error('rollback');
const WRITES=['pur.receipt_evidence','inv.stock_issue','inv.disposition','inv.stock_lot','inv.movement','inv.stock_account','fin.cost_layer','fin.journal','fin.journal_line','inv.lot_expiry_correction','pol.review_intent_consumption','ops.command_receipt','ops.occurrence','aud.audit_record','pol.effect_enforcement'];
const effect=c=>WRITES.filter(t=>c[t]).map(t=>t.split('.')[1]+':'+c[t]).join(),NONE='';
const none=c=>!WRITES.some(t=>c[t]&&!/^(ops|aud)\./.test(t));   // nothing on the shelf or in the books; the paper made for the attempt has its own receipt
const worlds=await setup({a:[...ROUTE_MEMBERS,'buyer','shop','head','clerk','setter'],b:[...ROUTE_MEMBERS,'other']},
  {beforePin:async o=>{const r={};for(const a of ['AuthorizePurchase','RecordReceiptEvidence','IssueStock','RecordDisposition','ApproveCountAdjustment'])r[a]=await H.routePolicy(o.a,a);for(const a of ['AuthorizePurchase','IssueStock'])r['b'+a]=await H.routePolicy(o.b,a);return r;}});
const A=worlds.a,B=worlds.b,POL=worlds.extra.IssueStock.policyVersionId;
const call=(fn,pre)=>(who,X,q,ik=key(pre),conn=w)=>as(who,tx=>tx`SELECT * FROM ${tx('api')}.${tx(fn)}(${S(who)},${X.T}::uuid,${tx.json(q)},${ik})`.then(one),conn);
const receive=call('record_receipt_evidence','gr'),issue=call('issue_stock','is'),waste=call('record_disposition','wa'),count=call('record_count','co'),adjust=call('approve_count_adjustment','ad');
const iso=(ms=0)=>new Date(Date.now()+ms).toISOString();
// the calendar day of a time zone now, moved by days
const PAGO='Pacific/Pago_Pago',KIRI='Pacific/Kiritimati';
const today=(tz=PAGO,add=0)=>{const d=new Date(new Intl.DateTimeFormat('en-CA',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())+'T00:00:00Z');return new Date(d.getTime()+add*DAY).toISOString().slice(0,10);};

// ---------------------------------------------------------------- entities, businesses, sites, places
const entity=async X=>{const E=uuid(),L=uuid();
  await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
    VALUES (${E},${X.T},1,now(),now(),'Synthetic legal entity',NULL,'XTS','ACTIVE',${'le-'+E.slice(0,8)},'XX',now()-interval '600 days')`;
  await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${L},${X.T},'ENTITY',${E},now()-interval '600 days')`;return {E,L};};
const PROFILE=uuid();
await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${PROFILE},1,now(),now(),${'b04el-'+PROFILE.slice(0,8)},
  ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
    parameters:{profile_key:'b04el-'+PROFILE.slice(0,8),required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:uuid()}})},'READY')`;
await A.grant('owner','CreateSite');await B.grant('other','CreateSite');await A.grant('owner','CreateLocation');await B.grant('other','CreateLocation');
const FROM=new Date('2025-01-01T00:00:00Z');
const business=async(X,E)=>{const Bz=uuid(),SC=uuid();
  await admin.begin(async tx=>{
    await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key) VALUES (${Bz},${X.T},1,now(),now(),'Synthetic business',${PROFILE},'ACTIVE',${'setup-b04el-'+Bz.slice(0,8)})`;
    await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to) VALUES (${uuid()},${X.T},1,now(),now(),${Bz},${E},${FROM},NULL)`;
    await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from,valid_to) VALUES (${SC},${X.T},'BUSINESS',${E},${Bz},${FROM},NULL)`;});
  return {id:Bz,scope:SC,E};};
const site=async(X,who,Bz)=>{const SI=uuid(),SC=uuid(),d=await decideFor(admin,X,P)(who,'CreateSite');
  await admin`INSERT INTO org.site (id,tenant_id,version,created_at,updated_at,business_id,site_code,name,site_kind,state,effective_from,actor_id,authority_decision_id,idempotency_key,payload_hash)
    VALUES (${SI},${X.T},1,now()-interval '10 minutes',now()-interval '10 minutes',${Bz.id},${'el-'+SI.slice(0,8)},'Synthetic shop','SHOP','ACTIVE',now()-interval '10 minutes',${P[who]},${d},${'k-el-'+SI.slice(0,8)},${'0'.repeat(64)})`;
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
const I={};for(const k of ['milk','butter','cream','cheese','yogurt','rice','honey','jam','syrup','salt','tea','mint','tea2'])I[k]=await regItem('setter',A.T,'Synthetic '+k,U.kg);const IB=await regItem('other',B.T,'Synthetic other tenant milk',UB);
const conv=(from,to,n,d,over={})=>as('setter',tx=>tx`SELECT * FROM api.publish_conversion(${S('setter')}, ${A.T}::uuid, ${tx.json({from_uom_id:from,to_uom_id:to,numerator:n,denominator:d,rounding:'HALF_EVEN',effective_from:iso(-1000),...over})}, ${key('c')})`);
await conv(U.g,U.kg,'1','1000');
const [{n:NUM115}]=await admin`SELECT handler_migration n FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile'`;
await admin`SELECT iam._promote_grantable_action('SetBusinessItemProfile','set_business_item_profile',${NUM115},'999') FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile' AND state='HELD'`;
for(const b of [BA,BA2,BX])await grantAt(A,'setter','SetBusinessItemProfile',b.scope);await grantAt(B,'other','SetBusinessItemProfile',BB.scope);
const setProfile=(who,T,q)=>as(who,tx=>tx`SELECT * FROM api.set_business_item_profile(${S(who)}, ${T}::uuid, ${tx.json(q)}, ${key('p')})`);
const profile=(b,item,over={},who='setter',T=A.T,uom=U.kg)=>setProfile(who,T,{business_id:b.id,item_id:item,expected_revision:0,effective_from:iso(300),roles:['RAW_MATERIAL'],can_buy:true,can_sell:false,can_stock:true,can_manufacture:false,can_rent:false,can_maintain:false,accounting_class:'INVENTORY',
  tracking_mode:'BULK',expiry_required:false,valuation_method:'MOVING_AVERAGE',negative_stock_allowed:false,stock_uom_id:uom,purchase_uom_id:uom,sales_uom_id:uom,...over});
const LOT={tracking_mode:'LOT'},DATED={tracking_mode:'LOT',expiry_required:true},BULK=['salt','rice'],WITH_DATE=['butter'];
for(const k of Object.keys(I))if(k!=='tea')await profile(BA,I[k],BULK.includes(k)?{}:WITH_DATE.includes(k)?DATED:LOT);
for(const k of ['milk','butter','yogurt'])await profile(BA2,I[k],LOT);await profile(BX,I.milk,LOT);await profile(BB,IB,LOT,'other',B.T,UB);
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
const paper=async(X,s,who,kind,intent,target,version,body)=>{const text=JSON.stringify(body),i=await as(who,tx=>tx`SELECT * FROM api.open_evidence_intent(${S(who)},${X.T}::uuid,${tx.json({scope_id:s.scope,intent_kind:intent,intent_key:'el-'+uuid().slice(0,12),target_key:target,version_key:version,target_digest:sha(text),expires_at:iso(3_600_000)})}::jsonb,${key('int')})`.then(one));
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
const lotOf=async(item,code)=>(await admin`SELECT id FROM inv.stock_lot WHERE item_id=${item} AND lot_code=${code}`)[0]?.id;
const accOf=async(lot,loc=LA)=>(await admin`SELECT id FROM inv.stock_account WHERE lot_id=${lot} AND location_id=${loc}`)[0]?.id;
// what a place holds of an item, by lot code (a dash for goods without a lot), lots that are empty left out
const held=async(item,loc=LA)=>(await admin`SELECT coalesce(g.lot_code,'-')||':'||trim_scale(sum(CASE WHEN m.to_account_id=a.id THEN m.qty ELSE -m.qty END))::text x FROM inv.movement m JOIN inv.stock_account a ON a.id IN (m.to_account_id,m.from_account_id) LEFT JOIN inv.stock_lot g ON g.id=a.lot_id
  WHERE a.item_id=${item} AND a.location_id=${loc} GROUP BY g.lot_code HAVING sum(CASE WHEN m.to_account_id=a.id THEN m.qty ELSE -m.qty END)<>0 ORDER BY g.lot_code`).map(r=>r.x).join(' ');
const books=async v=>(await admin`SELECT m.movement_slot s, trim_scale(m.qty)::text q, g.lot_code lot, m.from_account_id IS NULL inb, a.location_id loc, trim_scale(c.base_value)::text v,
    (SELECT string_agg(CASE WHEN l.debit_base>0 THEN 'D' ELSE 'C' END||':'||l.account_id::text||':'||trim_scale(l.debit_base+l.credit_base)::text,',' ORDER BY l.debit_base DESC) FROM fin.journal_line l WHERE l.journal_id=j.id) jl
  FROM ops.command_receipt r JOIN inv.movement m ON m.occurrence_id=r.occurrence_id JOIN inv.stock_account a ON a.id=coalesce(m.from_account_id,m.to_account_id) LEFT JOIN inv.stock_lot g ON g.id=a.lot_id JOIN fin.cost_layer c ON c.movement_id=m.id
    JOIN fin.journal j ON j.occurrence_id=m.occurrence_id AND j.effect_slot='inv.movement:'||m.movement_slot WHERE r.id=${v.command_receipt_id} ORDER BY string_to_array(substring(m.movement_slot from ':(.*)$'),'.')::int[]`);
const parts=async v=>(await books(v)).map(m=>(m.lot??'-')+':'+m.q).join(' ');
const proj=async v=>(await admin`SELECT result_projection p FROM ops.command_receipt WHERE id=${v.command_receipt_id}`)[0].p;
const lineOf=async v=>(await admin`SELECT lines l FROM inv.stock_issue WHERE id=${v.result_id}`)[0].l;
// an approval by two others of exactly this request
const approve=async(action,q,digest,amount)=>{const id=one(await as('clerk',tx=>tx`SELECT * FROM api.request_effect_approval(${S('clerk')},${A.T}::uuid,${A.R}::uuid,${action},${String(amount)},'XTS',${digest},${new Date(Date.now()+DAY)},NULL)`)).request_id;let d;for(const r of ['rev1','rev2'])d=one(await vote(r,A,id));return d.decision_id;};
const wastePlan=q=>admin`SELECT api._disposition_plan(${A.T}::uuid,api._disposition_request(${admin.json(q)}::jsonb),clock_timestamp()) AS p`.then(r=>r[0].p);
const allowWaste=async(q,amount)=>approve('RecordDisposition',q,(await wastePlan(q)).effect_digest,amount);
const throwAway=async(lot,qty,over={})=>{const q=await WQ(lot,qty,over);await allowWaste(q,'99999');return waste('head',A,q);};
const refused=async(ok,o,cases)=>{for(const [k,[f,want]] of Object.entries(cases)){const x=await nw(f);o[k]=x.out;ok(x.out.startsWith(want)&&none(x.changed),k+': '+want);}};

// ---------------------------------------------------------------- C-319
const ACT='CorrectLotExpiry',R=accountRoles(H),correct=call('correct_lot_expiry','ld');
{const r=await refusal(()=>as('owner',tx=>tx`SELECT api.register_action(${S('owner')},${A.T}::uuid,${A.R}::uuid,${ACT}::text,'NONMONETARY'::text)`));if(r!=='OK')throw new Error('register_action: '+r);}
for(const k of ['clerk','head'])await A.grant(k,ACT);
const proof=(p=PL.LA)=>sheet('LOT_DATE',p);
const CQ=async(lot_id,was,now,over={})=>({lot_id,current_expiry_date:was,expiry_date:now,reason:'synthetic: the date was read wrongly from the label',evidence_ids:[await proof()],...over});
const agreed=async(q,who='clerk')=>{const r=await R.ask(who,A,q,ACT);await R.vote('rev1',A,r.request_id);return {...q,review_id:(await R.vote('rev2',A,r.request_id)).review_id};};
const fix=async(lot,was,now,over={})=>correct('clerk',A,await agreed(await CQ(lot,was,now,over)));
const dates=(who,X,lot)=>as(who,tx=>tx`SELECT revision::int r, expiry_date::text e, in_force f, recorded_at at, reason, evidence_id ev, asked_by a, approved_by b FROM api.lot_expiry_dates(${S(who)},${X.T}::uuid,${lot}::uuid)`);
const inForce=async lot=>(await admin`SELECT api._lot_expiry(${A.T}::uuid,${lot}::uuid)::text e`)[0].e;
const AUTH='42501:authority held';

// ======================================================================== structure
await test('LD-01',async(o,ok)=>{
  const CFG='{"search_path=pg_catalog, pg_temp"}',fn=async sig=>(await admin`SELECT p.prosecdef def, pg_get_userbyid(p.proowner) owner, p.proconfig::text cfg, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app, has_function_privilege('c10_app_reader',p.oid,'EXECUTE') reader,
      EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) pub FROM pg_proc p WHERE p.oid=${sig}::regprocedure`)[0];
  o.fn={};for(const sig of ['api._lot_expiry(uuid,uuid)','api._stock_profile_at(uuid,uuid,uuid,timestamptz,boolean)','api._issue_lot_split(uuid,uuid,uuid,uuid,uuid,numeric,uuid,timestamptz)','api._goods_receipt_plan(uuid,jsonb,timestamptz)','api._disposition_plan(uuid,jsonb,timestamptz)','api._post_stock_movement(uuid,uuid,text,uuid,timestamptz,jsonb,uuid)']){
    const f=o.fn[sig]=await fn(sig);ok(f.owner==='c10_definer'&&f.cfg===CFG&&!f.app&&!f.reader&&!f.pub,sig+': private');}
  for(const sig of ['api.correct_lot_expiry(text,uuid,jsonb,text)','api.lot_expiry_dates(text,uuid,uuid)']){const f=o.fn[sig]=await fn(sig);ok(f.def&&f.owner==='c10_definer'&&f.cfg===CFG&&f.app&&!f.reader&&!f.pub,sig+': the application writer only');}
  const [t]=await admin`SELECT c.relrowsecurity AND c.relforcerowsecurity rls, has_table_privilege('c10_definer',c.oid,'INSERT') ins, has_table_privilege('c10_definer',c.oid,'UPDATE,DELETE,TRUNCATE') OR has_any_column_privilege('c10_definer',c.oid,'UPDATE') upd,
      has_table_privilege('c10_app_writer',c.oid,'SELECT,INSERT,UPDATE,DELETE') OR has_table_privilege('c10_app_reader',c.oid,'SELECT,INSERT,UPDATE,DELETE') OR has_any_column_privilege('c10_app_writer',c.oid,'SELECT,INSERT,UPDATE') app,
      (SELECT array_agg(regexp_replace(t.tgname::text,'^preserve_.*','preserve')||':'||t.tgenabled::text ORDER BY t.tgname) FROM pg_trigger t WHERE t.tgrelid=c.oid AND NOT t.tgisinternal) trg,
      (SELECT array_agg(p.polcmd::text||':'||pg_get_userbyid(p.polroles[1])||':'||(coalesce(pg_get_expr(p.polqual,p.polrelid),pg_get_expr(p.polwithcheck,p.polrelid)) LIKE '%rls_tenant%live_synthetic_marker%')::text ORDER BY p.polcmd) FROM pg_policy p WHERE p.polrelid=c.oid) pol,
      (SELECT count(*)::int FROM pg_constraint k WHERE k.conrelid=c.oid AND k.contype='f' AND k.convalidated) fks FROM pg_class c WHERE c.oid='inv.lot_expiry_correction'::regclass`;o.table=t;
  ok(t.rls&&t.ins&&!t.upd&&!t.app&&t.trg.join()==='guard_b04_producer:O,preserve:O'&&t.pol.join()==='a:c10_definer:true,r:c10_definer:true'&&t.fks===6,'the corrections: forced row security, one guarded writer, no change and no removal, nothing for the application');
  const [g]=await admin`SELECT subject_kind k, handler h, state s, first_owner_default f, (SELECT work_class FROM sas.action_work_class WHERE action_key=${ACT}) w FROM iam.grantable_action WHERE action_key=${ACT}`;o.registry=g;
  ok(g.k==='NONMONETARY'&&g.h==='correct_lot_expiry'&&g.s==='SUPPORTED'&&!g.f&&g.w==='MANDATORY','the registry');
  o.kinds=(await admin`SELECT ops.stock_sheet_schema()->'sheet_kinds' k`)[0].k;ok(o.kinds.slice(0,4).join()==='ISSUE,WASTE,COUNT,LOT_DATE','one more kind of paper');
  // nobody reads the date of a lot past api._lot_expiry, except where it is written and shown as it was typed
  // (api.ui_lots, the page of lots, shows it as the first line of the history of a lot; the date in force there comes from api._lot_expiry)
  o.readers=(await admin`SELECT p.oid::regprocedure::text s FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('api','inv','pur','mfg','com') AND p.prosrc ~ 'inv\\.stock_lot' AND p.prosrc ~ '\\m(g|z)\\.expiry_date' `).map(r=>r.s).sort();
  ok(o.readers.join('|')==='api._direct_purchase_plan(uuid,jsonb,timestamp with time zone)|api._goods_receipt_plan(uuid,jsonb,timestamp with time zone)|api._lot_expiry(uuid,uuid)|api.lot_expiry_dates(text,uuid,uuid)|api.ui_lots(text,uuid,uuid,uuid)','who names the typed date: '+o.readers.join(' | '));
});

// ======================================================================== who may ask
await take('LA',I.milk,10,[[5,'M-1',day(5)],[5,'M-2',day(9)]]);await take('LB',IB,10,[[5,'M-1',day(5)]]);
const M1=await lotOf(I.milk,'M-1'),M2=await lotOf(I.milk,'M-2'),MB=await lotOf(IB,'M-1');
await test('LD-02',async(o,ok)=>{
  const q=await CQ(M1,day(5),day(6));
  const u=await nw(()=>w.begin(tx=>tx`SELECT * FROM api.correct_lot_expiry(${S('clerk')},${A.T}::uuid,'[]'::jsonb,${key('u')})`));o.unbound=u.out;ok(u.out.startsWith('42501:')&&empty(u.changed),'an unbound subject, before the shape');
  await A.grant('shop','RecordDisposition');
  for(const [k,f] of [['no_grant',()=>correct('shop',A,q)],['no_grant_unknown_lot',()=>correct('shop',A,{...q,lot_id:uuid()})],['b_in_a',()=>correct('other',A,q)],['a_in_b',()=>correct('clerk',B,q)]]){const x=await nw(f);o[k]=x.out;ok(x.out===AUTH&&empty(x.changed),k+': one and the same 42501');}
  const inside=async(prep,want,k)=>{let r;await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await prep(tx);await tx`SET LOCAL session_replication_role=origin`;
    r=await refusal(async()=>{await as('clerk',z=>z`SELECT * FROM api.correct_lot_expiry(${S('clerk')},${A.T}::uuid,${z.json(q)},${key('t')})`,{begin:f=>tx.savepoint(f)});});throw ROLL;}).catch(e=>{if(e!==ROLL)throw e;});o[k]=r;ok(r.startsWith(want),k+': '+want);};
  await inside(tx=>tx`UPDATE sas.tenant SET state='SUSPENDED' WHERE id=${A.T}`,'55000:HELD: tenant not ACTIVE','stopped');
  await inside(tx=>tx`DELETE FROM sas.action_work_class WHERE action_key=${ACT}`,'55000:HELD: resource admission','no_class');
});

// ======================================================================== the request
await test('LD-03',async(o,ok)=>{
  const BAD='23514:correct_lot_expiry_request_invalid',q=await CQ(M1,day(5),day(6)),C=over=>()=>correct('clerk',A,{...q,...over});
  await refused(ok,o,{list:[()=>correct('clerk',A,[q]),BAD],member:[C({note:'x'}),BAD],no_lot:[C({lot_id:undefined}),BAD],lot_text:[C({lot_id:'M-1'}),BAD],lot_upper:[C({lot_id:M1.toUpperCase()+'A'}),BAD],was_word:[C({current_expiry_date:'today'}),BAD],was_number:[C({current_expiry_date:20270101}),BAD],
    date_month:[C({expiry_date:'2026-13-01'}),BAD],date_day:[C({expiry_date:'2027-02-29'}),BAD],date_short:[C({expiry_date:'2027-2-1'}),BAD],date_time:[C({expiry_date:day(6)+'T00:00:00Z'}),BAD],date_word:[C({expiry_date:'infinity'}),BAD],no_reason:[C({reason:undefined}),BAD],blank_reason:[C({reason:'  '}),BAD],
    long_reason:[C({reason:'x'.repeat(501)}),BAD],reason_line:[C({reason:'a\nb'}),BAD],no_paper:[C({evidence_ids:[]}),BAD],paper_absent:[C({evidence_ids:undefined}),BAD],two_papers:[C({evidence_ids:[uuid(),uuid()]}),BAD],paper_text:[C({evidence_ids:['x']}),BAD],review_text:[C({review_id:'x'}),BAD],
    key:[()=>correct('clerk',A,q,'a key'),BAD]});
  await take('LA2',I.jam,10,[[5,'A2-1',day(9)]]);const LA2P=await sheet('LOT_DATE',PL.LA2),OTHER=await sheet('LOT_DATE',PL.LB);
  await refused(ok,o,{unknown_lot:[C({lot_id:uuid()}),'23503:stock_lot_unknown'],lot_of_another_company:[C({lot_id:MB}),'23503:stock_lot_unknown'],stands_on_another:[C({current_expiry_date:day(4)}),'23514:lot_expiry_changed_meanwhile'],stands_on_none:[C({current_expiry_date:undefined}),'23514:lot_expiry_changed_meanwhile'],
    same:[C({expiry_date:day(5)}),'23514:lot_expiry_nothing_to_change'],paper_unknown:[C({evidence_ids:[uuid()]}),'23503:stock_sheet_unknown'],paper_of_another_company:[C({evidence_ids:[OTHER]}),'23503:stock_sheet_unknown'],paper_waste:[async()=>correct('clerk',A,{...q,evidence_ids:[await sheet('WASTE')]}),'23514:stock_sheet_of_another_kind'],
    paper_note:[async()=>correct('clerk',A,{...q,evidence_ids:[await note((await orderOf(I.milk,10,PL.LA)).id)]}),'23503:stock_sheet_unknown'],paper_other_shop:[C({evidence_ids:[LA2P]}),'23514:stock_lot_never_at_this_site']});
  // "no date" where a business keeps the item with one, also when another business does not
  await take('LA',I.butter,10,[[5,'B-1',day(5)]]);const b1=await lotOf(I.butter,'B-1');await refused(ok,o,{must_have:[async()=>correct('clerk',A,await CQ(b1,day(5),null)),'23514:lot_expiry_required'],must_have_absent:[async()=>correct('clerk',A,await CQ(b1,day(5),undefined)),'23514:lot_expiry_required']});
  // how the business keeps the item now counts, not how it once did: a second revision without the must, in a rolled back transaction
  {const qn=await CQ(b1,day(5),null);let r;await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;const [p]=await tx`SELECT * FROM mdm.business_item_profile WHERE business_id=${BA.id} AND item_id=${I.butter}`;
    const {effective_from,...rest}=p;await tx`INSERT INTO mdm.business_item_profile ${tx({...rest,id:uuid(),revision:'2',predecessor_id:p.id,command_receipt_id:uuid(),expiry_required:false,effective_from:new Date()})}`;for(const b of [BA2,BX])await tx`DELETE FROM mdm.business_item_profile WHERE business_id=${b.id} AND item_id=${I.butter}`;await tx`SET LOCAL session_replication_role=origin`;
    r=await refusal(async()=>{await as('clerk',z=>z`SELECT * FROM api.correct_lot_expiry(${S('clerk')},${A.T}::uuid,${z.json(qn)},${key('t')})`,{begin:f=>tx.savepoint(f)});});throw ROLL;}).catch(e=>{if(e!==ROLL)throw e;});o.no_more_a_must=r;ok(r.startsWith('55000:HELD: LOT_EXPIRY_NEEDS_REVIEW'),'no more a must: only the second person is missing ('+r+')');}
  o.sheet=(await admin`SELECT ops.stock_sheet_violation(convert_to('{"schema":"e5.stock-sheet.synthetic.r1","label":"x","sheet_no":"1","sheet_kind":"LOT"}','UTF8')) v`)[0].v;ok(o.sheet==='sheet_kind','a kind of sheet nobody knows');
  o.dates=[await inForce(M1),await inForce(b1)];ok(o.dates.join()===[day(5),day(5)].join(),'nothing changed');
});

// ======================================================================== the second person
await test('LD-04',async(o,ok)=>{
  const q=await CQ(M1,day(5),day(12)),H1='55000:HELD: LOT_EXPIRY_NEEDS_REVIEW';
  await refused(ok,o,{alone:[()=>correct('clerk',A,q),H1],alone_earlier:[async()=>correct('clerk',A,await CQ(M1,day(5),day(1))),H1],alone_null:[()=>correct('clerk',A,{...q,review_id:null}),H1]});
  const r=await R.ask('clerk',A,q,ACT);o.self=await refusal(()=>R.vote('clerk',A,r.request_id));ok(o.self.startsWith('42501:'),'who asks cannot approve');
  const half=await R.vote('rev1',A,r.request_id);await refused(ok,o,{half:[()=>correct('clerk',A,{...q,review_id:half.review_id}),'23514:request_not_approved']});const full={...q,review_id:(await R.vote('rev2',A,r.request_id)).review_id};
  await refused(ok,o,{other_date:[()=>correct('clerk',A,{...full,expiry_date:day(13)}),'23514:adopt_effect_digest_mismatch'],other_reason:[()=>correct('clerk',A,{...full,reason:'another reason'}),'23514:adopt_effect_digest_mismatch'],other_lot:[()=>correct('clerk',A,{...full,lot_id:M2,current_expiry_date:day(9)}),'23514:adopt_effect_digest_mismatch'],
    other_paper:[async()=>correct('clerk',A,{...full,evidence_ids:[await proof()]}),'23514:adopt_effect_digest_mismatch'],another_person:[()=>correct('head',A,full),'42501:adopter_not_requester'],unknown_review:[()=>correct('clerk',A,{...full,review_id:uuid()}),'23503:lot_expiry_review_unknown']});
  const no=await R.ask('clerk',A,{...q,reason:'synthetic: refused'},ACT),nv=await R.vote('rev1',A,no.request_id,'REJECT');await refused(ok,o,{refused_one:[()=>correct('clerk',A,{...q,reason:'synthetic: refused',review_id:nv.review_id}),'23514:review_not_an_approval']});
  await A.grant('clerk','ReverseStockMovement');{const z=await refusal(()=>as('owner',tx=>tx`SELECT api.register_action(${S('owner')},${A.T}::uuid,${A.R}::uuid,'ReverseStockMovement'::text,'NONMONETARY'::text)`));if(z!=='OK')throw new Error(z);}
  const oa=await R.ask('clerk',A,q,'ReverseStockMovement');await R.vote('rev1',A,oa.request_id);const ov=await R.vote('rev2',A,oa.request_id);await refused(ok,o,{review_of_another_action:[()=>correct('clerk',A,{...q,review_id:ov.review_id}),'23503:lot_expiry_review_unknown']});
  const k=key('fix');let v;const x=await nw(async()=>{v=await correct('clerk',A,full,k);});o.out=x.out;o.changed=x.changed;
  ok(x.out==='OK'&&effect(x.changed).startsWith('lot_expiry_correction:1,')&&x.changed['ops.command_receipt']===1&&x.changed['pol.review_intent_consumption']===1&&!['inv.movement','inv.stock_lot','fin.journal','fin.cost_layer','inv.stock_account'].some(t=>x.changed[t]),'approved: one correction, no goods and no money');
  ok(Number(v.revision)===1&&v.replayed===false&&await inForce(M1)===day(12),'the date in force');
  const [row]=await admin`SELECT lot_id=${M1} l, revision::int r, previous_expiry_date::text p, expiry_date::text e, reason, evidence_id=${q.evidence_ids[0]} ev, approval_request_id=${r.request_id} ap, predecessor_id pr, command_receipt_id=${v.command_receipt_id} rc, id=${v.result_id} i FROM inv.lot_expiry_correction WHERE lot_id=${M1}`;o.row=row;
  ok(row.l&&row.r===1&&row.p===day(5)&&row.e===day(12)&&row.reason===q.reason&&row.ev&&row.ap&&row.pr===null&&row.rc&&row.i,'the row');
  const [a]=await admin`SELECT a.actor_id=${P.clerk} who, a.action_key k FROM aud.audit_record a WHERE a.subject_table='inv.lot_expiry_correction' AND a.subject_id=${v.result_id}`;ok(a?.who&&a.k===ACT,'the audit names who carried it out');
  const y=await nw(async()=>{const z=await correct('clerk',A,full,k);if(!z.replayed||z.result_id!==v.result_id||Number(z.audit_seq)!==Number(v.audit_seq)||Number(z.revision)!==1)throw new Error('not the same');});o.again=y.out;ok(y.out==='OK'&&effect(y.changed)===NONE,'again with its key: the stored answer');
  await refused(ok,o,{key_other:[()=>correct('clerk',A,{...full,reason:'x'},k),'23505:idempotency_key_reused_with_different_payload'],key_person:[()=>correct('head',A,full,k),'23505:idempotency_key_reused_by_another_actor'],stale:[()=>correct('clerk',A,full),'23514:lot_expiry_changed_meanwhile'],
    paper_again:[()=>correct('clerk',A,{...q,current_expiry_date:day(12),expiry_date:day(5)}),'23505:stock_sheet_already_used']});
  // back to the first date and the approval once more: the approval is spent, even though its request would fit again
  await fix(M1,day(12),day(5));await refused(ok,o,{spent:[()=>correct('clerk',A,{...full}),'23505:']});o.spent_date=await inForce(M1);ok(o.spent_date===day(5),'still the last one');
});

// ======================================================================== a date typed too early
await test('LD-05',async(o,ok)=>{
  await take('LA',I.cream,10,[[4,'C-1',day(0)],[4,'C-2',day(8)]]);const c1=await lotOf(I.cream,'C-1'),c2=await lotOf(I.cream,'C-2');
  await fix(c1,day(0),day(-1));await fix(c2,day(8),day(-2));   // both read wrongly: the shop calls good goods expired
  await refused(ok,o,{expired:[()=>use([L(I.cream,1)]),'23514:stock_only_expired_left'],expired_named:[()=>use([L(I.cream,1,{lot_id:c1})]),'23514:stock_lot_expired']});
  await fix(c2,day(-2),day(3));o.one=await parts(await use([L(I.cream,1)]));ok(o.one==='C-2:1','the corrected lot is used, the other is passed over');
  await fix(c1,day(-1),day(2));o.first=await parts(await use([L(I.cream,5)]));ok(o.first==='C-1:4 C-2:1','both good: the corrected dates give the order');
  const w1=await WQ(c2,1,{disposition_kind:'EXPIRED'});await refused(ok,o,{not_expired:[()=>waste('head',A,w1),'23514:disposition_lot_not_expired']});
  o.left=await held(I.cream);ok(o.left==='C-2:2','what is left');
  // an issue of an earlier day written down now: the date was always this one
  await fix(c2,day(3),day(1));o.back=await parts(await use([L(I.cream,1)],{actual_at:iso(-20)}));ok(o.back==='C-2:1','an issue dated before the correction');
});

// ======================================================================== a workspace without any approval setting
await test('LD-14',async(o,ok)=>{
  // K-179 (1): the settings of this workspace are taken away in a rolled back transaction, then one independent reviewer decides
  await take('LA',I.tea2,10,[[4,'T-1',day(6)]]);const t1=await lotOf(I.tea2,'T-1'),q=await CQ(t1,day(6),day(3));
  await admin.begin(async tx=>{const on=(who,f)=>as(who,f,{begin:g=>tx.savepoint(g)});await tx`SET LOCAL session_replication_role=replica`;await tx`DELETE FROM pol.settings_adoption WHERE tenant_id=${A.T}`;await tx`SET LOCAL session_replication_role=origin`;
    const put=v=>on('clerk',z=>z`SELECT * FROM api.correct_lot_expiry(${S('clerk')},${A.T}::uuid,${z.json(v)},${key('def')})`.then(one));
    o.alone=await refusal(()=>put(q));ok(o.alone.startsWith('55000:HELD: LOT_EXPIRY_NEEDS_REVIEW'),'alone: HELD');
    const r=await on('clerk',z=>z`SELECT * FROM api.request_action(${S('clerk')},${A.T}::uuid,${A.R}::uuid,${ACT}::text,${z.json(q)}::jsonb,'synthetic'::text,'{}'::uuid[],NULL::bigint,${new Date(Date.now()+DAY)}::timestamptz,${key('def-ask')}::text)`.then(one));
    const i=one(await tx`SELECT r.version::int v, r.payload_hash::text h, s.id stage, s.stage_key sk, s.default_route_id route FROM pol.action_request r JOIN pol.approval_stage_assignment s ON (s.tenant_id,s.request_id)=(r.tenant_id,r.id) WHERE r.id=${r.request_id}`);
    ok(r.required_reviewers===1&&i.route!==null&&i.route===r.route_version_id,'one reviewer, on the default route');
    const cast=who=>on(who,z=>z`SELECT * FROM api.review_action(${S(who)},${A.T}::uuid,${r.request_id}::uuid,'APPROVE','synthetic review','{}'::uuid[],${i.v}::bigint,${i.sk},${i.h},${i.route}::uuid,${i.stage}::uuid,${key('def-rv')})`.then(one));
    o.self=await refusal(()=>cast('clerk'));ok(o.self!=='OK','not the person who asked');const d=await cast('rev1'),v=await put({...q,review_id:d.review_id});o.revision=Number(v.revision);ok(o.revision===1,'one approval, and the date is corrected');throw ROLL;}).catch(e=>{if(e!==ROLL)throw e;});
  ok(await inForce(t1)===day(6),'nothing of it stays');
});

// ======================================================================== a date typed too late
await test('LD-06',async(o,ok)=>{
  await take('LA',I.cheese,10,[[4,'K-1',day(30)],[4,'K-2',day(40)]]);const k1=await lotOf(I.cheese,'K-1'),k2=await lotOf(I.cheese,'K-2');
  const v=await use([L(I.cheese,1)]);o.before=await parts(v);ok(o.before==='K-1:1','used in good faith');
  const e=await WQ(k1,3,{disposition_kind:'EXPIRED'});await refused(ok,o,{early:[()=>waste('head',A,e),'23514:disposition_lot_not_expired']});
  await fix(k1,day(30),day(-1));o.next=await parts(await use([L(I.cheese,2)]));ok(o.next==='K-2:2','spoiled goods are passed over');await refused(ok,o,{named:[()=>use([L(I.cheese,1,{lot_id:k1})]),'23514:stock_lot_expired']});
  await allowWaste(e,'99');const x=await nw(()=>waste('head',A,e));o.waste=x.out;ok(x.out==='OK'&&x.changed['inv.movement']===1&&await held(I.cheese)==='K-2:2','and leave as EXPIRED');
  o.posted=await parts(v);ok(o.posted==='K-1:1','the first issue stays as it was posted');
  await fix(k2,day(40),day(0));o.today=await parts(await use([L(I.cheese,1)]));ok(o.today==='K-2:1','the last day itself is still good');
});

// ======================================================================== a further receipt
await test('LD-07',async(o,ok)=>{
  await take('LA',I.honey,10,[[5,'H-1',day(9)]]);const h1=await lotOf(I.honey,'H-1');await fix(h1,day(9),day(19));
  await refused(ok,o,{old_date:[()=>take('LA',I.honey,10,[[1,'H-1',day(9)]]),'23514:receipt_lot_other_expiry'],no_date:[()=>take('LA',I.honey,10,[[1,'H-1']]),'23514:receipt_lot_other_expiry']});
  const x=await nw(()=>take('LA',I.honey,10,[[2,'H-1',day(19)]]));o.more=[x.out,Boolean(x.changed['inv.stock_lot'])];ok(x.out==='OK'&&!x.changed['inv.stock_lot']&&await held(I.honey)==='H-1:7','the date that stands: the same lot');
  await fix(h1,day(19),null);o.gone=okOr(await value(()=>take('LA',I.honey,10,[[1,'H-1']])));ok(o.gone==='OK','a date taken away: received without one');await refused(ok,o,{date_again:[()=>take('LA',I.honey,10,[[1,'H-1',day(9)]]),'23514:receipt_lot_other_expiry']});
  o.kept=[(await admin`SELECT expiry_date::text e FROM inv.stock_lot WHERE id=${h1}`)[0].e,...(await admin`SELECT l.expiry_date::text e FROM pur.receipt_line l WHERE l.lot_code='H-1' ORDER BY l.created_at NULLS LAST, l.expiry_date`.catch(()=>admin`SELECT l.expiry_date::text e FROM pur.receipt_line l WHERE l.lot_code='H-1' ORDER BY l.expiry_date`)).map(r=>r.e)];
  ok(o.kept.join()===[day(9),day(9),day(19),null].join(),'the lot and every receipt keep the date of their own paper');
});

// ======================================================================== every date stays readable
await test('LD-08',async(o,ok)=>{
  await take('LA',I.jam,10,[[5,'J-1'],[5,'J-2',day(20)]]);const j1=await lotOf(I.jam,'J-1'),j2=await lotOf(I.jam,'J-2');const show=async who=>(await dates(who,A,j1)).map(r=>`${r.r}:${r.e??'-'}${r.f?'*':''}`).join(' ');
  o.first=await show('clerk');ok(o.first==='0:-*','as received');const v1=await fix(j1,null,day(15),{reason:'synthetic: one'});await fix(j1,day(15),null,{reason:'synthetic: two'});await fix(j1,null,day(25),{reason:'synthetic: three'});
  o.all=await show('clerk');ok(o.all===`3:${day(25)}* 2:- 1:${day(15)} 0:-`,'every date it ever had, newest first');
  // the Owner of this synthetic workspace is not a member of it, so a member without this right takes that place in a rolled back transaction
  await as('shop',async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE sas.tenant SET bootstrap_principal_id=${P.shop} WHERE id=${A.T}`;await tx`SET LOCAL session_replication_role=origin`;
    o.owner=(await tx`SELECT revision::int r FROM api.lot_expiry_dates(${S('shop')},${A.T}::uuid,${j1}::uuid)`).map(r=>r.r).join();throw ROLL;},admin).catch(e=>{if(e!==ROLL)throw e;});ok(o.owner==='3,2,1,0','the Owner reads the same without a grant');
  const rs=await dates('clerk',A,j1);o.names=rs.map(r=>[r.reason,r.a===P.clerk,(r.b??[]).length,(r.b??[]).includes(P.rev1)&&(r.b??[]).includes(P.rev2),Boolean(r.ev),Boolean(r.at)]);
  ok(JSON.stringify(o.names)===JSON.stringify([['synthetic: three',true,2,true,true,true],['synthetic: two',true,2,true,true,true],['synthetic: one',true,2,true,true,true],[null,false,0,false,false,true]]),'with who asked, who approved, why and on which paper');
  o.chain=await admin`SELECT c.revision::int r, c.previous_expiry_date::text p, c.expiry_date::text e, (SELECT z.revision::int FROM inv.lot_expiry_correction z WHERE z.id=c.predecessor_id) f FROM inv.lot_expiry_correction c WHERE c.lot_id=${j1} ORDER BY 1`;
  ok(JSON.stringify(o.chain.map(c=>[c.r,c.p,c.e,c.f]))===JSON.stringify([[1,null,day(15),null],[2,day(15),null,1],[3,null,day(25),2]])&&v1.expiry_date!==null,'one chain');
  o.other_lot=(await dates('clerk',A,j2)).length;ok(o.other_lot===1,'another lot has its own');o.unknown=(await dates('clerk',A,uuid())).length;o.of_b=(await dates('clerk',A,MB)).length;ok(o.unknown===0&&o.of_b===0,'a lot that is not there, or of another company: nothing');
  o.closed=[await refusal(()=>dates('shop',A,j1)),await refusal(()=>dates('other',A,j1)),await refusal(()=>dates('clerk',B,j1))];ok(o.closed.every(x=>x.startsWith('42501:')),'nobody else');
  o.order=await parts(await use([L(I.jam,6)]));ok(o.order==='J-2:5 J-1:1','the last date counts for the order');
});

// ======================================================================== at the same time
await test('LD-09',async(o,ok)=>{
  await take('LA',I.syrup,10,[[9,'S-1',day(5)],[9,'S-2',day(9)]]);const s1=await lotOf(I.syrup,'S-1'),s2=await lotOf(I.syrup,'S-2');
  const two=[session(),session()];try{const qs=[await agreed(await CQ(s1,day(5),day(6))),await agreed(await CQ(s1,day(5),day(7)))];o.two=(await Promise.all(qs.map((q,i)=>value(()=>correct('clerk',A,q,undefined,two[i])).then(okOr)))).sort();}finally{await Promise.all(two.map(c=>c.end()));}
  ok(o.two.join()==='23514:lot_expiry_changed_meanwhile,OK','two corrections of one lot: the second no longer fits');
  // a command holds its transaction open; what comes second must wait for it, and then sees what it did
  const waits=async(hold,then)=>{const a=session(),b=session();let done=false,free,ready;const gate=new Promise(r=>free=r),started=new Promise(r=>ready=r);
    try{const first=a.begin(async tx=>{await hold({begin:f=>tx.savepoint(f)});ready();await gate;}).catch(e=>{ready();return fmt(e);});await started;const second=value(()=>then(b)).then(v=>{done=true;return v;});await sleep(700);const early=done;free();const f=await first;return [early?'did not wait':'waited',f===undefined?'OK':f,await second];}finally{await Promise.all([a.end(),b.end()]);}};
  const cur=await inForce(s1),fixq=async(lot,was,now)=>agreed(await CQ(lot,was,now)),out=async x=>[x[0],x[1],x[2]?.result_id?(x[2].command_receipt_id&&!('revision' in x[2])?await parts(x[2]):'OK'):x[2]].join('|');
  let c=await fixq(s1,cur,day(-1)),i=await IQ([L(I.syrup,2)]);o.issue_after=await out(await waits(s=>correct('clerk',A,c,undefined,s),s=>issue('head',A,i,undefined,s)));ok(o.issue_after==='waited|OK|S-2:2','an issue waits for a correction and passes over the lot');
  c=await fixq(s1,day(-1),day(4));i=await IQ([L(I.syrup,2)]);o.issue_before=await out(await waits(s=>issue('head',A,i,undefined,s),s=>correct('clerk',A,c,undefined,s)));ok(o.issue_before==='waited|OK|OK','a correction waits for an issue');
  c=await fixq(s1,day(4),day(-2));const wq=await WQ(s1,1,{disposition_kind:'EXPIRED'});o.waste_after=await out(await waits(s=>correct('clerk',A,c,undefined,s),async s=>{return waste('head',A,wq,undefined,s);}));ok(o.waste_after.startsWith('waited|OK|55000:HELD: DISPOSITION_APPROVAL_HELD'),'a waste of kind EXPIRED waits for the correction and then sees it expired; only its approval is missing');
  c=await fixq(s2,day(9),day(11));const g=await RQ('LA',I.syrup,10,[[1,'S-2',day(11)]]);o.receipt_after=(await waits(s=>correct('clerk',A,c,undefined,s),s=>receive('head',A,g,undefined,s)).then(async x=>[x[0],x[1],okOr(x[2])])).join('|');ok(o.receipt_after==='waited|OK|OK','a receipt waits for the correction and fits the new date');
});

// ======================================================================== below the command
await test('LD-10',async(o,ok)=>{
  const [c]=await admin`SELECT * FROM inv.lot_expiry_correction WHERE lot_id=${M1} ORDER BY revision DESC LIMIT 1`,ins=over=>admin.begin(async tx=>{const r={...c,id:uuid(),revision:String(Number(c.revision)+1),predecessor_id:c.id,previous_expiry_date:c.expiry_date,expiry_date:null,evidence_id:uuid(),approval_request_id:uuid(),command_receipt_id:uuid(),...over};
    await tx`INSERT INTO inv.lot_expiry_correction ${tx(r)}`;throw ROLL;}).catch(e=>e===ROLL?'WRITTEN':fmt(e));
  o.guard=await ins({});ok(o.guard.startsWith('55000:HELD: inv.lot_expiry_correction is produced only by'),'one writer');
  const raw=async over=>{let r;await admin.begin(async tx=>{await tx`ALTER TABLE inv.lot_expiry_correction DISABLE TRIGGER guard_b04_producer`;const v={...c,id:uuid(),revision:String(Number(c.revision)+1),predecessor_id:c.id,previous_expiry_date:c.expiry_date,expiry_date:null,...over};r=await tx.savepoint(z=>z`INSERT INTO inv.lot_expiry_correction ${z(v)}`).then(()=>'WRITTEN',e=>e.constraint_name??fmt(e));throw ROLL;}).catch(e=>{if(e!==ROLL)throw e;});return r;};
  const f={evidence_id:uuid(),approval_request_id:uuid(),command_receipt_id:uuid()};
  o.rules={same_date:await raw({...f,expiry_date:c.expiry_date}),gap:await raw({...f,revision:'1',predecessor_id:c.id}),no_before:await raw({...f,predecessor_id:null}),twice:await raw({...f,revision:c.revision}),paper:await raw({...f,evidence_id:c.evidence_id}),approval:await raw({...f,approval_request_id:c.approval_request_id}),receipt:await raw({...f,command_receipt_id:c.command_receipt_id}),nowhere:await raw(f)};
  ok(o.rules.same_date==='lec_changes_the_date'&&o.rules.gap==='lec_revision_chain'&&o.rules.no_before==='lec_revision_chain'&&o.rules.twice==='lec_one_revision'&&o.rules.paper==='lec_one_paper'&&o.rules.approval==='lec_one_approval'&&o.rules.receipt==='lec_one_receipt'&&/^lec_.*_fkey$/.test(o.rules.nowhere),'the table itself keeps the chain, one paper, one approval and one receipt per correction');
  o.keep=[await refusal(()=>admin`UPDATE inv.lot_expiry_correction SET expiry_date=NULL WHERE id=${c.id}`),await refusal(()=>admin`DELETE FROM inv.lot_expiry_correction WHERE id=${c.id}`),await refusal(()=>admin`UPDATE inv.stock_lot SET expiry_date=NULL WHERE id=${M1}`)];ok(o.keep.every(x=>x!=='OK'),'nothing changed, nothing removed, the lot itself included');
});

// ======================================================================== an item set aside (K-171 (2))
await test('LD-11',async(o,ok)=>{
  await take('LA',I.rice,10,[[20]]);await take('LA',I.mint,10,[[5,'N-1',day(9)],[5,'N-2',day(20)]]);const n1=await lotOf(I.mint,'N-1'),n2=await lotOf(I.mint,'N-2');await sleep(50);const BEFORE=iso(-20);
  const pq=await RQ('LA',I.rice,10,[[1]]);   // a delivery on paper before
  for(const k of ['rice','mint'])await setProfile('setter',A.T,{business_id:BA.id,item_id:I[k],expected_revision:1,effective_from:iso(300),state:'SUSPENDED'});await sleep(600);
  const S0='55000:ITEM_PROFILE_SUSPENDED';
  await refused(ok,o,{issue:[()=>use([L(I.rice,1)]),S0],issue_lot:[()=>use([L(I.mint,1)]),S0],issue_before:[()=>use([L(I.rice,1)],{actual_at:BEFORE}),S0],receipt:[()=>receive('head',A,{...pq,actual_at:iso(-5)}),'23514:receipt_item_not_bought_here'],receipt_before:[()=>receive('head',A,{...pq,actual_at:BEFORE}),S0]});
  const w1=await WQ(undefined,2,{item_id:I.rice,uom_id:U.kg,disposition_kind:'SPOILED'});await refused(ok,o,{waste_alone:[()=>waste('head',A,w1),'55000:HELD: DISPOSITION_APPROVAL_HELD']});await allowWaste(w1,'99');
  let v;const x=await nw(async()=>{v=await waste('head',A,w1);});o.waste=x.out;ok(x.out==='OK'&&x.changed['inv.movement']===1&&x.changed['fin.journal']===1,'waste of an item set aside');o.waste_books=(await books(v)).map(m=>[m.q,m.v,m.jl]);ok(JSON.stringify(o.waste_books)===JSON.stringify([['2','20',`D:${ACC.WASTE}:20,C:${ACC.INV}:20`]]),'at the average, Dr waste / Cr inventory');
  const w2=await WQ(n1,1);await allowWaste(w2,'99');o.waste_lot=okOr(await value(()=>waste('head',A,w2)));ok(o.waste_lot==='OK'&&await held(I.mint)==='N-1:4 N-2:5','of a lot too');
  const w3=await WQ(undefined,99,{item_id:I.rice,uom_id:U.kg});await allowWaste(w3,'9999');await refused(ok,o,{more_than_there:[()=>waste('head',A,w3),'23514:stock_negative_not_allowed']});
  // a count: what is missing leaves, what is over comes back
  const rc=(await admin`SELECT id FROM inv.stock_account WHERE item_id=${I.rice} AND location_id=${LA}`)[0].id;await sleep(50);
  const c=await count('shop',A,{location_id:LA,snapshot_at:iso(-5),observations:[{account_id:rc,observed_qty:'15',uom_id:U.kg},{account_id:await accOf(n1),observed_qty:'3',uom_id:U.kg},{account_id:await accOf(n2),observed_qty:'6',uom_id:U.kg}],evidence_ids:[await sheet('COUNT')]});
  const d=(await admin`SELECT d.id FROM inv.count_discrepancy d JOIN inv.count_observation z ON z.id=d.observation_id WHERE z.parent_id=${c.result_id} ORDER BY z.line_no`).map(r=>r.id),q={count_id:c.result_id,discrepancy_ids:d,review_id:uuid(),reason:'synthetic: counted twice, the same both times'};
  await refused(ok,o,{count_alone:[()=>adjust('head',A,q),'55000:HELD: COUNT_APPROVAL_HELD']});const plan=(await admin`SELECT api._count_adjustment_plan(${A.T}::uuid,api._count_adjustment_request(${admin.json(q)}::jsonb)) AS p`)[0].p;q.review_id=await approve('ApproveCountAdjustment',q,plan.effect_digest,'100');
  const y=await nw(()=>adjust('head',A,q));o.count=y.out;o.left=[await held(I.rice),await held(I.mint)];ok(y.out==='OK'&&y.changed['inv.movement']===3&&o.left.join('|')==='-:15|N-1:3 N-2:6','a count difference of an item set aside, less and more, bulk and lots');
  // an item the business never kept stays refused, on the same way
  o.engine=await admin`SELECT (SELECT count(*)::int FROM pg_proc WHERE prosrc LIKE '%\_stock\_profile\_at(%' AND proname<>'_stock_profile_at') n`;ok(o.engine[0].n===1,'only the engine asks this way');
  o.missing=await refusal(()=>admin`SELECT api._stock_profile_at(${A.T}::uuid,${BX.id}::uuid,${I.rice}::uuid,now(),true)`);o.before_first=await refusal(()=>admin`SELECT api._stock_profile_at(${A.T}::uuid,${BA.id}::uuid,${I.rice}::uuid,'2020-01-01',true)`);ok([o.missing,o.before_first].every(m=>m==='55000:ITEM_PROFILE_MISSING'),'an item the business never kept, or not yet: refused as before');
  o.not_said=[await refusal(()=>admin`SELECT api._stock_profile_at(${A.T}::uuid,${BA.id}::uuid,${I.rice}::uuid,now(),false)`),await refusal(()=>admin`SELECT api._stock_profile_at(${A.T}::uuid,${BA.id}::uuid,${I.rice}::uuid,now(),NULL)`)];ok(o.not_said.every(m=>m===S0),'without the word the item stays closed');
  // the engine itself keeps every other movement of such an item closed, whichever command would forget to ask
  const occ=async()=>{const id=uuid();await admin`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state) VALUES (${id},${A.T},1,now(),now(),'inv.movement',${id},${'0'.repeat(64)},${P.setter},now(),now(),'RECORDED')`;return id;};
  const post=async(slot,direction)=>{const id=await occ(),BACK=Symbol('back');let r='OK';await admin.begin(async tx=>{r=await value(()=>tx.savepoint(sp=>sp`SELECT api._post_stock_movement(${A.T}::uuid,${id}::uuid,${slot},${POL}::uuid,now(),${sp.json({direction,entity_id:EA.E,business_id:BA.id,location_id:LA,item_id:I.rice,qty:'1',uom_id:U.kg,inventory_account_id:ACC.INV,offset_account_id:direction==='ISSUE'?ACC.WASTE:ACC.GRNI,method_version_ref:MREF,...(direction==='RECEIPT'?{value:'10'}:{})})}::jsonb,NULL::uuid)`)).then(v=>typeof v==='string'?v:'OK');throw BACK;}).catch(e=>{if(e!==BACK)throw e;});return r;};
  o.by_engine=[await post('inv.stock_issue:1','ISSUE'),await post('inv.disposition:1','ISSUE'),await post('inv.count_discrepancy','ISSUE'),await post('pur.receipt_evidence:1','RECEIPT')];o.by_engine_open=[await post('inv.disposition','ISSUE'),await post('inv.count_discrepancy:1','RECEIPT')];
  ok(o.by_engine.every(m=>m===S0)&&o.by_engine_open.join()==='OK,OK','the engine opens waste and count differences only: '+[...o.by_engine,...o.by_engine_open].join(' | '));
  await setProfile('setter',A.T,{business_id:BA.id,item_id:I.rice,expected_revision:2,effective_from:iso(300),roles:['RAW_MATERIAL'],can_buy:true,can_sell:false,can_stock:true,can_manufacture:false,can_rent:false,can_maintain:false,accounting_class:'INVENTORY',tracking_mode:'BULK',expiry_required:false,valuation_method:'MOVING_AVERAGE',negative_stock_allowed:false,stock_uom_id:U.kg,purchase_uom_id:U.kg,sales_uom_id:U.kg});await sleep(600);
  o.open_again=okOr(await value(()=>use([L(I.rice,1)])));ok(o.open_again==='OK','taken up again: issued as before');
});

// ======================================================================== stock and ledger
await test('LD-12',async(o,ok)=>{
  o.ledger=await admin`SELECT l.site_id, trim_scale(sum(l.debit_base-l.credit_base))::text acc, (SELECT trim_scale(sum(CASE WHEN m.to_account_id IS NOT NULL THEN c.base_value ELSE -c.base_value END))::text FROM inv.movement m JOIN fin.cost_layer c ON c.movement_id=m.id JOIN inv.stock_account a ON a.id=coalesce(m.to_account_id,m.from_account_id) JOIN org.location lo ON lo.id=a.location_id WHERE lo.site_id=l.site_id) stock
    FROM fin.journal_line l JOIN fin.account ac ON ac.id=l.account_id WHERE ac.account_kind='ASSET' GROUP BY l.site_id`;ok(o.ledger.length===3&&o.ledger.every(x=>x.acc===x.stock),'at every shop the inventory account equals the value of its stock');
  const [b]=await admin`SELECT (SELECT count(*)::int FROM inv.lot_expiry_correction c JOIN ops.command_receipt r ON r.id=c.command_receipt_id WHERE r.action_key<>${ACT} OR EXISTS (SELECT FROM inv.movement m WHERE m.occurrence_id=r.occurrence_id)) moved,
      (SELECT count(*)::int FROM inv.lot_expiry_correction c JOIN pol.action_request q ON q.id=c.approval_request_id WHERE q.state<>'ADOPTED' OR q.action_key<>${ACT} OR NOT EXISTS (SELECT FROM pol.review_decision d WHERE d.request_id=q.id AND d.decision='APPROVE' AND d.reviewer_id<>q.requested_by)) alone,
      (SELECT count(*)::int FROM (SELECT c.*, lag(c.expiry_date) OVER z pe, lag(c.id) OVER z pi, row_number() OVER z n FROM inv.lot_expiry_correction c WINDOW z AS (PARTITION BY c.lot_id ORDER BY c.revision)) c JOIN inv.stock_lot g ON g.id=c.lot_id
         WHERE c.n<>c.revision OR c.predecessor_id IS DISTINCT FROM c.pi OR c.previous_expiry_date IS DISTINCT FROM CASE WHEN c.n=1 THEN g.expiry_date ELSE c.pe END) broken,
      (SELECT count(*)::int FROM (SELECT a.id FROM inv.movement m JOIN inv.stock_account a ON a.id IN (m.from_account_id,m.to_account_id) GROUP BY a.id HAVING sum(CASE WHEN m.to_account_id=a.id THEN m.qty ELSE -m.qty END)<0) z) below`;o.fit=b;
  ok(Object.values(b).every(n=>n===0),'no correction moved goods, none without another person, every chain whole, no lot below zero');
});

notRun('LD-13','Not built here: a list of issues that used goods past a corrected date; a correction of the lot code; the screen; real deliveries.',
  ['the recall card','a later card of this lane','C10-CONNECT and C10-SCREENS','Operational Activation']);

await finish('b04_ld_postgres');
