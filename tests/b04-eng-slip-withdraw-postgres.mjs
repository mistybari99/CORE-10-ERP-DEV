// B04 engine, C-320 a purchase slip withdrawn (migration 195 PROVISIONAL, Center K-172 (2)), receipt key b04_sw_postgres. K-138, H-20.3.
// Real PostgreSQL, SYNTHETIC data only, a throwaway database migrated through the whole chain (key sw).
//   SW-01  structure: the table behind its guard, one command and one read for the application, the registry.
//   SW-02  before a live marker: HELD.
//   SW-03  who may withdraw: at the site of the slip; authority first and alike for what exists and what does not; a stopped tenant; the resource gate.
//   SW-04  the request: its shape; a delivery note, a paper of another kind.
//   SW-05  withdrawn: exactly one row, no goods, no money, no approval; the slip itself is as it was; again with its key; once.
//   SW-06  a withdrawn slip makes no purchase, also with an approval given before; the same number is typed again and bought.
//   SW-07  a slip that made a purchase is not withdrawn, also after the purchase was taken back.
//   SW-08  at the same time: a purchase and a withdrawal wait for each other, one of them goes through; two withdrawals.
//   SW-09  who reads a withdrawal; below the command nothing is written, changed or removed.
//   SW-10  NOT_RUN: what this card leaves open, with its re-entry.
// The setup is that of tests/b04-eng-direct-postgres.mjs. Fixture rows that no admitted writer can produce here (legal entity, business, site, location,
// profile, valuation method) are direct synthetic rows, disclosed here. C-311 is promoted in this throwaway database only.
// Usage: node tests/b04-eng-slip-withdraw-postgres.mjs local <unix-socket-dir> <database>
import {createHash} from 'node:crypto';
import postgres from 'postgres';
import {harness,uuid,refusal,fmt,one,DAY,UNBOUND,AUTH,ROUTE_MEMBERS,accountRoles} from './lib-b04.mjs';
import {decideFor} from './lib-settings-flow.mjs';

const H=await harness('b04sw',['buyer','shop','shop2','head','clerk','setter','nob','other']);
const {admin,w,P,S,key,as,census,delta,nw,test,notRun,setup,finish}=H;
const empty=c=>Object.keys(c).length===0,sleep=ms=>new Promise(r=>setTimeout(r,ms)),sha=s=>createHash('sha256').update(s).digest('hex');
const withDetail=async f=>{try{await f();return 'OK';}catch(e){return fmt(e)+(e?.detail?' ['+e.detail+']':'');}};
const value=async f=>{try{return await f();}catch(e){return fmt(e);}};
const ROLL=new Error('rollback'),INVALID='23514:record_direct_purchase_request_invalid',NEEDS='55000:HELD: DIRECT_PURCHASE_NEEDS_APPROVAL';
const worlds=await setup({a:[...ROUTE_MEMBERS,'buyer','shop','shop2','head','clerk','setter','nob'],b:[...ROUTE_MEMBERS,'other']},
  {beforePin:async o=>({pd:await H.routePolicy(o.a,'RecordDirectPurchase'),pp:await H.routePolicy(o.a,'AuthorizePurchase')})});   // tenant B never adopts a setting: it buys on the default route (132)
const A=worlds.a,B=worlds.b,POL=worlds.extra.pd.policyVersionId;
const receive=(who,X,q,ik=key('gr'),conn=w)=>as(who,tx=>tx`SELECT * FROM api.record_receipt_evidence(${S(who)},${X.T}::uuid,${tx.json(q)},${ik})`.then(one),conn);
const buy=(who,X,q,ik=key('dp'),conn=w)=>as(who,tx=>tx`SELECT * FROM api.record_direct_purchase(${S(who)},${X.T}::uuid,${tx.json(q)},${ik})`.then(one),conn);
const iso=(ms=0)=>new Date(Date.now()+ms).toISOString();

// ---------------------------------------------------------------- entities, businesses, sites, places
const entity=async X=>{const E=uuid(),L=uuid();
  await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
    VALUES (${E},${X.T},1,now(),now(),'Synthetic legal entity',NULL,'XTS','ACTIVE',${'le-'+E.slice(0,8)},'XX',now()-interval '600 days')`;
  await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${L},${X.T},'ENTITY',${E},now()-interval '600 days')`;return {E,L};};
