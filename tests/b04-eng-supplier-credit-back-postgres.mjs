// B04 engine, card ReverseSupplierCreditNote (Center K-223, migration 265): a supplier's credit note that was written wrong is taken back whole, receipt key b04_cb_postgres.
// Center K-223, K-221 (11), K-220, H-20.3, H-21.5, H-21.34. Real PostgreSQL, SYNTHETIC data only, a throwaway database migrated through the whole chain (tests/postgres.py B04 loop, key cb).
//   CB-01  structure: the functions, the new table, the registry; what one number and one paper may do.
//   CB-02  a credit note on an open bill: the bill asks for everything again, and the books are where they were before the note.
//   CB-03  a credit note with a rest: the supplier owes nothing any more; a rest that was used keeps the note where it is.
//   CB-04  afterwards: the goods can be credited again, with the same number and the same paper, one note at a time; the return can be taken back.
//   CB-05  what is refused: the request, a second time, a note that is none, another workspace, no right.
//   CB-06  another person's approval of exactly this reversal.
//   CB-07  a repeated request; two at once: two reversals, one and the use of the rest, one and the reversal of the return, two notes for one free number.
//   CB-08  the second line in the database.
//   CB-09  the page that asks for the approval; the books of everything above.
//   CB-10  NOT_RUN: what this card leaves, with its re-entry.
// Rows that are written directly and not by a command: as in tests/b04-eng-supplier-credit-postgres.mjs, whose world this suite uses.
// Usage: node tests/b04-eng-supplier-credit-back-postgres.mjs local <unix-socket-dir> <database>
import {createHash} from 'node:crypto';
import postgres from 'postgres';
import {harness,uuid,refusal,fmt,one,DAY,ROUTE_MEMBERS} from './lib-b04.mjs';
import {decideFor} from './lib-settings-flow.mjs';

const [, , , socketDir, database]=process.argv;
const H=await harness('b04cb',['buyer','head','clerk','setter','payer','payer2','third','other']);
const {admin,w,P,S,key,as,test,notRun,setup,finish}=H;
const sleep=ms=>new Promise(r=>setTimeout(r,ms)),sha=s=>createHash('sha256').update(s).digest('hex');
const value=async f=>{try{return await f();}catch(e){return fmt(e);}};
const nw=async f=>{let v;const x=await H.nw(async()=>(v=await f()));return {...x,v};};
const session=()=>postgres({host:socketDir,user:'postgres',database,max:1,onnotice:()=>{}});
const WRITES=['pur.receipt_evidence','inv.stock_issue','inv.disposition','inv.stock_lot','inv.movement','inv.stock_account','fin.cost_layer','fin.journal','fin.journal_line','ops.command_receipt','ops.occurrence','aud.audit_record','pol.effect_enforcement','inv.movement_reversal','pur.supplier_return','pur.supplier_return_line','fin.open_item'];
const worlds=await setup({a:[...ROUTE_MEMBERS,'buyer','head','clerk','setter','payer','payer2','third'],b:[...ROUTE_MEMBERS,'other']},
  {beforePin:async o=>{const r={};for(const a of ['AuthorizePurchase','RecordReceiptEvidence','RecordDirectPurchase','IssueStock','ApproveCountAdjustment','RecognizeSupplierCreditNote','ReverseSupplierCreditNote','RecordManualBankTender','AllocateOpenItem','ReverseTenderAllocation'])r[a]=await H.routePolicy(o.a,a);for(const a of ['AuthorizePurchase','IssueStock'])r['b'+a]=await H.routePolicy(o.b,a);return r;}});
const A=worlds.a,B=worlds.b,POL=worlds.extra.IssueStock.policyVersionId;
const call=(fn,pre)=>(who,X,q,ik=key(pre),conn=w)=>as(who,tx=>tx`SELECT * FROM ${tx('api')}.${tx(fn)}(${S(who)},${X.T}::uuid,${tx.json(q)},${ik})`.then(one),conn);
const receive=call('record_receipt_evidence','gr'),issue=call('issue_stock','is'),count=call('record_count','co'),adjust=call('approve_count_adjustment','ad'),giveBack=call('return_supplier_goods','sr');
const iso=(ms=0)=>new Date(Date.now()+ms).toISOString();

// ---------------------------------------------------------------- entities, businesses, sites, places
const entity=async X=>{const E=uuid(),L=uuid();
  await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
    VALUES (${E},${X.T},1,now(),now(),'Synthetic legal entity',NULL,'XTS','ACTIVE',${'le-'+E.slice(0,8)},'XX',now()-interval '600 days')`;
  await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${L},${X.T},'ENTITY',${E},now()-interval '600 days')`;return {E,L};};
const PROFILE=uuid();
await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${PROFILE},1,now(),now(),${'b04cb-'+PROFILE.slice(0,8)},
  ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
    parameters:{profile_key:'b04cb-'+PROFILE.slice(0,8),required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:uuid()}})},'READY')`;
await A.grant('owner','CreateSite');await B.grant('other','CreateSite');await A.grant('owner','CreateLocation');await B.grant('other','CreateLocation');
const FROM=new Date('2025-01-01T00:00:00Z');
const business=async(X,E)=>{const Bz=uuid(),SC=uuid();
  await admin.begin(async tx=>{
    await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key) VALUES (${Bz},${X.T},1,now(),now(),'Synthetic business',${PROFILE},'ACTIVE',${'setup-b04cb-'+Bz.slice(0,8)})`;
    await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to) VALUES (${uuid()},${X.T},1,now(),now(),${Bz},${E},${FROM},NULL)`;
    await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from,valid_to) VALUES (${SC},${X.T},'BUSINESS',${E},${Bz},${FROM},NULL)`;});
  return {id:Bz,scope:SC,E};};
