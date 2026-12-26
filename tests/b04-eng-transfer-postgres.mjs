// B04 engine, card W-03: goods from one place of a business to another. C-029 DispatchStock r1, C-030 ConfirmReceipt r1, SettleTransfer r1 and the read
// api.stock_transfers (migration 224 PROVISIONAL), receipt key b04_tf_postgres. Center H-21.39 (1), K-148, H-20.3, H-21.34. Real PostgreSQL, SYNTHETIC
// data only, a throwaway database migrated through the whole chain (tests/postgres.py B04 loop, key tf).
//   TF-01  structure: functions, registry, tables, constraints, policies, the two lines of the engine.
//   TF-02  without a live synthetic context: HELD, nothing written.
//   TF-03  the example of the ruling: 10 sent, 8 received, 2 on the way under that shipment, found by a second person; books after every step.
//   TF-04  the three settlements: arrived later, returned, lost; also before anything was received; a part at a time.
//   TF-05  who: the sender does not confirm; another person approves exactly this entry; not one who sent or received; the ceiling; the site.
//   TF-06  repeated requests, the same shipment under another key, two at once.
//   TF-07  lots: first expiry first out, one line for every lot part, the lot travels with the goods and comes back to its own.
//   TF-08  value: shares to the last digit, no profit, the averages of both stocks.
//   TF-09  refusals: other business or legal entity, places, dates, quantities, sheets, members on hold, shapes.
//   TF-10  two places of one site: no second journal.
//   TF-11  a settled count, and goods that were set aside while they were on the way.
//   TF-12  the read: who, what, no money.
//   TF-13  another tenant.
//   TF-14  the books of everything above: every journal balances, what stands on the account is what is on the way, at every site.
//   TF-15  NOT_RUN: what this card leaves, with its re-entry.
// Fixture rows that no admitted writer can produce yet (legal entity, business, site, location, time zone, valuation method) are direct synthetic
// rows, disclosed here. C-311 is promoted in this throwaway database only.
// Usage: node tests/b04-eng-transfer-postgres.mjs local <unix-socket-dir> <database>
import {createHash} from 'node:crypto';
import postgres from 'postgres';
import {harness,uuid,refusal,fmt,one,DAY,ROUTE_MEMBERS} from './lib-b04.mjs';
import {decideFor} from './lib-settings-flow.mjs';

const [, , , socketDir, database]=process.argv;
const H=await harness('b04tf',['buyer','shop','head','clerk','setter','other','sender','taker','lead','both','nobody']);
const {admin,w,P,S,key,as,nw,test,notRun,setup,finish}=H,empty=c=>Object.keys(c).length===0;
const sleep=ms=>new Promise(r=>setTimeout(r,ms)),sha=s=>createHash('sha256').update(s).digest('hex');
const value=async f=>{try{return await f();}catch(e){return fmt(e);}};
const session=()=>postgres({host:socketDir,user:'postgres',database,max:1,onnotice:()=>{}});
const ROLL=new Error('rollback');
const TT=['inv.transfer','inv.transfer_line','inv.transfer_event','inv.transfer_event_line'],WRITES=[...TT,'pur.receipt_evidence','inv.stock_issue','inv.disposition','inv.stock_lot','inv.movement','inv.stock_account','fin.cost_layer','fin.journal','fin.journal_line','ops.command_receipt','ops.occurrence','aud.audit_record','pol.effect_enforcement'];
const worlds=await setup({a:[...ROUTE_MEMBERS,'buyer','shop','head','clerk','setter','sender','taker','lead','both','nobody'],b:[...ROUTE_MEMBERS,'other']},
  {beforePin:async o=>{const r={};for(const a of ['AuthorizePurchase','RecordReceiptEvidence','IssueStock','ApproveCountAdjustment'])r[a]=await H.routePolicy(o.a,a);for(const a of ['AuthorizePurchase','IssueStock'])r['b'+a]=await H.routePolicy(o.b,a);return r;}});
const A=worlds.a,B=worlds.b;
const call=(fn,pre)=>(who,X,q,ik=key(pre),conn=w)=>as(who,tx=>tx`SELECT * FROM ${tx('api')}.${tx(fn)}(${S(who)},${X.T}::uuid,${tx.json(q)},${ik})`.then(one),conn);
const receive=call('record_receipt_evidence','gr'),issue=call('issue_stock','is'),waste=call('record_disposition','wa'),count=call('record_count','co'),adjust=call('approve_count_adjustment','ad'),dispatch=call('dispatch_stock','ds'),confirm=call('confirm_receipt','cr'),settleT=call('settle_transfer','st'),back=call('reverse_stock_movement','rv');
const iso=(ms=0)=>new Date(Date.now()+ms).toISOString();

// ---------------------------------------------------------------- entities, businesses, sites, places
const entity=async X=>{const E=uuid(),L=uuid();
  await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
    VALUES (${E},${X.T},1,now(),now(),'Synthetic legal entity',NULL,'XTS','ACTIVE',${'le-'+E.slice(0,8)},'XX',now()-interval '600 days')`;
  await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${L},${X.T},'ENTITY',${E},now()-interval '600 days')`;return {E,L};};
const PROFILE=uuid();
await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${PROFILE},1,now(),now(),${'b04tf-'+PROFILE.slice(0,8)},
  ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
    parameters:{profile_key:'b04tf-'+PROFILE.slice(0,8),required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:uuid()}})},'READY')`;
await A.grant('owner','CreateSite');await B.grant('other','CreateSite');await A.grant('owner','CreateLocation');await B.grant('other','CreateLocation');
const FROM=new Date('2025-01-01T00:00:00Z');
const business=async(X,E)=>{const Bz=uuid(),SC=uuid();
  await admin.begin(async tx=>{
    await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key) VALUES (${Bz},${X.T},1,now(),now(),'Synthetic business',${PROFILE},'ACTIVE',${'setup-b04tf-'+Bz.slice(0,8)})`;
    await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to) VALUES (${uuid()},${X.T},1,now(),now(),${Bz},${E},${FROM},NULL)`;
    await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from,valid_to) VALUES (${SC},${X.T},'BUSINESS',${E},${Bz},${FROM},NULL)`;});
  return {id:Bz,scope:SC,E};};
const site=async(X,who,Bz)=>{const SI=uuid(),SC=uuid(),d=await decideFor(admin,X,P)(who,'CreateSite');
  await admin`INSERT INTO org.site (id,tenant_id,version,created_at,updated_at,business_id,site_code,name,site_kind,state,effective_from,actor_id,authority_decision_id,idempotency_key,payload_hash)
    VALUES (${SI},${X.T},1,now()-interval '10 minutes',now()-interval '10 minutes',${Bz.id},${'tf-'+SI.slice(0,8)},'Synthetic shop','SHOP','ACTIVE',now()-interval '10 minutes',${P[who]},${d},${'k-bc-'+SI.slice(0,8)},${'0'.repeat(64)})`;
  await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,site_id,valid_from,valid_to) VALUES (${SC},${X.T},'SITE',${Bz.E},${Bz.id},${SI},now()-interval '10 minutes',NULL)`;return {id:SI,scope:SC};};
const location=async(X,who,SI,kind='STORE')=>{const L=uuid(),O=uuid(),d=await decideFor(admin,X,P)(who,'CreateLocation');
  await admin`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state) VALUES (${O},${X.T},1,now(),now(),'org.location',${O},${'0'.repeat(64)},${P.setter},now(),now(),'RECORDED')`;
  await admin`INSERT INTO org.location (id,tenant_id,version,created_at,updated_at,site_id,location_code,kind,state,parent_location_id,effective_from,actor_id,authority_decision_id,occurrence_id)
    VALUES (${L},${X.T},1,now()-interval '10 minutes',now()-interval '10 minutes',${SI.id},${'L-'+L.slice(0,8)},${kind},'ACTIVE',NULL,now()-interval '10 minutes',${P[who]},${d},${O})`;return L;};
const grantAt=(X,who,action,scope)=>admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
  VALUES (${uuid()},${X.T},1,${X.vf},${X.vf},${X.m[who]},${action},${scope},NULL,NULL,${X.vf},NULL,NULL,'ALLOW')`;