const PROFILE=uuid();
await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${PROFILE},1,now(),now(),${'b04sw-'+PROFILE.slice(0,8)},
  ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
    parameters:{profile_key:'b04sw-'+PROFILE.slice(0,8),required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:uuid()}})},'READY')`;
await A.grant('owner','CreateSite');await B.grant('other','CreateSite');await A.grant('owner','CreateLocation');await B.grant('other','CreateLocation');
const FROM=new Date('2025-01-01T00:00:00Z');
const business=async(X,E)=>{const Bz=uuid(),SC=uuid();
  await admin.begin(async tx=>{
    await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key) VALUES (${Bz},${X.T},1,now(),now(),'Synthetic business',${PROFILE},'ACTIVE',${'setup-b04sw-'+Bz.slice(0,8)})`;
    await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to) VALUES (${uuid()},${X.T},1,now(),now(),${Bz},${E},${FROM},NULL)`;
    await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from,valid_to) VALUES (${SC},${X.T},'BUSINESS',${E},${Bz},${FROM},NULL)`;});
  return {id:Bz,scope:SC,E};};
const site=async(X,who,Bz)=>{const SI=uuid(),SC=uuid(),d=await decideFor(admin,X,P)(who,'CreateSite');
  await admin`INSERT INTO org.site (id,tenant_id,version,created_at,updated_at,business_id,site_code,name,site_kind,state,effective_from,actor_id,authority_decision_id,idempotency_key,payload_hash)
    VALUES (${SI},${X.T},1,now()-interval '10 minutes',now()-interval '10 minutes',${Bz.id},${'ed-'+SI.slice(0,8)},'Synthetic shop','SHOP','ACTIVE',now()-interval '10 minutes',${P[who]},${d},${'k-ed-'+SI.slice(0,8)},${'0'.repeat(64)})`;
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
await grantAt(A,'nob','OpenEvidenceIntent',EA.L);await grantAt(A,'nob','OpenEvidenceIntent',SA.scope);await grantAt(A,'nob','RegisterEvidenceArtifact',SA.scope).catch(()=>{});await A.grant('nob','RecordDirectPurchase');for(const k of ['shop','head','clerk'])await A.grant(k,'RecordDirectPurchase');await B.grant('other','RecordDirectPurchase');
for(const k of ['buyer','rev1'])await A.grant(k,'AuthorizePurchase');await B.grant('other','AuthorizePurchase');await B.grant('owner','AuthorizePurchase');

// ---------------------------------------------------------------- the note
let nn=0;
const doc=(po,over={})=>({schema:'c25.goods-receipt-note.synthetic.r1',label:'SYNTHETIC delivery note (NOT OPERATIONAL)',note_no:'DN-'+(++nn),po_id:po,...over});
const openIntent=(who,X,s,hash,over={})=>as(who,tx=>tx`SELECT * FROM api.open_evidence_intent(${S(who)},${X.T}::uuid,${tx.json({scope_id:s.scope,intent_kind:'GOODS_RECEIPT',intent_key:'gr-'+uuid().slice(0,12),target_key:'goods_receipt',version_key:'c25-r1',target_digest:hash,expires_at:iso(3_600_000),...over})}::jsonb,${key('intent')})`.then(one));
const register=(who,X,s,intent,text,over={})=>as(who,tx=>tx`SELECT * FROM api.register_evidence_artifact(${S(who)},${X.T}::uuid,${tx.json({scope_id:s.scope,kind:'GOODS_RECEIPT_NOTE',subject_kind:'GOODS_RECEIPT_INTENT',subject_id:intent,quarantined_object_ref:`${X.T}/${uuid()}`,
  expected_content_hash:sha(text),captured_at:iso(-1000),source_description:'SYNTHETIC delivery note (NOT OPERATIONAL)',content_base64:Buffer.from(text).toString('base64'),...over})}::jsonb,${key('art')})`.then(one));
const note=async(po,{who='shop',X=A,s=SA,...over}={})=>{const text=JSON.stringify(doc(po,over)),i=await openIntent(who,X,s,sha(text));return (await register(who,X,s,i.intent_id,text)).artifact_id;};

// ---------------------------------------------------------------- the document of a direct purchase
const ddoc=(sup,total,over={})=>({schema:'k138.direct-purchase-note.synthetic.r1',label:'SYNTHETIC market slip (NOT OPERATIONAL)',note_no:'M-'+(++nn),supplier_id:sup,total:String(total),...over});
const slip=async(sup,total,{who='shop',X=A,s=SA,...over}={})=>{const text=JSON.stringify(ddoc(sup,total,over)),i=await openIntent(who,X,s,sha(text));return (await register(who,X,s,i.intent_id,text)).artifact_id;};

// ======================================================================== no live marker
await test('SW-02',async(o,ok)=>{
  const go=q=>as('shop',tx=>tx`SELECT * FROM api.withdraw_purchase_slip(${S('shop')},${A.T}::uuid,${tx.json(q)},${key('m')})`);
  for(const [k,q,want] of [['shape',{},'23514:withdraw_purchase_slip_request_invalid'],['valid',{evidence_id:uuid(),reason:'x'},'55000:HELD: SYNTHETIC_CONTEXT_REQUIRED: WithdrawPurchaseSlip acts only']]){const x=await nw(()=>go(q));o[k]=x.out;ok(x.out.startsWith(want)&&empty(x.changed),k+': '+want);}
});
await H.normalMode();

// ---------------------------------------------------------------- units, items, profiles, periods, accounts and their roles, method, supplier
for(const a of ['RegisterItem','PublishConversion','RegisterParty'])await A.grant('setter',a);for(const a of ['RegisterItem','RegisterParty'])await B.grant('other',a);
const unit=(T,c,d,p)=>admin`SELECT api._publish_synthetic_unit(${T}::uuid, ${c}, ${d}, ${p}::integer) AS id`.then(r=>r[0].id);
const U={kg:await unit(A.T,'kg','MASS',3),g:await unit(A.T,'g','MASS',0),bag:await unit(A.T,'bag50','MASS',2),third:await unit(A.T,'third','MASS',0),back:await unit(A.T,'back','MASS',0),late:await unit(A.T,'late','MASS',0)},UB=await unit(B.T,'kg','MASS',3);
const regItem=async(who,T,name,uom)=>(await as(who,tx=>tx`SELECT * FROM api.register_item(${S(who)}, ${T}::uuid, ${tx.json({item_name:name,item_kind:'GOODS',base_uom_id:uom})}, ${key('i')})`))[0].item_id;
const I={};for(const k of ['flour','sugar','rice','ghee','salt','oil','yeast','mixer','sold','paused','aside','late','bylot'])I[k]=await regItem('setter',A.T,'Synthetic '+k,U.kg);const IB=await regItem('other',B.T,'Synthetic other tenant flour',UB);
const conv=(from,to,n,d,over={})=>as('setter',tx=>tx`SELECT * FROM api.publish_conversion(${S('setter')}, ${A.T}::uuid, ${tx.json({from_uom_id:from,to_uom_id:to,numerator:n,denominator:d,rounding:'HALF_EVEN',effective_from:iso(-1000),...over})}, ${key('c')})`);
await conv(U.bag,U.kg,'50','1',{item_id:I.flour});await conv(U.bag,U.kg,'40','1');await conv(U.g,U.kg,'1','1000');await conv(U.third,U.kg,'1','3');await conv(U.kg,U.back,'1','50');await conv(U.late,U.kg,'5','1',{effective_from:iso(30*DAY)});
const [{n:NUM115}]=await admin`SELECT handler_migration n FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile'`;
await admin`SELECT iam._promote_grantable_action('SetBusinessItemProfile','set_business_item_profile',${NUM115},'999') FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile' AND state='HELD'`;
for(const b of [BA,BA2,BX])await grantAt(A,'setter','SetBusinessItemProfile',b.scope);await grantAt(B,'other','SetBusinessItemProfile',BB.scope);
const setProfile=(who,T,q)=>as(who,tx=>tx`SELECT * FROM api.set_business_item_profile(${S(who)}, ${T}::uuid, ${tx.json(q)}, ${key('p')})`);
const profile=(b,item,over={},who='setter',T=A.T,uom=U.kg)=>setProfile(who,T,{business_id:b.id,item_id:item,expected_revision:0,effective_from:iso(300),roles:['RAW_MATERIAL'],can_buy:true,can_sell:false,can_stock:true,can_manufacture:false,can_rent:false,can_maintain:false,accounting_class:'INVENTORY',
  tracking_mode:'BULK',expiry_required:false,valuation_method:'MOVING_AVERAGE',negative_stock_allowed:false,stock_uom_id:uom,purchase_uom_id:uom,sales_uom_id:uom,...over});
for(const k of ['flour','sugar','rice','ghee','salt','oil','yeast','mixer','sold','paused','aside'])await profile(BA,I[k]);await profile(BA,I.bylot,{tracking_mode:'LOT'});await profile(BX,I.flour);await profile(BB,IB,{},'other',B.T,UB);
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
  for(const r of ['rev1','rev2'])await vote(r,X,id);const v=await as(who,tx=>tx`SELECT * FROM api.authorize_purchase(${S(who)},${X.T}::uuid,${tx.json(q)},${key('po')})`.then(one));
  const l=await admin`SELECT id FROM pur.purchase_line WHERE po_id=${v.result_id} ORDER BY line_no`;return {id:v.result_id,l:l.map(x=>x.id)};};