const site=async(X,who,Bz)=>{const SI=uuid(),SC=uuid(),d=await decideFor(admin,X,P)(who,'CreateSite');
  await admin`INSERT INTO org.site (id,tenant_id,version,created_at,updated_at,business_id,site_code,name,site_kind,state,effective_from,actor_id,authority_decision_id,idempotency_key,payload_hash)
    VALUES (${SI},${X.T},1,now()-interval '10 minutes',now()-interval '10 minutes',${Bz.id},${'cb-'+SI.slice(0,8)},'Synthetic shop','SHOP','ACTIVE',now()-interval '10 minutes',${P[who]},${d},${'k-cb-'+SI.slice(0,8)},${'0'.repeat(64)})`;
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
for(const s of [SA,SA2,SB2,SX])for(const a of BASE)await grantAt(A,'head',a,s.scope);for(const a of BASE)await grantAt(B,'other',a,SB.scope);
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
const I={};for(const k of ['flour','rice','ghee','oil','tea','salt','sugar','milk','curd','paint','nuts','eggs','honey','spice'])I[k]=await regItem('setter',A.T,'Synthetic '+k,U.kg);const IB=await regItem('other',B.T,'Synthetic other tenant milk',UB);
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
const method=async(X,version,schema='c10.stock-valuation-method.r1',from='2025-01-01T00:00:00Z')=>{const id=uuid();await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
  await tx`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
    VALUES (${id},${X.T},'method_version_ref',${version},${X.R},${schema},${uuid()},${'d'.repeat(64)},${uuid()},${from},NULL)`;});return id;};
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
const paper=async(X,s,who,kind,intent,target,version,body)=>{const text=JSON.stringify(body),i=await as(who,tx=>tx`SELECT * FROM api.open_evidence_intent(${S(who)},${X.T}::uuid,${tx.json({scope_id:s.scope,intent_kind:intent,intent_key:'cb-'+uuid().slice(0,12),target_key:target,version_key:version,target_digest:sha(text),expires_at:iso(3_600_000)})}::jsonb,${key('int')})`.then(one));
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
const balance=async a=>(await admin`SELECT trim_scale(coalesce(sum(debit_base-credit_base),0))::text b FROM fin.journal_line WHERE account_id=${a}`)[0].b;
const pool=async(item,site=SA)=>(await admin`SELECT trim_scale(coalesce(sum(CASE WHEN m.to_account_id IS NOT NULL THEN m.qty ELSE -m.qty END),0))::text q, trim_scale(coalesce(sum(CASE WHEN m.to_account_id IS NOT NULL THEN c.base_value ELSE -c.base_value END),0))::text v
  FROM inv.movement m JOIN inv.stock_account a ON a.id=coalesce(m.to_account_id,m.from_account_id) JOIN org.location l ON l.id=a.location_id JOIN fin.cost_layer c ON c.movement_id=m.id WHERE a.item_id=${item} AND l.site_id=${site.id}`)[0];
const projection=async v=>(await admin`SELECT result_projection p FROM ops.command_receipt WHERE id=${v.command_receipt_id}`)[0].p;
const moves=async v=>admin`SELECT m.id, m.movement_slot slot, trim_scale(m.qty)::text q, m.to_account_id IS NOT NULL inb, m.occurred_at at, trim_scale(c.base_value)::text val FROM ops.command_receipt r JOIN inv.movement m ON m.occurrence_id=r.occurrence_id JOIN fin.cost_layer c ON c.movement_id=m.id WHERE r.id=${v.command_receipt_id} ORDER BY m.created_at`;
// the lines of all journals of one entry: account, side, amount
const ledger=async v=>(await admin`SELECT x.account_id a, trim_scale(x.debit_base)::text d, trim_scale(x.credit_base)::text c FROM ops.command_receipt r JOIN fin.journal j ON j.occurrence_id=r.occurrence_id JOIN fin.journal_line x ON x.journal_id=j.id WHERE r.id=${v.command_receipt_id} ORDER BY j.created_at, j.id, x.line_no`)
  .map(x=>(Object.entries(ACC).find(([,id])=>id===x.a)?.[0]??'?')+(x.d!=='0'?' D '+x.d:' C '+x.c)).sort();
const still=c=>!Object.keys(c).some(t=>WRITES.includes(t)),less=(a,b)=>String(Math.round((Number(a)-Number(b))*1e8)/1e8);
const detail=async f=>{try{await f();return 'OK';}catch(e){return [e.detail??null,e.hint??null];}};

ACC.AP=await account(A.T,EA.E,'2000','LIABILITY');await role('setter',A,EA,'SUPPLIER_PAYABLE',ACC.AP);
for(const a of ['ReturnSupplierGoods','ReverseStockMovement'])await A.grant('clerk',a);await A.grant('head','ReturnSupplierGoods');await A.grant('head','RecordDirectPurchase');await grantAt(A,'clerk','MatchSupplierInvoice',EA.L);await grantAt(A,'head','RecordCount',SA.scope);
{const r=await refusal(()=>as('owner',tx=>tx`SELECT api.register_action(${S('owner')},${A.T}::uuid,${A.R}::uuid,'ReverseStockMovement'::text,'NONMONETARY'::text)`));if(r!=='OK')throw new Error('register_action: '+r);}
await profile(BX,I.flour);await sleep(400);
// one delivery on an order of its own: {v, id, po, pol, lines:[receipt line], ev}
const bring=async(item,qty,price,{at='LA',lines,uom=U.kg}={})=>{const p=PL[at],o=await order((lines??[[item,qty,price]]).map(l=>[l[0],l[1],l[2],uom]),{E:p.E}),n=await note(o.id,p);
  const v=await receive(p.who,p.X,{po_id:o.id,actual_at:iso(-200),evidence_ids:[n],receipt_lines:(lines??[[item,qty,price]]).map((l,i)=>({po_line_id:o.l[i],qty_received:String(l[1]),uom_id:uom,location_id:l[4]??LOC[at],condition:'ACCEPTED',...(l[3]?{lot_code:l[3]}:{})}))});
  await sleep(5);return {v,id:v.result_id,po:o.id,pol:o.l,ev:n,lines:(await admin`SELECT id FROM pur.receipt_line WHERE parent_id=${v.result_id} ORDER BY line_no`).map(x=>x.id)};};
const back=(line,qty,over={})=>({original_line_id:line,qty:String(qty),uom_id:U.kg,condition:'DAMAGED',disposition:'RETURN_TO_SUPPLIER',...over});
const RT=async(d,lines,{at='LA',...over}={})=>({receipt_id:d.id,return_lines:lines,reason:'synthetic: the goods were not good',evidence_id:await sheet('SUPPLIER_RETURN',PL[at]),...over});
const rplan=q=>admin`SELECT api._supplier_return_plan(${A.T}::uuid,api._supplier_return_request(${admin.json(q)}::jsonb),clock_timestamp()) AS p`.then(r=>r[0].p);
const agree=async(q,{who='clerk',by=['rev1','rev2'],amount}={})=>{const p=await rplan(q),id=one(await as(who,tx=>tx`SELECT * FROM api.request_effect_approval(${S(who)},${A.T}::uuid,${A.R}::uuid,'ReturnSupplierGoods',${amount??p.amount},${p.currency},${p.effect_digest},${new Date(Date.now()+DAY)},NULL)`)).request_id;
  for(const r of by){const x=await refusal(()=>vote(r,A,id));if(x!=='OK'&&r===by[0])throw new Error('vote: '+x);}return id;};
const send=async(d,lines,over)=>{const q=await RT(d,lines,over);await agree(q);return giveBack('clerk',A,q);};
const bill=(d,qtys,price,no,conn,who='clerk')=>as(who,tx=>tx`SELECT * FROM api.match_supplier_invoice(${S(who)},${A.T}::uuid,${tx.json({po_id:d.po,supplier_id:SUP,invoice_number:no??'INV-CB-'+(++nn),invoice_date:iso().slice(0,10),currency:'XTS',receipt_ids:[d.id],
  invoice_lines:qtys.map((q,i)=>({po_line_id:d.pol[i],qty:String(q),unit_price:String([price].flat()[i]??price),tax_amount:'0',receipt_allocations:[{receipt_line_id:d.lines[i],quantity:String(q),uom_id:U.kg}]}))})},${key('inv')})`.then(one),conn);
const askBack=async(m,ev,more={})=>{const pl={movement_id:m,reason:'synthetic: written wrongly',evidence_id:ev,...more},ask=await as('clerk',tx=>tx`SELECT * FROM api.request_action(${S('clerk')},${A.T}::uuid,${A.R}::uuid,'ReverseStockMovement'::text,${tx.json(pl)}::jsonb,'synthetic correction'::text,'{}'::uuid[],NULL::bigint,${new Date(Date.now()+DAY)}::timestamptz,${key('ask')}::text)`.then(one));let d;
  for(const who of ['rev1','rev2']){const [i]=await admin`SELECT r.version::int v, r.payload_hash::text h, s.id stage, s.stage_key sk, coalesce(s.policy_version_id,s.default_route_id) route FROM pol.action_request r JOIN pol.approval_stage_assignment s ON (s.tenant_id,s.request_id)=(r.tenant_id,r.id) WHERE r.id=${ask.request_id} ORDER BY s.stage_order LIMIT 1`;
    d=await as(who,tx=>tx`SELECT * FROM api.review_action(${S(who)},${A.T}::uuid,${ask.request_id}::uuid,'APPROVE','synthetic independent review','{}'::uuid[],${i.v}::bigint,${i.sk},${i.h},${i.route}::uuid,${i.stage}::uuid,${key('rv')})`.then(one));}
  const q={...pl,review_id:d.review_id};return (ik=key('rev'),conn=w)=>as('clerk',tx=>tx`SELECT * FROM api.reverse_stock_movement(${S('clerk')},${A.T}::uuid,${tx.json(q)},${ik})`.then(one),conn);};

// ---------------------------------------------------------------- money: the advance account, a bank account, a payment (C-261), its use (C-202)
const ACT='RecognizeSupplierCreditNote',PAY='RecordManualBankTender',USE='AllocateOpenItem',BACK='ReverseTenderAllocation',NOAP='C1E01:enforcement_held:APPROVAL_INVALID',SAME='23514:payment_same_person';
ACC.ADV=await account(A.T,EA.E,'1500');await role('setter',A,EA,'SUPPLIER_ADVANCE',ACC.ADV);ACC.BANK=await account(A.T,EA.E,'1010');
for(const a of [ACT,PAY,USE,BACK]){for(const k of ['payer','payer2'])await A.grant(k,a);for(const k of ['payer','payer2'])await grantAt(A,k,a,EA.L);await A.grant('clerk',a);}
await grantAt(A,'payer',ACT,EA2.L);await grantAt(A,'clerk',ACT,EA.L);
for(const k of ['payer','payer2','rev2'])for(const a of ['OpenEvidenceIntent','RegisterBankPaymentEvidence']){await grantAt(A,k,a,EA.L);await grantAt(A,k,a,EA2.L);}
for(const a of [ACT]){await B.grant('other',a);await grantAt(B,'other',a,EB.L);}
for(const k of ['rev2','third'])await A.grant(k,ACT);await A.grant('third','ReviewAction');await A.grant('setter','RegisterBankAccount');await grantAt(A,'setter','RegisterBankAccount',EA.L);
await as('owner',tx=>tx`SELECT api.register_action(${S('owner')},${A.T}::uuid,${A.R}::uuid,'RegisterBankAccount'::text,'NONMONETARY'::text)`);
const reviewed=async(who,action,q)=>{const ask=await as(who,tx=>tx`SELECT * FROM api.request_action(${S(who)},${A.T}::uuid,${A.R}::uuid,${action}::text,${tx.json(q)}::jsonb,'synthetic'::text,'{}'::uuid[],NULL::bigint,${new Date(Date.now()+DAY)}::timestamptz,${key('ask')}::text)`.then(one));let d;
  for(const r of ['rev1','rev2']){const [i]=await admin`SELECT r.version::int v, r.payload_hash::text h, s.id stage, s.stage_key sk, coalesce(s.policy_version_id,s.default_route_id) route FROM pol.action_request r JOIN pol.approval_stage_assignment s ON (s.tenant_id,s.request_id)=(r.tenant_id,r.id) WHERE r.id=${ask.request_id} ORDER BY s.stage_order LIMIT 1`;
    d=await as(r,tx=>tx`SELECT * FROM api.review_action(${S(r)},${A.T}::uuid,${ask.request_id}::uuid,'APPROVE','synthetic independent review','{}'::uuid[],${i.v}::bigint,${i.sk},${i.h},${i.route}::uuid,${i.stage}::uuid,${key('rv')})`.then(one));}
  return {...q,review_id:d.review_id};};
const bq=await reviewed('setter','RegisterBankAccount',{entity_id:EA.E,account_alias:'bank-cb',currency:'XTS',masked_reference:'**** 0001',ledger_account_id:ACC.BANK});
const BANK=(await as('setter',tx=>tx`SELECT * FROM api.register_bank_account(${S('setter')},${A.T}::uuid,${tx.json(bq)},${key('ba')})`.then(one))).result_id;
const ENT=(e=EA,X=A)=>({X,s:{scope:e.L}});
const approve=async(who,action,p,{by=['rev1','rev2'],amount}={})=>{const id=one(await as(who,tx=>tx`SELECT * FROM api.request_effect_approval(${S(who)},${A.T}::uuid,${A.R}::uuid,${action},${amount??p.approval_amount??p.amount},${p.currency},${p.effect_digest},${new Date(Date.now()+DAY)},NULL)`)).request_id;
  for(const r of by){const x=await refusal(()=>vote(r,A,id));if(x!=='OK'&&r===by[0])throw new Error('vote: '+x);}return id;};
const pay=async(pairs,{who='payer',by,conn=w,wait}={})=>{await sleep(80);const t={bank_account_id:BANK,party_id:SUP,amount:String(pairs.reduce((n,[,a])=>n+Number(a),0)),currency:'XTS',direction:'OUTFLOW',actual_at:iso(-50),external_ref:'TXN-'+(++nn)};
  const ev=await paper(A,{scope:EA.L},who,'BANK_PAYMENT_ADVICE','BANK_PAYMENT','bank_payment','c261-r1',{schema:'c261.bank-payment-advice.synthetic.r1',label:'SYNTHETIC bank document (NOT OPERATIONAL)',bank_account_id:t.bank_account_id,external_ref:t.external_ref,amount:t.amount,currency:t.currency,actual_at:t.actual_at});
  const q={...t,evidence_id:ev,allocations:pairs.map(([open_item_id,a])=>({open_item_id,amount:String(a)}))},[{p}]=await admin`SELECT api._manual_bank_tender_plan(${A.T}::uuid,api._manual_bank_tender_request(${admin.json(q)}::jsonb)) p`;await approve(who,PAY,p,{by});
  const go=c=>as(who,tx=>tx`SELECT * FROM api.record_manual_bank_tender(${S(who)},${A.T}::uuid,${tx.json(q)},${key('pay')})`.then(one),c);return wait?go:projection(await go(conn));};
const position=(id,X=A)=>admin.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${X.T},true)`;await tx`SET LOCAL ROLE c10_definer`;return (await tx`SELECT api._open_item_position(${X.T}::uuid,${id}::uuid) r`)[0].r;});
const owes=async id=>(await position(id)).outstanding;
const useQ=(open_item_id,credit,amount,over={})=>({open_item_id,supplier_credit_id:credit,amount:String(amount),currency:'XTS',...over});
const usePlan=async q=>(await admin`SELECT api._advance_use_plan(${A.T}::uuid,api._open_item_allocation_request(${admin.json(q)}::jsonb)) p`)[0].p;
const useIt=(who,q,ik=key('use'),conn=w)=>as(who,tx=>tx`SELECT * FROM api.allocate_open_item(${S(who)},${A.T}::uuid,${tx.json(q)},${ik})`.then(one),conn);

// ---------------------------------------------------------------- the credit note
const credit=call('recognize_supplier_credit_note','cn'),CREDITS=['pur.supplier_credit_note','pur.supplier_credit_line','fin.open_item_allocation'];
const quiet=c=>still(c)&&!Object.keys(c).some(t=>CREDITS.includes(t));
const facts=(over={})=>({schema:'c298.supplier-credit-note.synthetic.r1',label:'SYNTHETIC credit note of a supplier (NOT OPERATIONAL)',supplier_id:SUP,supplier_credit_number:'CB-X-'+(++nn),amount:'200',currency:'XTS',actual_at:iso(-10),...over});
const cnPaper=(body,{who='payer',E=EA,X=A}={})=>paper(X,{scope:E.L},who,'SUPPLIER_CREDIT_NOTE','SUPPLIER_CREDIT','supplier_credit','c298-r1',body);
// a delivery that was billed whole and of which some went back: the bill's id and open item, the return's lines
const returned=async(v)=>({rid:v.result_id,rl:(await admin`SELECT id FROM pur.supplier_return_line WHERE return_id=${v.result_id} ORDER BY line_no`).map(x=>x.id)});
const billed=async v=>{const p=await projection(v);return {inv:v.result_id,item:p.open_item_ids[0],il:(await admin`SELECT id FROM pur.invoice_match_line WHERE parent_id=${v.result_id} ORDER BY line_no`).map(x=>x.id)};};
const sent=async(item,qty,price,n,o)=>{const d=await bring(item,qty,price,o),b=await billed(await bill(d,[qty],price)),v=await send(d,[back(d.lines[0],n)]);return {d,...b,...await returned(v),v};};
// r: what went back; lines: [index of the returned line, quantity, bill line]; over: the request; doc: the paper, when it says something else
const CQ=async(r,amount,lines,{doc={},who='payer',E=EA,...over}={})=>{const f=facts({amount:String(amount),...(over.supplier_credit_number?{supplier_credit_number:over.supplier_credit_number}:{}),...doc});
  return {supplier_return_id:r.rid,original_supplier_document_id:r.inv,supplier_credit_number:f.supplier_credit_number,currency:'XTS',amount:String(amount),actual_at:f.actual_at,evidence_id:over.evidence_id??await cnPaper(f,{who,E}),basis_kind:'INVOICE',
    credit_lines:lines.map(([i,q,l])=>({return_line_id:r.rl[i],qty:String(q),...(l?{original_invoice_line_id:l}:{})})),...over};};
const cplan=q=>admin`SELECT api._supplier_credit_plan(${A.T}::uuid,api._supplier_credit_request(${admin.json(q)}::jsonb)) p`.then(r=>r[0].p);
const settle=async(q,{who='payer',by,conn}={})=>{await approve(who,ACT,await cplan(q),{by});return credit(who,A,q,key('cn'),conn);};
const no=async(o,ok,label,q,want,who='payer')=>{const x=await nw(()=>credit(who,A,q));o[label]=x.out;ok(x.out.startsWith(want)&&quiet(x.changed),label+': '+want+' | '+x.out);};

// ---------------------------------------------------------------- taking a credit note back
const REV='ReverseSupplierCreditNote',GONE='pur.supplier_credit_reversal',revert=call('reverse_supplier_credit_note','cb');
for(const k of ['payer','payer2','clerk','rev2','third'])await A.grant(k,REV);for(const k of ['payer','payer2','clerk'])await grantAt(A,k,REV,EA.L);await B.grant('other',REV);await grantAt(B,'other',REV,EB.L);
for(const k of ['payer','clerk'])await A.grant(k,'ReviewAction');await A.grant('setter',ACT);await grantAt(A,'setter',ACT,EA.L);   // the setter may write a credit note, and may not take one back
const silent=c=>quiet(c)&&!Object.keys(c).includes(GONE);
const RQB=(id,reason='synthetic: the wrong goods were typed')=>({supplier_credit_note_id:id,reason});
const bplan=q=>admin`SELECT api._supplier_credit_reversal_plan(${A.T}::uuid,api._supplier_credit_reversal_request(${admin.json(q)}::jsonb)) p`.then(r=>r[0].p);
const undo=async(id,{who='payer2',by,conn,reason}={})=>{const q=RQB(id,reason);await approve(who,REV,await bplan(q),{by});return revert(who,A,q,key('cb'),conn);};
const noBack=async(o,ok,label,q,want,who='payer2',X=A)=>{const x=await nw(()=>revert(who,X,q));o[label]=x.out;ok(x.out.startsWith(want)&&silent(x.changed),label+': '+want+' | '+x.out);};
const books=async()=>({GRNI:await balance(ACC.GRNI),AP:await balance(ACC.AP),ADV:await balance(ACC.ADV)}),same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const race=async(f,g)=>{const s1=session(),s2=session();try{return (await Promise.all([refusal(()=>f(s1)),refusal(()=>g(s2))]));}finally{await s1.end();await s2.end();}};
const evidenceOf=async r=>(await admin`SELECT evidence_id e FROM pur.supplier_return WHERE id=${r.rid}`)[0].e;

// ======================================================================== structure
await test('CB-01',async(o,ok)=>{
  const fn=async sig=>(await admin`SELECT p.prosecdef def, p.provolatile vol, pg_get_userbyid(p.proowner) owner, p.proconfig::text cfg, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') wr, has_function_privilege('c10_app_reader',p.oid,'EXECUTE') rd, has_function_privilege('c10_definer',p.oid,'EXECUTE') df,
      EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) pub FROM pg_proc p WHERE p.oid=${sig}::regprocedure`)[0];
  for(const [sig,def,vol,wr] of [['api.reverse_supplier_credit_note(text,uuid,jsonb,text)',true,'v',true],['api._supplier_credit_reversal_plan(uuid,jsonb)',true,'v',false],['api._supplier_credit_reversal_request(jsonb)',false,'i',false],
    ['api.recognize_supplier_credit_note(text,uuid,jsonb,text)',true,'v',true],['api._supplier_credit_plan(uuid,jsonb)',true,'v',false]]){const f=o[sig]=await fn(sig);
    ok(f.def===def&&(!def||f.owner==='c10_definer')&&f.cfg==='{"search_path=pg_catalog, pg_temp"}'&&f.wr===wr&&!f.rd&&f.df&&!f.pub&&f.vol===vol,sig+': '+(wr?'the writer only':'private'));}
  const [r]=await admin`SELECT c.relrowsecurity AND c.relforcerowsecurity rls, has_table_privilege('c10_definer',c.oid,'INSERT') ins, has_table_privilege('c10_definer',c.oid,'UPDATE') upd, has_table_privilege('c10_definer',c.oid,'DELETE') del, has_table_privilege('c10_app_writer',c.oid,'INSERT') app, has_table_privilege('c10_app_reader',c.oid,'SELECT') rd FROM pg_class c WHERE c.oid=${GONE}::regclass`;
  o.table=r;ok(r.rls&&r.ins&&!r.upd&&!r.del&&!r.app&&!r.rd,'the reversal is written once, by the definer only');
  const [k]=await admin`SELECT g.subject_kind k, g.state s, g.handler h, g.first_owner_default f, w.work_class w, w.handlers hs FROM iam.grantable_action g JOIN sas.action_work_class w USING (action_key) WHERE g.action_key=${REV}`;o.key=k;
  ok(k.k==='MONETARY'&&k.s==='SUPPORTED'&&k.h==='reverse_supplier_credit_note'&&k.f===false&&k.w==='MANDATORY'&&k.hs.join()==='reverse_supplier_credit_note','the right exists, nobody has it by default');
  const x=o.direct=await refusal(()=>admin`INSERT INTO pur.supplier_credit_reversal (id,tenant_id,credit_id,occurrence_id,review_id,reason,posted_at,advance_journal_id) VALUES (${uuid()},${A.T},${uuid()},${uuid()},${uuid()},'x',now(),${uuid()})`);ok(x.startsWith('55000:HELD: pur.supplier_credit_reversal'),'nobody writes one beside the command | '+x);
});

// ======================================================================== the bill asks for everything again
await test('CB-02',async(o,ok)=>{
  const r=await sent(I.flour,10,50,4),b0=await books(),stock=await onBooks(I.flour),v=await settle(await CQ(r,200,[[0,4]]));ok(await owes(r.item)==='300','the credit note took 200 off the 500');
  const q=RQB(v.result_id),p=o.plan=await bplan(q);ok(p.amount==='200'&&p.bill_amount==='200'&&p.advance_amount==='0'&&p.bill_outstanding_after==='500'&&p.approval_amount==='200'&&p.recorded_by===P.payer&&p.paper_by===P.payer&&p.bills_entered_by.join()===P.clerk,'the plan: the bill asks for 500 again');
  await approve('payer2',REV,p);let u;const x=await nw(async()=>{u=await revert('payer2',A,q);});o.changed=x.changed;ok(x.out==='OK','it is taken back | '+x.out);
  ok(x.changed[GONE]===1&&x.changed['fin.open_item_allocation']===1&&x.changed['fin.journal']===1&&x.changed['fin.journal_line']===2&&!x.changed['pur.supplier_credit_note']&&!x.changed['pur.supplier_credit_line']&&!x.changed['fin.open_item']&&!x.changed['inv.movement']&&x.changed['ops.command_receipt']===1&&x.changed['aud.audit_record']===1&&x.changed['pol.effect_enforcement']===1,'one opposite journal, one opposite entry; the note itself stays as it was written');
  o.books=await ledger(u);ok(o.books.join()==='AP C 200,GRNI D 200'&&same(await books(),b0)&&await owes(r.item)==='500'&&await onBooks(I.flour)===stock,'the books and the bill are where they were before the note, the shelf did not change | '+o.books);
  const pr=o.projection=await projection(u);ok(pr.supplier_credit_reversal_id===u.result_id&&pr.supplier_credit_note_id===v.result_id&&pr.bill_outstanding_after==='500'&&pr.bill_amount==='200'&&pr.advance_amount==='0'&&pr.journal_ids.length===1&&pr.reason===q.reason,'the answer says it');
  const [n]=await admin`SELECT r.reason, d.reviewer_id by_, j.original_journal_id=c.journal_id opp, a.original_allocation_id=z.id link, a.amount=z.amount amt, a.supplier_credit_id=c.id cn, r.posted_at=j.posted_at ts FROM pur.supplier_credit_reversal r JOIN pur.supplier_credit_note c ON c.id=r.credit_id JOIN pol.review_decision d ON d.id=r.review_id JOIN fin.journal j ON j.id=r.journal_id
      JOIN fin.open_item_allocation a ON a.id=r.allocation_id JOIN fin.open_item_allocation z ON z.supplier_credit_id=c.id AND z.original_allocation_id IS NULL WHERE r.id=${u.result_id}`;o.row=n;ok(n.reason===q.reason&&[P.rev1,P.rev2].includes(n.by_)&&n.opp&&n.link&&n.amt&&n.cn&&n.ts,'every opposite names what it takes back, and the row names the approver');
  const m=await pay([[r.item,500]]);ok(m.tender_id&&await owes(r.item)==='0','and the whole bill can be paid');
  // a note on a bill that was paid in part since: the bill asks for what was not paid
  const s=await sent(I.flour,10,50,4),sv=await settle(await CQ(s,200,[[0,4]]));await pay([[s.item,120]]);await undo(sv.result_id);ok(await owes(s.item)==='380','120 of 500 are paid, 380 are asked for');
});

// ======================================================================== the rest that the supplier owed
await test('CB-03',async(o,ok)=>{
  const r=await sent(I.flour,10,50,4);await pay([[r.item,400]]);const b0=await books(),v=await settle(await CQ(r,200,[[0,4]])),adv=(await projection(v)).advance_open_item_id;ok(await owes(r.item)==='0'&&await owes(adv)==='100','100 off the bill, 100 owed by the supplier');
  const u=await undo(v.result_id),pu=await projection(u);o.books=await ledger(u);ok(o.books.join()==='ADV C 100,AP C 100,GRNI D 100,GRNI D 100'&&pu.journal_ids.length===2&&pu.advance_amount==='100'&&same(await books(),b0),'two opposites, and every account is where it was | '+o.books);
  const pos=o.rest=await position(adv);ok(pos.state==='TAKEN_BACK'&&pos.outstanding==='0'&&await owes(r.item)==='100','the supplier owes nothing any more, the bill asks for the 100 that were not paid');
  const d=await bring(I.rice,2,40),b=await billed(await bill(d,[2],40)),x=await nw(()=>useIt('payer',useQ(b.item,v.result_id,10)));o.use=x.out;ok(x.out==='23514:allocate_open_item_above_advance'&&silent(x.changed),'no later bill is paid with it | '+x.out);
  // a bill that was paid whole: only a rest
  const w=await sent(I.flour,10,50,2);await pay([[w.item,500]]);const wv=await settle(await CQ(w,100,[[0,2]])),wu=await undo(wv.result_id);o.whole=await ledger(wu);const [n]=await admin`SELECT journal_id IS NULL a, allocation_id IS NULL b, advance_journal_id IS NOT NULL c FROM pur.supplier_credit_reversal WHERE id=${wu.result_id}`;
  ok(o.whole.join()==='ADV C 100,GRNI D 100'&&n.a&&n.b&&n.c&&await owes(w.item)==='0','the bill stays paid, only what the supplier owed goes | '+o.whole);
  // used: it stays
  const t=await sent(I.flour,10,50,2);await pay([[t.item,500]]);const tv=await settle(await CQ(t,100,[[0,2]])),q=useQ(b.item,tv.result_id,30);await approve('payer',USE,await usePlan(q));await useIt('payer',q);
  await noBack(o,ok,'30 of its 100 paid a later bill',RQB(tv.result_id),'55000:HELD: SUPPLIER_CREDIT_USED_HELD');ok((await detail(()=>bplan(RQB(tv.result_id))))[0]==='30'&&await owes((await projection(tv)).advance_open_item_id)==='70','and the answer says how much');
  // the month is closed: nothing is written, and it goes when the month is open again (no command of a user closes a month yet, so the month is closed by hand inside a transaction that is rolled back)
  const m=await sent(I.flour,10,50,2),mv=await settle(await CQ(m,100,[[0,2]])),mq=RQB(mv.result_id),ROLL=new Error('rollback');await approve('payer2',REV,await bplan(mq));const left=await owes(m.item),c0=await H.census();let closed;
  await as('payer2',async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE fin.fiscal_period SET state='CLOSED' WHERE tenant_id=${A.T} AND entity_id=${EA.E}`;await tx`SET LOCAL session_replication_role=origin`;
    closed=await refusal(()=>tx.savepoint(z=>z`SELECT * FROM api.reverse_supplier_credit_note(${S('payer2')},${A.T}::uuid,${z.json(mq)}::jsonb,${key('cb')})`.then(()=>'OK')));throw ROLL;},admin).catch(e=>{if(e!==ROLL)throw e;});
  o.closed=closed;ok(/^[0-9A-Z]{5}:journal_period_not_open/.test(closed)&&Object.keys(H.delta(c0,await H.census())).length===0&&await owes(m.item)===left,'a closed month: refused, nothing written, the bill as it was | '+closed);
  ok((await revert('payer2',A,mq)).replayed===false&&await owes(m.item)==='500','the month is open: it goes');
});