const BASE=['OpenEvidenceIntent','RegisterGoodsReceiptEvidence','RegisterStockSheetEvidence','RecordReceiptEvidence','IssueStock'];
const EA=await entity(A),EA2=await entity(A),EB=await entity(B);
const BA=await business(A,EA.E),BA2=await business(A,EA.E),BX=await business(A,EA2.E),BB=await business(B,EB.E);
const SA=await site(A,'owner',BA),SA2=await site(A,'owner',BA),SB2=await site(A,'owner',BA2),SX=await site(A,'owner',BX),SB=await site(B,'other',BB);
const LA=await location(A,'owner',SA),LAb=await location(A,'owner',SA),LA2=await location(A,'owner',SA2),LB2=await location(A,'owner',SB2),LX=await location(A,'owner',SX),LB=await location(B,'other',SB),SAFE2=await location(A,'owner',SA2,'SAFE');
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

const THREE=['DispatchStock','ConfirmReceipt','SettleTransfer'];
for(const s of [SA,SA2,SB2,SX]){await grantAt(A,'sender','DispatchStock',s.scope);await grantAt(A,'taker','ConfirmReceipt',s.scope);await grantAt(A,'lead','SettleTransfer',s.scope);for(const a of THREE)await grantAt(A,'both',a,s.scope);}
await grantAt(A,'rev2','ConfirmReceipt',SA2.scope);await grantAt(A,'rev1','DispatchStock',SA.scope);await A.grant('clerk','SettleTransfer');await A.grant('lead','SettleTransfer');for(const a of THREE)await grantAt(B,'other',a,SB.scope);

// ======================================================================== before a synthetic context
await test('TF-02',async(o,ok)=>{
  const id=uuid(),l={line_key:'a',item_id:id,qty:'1',uom_id:id};
  for(const [k,f,q] of [['dispatch',dispatch,{transfer_id:id,from_location_id:LA,to_location_id:LA2,lines:[l],dispatched_at:iso(),evidence_ids:[id]}],['confirm',confirm,{transfer_id:id,received_lines:[{...l,source_line_id:id}],received_at:iso(),evidence_ids:[id]}],
      ['settle',settleT,{transfer_id:id,settlement_kind:'LOST',lines:[{...l,source_line_id:id}],reason:'x',actual_at:iso(),evidence_ids:[id]}]]){
    const r=await nw(()=>f('both',A,q));o[k]=r.out;ok(r.out.startsWith('55000:HELD: SYNTHETIC_CONTEXT_REQUIRED')&&empty(r.changed),k+': nothing without a live synthetic context');}
  o.marker=(await admin`SELECT a.attnotnull nn, (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid=a.attrelid AND contype='f' AND conkey=ARRAY[a.attnum]) fk FROM pg_attribute a WHERE a.attrelid='inv.transfer'::regclass AND a.attname='synthetic_marker_id'`)[0];
  ok(o.marker?.nn&&o.marker.fk.includes('foundation.synthetic_isolation_marker(id)'),'every shipment names its synthetic context');
});
await H.normalMode();

// ---------------------------------------------------------------- items, profiles, accounts, method, supplier
for(const a of ['RegisterItem','PublishConversion','RegisterParty'])await A.grant('setter',a);for(const a of ['RegisterItem','RegisterParty'])await B.grant('other',a);
const unit=(T,c,d,p)=>admin`SELECT api._publish_synthetic_unit(${T}::uuid, ${c}, ${d}, ${p}::integer) AS id`.then(r=>r[0].id);
const U={kg:await unit(A.T,'kg','MASS',3),g:await unit(A.T,'g','MASS',0)},UB=await unit(B.T,'kg','MASS',3);
const regItem=async(who,T,name,uom)=>(await as(who,tx=>tx`SELECT * FROM api.register_item(${S(who)}, ${T}::uuid, ${tx.json({item_name:name,item_kind:'GOODS',base_uom_id:uom})}, ${key('i')})`))[0].item_id;
const I={};for(const k of ['flour','rice','ghee','oil','tea','salt','sugar','milk','curd','paint','nuts','rye'])I[k]=await regItem('setter',A.T,'Synthetic '+k,U.kg);const IB=await regItem('other',B.T,'Synthetic other tenant milk',UB);
const conv=(from,to,n,d,over={})=>as('setter',tx=>tx`SELECT * FROM api.publish_conversion(${S('setter')}, ${A.T}::uuid, ${tx.json({from_uom_id:from,to_uom_id:to,numerator:n,denominator:d,rounding:'HALF_EVEN',effective_from:iso(-1000),...over})}, ${key('c')})`);
await conv(U.g,U.kg,'1','1000');
const [{n:NUM115}]=await admin`SELECT handler_migration n FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile'`;
await admin`SELECT iam._promote_grantable_action('SetBusinessItemProfile','set_business_item_profile',${NUM115},'999') FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile' AND state='HELD'`;
for(const b of [BA,BA2,BX])await grantAt(A,'setter','SetBusinessItemProfile',b.scope);await grantAt(B,'other','SetBusinessItemProfile',BB.scope);
const setProfile=(who,T,q)=>as(who,tx=>tx`SELECT * FROM api.set_business_item_profile(${S(who)}, ${T}::uuid, ${tx.json(q)}, ${key('p')})`);
const profile=(b,item,over={},who='setter',T=A.T,uom=U.kg)=>setProfile(who,T,{business_id:b.id,item_id:item,expected_revision:0,effective_from:iso(300),roles:['RAW_MATERIAL'],can_buy:true,can_sell:false,can_stock:true,can_manufacture:false,can_rent:false,can_maintain:false,accounting_class:'INVENTORY',
  tracking_mode:'BULK',expiry_required:false,valuation_method:'MOVING_AVERAGE',negative_stock_allowed:false,stock_uom_id:uom,purchase_uom_id:uom,sales_uom_id:uom,...over});