const L=(po_line_id,qty,over={})=>({po_line_id,qty_received:String(qty),uom_id:U.kg,location_id:LA,condition:'ACCEPTED',...over});
const Q=async(po,lines,{no={},...over}={})=>({po_id:po.id,receipt_lines:lines,actual_at:iso(-200),evidence_ids:over.evidence_ids??[await note(po.id,no)],...over});
const ostate=async po=>(await admin`SELECT state FROM pur.purchase_order WHERE id=${po.id}`)[0].state;
const proj=async v=>(await admin`SELECT result_projection p FROM ops.command_receipt WHERE id=${v.command_receipt_id}`)[0].p;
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


// ---------------------------------------------------------------- a purchase: its lines, its slip, its approval
const D=(item_id,qty,unit_price,over={})=>({item_id,qty:String(qty),unit_price:String(unit_price),uom_id:U.kg,location_id:LA,...over});
const sum=ls=>String(Math.round(ls.reduce((a,l)=>a+Number(l.qty)*Number(l.unit_price),0)*1e6)/1e6);
const R=async(ls,{no={},sup=SUP,total,...over}={})=>({supplier_id:sup,evidence_id:over.evidence_id??await slip(sup,total??sum(ls),no),bought_at:iso(-200),lines:ls.map((l,i)=>({line_key:'L'+(i+1),...l})),...over});
const dplan=(q,X=A)=>admin`SELECT api._direct_purchase_plan(${X.T}::uuid,api._direct_purchase_request(${admin.json(q)}::jsonb),clock_timestamp()) AS p`.then(r=>r[0].p);
const allow=async(q,{requester='shop',X=A,reviewers=['rev1','rev2'],amount,digest}={})=>{const p=digest?null:await dplan(q,X);
  const id=one(await as(requester,tx=>tx`SELECT * FROM api.request_effect_approval(${S(requester)},${X.T}::uuid,${X.R}::uuid,'RecordDirectPurchase',${amount??p.total},'XTS',${digest??p.effect_digest},${new Date(Date.now()+DAY)},NULL)`)).request_id;
  for(const r of reviewers)await vote(r,X,id);return id;};