// ======================================================================== afterwards
let LAST;
await test('CB-04',async(o,ok)=>{
  const r=await sent(I.salt,20,20,10),q=await CQ(r,60,[[0,3]],{supplier_credit_number:'CB 100-7'}),v1=await settle(q);await no(o,ok,'the number stands',await CQ(r,40,[[0,2]],{supplier_credit_number:'cb 100-7'}),'23505:supplier_credit_duplicate');
  ok((await detail(async()=>cplan(await CQ(r,160,[[0,8]]))))[1]==='7','3 of the 10 are credited: 7 are left');await undo(v1.result_id);ok((await cplan(await CQ(r,200,[[0,10]]))).amount==='200','taken back: all 10 can be credited');
  // the very same request: the same number and the same paper, by a new approval
  const p2=o.plan=await cplan(q);ok(p2.takes_place_of===v1.result_id,'the plan says whose place it takes');await no(o,ok,'the first approval does not serve again',q,NOAP);await approve('payer',ACT,p2);const v2=await credit('payer',A,q),pr=await projection(v2);
  const [n]=await admin`SELECT a.takes_place_of=b.id t, a.evidence_id=b.evidence_id e, a.supplier_credit_number=b.supplier_credit_number n FROM pur.supplier_credit_note a, pur.supplier_credit_note b WHERE a.id=${v2.result_id} AND b.id=${v1.result_id}`;ok(n.t&&n.e&&n.n&&pr.takes_place_of===v1.result_id&&await owes(r.item)==='340','the same paper stands again, and the row says for which one');
  await no(o,ok,'the number stands again',await CQ(r,40,[[0,2]],{supplier_credit_number:'CB 100-7'}),'23505:supplier_credit_duplicate');
  // twice: a chain, and another paper with the same number
  await undo(v2.result_id);const q3=await CQ(r,40,[[0,2]],{supplier_credit_number:'cb  100-7'}),v3=await settle(q3);LAST=v3;const chain=o.chain=(await admin`SELECT count(*)::int n, count(*) FILTER (WHERE takes_place_of IS NULL)::int first, count(*) FILTER (WHERE id=${v3.result_id} AND takes_place_of=${v2.result_id})::int last FROM pur.supplier_credit_note WHERE api._invoice_number_key(supplier_credit_number)=api._invoice_number_key('CB 100-7')`)[0];
  ok(chain.n===3&&chain.first===1&&chain.last===1&&await owes(r.item)==='360','the third one takes the place of the second');
  // a number that resembles one that was taken back is asked about nothing
  const s=await settle(await CQ(r,20,[[0,1]],{supplier_credit_number:'SIM 2-8'}));await no(o,ok,'it resembles one that stands',await CQ(r,20,[[0,1]],{supplier_credit_number:'SIM-28'}),'55000:HELD: SUPPLIER_CREDIT_NUMBER_SIMILAR_HELD');await undo(s.result_id);const sv=await settle(await CQ(r,20,[[0,1]],{supplier_credit_number:'SIM-28'}));ok((await admin`SELECT takes_place_of t FROM pur.supplier_credit_note WHERE id=${sv.result_id}`)[0].t===null,'that one was taken back: another number, and nobody\'s place');
  // the price of what is left: the last piece still closes the line
  const d=await bring(I.tea,7,'1.00000001'),b=await billed(await bill(d,[7],'1.00000001')),g0=await balance(ACC.GRNI),f={...b,...await returned(await send(d,[back(d.lines[0],1)]))};const h1=await settle(await CQ(f,'0.50000001',[[0,'0.5']]));await settle(await CQ(f,'0.5',[[0,'0.5']]));await undo(h1.result_id);
  o.piece=(await detail(async()=>cplan(await CQ(f,5,[[0,'0.5']]))))[0];ok(o.piece==='0.50000001','the first half came back, and it costs what it cost | '+o.piece);await settle(await CQ(f,o.piece,[[0,'0.5']]));ok(await balance(ACC.GRNI)===g0,'the account of the delivery closes');
  // the return behind it
  const t=await sent(I.salt,10,20,5),tv=await settle(await CQ(t,40,[[0,2]])),tw=await settle(await CQ(t,60,[[0,3]])),go=await askBack((await moves(t.v))[0].id,await evidenceOf(t));await undo(tv.result_id);const x=await nw(()=>go());o.one=x.out;ok(x.out.startsWith('55000:HELD: CREDITED_RETURN_REVERSAL_HELD')&&silent(x.changed),'one of its two notes still stands: the return stays | '+x.out);
  await undo(tw.result_id);const y=await nw(()=>go());o.back=y.out;ok(y.out==='OK'&&await owes(t.item)==='200','no note stands: the goods can come back | '+y.out);await no(o,ok,'and then there is nothing to credit',await CQ(t,40,[[0,2]]),'23514:supplier_credit_return_reversed');
});