const LOT={tracking_mode:'LOT'};
for(const k of Object.keys(I))await profile(BA,I[k],k==='milk'||k==='curd'?LOT:{});for(const b of [BA2,BX])await profile(b,I.flour);
await profile(BB,IB,{},'other',B.T,UB);
const NOW0=new Date(),first=k=>new Date(Date.UTC(NOW0.getUTCFullYear(),NOW0.getUTCMonth()+k,1)).toISOString().slice(0,10),last=k=>new Date(Date.UTC(NOW0.getUTCFullYear(),NOW0.getUTCMonth()+k+1,0)).toISOString().slice(0,10);
for(const [X,E] of [[A,EA],[A,EA2],[B,EB]])await admin`SELECT api._publish_synthetic_fiscal_period(${X.T}::uuid,${E.E}::uuid,${first(0)}::date,${last(0)}::date)`;
const account=(T,E,code,kind='ASSET')=>admin`SELECT api._publish_synthetic_account(${T}::uuid,${E}::uuid,${code},${kind},NULL::text) AS id`.then(r=>r[0].id);
const acc=async(X,E)=>({INV:await account(X.T,E.E,'1300'),GRNI:await account(X.T,E.E,'2100','LIABILITY'),COGS:await account(X.T,E.E,'5100','EXPENSE'),WASTE:await account(X.T,E.E,'5200','EXPENSE'),DIFF:await account(X.T,E.E,'5300','EXPENSE'),WAY:await account(X.T,E.E,'1360')});
const ACC=await acc(A,EA),ACCX=await acc(A,EA2),ACCB=await acc(B,EB);
for(const e of [EA,EA2])await grantAt(A,'setter','SetAccountRole',e.L);await grantAt(B,'other','SetAccountRole',EB.L);
const role=(who,X,E,role_key,account_id,over={})=>as(who,tx=>tx`SELECT * FROM api.set_account_role(${S(who)},${X.T}::uuid,${tx.json({entity_id:E.E,role_key,account_id,expected_revision:0,effective_from:iso(-1000),...over})},${key('role')})`);
for(const [who,X,E,a] of [['setter',A,EA,ACC],['setter',A,EA2,ACCX],['other',B,EB,ACCB]])for(const [r,k] of [['INVENTORY','INV'],['GOODS_RECEIVED_NOT_INVOICED','GRNI'],['COST_OF_GOODS','COGS'],['STOCK_WASTE','WASTE'],['STOCK_COUNT_DIFFERENCE','DIFF'],...(E===EA2?[]:[['GOODS_IN_TRANSIT','WAY']])])await role(who,X,E,r,a[k]);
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
const paper=async(X,s,who,kind,intent,target,version,body)=>{const text=JSON.stringify(body),i=await as(who,tx=>tx`SELECT * FROM api.open_evidence_intent(${S(who)},${X.T}::uuid,${tx.json({scope_id:s.scope,intent_kind:intent,intent_key:'tf-'+uuid().slice(0,12),target_key:target,version_key:version,target_digest:sha(text),expires_at:iso(3_600_000)})}::jsonb,${key('int')})`.then(one));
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
const LXb=await location(A,'owner',SX);
const shelf=c=>!WRITES.some(t=>c[t]&&!/^(ops|aud)\./.test(t)),none=c=>!WRITES.some(t=>c[t]);
await grantAt(A,'head','RecordCount',SA.scope);await grantAt(A,'head','RecordCount',SA2.scope);await A.grant('both','SettleTransfer');
for(const [i,q,p] of [[I.flour,200,50],[I.rice,100,20],[I.ghee,40,900],[I.oil,30,70],[I.tea,50,10],[I.salt,60,5],[I.sugar,25,40],[I.paint,30,15],[I.nuts,20,100]])await take('LA',i,p,[[q]]);
await take('LA2',I.rice,30,[[100]]);await take('LB2',I.flour,50,[[10]]);await take('LX',I.flour,50,[[10]]);
await take('LA',I.milk,20,[[6,'M-1',day(5)],[10,'M-2',day(9)]]);await take('LA',I.curd,30,[[10,'C-1',day(5)]]);
await sleep(250);
const stock=async(item,loc=LA,lot=null)=>(await admin`SELECT trim_scale(coalesce(sum(CASE WHEN m.to_account_id=a.id THEN m.qty ELSE -m.qty END),0))::text q FROM inv.movement m JOIN inv.stock_account a ON a.id IN (m.to_account_id,m.from_account_id) WHERE a.item_id=${item} AND a.location_id=${loc} AND a.lot_id IS NOT DISTINCT FROM ${lot}::uuid`)[0].q;
const TOKG=async(src,item,qty,over={},p=PL.LA)=>({transfer_id:uuid(),from_location_id:LOC[src],to_location_id:LA2,lines:[L(item,qty)],dispatched_at:iso(-20),evidence_ids:[await sheet('TRANSFER_OUT',p)],...over});
const partsOf=async id=>admin`SELECT id, line_no::int n, part_no::int p, item_id item, lot_id lot, trim_scale(base_qty)::text q, trim_scale(value)::text v FROM inv.transfer_line WHERE parent_id=${id} ORDER BY line_no, part_no`;
const proj=async v=>(await admin`SELECT result_projection p FROM ops.command_receipt WHERE id=${v.command_receipt_id}`)[0].p;
// goods sent: {id, l (its parts), p (the result), q, v}
const send=async(item,qty,over={},who='sender')=>{const q=await TOKG('LA',item,qty,over),v=await dispatch(who,A,q);return {id:q.transfer_id,l:await partsOf(q.transfer_id),p:await proj(v),q,v};};
const RL=(pt,qty,over={})=>({line_key:'R'+(++nn),source_line_id:pt.id,item_id:pt.item,qty:String(qty),uom_id:U.kg,...over});
const CQ=async(t,parts,over={},at='LA2')=>({transfer_id:t.id,received_lines:parts.map(([pt,q,x])=>RL(pt,q,x)),received_at:iso(-5),evidence_ids:[await sheet('TRANSFER_IN',PL[at])],...over});
const got=async(t,parts,over={},who='taker',at='LA2')=>{const v=await confirm(who,A,await CQ(t,parts,over,at));return {v,p:await proj(v)};};
const SQ=async(t,kind,parts,over={},at)=>({transfer_id:t.id,settlement_kind:kind,lines:parts.map(([pt,q,x])=>RL(pt,q,x)),reason:'synthetic: looked for it together',actual_at:iso(-3),evidence_ids:[await sheet('TRANSFER_SETTLE',PL[at??(kind==='RECEIVED_LATER'?'LA2':'LA')])],...over});
const splan=q=>admin`SELECT api._transfer_event_plan(${A.T}::uuid,api._transfer_request(${admin.json(q)}::jsonb,'SettleTransfer'),${q.settlement_kind},clock_timestamp()) AS p`.then(r=>r[0].p);
const sallow=async(q,{amount='99999',reviewer='rev1',asker='clerk'}={})=>{const p=await splan(q),id=one(await as(asker,tx=>tx`SELECT * FROM api.request_effect_approval(${S(asker)},${A.T}::uuid,${A.R}::uuid,'SettleTransfer',${amount},'XTS',${p.effect_digest},${new Date(Date.now()+DAY)},NULL)`)).request_id;await vote(reviewer,A,id);return id;};
const done=async(t,kind,parts,over={},at)=>{const q=await SQ(t,kind,parts,over,at);await sallow(q);const v=await settleT('lead',A,q);return {v,p:await proj(v),q};};
const bal=async(acct,s)=>(await admin`SELECT trim_scale(coalesce(sum(debit_base-credit_base),0))::text v FROM fin.journal_line WHERE account_id=${acct} AND (${s?.id??null}::uuid IS NULL OR site_id=${s?.id??null})`)[0].v;
const way=async()=>[await bal(ACC.WAY,SA),await bal(ACC.WAY,SA2)];
const stateOf=id=>admin`SELECT api._transfer_state(${A.T}::uuid,${id}::uuid) s`.then(r=>r[0].s);
// every journal of a command: slot | D/C account site amount ...
const NAME=()=>Object.fromEntries(Object.entries(ACC).map(([k,v])=>[v,k])),SITE={[SA.id]:'F',[SA2.id]:'S'};
const jr=async v=>(await admin`SELECT j.effect_slot s, (SELECT json_agg(json_build_array(l.debit_base>0,l.account_id,l.site_id,trim_scale(l.debit_base+l.credit_base)::text) ORDER BY l.debit_base DESC) FROM fin.journal_line l WHERE l.journal_id=j.id) l
  FROM ops.command_receipt r JOIN fin.journal j ON j.occurrence_id=r.occurrence_id WHERE r.id=${v.command_receipt_id} ORDER BY j.effect_slot`).map(j=>j.s+' | '+j.l.map(([d,a,s,x])=>(d?'D ':'C ')+NAME()[a]+' '+(SITE[s]??s)+' '+x).join(', '));
const refused=async(ok,o,cases)=>{for(const [k,[f,want]] of Object.entries(cases)){const x=await nw(f);o[k]=x.out;ok(x.out.startsWith(want)&&shelf(x.changed),k+': '+want);}};

// ======================================================================== structure
await test('TF-01',async(o,ok)=>{
  const f=await admin`SELECT p.oid::regprocedure::text sig, p.prosecdef def, pg_get_userbyid(p.proowner) owner, p.proconfig::text cfg, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') wr, has_function_privilege('c10_app_reader',p.oid,'EXECUTE') rd,
      EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) pub FROM pg_proc p WHERE p.pronamespace='api'::regnamespace AND (p.proname ~ '^_(post_)?transfer_' OR p.proname IN ('dispatch_stock','confirm_receipt','settle_transfer','stock_transfers')) ORDER BY 1`;
  o.functions=f.length;ok(f.length===13&&f.every(x=>x.owner==='c10_definer'&&x.cfg==='{"search_path=pg_catalog, pg_temp"}'&&!x.pub&&!x.rd),'thirteen functions, definer-owned, pinned search_path, nothing for PUBLIC');
  o.open=f.filter(x=>x.wr).map(x=>x.sig.replace(/\(.*/,''));ok(o.open.join()==='api.confirm_receipt,api.dispatch_stock,api.settle_transfer,api.stock_transfers'&&f.filter(x=>x.wr).every(x=>x.def),'the application may call the three commands and the read only');
  o.registry=(await admin`SELECT g.action_key||' '||g.state||' '||g.subject_kind||' '||g.handler||' '||g.first_owner_default||' '||w.work_class||' '||w.handlers::text x FROM iam.grantable_action g JOIN sas.action_work_class w USING (action_key) WHERE g.action_key = ANY(${THREE}) ORDER BY 1`).map(r=>r.x);
  ok(o.registry.join()==='ConfirmReceipt SUPPORTED MONETARY confirm_receipt false MANDATORY {confirm_receipt},DispatchStock SUPPORTED MONETARY dispatch_stock false MANDATORY {dispatch_stock},SettleTransfer SUPPORTED MONETARY settle_transfer false MANDATORY {settle_transfer}','registered, with their work class');
  const p=await admin`SELECT p.polrelid::regclass::text t, p.polcmd::text c, coalesce(pg_get_expr(p.polqual,p.polrelid),'')||coalesce(pg_get_expr(p.polwithcheck,p.polrelid),'') e FROM pg_policy p WHERE p.polrelid::regclass::text = ANY(${TT})`;
  o.policies=p.length;ok(p.length===8&&p.every(x=>x.e.includes('rls_tenant()')&&x.e.includes('live_synthetic_marker()')),'the four tables are read and written under the live context and the tenant only');
  const t=await admin`SELECT c.oid::regclass::text t, c.relrowsecurity AND c.relforcerowsecurity rls, has_table_privilege('c10_definer',c.oid,'UPDATE') OR has_table_privilege('c10_definer',c.oid,'DELETE') upd, has_table_privilege('c10_app_writer',c.oid,'SELECT') OR has_table_privilege('c10_app_writer',c.oid,'INSERT') app,
      (SELECT count(*)::int FROM pg_trigger g WHERE g.tgrelid=c.oid AND NOT g.tgisinternal) trg FROM pg_class c WHERE c.oid::regclass::text = ANY(${TT}) ORDER BY 1`;
  o.tables=t;ok(t.length===4&&t.every(x=>x.rls&&!x.upd&&!x.app&&x.trg>=2),'forced row security, no update or delete, nothing for the application, guarded');
  const c=Object.fromEntries((await admin`SELECT conname n, pg_get_constraintdef(oid) d FROM pg_constraint WHERE conrelid::regclass::text = ANY(${[...TT,'fin.account_role_assignment']})`).map(r=>[r.n,r.d]));
  ok(!('transfer_unadmitted' in c)&&!('transfer_line_unadmitted' in c)&&c.transfer_state_as_sent&&c.transfer_two_places&&c.transfer_event_settled_is_approved&&c.transfer_line_serial_held&&c.ara_role_known.includes('GOODS_IN_TRANSIT'),'the CHECK (false) are gone, the rules are constraints');
  // rows are never changed, also not by the owner of the table
  const s=await send(I.salt,1);
  for(const [k,q] of [['update',()=>admin`UPDATE inv.transfer SET sheet_no='x' WHERE id=${s.id}`],['delete',()=>admin`DELETE FROM inv.transfer_line WHERE parent_id=${s.id}`]]){o[k]=await refusal(q);ok(o[k]!=='OK',k+' refused: '+o[k]);}
  await got(s,[[s.l[0],1]]);const [ev]=await admin`SELECT id FROM inv.transfer_event WHERE transfer_id=${s.id}`;
  o.event=await refusal(()=>admin`UPDATE inv.transfer_event SET kind='LOST' WHERE id=${ev.id}`);o.event_line=await refusal(()=>admin`DELETE FROM inv.transfer_event_line WHERE parent_id=${ev.id}`);ok(o.event!=='OK'&&o.event_line!=='OK','and so are the receipt and its lines');
});

// ======================================================================== the example of the ruling
let TEN;
await test('TF-03',async(o,ok)=>{
  const inv0=await bal(ACC.INV),t=TEN=await send(I.flour,10);o.sent=t.p;
  ok(t.p.state==='DISPATCHED'&&t.p.value==='500'&&t.p.on_the_way.length===1&&t.p.on_the_way[0].base_qty==='10','10 kg at 50 left: 500 on the way');
  o.j1=await jr(t.v);ok(o.j1.join()==='inv.movement:inv.transfer_line:1.1 | D WAY F 500, C INV F 500','Dr goods in transit / Cr inventory at the factory');
  o.shelf=[await stock(I.flour),await stock(I.flour,LA2)];ok(o.shelf.join()==='190,0','the shelf of the factory has 190; the shop has none yet');o.way1=await way();ok(o.way1.join()==='500,0','the value waits at the factory');
  const r=await got(t,[[t.l[0],8]]);o.received=r.p;ok(r.p.state==='PART_RECEIVED'&&r.p.value==='400'&&r.p.on_the_way.length===1&&r.p.on_the_way[0].base_qty==='2'&&r.p.on_the_way[0].source_line_id===t.l[0].id,'8 arrived with 400; 2 are on the way, found under the shipment');
  o.j2=await jr(r.v);ok(o.j2.join(' ; ')==='inv.movement:inv.transfer_event_line:1 | D INV S 400, C WAY S 400 ; inv.transfer.site | D WAY S 400, C WAY F 400','Dr inventory / Cr goods in transit at the shop, and the value on the way moves from the factory to the shop');
  o.shelf2=[await stock(I.flour),await stock(I.flour,LA2)];o.way2=await way();ok(o.shelf2.join()==='190,8'&&o.way2.join()==='100,0','the shop has 8; 100 for the 2 is still at the factory');
  let x=await nw(()=>got(t,[[t.l[0],2]]));o.again=x.out;ok(x.out==='23505:transfer_already_received'&&shelf(x.changed),'a shipment is confirmed once; the rest is a settlement');
  // one person alone does not settle it
  const q=await SQ(t,'LOST',[[t.l[0],2]]);x=await nw(()=>settleT('lead',A,q));o.alone=x.out;ok(x.out.startsWith('55000:HELD: TRANSFER_SETTLEMENT_APPROVAL_HELD')&&shelf(x.changed),'without a second person nothing is settled');
  await sallow(q);const v=await settleT('lead',A,q),p=await proj(v);o.lost=p;o.j3=await jr(v);
  ok(p.state==='SETTLED'&&p.on_the_way.length===0&&p.value==='100'&&p.movement_ids.length===0&&o.j3.join()==='inv.transfer.loss | D WASTE F 100, C WAY F 100','lost: Dr waste / Cr goods in transit at the factory');
  o.way3=await way();ok(o.way3.join()==='0,0'&&Number(inv0)-Number(await bal(ACC.INV))===100,'nothing on the way at either site; the stock is worth what was lost less');
});

// ======================================================================== the three settlements
await test('TF-04',async(o,ok)=>{
  const t=await send(I.flour,10);await got(t,[[t.l[0],4]]);
  const a=await done(t,'RECEIVED_LATER',[[t.l[0],1]]);o.later=[a.p.state,a.p.on_the_way[0].base_qty,await jr(a.v)];
  ok(a.p.state==='PART_RECEIVED'&&a.p.on_the_way[0].base_qty==='5'&&o.later[2].join(' ; ')==='inv.movement:inv.transfer_event_line:1 | D INV S 50, C WAY S 50 ; inv.transfer.site | D WAY S 50, C WAY F 50','1 turned up later: as a receipt');
  const f0=await stock(I.flour),b=await done(t,'RETURNED',[[t.l[0],3]]);o.returned=[b.p.state,b.p.on_the_way[0].base_qty,await jr(b.v)];
  ok(b.p.on_the_way[0].base_qty==='2'&&o.returned[2].join()==='inv.movement:inv.transfer_event_line:1 | D INV F 150, C WAY F 150'&&Number(await stock(I.flour))-Number(f0)===3,'3 came back to the shelf they left, with their value');
  const c=await done(t,'LOST',[[t.l[0],2]]);o.lost=c.p.state;ok(c.p.state==='SETTLED'&&c.p.on_the_way.length===0,'2 are lost: settled');
  const e=await admin`SELECT kind, reason IS NOT NULL r, approval_request_id IS NOT NULL a, trim_scale(value)::text v FROM inv.transfer_event WHERE transfer_id=${t.id} ORDER BY created_at`;o.events=e.map(x=>[x.kind,x.r,x.a,x.v].join(' '));
  ok(o.events.join()==='RECEIVED false false 200,RECEIVED_LATER true true 50,RETURNED true true 150,LOST true true 100','every settlement names its reason and its approval; the four values make 500');
  // everything comes back before anybody received it: the truck turned round
  const u=await send(I.flour,5),q=await SQ(u,'RECEIVED_LATER',[[u.l[0],5]]);let x=await nw(()=>settleT('lead',A,q));o.not_received=x.out;ok(x.out==='23514:transfer_not_received_yet'&&shelf(x.changed),'"arrived later" needs a receipt first');
  const back0=await done(u,'RETURNED',[[u.l[0],5]]);ok(back0.p.state==='SETTLED','all of it returned, nothing received');
  x=await nw(()=>got(u,[[u.l[0],5]]));o.after=x.out;ok(x.out==='23514:transfer_more_than_on_the_way'&&shelf(x.changed),'then nothing is left to receive');
  // a part settled before the receipt, the rest received whole
  const w1=await send(I.flour,5);await done(w1,'LOST',[[w1.l[0],1]]);const r=await got(w1,[[w1.l[0],4]]);ok(r.p.state==='SETTLED','1 lost on the road, 4 received: settled');
  const z=await send(I.flour,3),rz=await got(z,[[z.l[0],3]]);ok(rz.p.state==='RECEIVED','everything arrived: received');
  o.way=await way();ok(o.way.join()==='0,0','nothing stands on the way');
});

// ======================================================================== who
await test('TF-05',async(o,ok)=>{
  const t=await send(I.flour,10,{},'both');
  await refused(ok,o,{sender_confirms:[()=>got(t,[[t.l[0],10]],{},'both'),'23514:transfer_received_by_its_sender'],stranger_confirms:[()=>got(t,[[t.l[0],10]],{},'nobody'),'42501:authority held'],sender_role_confirms:[()=>got(t,[[t.l[0],10]],{},'sender'),'42501:authority held'],
    stranger_sends:[async()=>send(I.flour,1,{},'nobody'),'42501:authority held'],taker_sends:[async()=>send(I.flour,1,{},'taker'),'42501:authority held'],unknown_shipment:[()=>got({id:uuid()},[[t.l[0],1]]),'42501:authority held'],
    unknown_place:[async()=>send(I.flour,1,{from_location_id:uuid()}),'42501:authority held'],rev1_other_site:[async()=>dispatch('rev1',A,await TOKG('LA2',I.rice,1,{to_location_id:LA},PL.LA2)),'42501:authority held']});
  await got(t,[[t.l[0],8]],{},'rev2');   // a reviewer received it
  const q=await SQ(t,'LOST',[[t.l[0],1]]);await sallow(q,{reviewer:'rev2'});await refused(ok,o,{receiver_approves:[()=>settleT('lead',A,q),'23514:transfer_settled_by_a_handler'],stranger_settles:[()=>settleT('nobody',A,q),'42501:authority held']});
  const t2=await send(I.flour,4,{},'rev1');await got(t2,[[t2.l[0],3]]);const q2=await SQ(t2,'LOST',[[t2.l[0],1]]);await sallow(q2);await refused(ok,o,{sender_approves:[()=>settleT('lead',A,q2),'23514:transfer_settled_by_a_handler']});
  // the approval is for exactly this entry, and up to its amount
  const q3=await SQ(t,'LOST',[[t.l[0],2]]);await sallow(q3,{amount:'99'});await refused(ok,o,{above:[()=>settleT('lead',A,q3),'55000:HELD: TRANSFER_ABOVE_APPROVAL_HELD']});
  const q4=await SQ(t,'LOST',[[t.l[0],2]]);await sallow(q4);const H4='55000:HELD: TRANSFER_SETTLEMENT_APPROVAL_HELD';
  await refused(ok,o,{other_quantity:[()=>settleT('lead',A,{...q4,lines:[{...q4.lines[0],qty:'1'}]}),H4],other_kind:[()=>settleT('lead',A,{...q4,settlement_kind:'RETURNED'}),H4],other_reason:[()=>settleT('lead',A,{...q4,reason:'other'}),H4],other_paper:[async()=>settleT('lead',A,{...q4,evidence_ids:[await sheet('TRANSFER_SETTLE')]}),H4],
    other_person:[()=>settleT('both',A,{...q4,actual_at:iso(-2)}),H4]});
  const v=await settleT('lead',A,q4);o.settled=(await proj(v)).state;ok(o.settled==='SETTLED','what was approved is entered');
  const [e]=await admin`SELECT count(*)::int n FROM pol.effect_enforcement WHERE action_key='SettleTransfer' AND approval_request_id=(SELECT approval_request_id FROM inv.transfer_event WHERE id=${v.result_id})`;o.enforced=e.n;ok(e.n===1,'the approval is consumed once');
  // the same entry, approved by somebody who had no part in the shipment
  await sallow(q2,{reviewer:'rev2'});o.second_approval=await refusal(()=>settleT('lead',A,q2));ok(o.second_approval==='OK','an independent approval of the same entry lets it in');
});

// ======================================================================== repeats
await test('TF-06',async(o,ok)=>{
  const q=await TOKG('LA',I.tea,5),k=key('same'),v=await dispatch('sender',A,q,k);let r,x=await nw(async()=>{r=await dispatch('sender',A,q,k);});
  ok(x.out==='OK'&&r.replayed===true&&r.result_id===v.result_id&&r.command_receipt_id===v.command_receipt_id&&r.audit_seq===v.audit_seq&&shelf(x.changed)&&!x.changed['ops.command_receipt']&&!x.changed['ops.occurrence'],'the same request again: the stored answer, nothing written');
  const t={id:q.transfer_id,l:await partsOf(q.transfer_id)};
  await refused(ok,o,{other_key:[async()=>dispatch('sender',A,{...q,evidence_ids:[await sheet('TRANSFER_OUT')]}),'23505:transfer_already_dispatched'],same_sheet:[()=>dispatch('sender',A,{...q,transfer_id:uuid()}),'23505:stock_sheet_already_used'],
    other_payload:[()=>dispatch('sender',A,{...q,lines:[L(I.tea,6)]},k),'23505:idempotency_key_reused_with_different_payload'],other_person:[()=>dispatch('both',A,q,k),'23505:idempotency_key_reused_by_another_actor']});
  // two people confirm at the same moment
  const [c1,c2]=[await CQ(t,[[t.l[0],3]]),await CQ(t,[[t.l[0],3]])],s1=session(),s2=session();
  try{const z=await Promise.all([value(()=>confirm('taker',A,c1,key('c'),s1)),value(()=>confirm('rev2',A,c2,key('c'),s2))]);o.two=z.map(y=>y?.result_id?'OK':y).sort();ok(o.two.join()==='23505:transfer_already_received,OK'&&await stock(I.tea,LA2)==='3','two receipts at once: one is written');}finally{await s1.end();await s2.end();}
  // two settlements of the same two kilograms
  const a=await SQ(t,'LOST',[[t.l[0],2]]),b=await SQ(t,'RETURNED',[[t.l[0],2]]);await sallow(a);await sallow(b);const s3=session(),s4=session();
  try{const z=await Promise.all([value(()=>settleT('lead',A,a,key('s'),s3)),value(()=>settleT('both',A,b,key('s'),s4))]);o.settle=z.map(y=>y?.result_id?'OK':y).sort();ok(o.settle.join()==='23514:transfer_more_than_on_the_way,OK','two settlements of the same goods: one is written');}finally{await s3.end();await s4.end();}
  // the same shipment sent twice at once
  const d=await TOKG('LA',I.tea,1),d2={...d,evidence_ids:[await sheet('TRANSFER_OUT')]},s5=session(),s6=session();
  try{const z=await Promise.all([value(()=>dispatch('sender',A,d,key('d'),s5)),value(()=>dispatch('both',A,d2,key('d'),s6))]);o.sent=z.map(y=>y?.result_id?'OK':y).sort();ok(o.sent.join()==='23505:transfer_already_dispatched,OK','one shipment under two keys at once: one is written');}finally{await s5.end();await s6.end();}
  const u=await send(I.tea,2),cq=await CQ(u,[[u.l[0],1]]),ck=key('ck'),cv=await confirm('taker',A,cq,ck);x=await nw(async()=>{r=await confirm('taker',A,cq,ck);});ok(x.out==='OK'&&r.replayed&&r.result_id===cv.result_id&&r.audit_seq===cv.audit_seq&&shelf(x.changed)&&!x.changed['ops.command_receipt']&&!x.changed['ops.occurrence'],'a receipt again: the stored answer');
  const sq=await SQ(u,'LOST',[[u.l[0],1]]);await sallow(sq);const sk=key('sk'),sv=await settleT('lead',A,sq,sk);x=await nw(async()=>{r=await settleT('lead',A,sq,sk);});ok(x.out==='OK'&&r.replayed&&r.result_id===sv.result_id&&r.audit_seq===sv.audit_seq&&shelf(x.changed)&&!x.changed['ops.command_receipt']&&!x.changed['ops.occurrence'],'a settlement again: the stored answer');
});

// ======================================================================== lots
await test('TF-07',async(o,ok)=>{
  const lots=Object.fromEntries((await admin`SELECT lot_code c, id FROM inv.stock_lot WHERE item_id=${I.milk}`).map(r=>[r.c,r.id])),t=await send(I.milk,8);o.parts=t.l.map(x=>x.q+(x.lot===lots['M-1']?' M-1':x.lot===lots['M-2']?' M-2':' ?'));
  ok(o.parts.join()==='6 M-1,2 M-2','8 kg: all of the lot that expires first, the rest of the next');
  const r=await got(t,[[t.l[0],6],[t.l[1],1]]);ok(r.p.on_the_way.length===1&&r.p.on_the_way[0].lot_id===lots['M-2']&&r.p.on_the_way[0].base_qty==='1','one of the second lot is on the way');
  o.at_shop=[await stock(I.milk,LA2,lots['M-1']),await stock(I.milk,LA2,lots['M-2'])];ok(o.at_shop.join()==='6,1','the shop holds the same lots');
  await refused(ok,o,{other_lot:[async()=>settleT('lead',A,await SQ(t,'RETURNED',[[t.l[1],1,{lot_id:lots['M-1']}]])),'23514:transfer_line_of_another_lot']});
  await done(t,'RETURNED',[[t.l[1],1,{lot_id:lots['M-2']}]]);o.back=await stock(I.milk,LA,lots['M-2']);ok(o.back==='9','it came back into its own lot');
  const n=await send(I.milk,1,{lines:[L(I.milk,1,{lot_id:lots['M-2']})]});ok(n.l.length===1&&n.l[0].lot===lots['M-2'],'a lot may be named');await got(n,[[n.l[0],1]]);
  await refused(ok,o,{too_much_of_a_lot:[async()=>send(I.milk,1,{lines:[L(I.milk,100,{lot_id:lots['M-2']})]}),'55000:HELD: FEFO_ORDER_HELD'],lot_of_bulk:[async()=>send(I.flour,1,{lines:[L(I.flour,1,{lot_id:lots['M-2']})]}),'23514:stock_lot_not_tracked']});
  o.edges=(await admin`SELECT count(*)::int n FROM inv.lot_genealogy_edge`)[0].n;ok(o.edges===0,'a lot that travels stays the same lot');
});

// ======================================================================== value
await test('TF-08',async(o,ok)=>{
  // 3 kg for 10 (3.333333...), received one by one
  await take('LA',I.rye,'3.33333333',[[3]]);const t=await send(I.rye,3);o.value=t.p.value;await got(t,[[t.l[0],1]]);await done(t,'RECEIVED_LATER',[[t.l[0],1]]);await done(t,'RECEIVED_LATER',[[t.l[0],1]]);
  const v=(await admin`SELECT trim_scale(value)::text v FROM inv.transfer_event WHERE transfer_id=${t.id} ORDER BY created_at`).map(r=>r.v);o.shares=v;const units=x=>BigInt(Math.round(Number(x)*1e8));
  ok(v.reduce((a,x)=>a+units(x),0n)===units(t.p.value)&&(await way()).join().startsWith('50,')===false,'the three shares make the value that left, to the last digit');
  // a stock with its own average: 100 kg at 30 at the shop, 10 kg at 20 arrive
  const p0=(await admin`SELECT trim_scale(sum(debit_base-credit_base))::text v FROM fin.journal_line WHERE account_id=${ACC.INV}`)[0].v,r=await send(I.rice,10);o.rice=r.p.value;await got(r,[[r.l[0],10]]);
  const p1=(await admin`SELECT trim_scale(sum(debit_base-credit_base))::text v FROM fin.journal_line WHERE account_id=${ACC.INV}`)[0].v;ok(p0===p1,'the stock of the business is worth the same before and after: no profit inside it');
  const out=await dispatch('sender',A,await TOKG('LA2',I.rice,11,{to_location_id:LA},PL.LA2)),pp=await proj(out);o.average=pp.value;const site=o.rice==='200';ok(site?pp.value==='320':pp.value==='275','what leaves the shop next leaves at the shop\'s new average: (100x30+10x20)/110');
  const parts=await partsOf(pp.transfer_id);const v2=await confirm('taker',A,await CQ({id:pp.transfer_id},[[parts[0],11]],{},'LA'));ok((await proj(v2)).state==='RECEIVED','and goods go the other way as well');
  // units of another size
  const g=await send(I.ghee,1,{lines:[L(I.ghee,1500,{uom_id:U.g})]});ok(g.l[0].q==='1.5'&&g.p.value==='1350','1500 g are 1.5 kg');await got(g,[[g.l[0],1500,{uom_id:U.g}]]);
  const z=await send(I.ghee,1);await refused(ok,o,{nothing:[()=>got(z,[[z.l[0],'0']]),'23514:confirm_receipt_request_invalid']});await got(z,[[z.l[0],1]]);
});

// ======================================================================== refusals
await test('TF-09',async(o,ok)=>{
  const D='23514:dispatch_stock_request_invalid',C='23514:confirm_receipt_request_invalid',Z='23514:settle_transfer_request_invalid',base=async(x={})=>send(I.flour,1,x),M='55000:HELD: TRANSFER_MEMBER_HELD';
  await refused(ok,o,{other_business:[()=>base({to_location_id:LB2}),'55000:HELD: TRANSFER_BETWEEN_BUSINESSES_HELD'],other_entity:[()=>base({to_location_id:LX}),'55000:HELD: TRANSFER_BETWEEN_BUSINESSES_HELD'],other_tenant_place:[()=>base({to_location_id:LB}),'23503:transfer_destination_unknown'],
    unknown_place:[()=>base({to_location_id:uuid()}),'23503:transfer_destination_unknown'],same_place:[()=>base({to_location_id:LA}),D],into_a_safe:[()=>base({to_location_id:SAFE2}),'23514:stock_location_is_a_safe'],future:[()=>base({dispatched_at:iso(60_000)}),'23514:transfer_date_in_future'],too_much:[async()=>send(I.flour,100000),'23514:'],
    unknown_item:[async()=>send(uuid(),1),'23'],never_here:[async()=>send(I.sugar,1,{from_location_id:LAb}),'23514:'],serials:[()=>base({lines:[L(I.flour,1,{serial_ids:['s1']})]}),M],reservation:[()=>base({lines:[L(I.flour,1,{source_line_id:uuid()})]}),M],
    two_sheets:[async()=>base({evidence_ids:[await sheet('TRANSFER_OUT'),await sheet('TRANSFER_OUT')]}),M],wrong_kind:[async()=>base({evidence_ids:[await sheet('ISSUE')]}),'23514:stock_sheet_of_another_kind'],sheet_elsewhere:[async()=>base({evidence_ids:[await sheet('TRANSFER_OUT',PL.LA2)]}),'23503:stock_location_unknown'],no_sheet:[()=>base({evidence_ids:[uuid()]}),'23503:stock_sheet_unknown'],
    no_lines:[()=>base({lines:[]}),D],extra:[()=>base({price:'1'}),D],zero:[()=>send(I.flour,0),D],minus:[()=>send(I.flour,-1),D],twice_a_key:[()=>base({lines:[L(I.flour,1,{line_key:'q'}),L(I.flour,1,{line_key:'q'})]}),D],line_elsewhere:[()=>base({lines:[L(I.flour,1,{location_id:LAb})]}),D],
    second_line:[()=>base({lines:[L(I.flour,1),L(I.flour,100000)]}),'23514:'],bad_id:[()=>base({transfer_id:'x'}),D],bad_key:[async()=>dispatch('sender',A,await TOKG('LA',I.flour,1),'a b'),D]});
  const t=await send(I.flour,6),t2=await send(I.rice,1);
  await refused(ok,o,{more:[()=>got(t,[[t.l[0],7]]),'23514:transfer_more_than_on_the_way'],twice_a_part:[()=>got(t,[[t.l[0],1],[t.l[0],1]]),C],other_shipment:[()=>got(t,[[t2.l[0],1]]),'23503:transfer_line_unknown'],other_item:[()=>got(t,[[t.l[0],1,{item_id:I.rice}]]),'23514:transfer_line_of_another_item'],
    before:[()=>got(t,[[t.l[0],1]],{received_at:iso(-3_600_000)}),'23514:transfer_before_it_was_sent'],r_future:[()=>got(t,[[t.l[0],1]],{received_at:iso(60_000)}),'23514:transfer_date_in_future'],elsewhere:[()=>got(t,[[t.l[0],1,{location_id:LAb}]]),'55000:HELD: TRANSFER_PLACE_HELD'],
    r_serials:[()=>got(t,[[t.l[0],1,{serial_ids:['s']}]]),M],no_source:[()=>got(t,[[t.l[0],1,{source_line_id:undefined}]]),C],r_wrong_kind:[async()=>got(t,[[t.l[0],1]],{evidence_ids:[await sheet('TRANSFER_OUT',PL.LA2)]}),'23514:stock_sheet_of_another_kind'],r_sheet_elsewhere:[async()=>got(t,[[t.l[0],1]],{evidence_ids:[await sheet('TRANSFER_IN')]}),'23503:stock_location_unknown'],
    kind:[async()=>settleT('lead',A,await SQ(t,'STOLEN',[[t.l[0],1]])),Z],no_reason:[async()=>settleT('lead',A,await SQ(t,'LOST',[[t.l[0],1]],{reason:' '})),Z],s_more:[async()=>settleT('lead',A,await SQ(t,'LOST',[[t.l[0],7]])),'23514:transfer_more_than_on_the_way']});
  await got(t,[[t.l[0],5]],{received_at:iso(-1)});const early=await SQ(t,'RECEIVED_LATER',[[t.l[0],1]],{actual_at:iso(-60_000)});await refused(ok,o,{s_before:[()=>settleT('lead',A,early),'23514:transfer_before_']});
  await done(t,'RETURNED',[[t.l[0],1]],{actual_at:iso(-1)});await got(t2,[[t2.l[0],1]]);
  // nothing that moved this way is taken back by ReverseStockMovement
  await A.grant('clerk','ReverseStockMovement');o.reverse=await refusal(()=>as('owner',tx=>tx`SELECT api.register_action(${S('owner')},${A.T}::uuid,${A.R}::uuid,'ReverseStockMovement'::text,'NONMONETARY'::text)`));
  const pl={movement_id:(await admin`SELECT movement_id m FROM inv.transfer_line WHERE parent_id=${t.id}`)[0].m,reason:'synthetic: no',evidence_id:t.q.evidence_ids[0]};
  await refused(ok,o,{reversed:[()=>back('clerk',A,{...pl,review_id:uuid()}),'']});ok(o.reversed!=='OK','a shipment is not reversed by movement: '+o.reversed);
  // the role that says where the value waits, and the legal entity that has none
  await refused(ok,o,{no_role:[async()=>dispatch('sender',A,{transfer_id:uuid(),from_location_id:LX,to_location_id:LXb,lines:[L(I.flour,1)],dispatched_at:iso(-20),evidence_ids:[await sheet('TRANSFER_OUT',PL.LX)]}),'55000:HELD: ']});ok(/GOODS_IN_TRANSIT/.test(o.no_role),'it names the role that is missing: '+o.no_role);
  o.liability=await refusal(async()=>role('setter',A,EA2,'GOODS_IN_TRANSIT',ACCX.GRNI));ok(o.liability!=='OK','the account is an asset');o.same=await refusal(async()=>role('setter',A,EA2,'GOODS_IN_TRANSIT',ACCX.INV));ok(o.same!=='OK','and not the inventory account itself: '+o.same);
});

await test('TF-10',async(o,ok)=>{
  const t=await send(I.paint,10,{to_location_id:LAb}),r=await got(t,[[t.l[0],9]],{},'taker','LA');o.j=await jr(r.v);ok(o.j.join()==='inv.movement:inv.transfer_event_line:1 | D INV F 135, C WAY F 135','from one place to another of the same site: one journal, no move between sites');
  const s=await done(t,'RECEIVED_LATER',[[t.l[0],1]],{},'LA');ok(s.p.state==='RECEIVED'&&await stock(I.paint,LAb)==='10','all of it is there in the end');
});

// ======================================================================== a settled count; goods set aside
await test('TF-11',async(o,ok)=>{
  const a=await accAt(I.oil);await sleep(20);const before=iso();await sleep(20);
  const t=await send(I.oil,5,{dispatched_at:iso(-1)});await sleep(10);await settle(await tally([[a,24]]));ok(await stock(I.oil)==='24','30, 5 sent, 24 counted');
  await refused(ok,o,{sent_before:[()=>send(I.oil,1,{dispatched_at:before}),'55000:HELD: STOCK_BEFORE_COUNT_HELD']});
  // came back before the count: it was counted already
  const q=await SQ(t,'RETURNED',[[t.l[0],5]],{actual_at:new Date(Date.parse(t.q.dispatched_at)+1).toISOString()});await sallow(q);await refused(ok,o,{back_before:[()=>settleT('lead',A,q),'55000:HELD: STOCK_BEFORE_COUNT_HELD']});
  await got(t,[[t.l[0],3]]);
  // set aside while 2 are on the way: they may still arrive or come back, nothing new leaves
  o.aside=await refusal(()=>setProfile('setter',A.T,{business_id:BA.id,item_id:I.oil,expected_revision:1,effective_from:iso(300),state:'SUSPENDED'}));ok(o.aside==='OK','set aside');
  await sleep(700);o.new_one=(await nw(()=>send(I.oil,1))).out;
  const l=await done(t,'RECEIVED_LATER',[[t.l[0],1]]).then(r=>r.p.on_the_way[0].base_qty,fmt);o.arrives=l;ok(l==='1','it arrives although the goods were set aside meanwhile');const b=await done(t,'RETURNED',[[t.l[0],1]]).then(r=>r.p.state,fmt);o.returns=b;ok(b==='SETTLED','and it comes back');
  ok(o.new_one!=='OK','nothing new of it leaves: '+o.new_one);
});

// ======================================================================== the read
const read=(who,X,s)=>as(who,tx=>tx`SELECT * FROM api.stock_transfers(${S(who)},${X.T}::uuid,${s.id}::uuid)`);
await test('TF-12',async(o,ok)=>{
  const t=await send(I.nuts,10);await got(t,[[t.l[0],8]]);const pick=rows=>rows.find(r=>r.transfer_id===t.id),r=pick(await read('taker',A,SA2)),f=pick(await read('sender',A,SA));
  o.row={direction:r.direction,state:r.state,line:r.lines[0],events:r.events.map(e=>e.kind)};ok(r.direction==='IN'&&f.direction==='OUT'&&r.state==='PART_RECEIVED','IN for the shop, OUT for the factory');
  const l=r.lines[0];ok(l.sent_qty==='10'&&l.received_qty==='8'&&l.on_the_way_qty==='2'&&l.returned_qty==='0'&&l.lost_qty==='0'&&l.item_name==='Synthetic nuts'&&r.events.length===1,'10 sent, 8 received, 2 on the way');
  ok(!/value|cost|price|amount|account/i.test(JSON.stringify(r)),'no money in it');
  o.owner_before=await refusal(()=>read('owner',A,SA2));await admin`SELECT iam.record_workspace_owner(${A.T}::uuid,${P.owner}::uuid,'synthetic test')`;ok(o.owner_before.startsWith('42501:'),'a name alone reads nothing');
  for(const [k,who,s] of [['owner','owner',SA2],['settles','lead',SA]]){const x=await value(()=>read(who,A,s));o[k]=Array.isArray(x)?!!pick(x):x;ok(o[k]===true,k+' reads it');}
  for(const [k,f2] of [['nobody',()=>read('nobody',A,SA)],['head',()=>read('head',A,SA)],['unknown_site',()=>read('taker',A,{id:uuid()})],['other_tenant',()=>read('other',B,SA)],['stranger',()=>read('other',A,SA)]]){o[k]=await refusal(f2);ok(o[k].startsWith('42501:'),k+': refused');}
  const x=await nw(()=>read('taker',A,SA2));ok(x.out==='OK'&&shelf(x.changed),'reading writes nothing');
  await done(t,'LOST',[[t.l[0],2]]);const g=pick(await read('lead',A,SA));ok(g.state==='SETTLED'&&g.lines[0].lost_qty==='2'&&g.lines[0].on_the_way_qty==='0'&&g.events.length===2&&g.events[1].reason,'and what became of it');
});

await test('TF-13',async(o,ok)=>{
  await refused(ok,o,{sends:[async()=>dispatch('other',B,await TOKG('LA',I.flour,1)),'42501:authority held'],confirms:[async()=>confirm('other',B,await CQ(TEN,[[TEN.l[0],1]])),'42501:authority held'],settles:[async()=>settleT('other',B,await SQ(TEN,'LOST',[[TEN.l[0],1]])),'42501:authority held'],in_a:[async()=>confirm('other',A,await CQ(TEN,[[TEN.l[0],1]])),'42501:']});
  await admin.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${B.T},true)`;await tx`SET LOCAL ROLE c10_definer`;for(const t of TT)o[t]=(await tx`SELECT count(*)::int n FROM ${tx(t)}`)[0].n;});ok(TT.every(t=>o[t]===0),'under tenant B no row of tenant A is visible');
});

// ======================================================================== the books of everything above
await test('TF-14',async(o,ok)=>{
  const [j]=await admin`SELECT count(*)::int n, count(*) FILTER (WHERE d<>c)::int bad FROM (SELECT sum(debit_base) d, sum(credit_base) c FROM fin.journal_line WHERE tenant_id=${A.T} GROUP BY journal_id) x`;o.journals=j;ok(j.n>50&&j.bad===0,'every journal balances');
  const open=await admin`SELECT t.from_site_id s, trim_scale(sum(p.value-p.done_value))::text v FROM inv.transfer t CROSS JOIN LATERAL api._transfer_parts(t.tenant_id,t.id) p WHERE t.tenant_id=${A.T} GROUP BY 1`,by=Object.fromEntries(open.map(r=>[r.s,r.v]));
  o.on_the_way=by;o.ledger=await way();ok(o.ledger[0]===(by[SA.id]??'0')&&o.ledger[1]===(by[SA2.id]??'0'),'the account goods in transit says, at each site, what the shipments say');
  const [v]=await admin`SELECT trim_scale(sum(CASE WHEN m.to_account_id IS NOT NULL THEN c.base_value ELSE -c.base_value END))::text v FROM fin.cost_layer c JOIN inv.movement m ON m.id=c.movement_id JOIN inv.stock_account a ON a.id=coalesce(m.to_account_id,m.from_account_id) WHERE a.title_entity_id=${EA.E}`;
  o.stock=[v.v,await bal(ACC.INV)];ok(o.stock[0]===o.stock[1],'the inventory account is the stock');
  const neg=await admin`SELECT a.id FROM inv.stock_account a JOIN inv.movement m ON a.id IN (m.to_account_id,m.from_account_id) GROUP BY a.id HAVING sum(CASE WHEN m.to_account_id=a.id THEN m.qty ELSE -m.qty END)<0`;o.negative=neg.length;ok(neg.length===0,'nothing is below zero');
  const [s]=await admin`SELECT count(*)::int n FROM inv.transfer_line l WHERE (SELECT coalesce(sum(x.base_qty),0) FROM inv.transfer_event_line x WHERE x.transfer_line_id=l.id)>l.base_qty OR (SELECT coalesce(sum(x.value),0) FROM inv.transfer_event_line x WHERE x.transfer_line_id=l.id)>l.value`;ok(s.n===0,'no part arrived more than it left');
});

notRun('TF-15','Goods to another business, legal entity or franchise; serial numbers; a dispatch against a reservation; more than one sheet; a hosted database; a person on the DEV demo',['QG-006 and K-141 (b) ruled for transfers between businesses; the serial card; the reservation card; the train and the rights of the demo member']);
await finish('b04_tf_postgres');