const ready=async(ls,o)=>{const q=await R(ls,o);await allow(q);return q;};
const spent=async()=>(await admin`SELECT count(*)::int n FROM pol.effect_enforcement WHERE action_key='RecordDirectPurchase'`)[0].n;
// refused by the plan before any approval, and by the command
const refusedPlan=async(ok,o,k,want,q)=>{const p=await withDetail(()=>dplan(q)),x=await nw(()=>withDetail(()=>buy('shop',A,q)));o[k]=x.out;ok(p.startsWith(want)&&x.out.startsWith(want)&&empty(x.changed),k+': '+want);};

let W;
await test('SW-01',async(o,ok)=>{
  const CFG='{"search_path=pg_catalog, pg_temp"}',fn=async sig=>(await admin`SELECT p.prosecdef def, pg_get_userbyid(p.proowner) owner, p.proconfig::text cfg, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app, has_function_privilege('c10_app_reader',p.oid,'EXECUTE') reader,
      EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) pub FROM pg_proc p WHERE p.oid=${sig}::regprocedure`)[0];
  for(const sig of ['api.withdraw_purchase_slip(text,uuid,jsonb,text)','api.purchase_slip_withdrawal(text,uuid,uuid)']){const f=await fn(sig);ok(f.def&&f.owner==='c10_definer'&&f.cfg===CFG&&f.app&&!f.reader&&!f.pub,sig+': the application writer only');}
  {const f=await fn('api._direct_purchase_plan(uuid,jsonb,timestamptz)');ok(f.owner==='c10_definer'&&f.cfg===CFG&&!f.app&&!f.reader&&!f.pub,'the plan of a purchase: still private');}
  const [t]=await admin`SELECT c.relrowsecurity AND c.relforcerowsecurity rls, has_table_privilege('c10_definer',c.oid,'INSERT') ins, has_table_privilege('c10_definer',c.oid,'UPDATE,DELETE,TRUNCATE') OR has_any_column_privilege('c10_definer',c.oid,'UPDATE') upd,
      has_table_privilege('c10_app_writer',c.oid,'SELECT,INSERT,UPDATE,DELETE') OR has_table_privilege('c10_app_reader',c.oid,'SELECT,INSERT,UPDATE,DELETE') OR has_any_column_privilege('c10_app_writer',c.oid,'SELECT,INSERT,UPDATE') app,
      (SELECT array_agg(regexp_replace(t.tgname::text,'^preserve_.*','preserve')||':'||t.tgenabled::text ORDER BY t.tgname) FROM pg_trigger t WHERE t.tgrelid=c.oid AND NOT t.tgisinternal) trg,
      (SELECT array_agg(p.polcmd::text||':'||pg_get_userbyid(p.polroles[1])||':'||(coalesce(pg_get_expr(p.polqual,p.polrelid),pg_get_expr(p.polwithcheck,p.polrelid)) LIKE '%rls_tenant%live_synthetic_marker%')::text ORDER BY p.polcmd) FROM pg_policy p WHERE p.polrelid=c.oid) pol,
      (SELECT count(*)::int FROM pg_constraint k WHERE k.conrelid=c.oid AND k.contype='f' AND k.convalidated) fks FROM pg_class c WHERE c.oid='pur.direct_note_withdrawal'::regclass`;o.table=t;
  ok(t.rls&&t.ins&&!t.upd&&!t.app&&t.trg.join()==='guard_b04_producer:O,preserve:O'&&t.pol.join()==='a:c10_definer:true,r:c10_definer:true'&&t.fks===3,'the withdrawals: forced row security, one guarded writer, no change and no removal, nothing for the application');
  const [g]=await admin`SELECT subject_kind k, handler h, state s, first_owner_default f, (SELECT work_class FROM sas.action_work_class WHERE action_key='WithdrawPurchaseSlip') c FROM iam.grantable_action WHERE action_key='WithdrawPurchaseSlip'`;o.registry=g;
  ok(g.k==='NONMONETARY'&&g.h==='withdraw_purchase_slip'&&g.s==='SUPPORTED'&&!g.f&&g.c==='MANDATORY','the registry');
});
// ---------------------------------------------------------------- C-320
const ACT='WithdrawPurchaseSlip';for(const [k,s] of [['shop',SA],['clerk',SA],['shop2',SA2],['head',SA],['head',SA2]])await grantAt(A,k,ACT,s.scope);await grantAt(B,'other',ACT,SB.scope);
const [, , , socketDir, database]=process.argv,session=()=>postgres({host:socketDir,user:'postgres',database,max:1,onnotice:()=>{}});
const take=(who,X,q,ik=key('wd'),conn=w)=>as(who,tx=>tx`SELECT * FROM api.withdraw_purchase_slip(${S(who)},${X.T}::uuid,${tx.json(q)},${ik})`.then(one),conn);
const seen=(who,X,id)=>as(who,tx=>tx`SELECT reason, withdrawn_by b, note_no n, withdrawn_at at FROM api.purchase_slip_withdrawal(${S(who)},${X.T}::uuid,${id}::uuid)`);
const WQ=async(over={},no={})=>({evidence_id:over.evidence_id??await slip(SUP,'25',no),reason:'synthetic: the total was typed wrongly',...over});
const refused=async(ok,o,cases)=>{for(const [k,[f,want]] of Object.entries(cases)){const x=await nw(f);o[k]=x.out;ok((want.endsWith(':')?x.out.startsWith(want):x.out===want||x.out.startsWith(want+':'))&&empty(x.changed),`${k}: ${want} (${x.out})`);}};
const SLIPB=await slip(SUPB,'25',{who:'other',X:B,s:SB});
const BAD='23514:withdraw_purchase_slip_request_invalid',MADE='23514:purchase_slip_made_a_purchase',GONE='23514:direct_purchase_note_withdrawn';