// ======================================================================== what is refused
await test('CB-05',async(o,ok)=>{
  const r=await sent(I.salt,10,20,5),v=await settle(await CQ(r,100,[[0,5]])),g=RQB(v.result_id);
  for(const [n,q,want] of [['nothing',null,'request'],['a list',[g],'request'],['a key that is none',{...g,amount:'1'},'amount'],['no credit note',{reason:'x'},'supplier_credit_note_id'],['an id that is none',{...g,supplier_credit_note_id:'x'},'supplier_credit_note_id'],['no reason',{supplier_credit_note_id:v.result_id},'reason'],
    ['an empty reason',{...g,reason:''},'reason'],['a blank reason',{...g,reason:'\u00a0'},'reason'],['a reason with an edge',{...g,reason:' x'},'reason'],['a reason of two lines',{...g,reason:'a\nb'},'reason'],['a reason that turns the letters round',{...g,reason:'a\u202eb'},'reason'],['a reason of 201 letters',{...g,reason:'x'.repeat(201)},'reason']]){
    const x=await detail(()=>revert('payer2',A,q)),y=await refusal(()=>revert('payer2',A,q));o[n]=x[0];ok(y==='23514:reverse_supplier_credit_note_request_invalid'&&String(x[0]).startsWith(want),n+': '+want+' | '+x[0]);}
  o.key=(await detail(()=>revert('payer2',A,g,'')))[0];ok(o.key==='idempotency_key','a request without a key | '+o.key);
  await noBack(o,ok,'a credit note that is none',RQB(uuid()),'42501:');await noBack(o,ok,'another workspace',g,'42501:','other',B);await noBack(o,ok,'without the right',g,'42501:','buyer');await noBack(o,ok,'the right to write one is not the right to take it back',g,o['without the right'],'setter');
  await undo(v.result_id);await noBack(o,ok,'a second time',g,'23505:supplier_credit_already_reversed');ok(await owes(r.item)==='200','the bill asks for 200, once');
});