await test('SW-03',async(o,ok)=>{
  const q=await WQ();const u=await nw(()=>w.begin(tx=>tx`SELECT * FROM api.withdraw_purchase_slip(${S('shop')},${A.T}::uuid,'[]'::jsonb,${key('u')})`));o.unbound=u.out;ok(u.out===UNBOUND&&empty(u.changed),'an unbound subject, before the shape');
  await A.grant('nob',ACT);
  await refused(ok,o,{no_grant:[()=>take('buyer',A,q),AUTH],unknown_no_grant:[()=>take('buyer',A,{...q,evidence_id:uuid()}),AUTH],unknown_with_grant:[()=>take('shop',A,{...q,evidence_id:uuid()}),AUTH],other_shop:[()=>take('shop2',A,q),AUTH],
    other_company:[()=>take('other',A,q),AUTH],into_other_company:[()=>take('shop',B,q),AUTH],slip_of_another_company:[async()=>take('shop',A,{...q,evidence_id:SLIPB}),AUTH],at_the_root_only:[()=>take('nob',A,q),AUTH]});
  const inside=async(prep,want,k)=>{let r;await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await prep(tx);await tx`SET LOCAL session_replication_role=origin`;
    r=await refusal(async()=>{await as('shop',z=>z`SELECT * FROM api.withdraw_purchase_slip(${S('shop')},${A.T}::uuid,${z.json(q)},${key('t')})`,{begin:f=>tx.savepoint(f)});});throw ROLL;}).catch(e=>{if(e!==ROLL)throw e;});o[k]=r;ok(r.startsWith(want),k+': '+want);};
  await inside(tx=>tx`UPDATE sas.tenant SET state='SUSPENDED' WHERE id=${A.T}`,'55000:HELD: tenant not ACTIVE','stopped');
  await inside(tx=>tx`DELETE FROM sas.action_work_class WHERE action_key=${ACT}`,'55000:HELD: resource admission','no_class');
  // a document of this shop that is no slip reads as one that is not there
  await inside(tx=>tx`UPDATE ops.artifact_provenance SET kind='STOCK_SHEET', subject_kind='STOCK_SHEET_INTENT' WHERE artifact_id=${q.evidence_id}`,AUTH,'another_kind_here');
  o.head=(await nw(()=>take('head',A,q))).out;ok(o.head==='OK','the head of both shops may');
});

await test('SW-04',async(o,ok)=>{
  const q=await WQ(),C=over=>()=>take('shop',A,{...q,...over});
  await refused(ok,o,{list:[()=>take('shop',A,[q]),BAD],member:[C({note:'x'}),BAD],no_slip:[C({evidence_id:undefined}),BAD],slip_text:[C({evidence_id:'x'}),BAD],slip_upper:[C({evidence_id:q.evidence_id.toUpperCase()+'A'}),BAD],no_reason:[C({reason:undefined}),BAD],blank:[C({reason:'   '}),BAD],reason_number:[C({reason:5}),BAD],
    long:[C({reason:'x'.repeat(501)}),BAD],line:[C({reason:'a\nb'}),BAD],key:[()=>take('shop',A,q,'a key'),BAD],no_key:[()=>take('shop',A,q,null),BAD]});
  const [paper]=await admin`SELECT artifact_id id FROM ops.artifact_provenance WHERE tenant_id=${A.T} AND kind<>'GOODS_RECEIPT_NOTE' LIMIT 1`;const dn=await note(uuid());ok(Boolean(paper),'the company holds a document of another kind');
  await refused(ok,o,{delivery_note:[C({evidence_id:dn}),'23514:purchase_slip_is_a_delivery_note'],other_paper:[C({evidence_id:paper?.id??uuid()}),AUTH]});
  o.snapshot=(await nw(()=>take('shop',A,q,key('s'),{begin:f=>w.begin('ISOLATION LEVEL REPEATABLE READ',f)}))).out;ok(o.snapshot.startsWith('C1E03:'),'an older snapshot is refused');
  o.full=(await nw(C({reason:'x'.repeat(500)}))).out;ok(o.full==='OK','500 characters are taken');
});

await test('SW-05',async(o,ok)=>{
  const no={note_no:'TYPO-1'},q=await WQ({reason:'  synthetic: 25 was 52  '},no),k=key('once'),before=await admin`SELECT row_to_json(a)::text a, row_to_json(p)::text p FROM ops.evidence_artifact a JOIN ops.artifact_provenance p ON p.artifact_id=a.id WHERE a.id=${q.evidence_id}`;
  let v;const x=await nw(async()=>{v=await take('shop',A,q,k);});o.out=x.out;o.changed=x.changed;
  ok(x.out==='OK'&&v.replayed===false&&x.changed['pur.direct_note_withdrawal']===1&&x.changed['ops.command_receipt']===1&&x.changed['ops.occurrence']===1&&Object.keys(x.changed).every(t=>['pur.direct_note_withdrawal','ops.command_receipt','ops.occurrence','aud.audit_record','iam.scope_decision','iam.authority_decision'].includes(t)),'one withdrawal and nothing else ('+Object.keys(x.changed).join(',')+')');
  const after=await admin`SELECT row_to_json(a)::text a, row_to_json(p)::text p FROM ops.evidence_artifact a JOIN ops.artifact_provenance p ON p.artifact_id=a.id WHERE a.id=${q.evidence_id}`;ok(JSON.stringify(before)===JSON.stringify(after)&&after.length===1,'the slip is as it was, and still there');
  const [r]=await admin`SELECT x.id=${v.result_id} i, x.evidence_id=${q.evidence_id} e, x.reason, c.id=${v.command_receipt_id} c, c.actor_id=${P.shop} who, c.scope_id=${SA.scope} sc, (SELECT count(*)::int FROM aud.audit_record a WHERE a.subject_table='pur.direct_note_withdrawal' AND a.subject_id=x.id AND a.actor_id=${P.shop} AND a.seq=${v.audit_seq}) au
    FROM pur.direct_note_withdrawal x JOIN ops.command_receipt c ON c.id=x.command_receipt_id WHERE x.evidence_id=${q.evidence_id}`;o.row=r;ok(r.i&&r.e&&r.reason==='synthetic: 25 was 52'&&r.c&&r.who&&r.sc&&r.au===1,'the row, its receipt and its audit name who and why');
  let z;const y=await nw(async()=>{z=await take('shop',A,{...q,reason:'synthetic: 25 was 52'},k);});ok(y.out==='OK'&&z.replayed&&z.result_id===v.result_id&&z.command_receipt_id===v.command_receipt_id&&z.audit_seq===v.audit_seq&&!y.changed['pur.direct_note_withdrawal']&&!y.changed['ops.command_receipt'],'again with its key: the stored answer');
  // the replay answers before anything is written, so no later check would refuse an old snapshot
  o.snapshot=(await nw(()=>take('shop',A,q,k,{begin:f=>w.begin('ISOLATION LEVEL REPEATABLE READ',f)}))).out;ok(o.snapshot.startsWith('C1E03:'),'an older snapshot is refused, also for a replay');
  await refused(ok,o,{key_other:[()=>take('shop',A,{...q,reason:'other'},k),'23505:idempotency_key_reused_with_different_payload'],key_person:[()=>take('clerk',A,q,k),'23505:idempotency_key_reused_by_another_actor'],twice:[()=>take('clerk',A,q),'23505:purchase_slip_already_withdrawn']});
});