// ======================================================================== another person
await test('CB-06',async(o,ok)=>{
  const r=await sent(I.salt,20,20,10),v=await settle(await CQ(r,40,[[0,2]],{who:'rev2'}),{by:['rev1','third']}),q=RQB(v.result_id);await noBack(o,ok,'nobody approved it',q,NOAP);const p=await bplan(q);ok(p.paper_by===P.rev2&&p.recorded_by===P.payer,'the plan names who had a hand in it');
  await approve('payer2',REV,p,{by:['rev1']});await noBack(o,ok,'one of the two',q,NOAP);
  for(const [w,l] of [['rev2','registered its paper'],['payer','recorded the credit note'],['clerk','entered the bill']]){await approve('payer2',REV,p,{by:['rev1',w]});await noBack(o,ok,'the one who '+l+' is one of them',q,SAME);}
  const other=await settle(await CQ(r,40,[[0,2]]));await approve('payer2',REV,await bplan(RQB(other.result_id)),{by:['rev1','third']});await noBack(o,ok,'the approval of another one',q,SAME);await noBack(o,ok,'another reason than was approved',RQB(other.result_id,'synthetic: another reason'),NOAP);
  await approve('payer2',REV,p,{by:['rev1','third']});ok((await revert('payer2',A,q)).replayed===false&&(await revert('payer2',A,RQB(other.result_id))).replayed===false,'two others did, each for its own');
  // whoever recorded the credit note may take it back, with others who approve it
  const mine=await settle(await CQ(r,40,[[0,2]]));ok((await undo(mine.result_id,{who:'payer'})).replayed===false,'the one who wrote it asks for it, two others agree');
  // a worth of eight places: the approval carries six, and it is the highest value covered
  const t=await sent(I.tea,1,'1.00000001',1),tv=await settle(await CQ(t,'1.00000001',[[0,1]])),tp=await bplan(RQB(tv.result_id));ok(tp.approval_amount==='1.000001'&&tp.amount==='1.00000001','the amount of the approval goes up | '+tp.approval_amount);await undo(tv.result_id);
});

// ======================================================================== again, and at the same time
await test('CB-07',async(o,ok)=>{
  const r=await sent(I.ghee,20,10,10),v=await settle(await CQ(r,20,[[0,2]])),q=RQB(v.result_id);await approve('payer2',REV,await bplan(q));const ik=key('cb'),u=await revert('payer2',A,q,ik),x=await nw(()=>revert('payer2',A,{...q,supplier_credit_note_id:q.supplier_credit_note_id.toUpperCase()},ik));
  ok(x.v?.replayed===true&&x.v.result_id===u.result_id&&x.v.audit_seq===u.audit_seq&&silent(x.changed),'a repeated request changes nothing and answers the same');o.other=await refusal(()=>revert('payer2',A,{...q,reason:'other'},ik));o.who=await refusal(()=>revert('payer',A,q,ik));
  ok(o.other==='23505:idempotency_key_reused_with_different_payload'&&o.who==='23505:idempotency_key_reused_by_another_actor','the key is of one request and one person');
  // two reversals of one note
  for(let i=0;i<3;i++){const n=await settle(await CQ(r,20,[[0,2]])),a=RQB(n.result_id,'one'),b=RQB(n.result_id,'two');for(const z of [a,b])await approve('payer2',REV,await bplan(z));const c=await race(s=>revert('payer2',A,a,key('cb'),s),s=>revert('payer2',A,b,key('cb'),s));(o.two??=[]).push(c.join('|'));ok(c.filter(z=>z==='OK').length===1&&c.some(z=>z==='23505:supplier_credit_already_reversed'),'one of the two | '+c);}
  ok(await owes(r.item)==='200','the bill was opened once each time');
  // a reversal and the use of its rest
  for(let i=0;i<4;i++){const t=await sent(I.ghee,10,10,5);await pay([[t.item,100]]);const n=await settle(await CQ(t,50,[[0,5]])),d=await bring(I.rice,1,40),bi=await billed(await bill(d,[1],40)),uq=useQ(bi.item,n.result_id,40),a=RQB(n.result_id);await approve('payer',USE,await usePlan(uq));await approve('payer2',REV,await bplan(a));
    const c=await race(s=>revert('payer2',A,a,key('cb'),s),s=>useIt('payer',uq,key('use'),s));(o.use??=[]).push(c.join('|'));ok(c.filter(z=>z==='OK').length===1&&!c.some(z=>z.startsWith('40P01'))&&(c[0].startsWith('55000:HELD: SUPPLIER_CREDIT_USED_HELD')||c[1]==='23514:allocate_open_item_above_advance'),'the rest is used, or the note is taken back | '+c);}
  // whatever is credited of this delivery at the same moment, on another of its bills too, is read as one: the reversal waits for the delivery
  const w=await settle(await CQ(r,20,[[0,2]])),wq=RQB(w.result_id);await approve('payer2',REV,await bplan(wq));const s1=session(),s2=session();
  try{await s2`SET lock_timeout='700ms'`;await s1.begin(async tx=>{await tx`SELECT pg_advisory_xact_lock(hashtextextended('pur.receipt_post:'||${A.T}::text||':'||(SELECT e.occurrence_id FROM pur.supplier_return z JOIN pur.receipt_evidence e ON e.id=z.receipt_id WHERE z.id=${r.rid})::text,0))`;o.waits=await refusal(()=>revert('payer2',A,wq,key('cb'),s2));});}finally{await s1.end();await s2.end();}
  ok(o.waits.startsWith('55P03:')&&(await revert('payer2',A,wq)).replayed===false,'it waits, and goes when the delivery is free | '+o.waits);
  // a reversal and the reversal of the return behind it: the return only after the note
  for(let i=0;i<4;i++){const t=await sent(I.ghee,10,10,5),n=await settle(await CQ(t,50,[[0,5]])),a=RQB(n.result_id);await approve('payer2',REV,await bplan(a));const go=await askBack((await moves(t.v))[0].id,await evidenceOf(t)),c=await race(s=>revert('payer2',A,a,key('cb'),s),s=>go(key('rev'),s));(o.reversal??=[]).push(c.join('|'));
    ok(c[0]==='OK'&&(c[1]==='OK'||c[1].startsWith('55000:HELD: CREDITED_RETURN_REVERSAL_HELD')||c[1].startsWith('55P03:')),'the return follows the note, or stays | '+c);}
  // two notes for one number that is free again: one takes the place
  const e1=await sent(I.ghee,4,10,2),e2=await sent(I.ghee,4,10,2),f=await settle(await CQ(e1,20,[[0,2]],{supplier_credit_number:'FREE 5'}));await undo(f.result_id);const n1=await CQ(e1,20,[[0,2]],{supplier_credit_number:'FREE 5'}),n2=await CQ(e2,20,[[0,2]],{supplier_credit_number:'FREE 5'});for(const z of [n1,n2])await approve('payer',ACT,await cplan(z));
  const c=o.place=await race(s=>credit('payer',A,n1,key('cn'),s),s=>credit('payer',A,n2,key('cn'),s));ok(c.filter(z=>z==='OK').length===1&&c.some(z=>z==='23505:supplier_credit_duplicate'),'one of them | '+c);
});