await test('SW-06',async(o,ok)=>{
  const no={note_no:'TYPO-2'},q=await R([D(I.flour,1,30)],{no}),n0=await spent();await allow(q);
  await take('shop',A,{evidence_id:q.evidence_id,reason:'synthetic: another seller'});
  o.plan=await refusal(()=>dplan(q));ok(o.plan===GONE,'no approval can be asked for it any more');await refused(ok,o,{buy:[()=>buy('shop',A,q),GONE]});ok(await spent()===n0,'the approval given before is not used');
  const again=await ready([D(I.flour,1,30)],{no});let v;o.again=(await nw(async()=>{v=await buy('shop',A,again);})).out;ok(o.again==='OK','typed again with the same number: bought');
  const [c]=await admin`SELECT count(*) FILTER (WHERE direct_note_id=${q.evidence_id})::int w, count(*) FILTER (WHERE direct_note_id=${again.evidence_id})::int g FROM pur.purchase_order`;ok(c.w===0&&c.g===1&&v,'one order, from the right slip');
});

await test('SW-07',async(o,ok)=>{
  const q=await ready([D(I.rice,2,10)]),v=await buy('shop',A,q),W0={evidence_id:q.evidence_id,reason:'synthetic: too late'};
  await refused(ok,o,{bought:[()=>take('shop',A,W0),MADE]});W={q:{evidence_ids:[q.evidence_id]}};
  const rv=(await admin`SELECT c.id FROM ops.command_receipt c JOIN pur.receipt_evidence e ON e.occurrence_id=c.occurrence_id WHERE e.id=${v.receipt_id}`)[0].id;await reverseAll({command_receipt_id:rv});
  ok(await ostate({id:v.result_id})==='ORDERED','the goods went back');await refused(ok,o,{taken_back:[()=>take('shop',A,W0),MADE]});ok((await seen('shop',A,q.evidence_id)).length===0,'and it is not shown as withdrawn');
});

await test('SW-08',async(o,ok)=>{
  // one command holds its transaction open; the other waits for it, and then sees what it did
  const waits=async(hold,then)=>{const a=session(),b=session();let done=false,free,ready_;const gate=new Promise(r=>free=r),started=new Promise(r=>ready_=r);
    try{const first=a.begin(async tx=>{await hold({begin:f=>tx.savepoint(f)});ready_();await gate;}).then(()=>'OK',e=>{ready_();return fmt(e);});await started;const second=value(()=>then(b)).then(v=>{done=true;return typeof v==='string'?v:'OK';});await sleep(700);const early=done;free();return [early?'did not wait':'waited',await first,await second].join('|');}finally{await Promise.all([a.end(),b.end()]);}};
  const q1=await ready([D(I.oil,1,41)]),w1={evidence_id:q1.evidence_id,reason:'synthetic: race'};o.buy_first=await waits(s=>buy('shop',A,q1,key('r'),s),s=>take('clerk',A,w1,key('r'),s));ok(o.buy_first==='waited|OK|'+MADE,'a withdrawal waits for a purchase under way');
  const q2=await ready([D(I.oil,1,42)]),w2={evidence_id:q2.evidence_id,reason:'synthetic: race'};o.withdraw_first=await waits(s=>take('clerk',A,w2,key('r'),s),s=>buy('shop',A,q2,key('r'),s));ok(o.withdraw_first==='waited|OK|'+GONE,'a purchase waits for a withdrawal under way');
  const q3=await WQ(),two=[session(),session()];try{o.two=(await Promise.all(['shop','clerk'].map((p,i)=>value(()=>take(p,A,q3,key('r'),two[i])).then(v=>typeof v==='string'?v:'OK')))).sort();}finally{await Promise.all(two.map(c=>c.end()));}
  ok(o.two.join()==='23505:purchase_slip_already_withdrawn,OK','two withdrawals at once: one');
  const q4=await WQ(),k=key('same'),tw=[session(),session()];try{o.same=(await Promise.all(tw.map(c=>value(()=>take('shop',A,q4,k,c)).then(v=>v.replayed===undefined?v:String(v.replayed))))).sort();}finally{await Promise.all(tw.map(c=>c.end()));}
  ok(o.same.join()==='false,true','the same command twice at once: one withdrawal');
});