// ======================================================================== the second line
await test('CB-08',async(o,ok)=>{
  const mk=async(paid=440)=>{const w=await sent(I.flour,10,50,2);await pay([[w.item,paid]]);const v=await settle(await CQ(w,100,[[0,2]])),[n]=await admin`SELECT * FROM pur.supplier_credit_note WHERE id=${v.result_id}`,[al]=await admin`SELECT id FROM fin.open_item_allocation WHERE supplier_credit_id=${v.result_id}`;return {w,v,n,al:al?.id};},c1=await mk(),c2=await mk(),c3=await mk(500);   // 60 on its bill, 40 owed; the third: 100 owed
  const review=c1.n.review_id,definer=f=>refusal(()=>admin.begin(async tx=>{const O=uuid();await tx`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state) VALUES (${O},${A.T},1,now(),now(),'synthetic.direct',${O},${'0'.repeat(64)},${P.payer},now(),now(),'RECORDED')`;
    await tx`SELECT set_config('c10.aud_tenant',${A.T},true), set_config('c10.w3_payment_writer','1',true)`;await tx`SET LOCAL ROLE c10_definer`;await f(tx,O);await tx`RESET ROLE`;await tx`SET CONSTRAINTS ALL IMMEDIATE`;throw new Error('fine');}));
  // the whole of it by hand; x: what differs
  const all=x=>definer(async(tx,O)=>{const O2=uuid(),at=x.both??new Date(),post=async(j,slot)=>{const [r]=await tx`SELECT api._post_native_journal(${A.T}::uuid,${EA.E}::uuid,${x.beside?O2:O}::uuid,'FIN_JOURNAL',${slot},${POL}::uuid,${x.at??at}::timestamptz,NULL::jsonb,${j}::uuid) j`;await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;return r.j;};
    if(x.beside)await tx`INSERT INTO ops.occurrence SELECT (jsonb_populate_record(o,jsonb_build_object('id',${O2}::text,'origin_id',${O2}::text))).* FROM ops.occurrence o WHERE o.id=${O}`;
    const j1=x.no1?null:await post(x.j1??c1.n.journal_id,'x.1'),j2=x.no2?null:await post(x.j2??c1.n.advance_journal_id,'x.2'),aid=uuid();
    if(!x.none)await tx`INSERT INTO pur.supplier_credit_reversal ${tx({id:uuid(),tenant_id:A.T,credit_id:x.row??c1.v.result_id,occurrence_id:O,review_id:review,reason:'synthetic',posted_at:at,journal_id:x.swap?j2:j1,allocation_id:j1===null?null:x.names??aid,advance_journal_id:x.swap?j1:j2})}`;
    if(!x.noEntry)await tx`INSERT INTO fin.open_item_allocation ${tx({id:aid,tenant_id:A.T,version:1,created_at:at,updated_at:at,open_item_id:c1.w.item,occurrence_id:x.elsewhere?c1.n.occurrence_id:O,allocation_slot:'x.9',amount:x.amount??'60',original_allocation_id:x.of??c1.al,tender_id:null,supplier_credit_id:x.credit??c1.v.result_id})}`;});
  for(const [n,x,want] of [['all of it',{},'fine'],['no reversal behind the entry',{none:true},'SUPPLIER_CREDIT_REVERSAL_HELD'],['a part of the entry',{amount:'59'},'SUPPLIER_CREDIT_REVERSAL_HELD'],['another entry than it names',{names:uuid()},'SUPPLIER_CREDIT_REVERSAL_HELD'],['in the name of another note',{credit:c2.v.result_id},'SUPPLIER_CREDIT_REVERSAL_HELD'],
    ['on another day than its reversal',{elsewhere:true},'SUPPLIER_CREDIT_REVERSAL_HELD'],['the bill stays down',{noEntry:true},'supplier_credit_reversal_allocation_id_fkey'],['an entry that was there before',{names:c1.al,noEntry:true},'supplier_credit_reversal_mismatch'],['the journal of another note',{j1:c2.n.journal_id},'supplier_credit_reversal_mismatch'],
    ['the rest of another note',{j2:c2.n.advance_journal_id},'supplier_credit_reversal_mismatch'],['without its rest',{no2:true},'supplier_credit_reversal_mismatch'],['without its bill',{no1:true,noEntry:true},'supplier_credit_reversal_mismatch'],['the two exchanged',{swap:true},'supplier_credit_reversal_mismatch'],['journals of another moment',{at:new Date(Date.now()-60000)},'supplier_credit_reversal_mismatch'],['the journals of another day of work',{beside:true},'supplier_credit_reversal_mismatch'],['a bill beside a note that is owed whole',{row:c3.v.result_id,j2:c3.n.advance_journal_id,noEntry:true},'supplier_credit_reversal_mismatch'],['before the note itself',{both:new Date(c1.n.posted_at-60000)},'supplier_credit_reversal_mismatch']]){
    const r=o[n]=await all(x);ok(want==='fine'?r===want:r.includes(want),n+': '+want+' | '+r);}
  // a rest that was used, and one that was taken back
  const d=await bring(I.rice,1,10),b=await billed(await bill(d,[1],10)),u=useQ(b.item,c1.v.result_id,10);await approve('payer',USE,await usePlan(u));await useIt('payer',u);o.used=await all({});ok(o.used.includes('supplier_credit_reversal_rest_used'),'10 of its rest were used | '+o.used);
  await undo(c2.v.result_id);o.gone=await definer(async(tx,O)=>{const rows=[[b.item,'x.1'],[c2.n.advance_open_item_id,'x.2']].map(([open_item_id,allocation_slot])=>({id:uuid(),tenant_id:A.T,version:1,created_at:new Date(),updated_at:new Date(),open_item_id,occurrence_id:O,allocation_slot,amount:'1',original_allocation_id:null,tender_id:null,supplier_credit_id:c2.v.result_id}));await tx`INSERT INTO fin.open_item_allocation ${tx(rows)}`;});
  ok(o.gone!=='fine','a rest that was taken back pays nothing | '+o.gone);
  // a place that is not free, of another number, or taken already
  const note=(from,over)=>definer(async tx=>{await tx`INSERT INTO pur.supplier_credit_note ${tx({...from,id:uuid(),...over})}`;}),[g]=await admin`SELECT * FROM pur.supplier_credit_note WHERE id=${c2.v.result_id}`,[l]=await admin`SELECT * FROM pur.supplier_credit_note WHERE id=${LAST.result_id}`;
  for(const [n,from,over,want] of [['the place of one that stands',c1.n,{takes_place_of:c1.n.id},'supplier_credit_place_mismatch'],['the place of one with another number',g,{takes_place_of:g.id,supplier_credit_number:'OTHER-99'},'supplier_credit_place_mismatch'],['its place',g,{takes_place_of:g.id},'fine'],['its place, at another company',g,{takes_place_of:g.id,entity_id:EA2.E},'supplier_credit_place_mismatch'],
    ['its place, for another supplier',g,{takes_place_of:g.id,supplier_id:await party('setter',A)},'supplier_credit_place_mismatch'],['nobody\'s place',g,{},'supplier_credit_note_'],['a place that is taken',l,{},'supplier_credit_note_']]){const r=o[n]=await note(from,over);ok(want==='fine'?r===want:r.includes(want),n+': '+want+' | '+r);}
});

// ======================================================================== the page, the books
await test('CB-09',async(o,ok)=>{
  const r=await sent(I.oil,10,10,4),v=await settle(await CQ(r,40,[[0,4]])),q=RQB(v.result_id),basis=(who,q0)=>as(who,tx=>tx`SELECT * FROM api.ui_b04_effect_basis(${S(who)},${A.T}::uuid,${A.R}::uuid,${REV},${tx.json(q0)}::jsonb)`.then(one));
  const e=o.basis=await value(()=>basis('payer2',q)),p=await bplan(q);ok(e.amount==='40'&&e.currency==='XTS'&&e.effect_digest===p.effect_digest&&e.request.reason===q.reason,'the page gets the digest and the amount to ask for | '+JSON.stringify(e).slice(0,200));o.no_right=(await nw(()=>basis('buyer',q))).out;ok(o.no_right.startsWith('42501:'),'not without the right');
  o.none=(await nw(()=>basis('payer2',RQB(uuid())))).out;ok(o.none.startsWith('42501:'),'a credit note that is none: the same | '+o.none);await approve('payer2',REV,{amount:e.amount,currency:e.currency,effect_digest:e.effect_digest});ok((await revert('payer2',A,e.request)).replayed===false,'what the page got is what the command takes');
  const [j]=await admin`SELECT count(*)::int n FROM (SELECT journal_id FROM fin.journal_line WHERE tenant_id=${A.T} GROUP BY journal_id HAVING sum(debit_base)<>sum(credit_base)) z`;ok(j.n===0,'every journal balances');
  const [c]=await admin`SELECT count(*)::int n, count(*) FILTER (WHERE EXISTS (SELECT FROM (SELECT l.account_id, l.site_id, sum(l.debit_base-l.credit_base) s FROM fin.journal x JOIN fin.journal_line l ON l.journal_id=x.id WHERE x.occurrence_id IN (r.occurrence_id,c.occurrence_id) GROUP BY 1,2) z WHERE z.s<>0))::int books,
      count(*) FILTER (WHERE coalesce((SELECT sum(CASE WHEN a.original_allocation_id IS NULL THEN a.amount ELSE -a.amount END) FROM fin.open_item_allocation a WHERE a.supplier_credit_id=c.id),0)<>0)::int entries FROM pur.supplier_credit_reversal r JOIN pur.supplier_credit_note c ON c.id=r.credit_id WHERE r.tenant_id=${A.T}`;o.back=c;ok(c.n>20&&c.books===0&&c.entries===0,'a note and its reversal leave nothing, on no account of no shop and on no bill | '+JSON.stringify(c));
  const [ov]=await admin`SELECT (SELECT count(*)::int FROM (SELECT y.id FROM pur.supplier_credit_line l JOIN pur.supplier_return_line y ON y.id=l.return_line_id WHERE NOT EXISTS (SELECT FROM pur.supplier_credit_reversal r WHERE r.credit_id=l.credit_id) GROUP BY y.id, y.base_qty HAVING sum(l.base_qty)>y.base_qty) z) over_,
      (SELECT count(*)::int FROM (SELECT 1 FROM pur.supplier_credit_note n WHERE NOT EXISTS (SELECT FROM pur.supplier_credit_reversal r WHERE r.credit_id=n.id) GROUP BY n.tenant_id,n.entity_id,n.supplier_id,api._invoice_number_key(n.supplier_credit_number) HAVING count(*)>1) z) twice`;o.standing=ov;ok(ov.over_===0&&ov.twice===0,'of the notes that stand none credits beyond what went back, and no number stands twice');
  const [op]=await admin`SELECT trim_scale(coalesce(sum((p.r->>'outstanding')::numeric) FILTER (WHERE p.r->>'side'='PAYABLE'),0))::text ap, trim_scale(coalesce(sum((p.r->>'outstanding')::numeric) FILTER (WHERE p.r->>'side'='RECEIVABLE'),0))::text adv FROM fin.open_item i CROSS JOIN LATERAL (SELECT api._open_item_position(i.tenant_id,i.id) r) p WHERE i.entity_id=${EA.E}`;
  o.open=[op.ap,op.adv,await balance(ACC.AP),await balance(ACC.ADV)];ok(less('0',await balance(ACC.AP))===String(Number(op.ap))&&String(Number(await balance(ACC.ADV)))===String(Number(op.adv)),'the payable and the advance in the books are the open items | '+o.open);
});

notRun('CB-10','Not built: the way back of the use of what the supplier owed, so a note whose rest paid a later bill stays; a part of a credit note; money that the supplier handed back (C-027); the operation, what the approver reads and the lists of the page.',['the use of an advance: its own card (C-202, K-222); money handed back: C-027; the page: C10-CONNECT']);
await finish('b04_cb_postgres');