await test('SW-09',async(o,ok)=>{
  const no={note_no:'READ-1'},q=await WQ({reason:'synthetic: read me'},no);o.before=(await seen('shop',A,q.evidence_id)).length;ok(o.before===0,'not withdrawn: no row');await take('clerk',A,q);
  const [r]=await seen('shop',A,q.evidence_id);o.row={...r,b:r.b===P.clerk};ok(r.reason==='synthetic: read me'&&r.b===P.clerk&&r.n==='READ-1'&&r.at,'who, why, which slip and when');
  o.closed=[await refusal(()=>seen('buyer',A,q.evidence_id)),await refusal(()=>seen('shop2',A,q.evidence_id)),await refusal(()=>seen('other',A,q.evidence_id)),await refusal(()=>seen('shop',B,q.evidence_id)),await refusal(()=>seen('shop',A,uuid()))];ok(o.closed.every(x=>x===AUTH),'nobody else, and nothing about what is not there');
  o.unbound=await refusal(()=>w.begin(tx=>tx`SELECT * FROM api.purchase_slip_withdrawal(${S('shop')},${A.T}::uuid,${q.evidence_id}::uuid)`));ok(o.unbound===UNBOUND,'an unbound subject');
  // the Owner of this synthetic workspace is not a member of it, so a member without this right takes that place in a rolled back transaction
  await as('buyer',async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE sas.tenant SET bootstrap_principal_id=${P.buyer} WHERE id=${A.T}`;await tx`SET LOCAL session_replication_role=origin`;
    o.owner=(await tx`SELECT reason FROM api.purchase_slip_withdrawal(${S('buyer')},${A.T}::uuid,${q.evidence_id}::uuid)`).map(x=>x.reason).join();throw ROLL;},admin).catch(e=>{if(e!==ROLL)throw e;});ok(o.owner==='synthetic: read me','the Owner reads it without a grant');
  const [c]=await admin`SELECT * FROM pur.direct_note_withdrawal WHERE evidence_id=${q.evidence_id}`,raw=async(over,guard=false)=>{let x;await admin.begin(async tx=>{if(!guard)await tx`ALTER TABLE pur.direct_note_withdrawal DISABLE TRIGGER guard_b04_producer`;
    x=await tx.savepoint(z=>z`INSERT INTO pur.direct_note_withdrawal ${z({...c,id:uuid(),...over})}`).then(()=>'WRITTEN',e=>e.constraint_name??fmt(e));throw ROLL;}).catch(e=>{if(e!==ROLL)throw e;});return x;};
  o.raw={guard:await raw({evidence_id:uuid(),command_receipt_id:uuid()},true),slip:await raw({command_receipt_id:uuid()}),receipt:await raw({evidence_id:uuid()}),nowhere:await raw({evidence_id:uuid(),command_receipt_id:uuid()}),blank:await raw({reason:' '})};
  ok(o.raw.guard.startsWith('55000:HELD: pur.direct_note_withdrawal')&&o.raw.slip==='dnw_one_per_slip'&&o.raw.receipt==='dnw_one_receipt'&&/^dnw_.*_fkey$/.test(o.raw.nowhere)&&o.raw.blank==='dnw_reason','one writer; one withdrawal a slip, one receipt a withdrawal, a real slip, a reason');
  o.keep=[await refusal(()=>admin`UPDATE pur.direct_note_withdrawal SET reason='x' WHERE id=${c.id}`),await refusal(()=>admin`DELETE FROM pur.direct_note_withdrawal WHERE id=${c.id}`),await refusal(()=>as('shop',tx=>tx`SELECT * FROM pur.direct_note_withdrawal`))];ok(o.keep.every(x=>x!=='OK'),'nothing changed, nothing removed, nothing read past the command');
  const [n]=await admin`SELECT (SELECT count(*)::int FROM pur.direct_note_withdrawal x JOIN pur.purchase_order p ON p.tenant_id=x.tenant_id AND p.direct_note_id=x.evidence_id) both_, (SELECT count(*)::int FROM pur.direct_note_withdrawal x JOIN inv.movement m ON m.occurrence_id=(SELECT occurrence_id FROM ops.command_receipt c WHERE c.id=x.command_receipt_id)) moved`;ok(n.both_===0&&n.moved===0,'no slip is both withdrawn and bought, and none moved goods');
});

notRun('SW-10','Not built here: a withdrawn slip taken back into use (it is typed again); a delivery note withdrawn; the screen and its operation; real deliveries.',
  ['a ruling that asks for it','a ruling that asks for it','C10-CONNECT and C10-SCREENS','Operational Activation']);

await finish('b04_sw_postgres');
