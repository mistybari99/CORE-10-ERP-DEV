// L2-sale, the price list of a business (migration 154 PLACEHOLDER; Master C-041, T-074, FE-093; H-20.3, H-21.34), receipt key b05_price_list_postgres.
// Real PostgreSQL, SYNTHETIC data only, a throwaway database migrated through the whole chain.
//   PL-01  structure: two commands, two reads, private helpers, K-1 and K-5; three tables: row security, guards, append-only, indexes; T-074's keys.
//   PL-02  no live marker: a wrong request 23514, a right one HELD; nothing written.
//   PL-03  a draft: one head, its lines, one server-derived proof holding the exact list; the old evidence pairs still bind and nothing else does.
//   PL-04  approval: one version with the draft's id, the proof and the definition of the Master; the draft is not touched.
//   PL-05  versions: prospective, whole list, strictly later, in force by time; the read says DRAFT, STALE, SCHEDULED, IN_FORCE, PAST.
//   PL-06  a draft made from an older version is refused, at preparation and at approval.
//   PL-07  the proof: of another draft, unknown, another tenant's: refused.
//   PL-08  the setting price_needs_second_person, both ways.
//   PL-09  items: unknown, foreign, not in the business, not for sale, retired; units: unknown, without conversion; judged again on the day it starts.
//   PL-10  every malformed request of both commands: 23514 with the member or the line in DETAIL; nothing written.
//   PL-11  authorization before field refusal; the wrong kind of scope.
//   PL-12  replay, changed payload, another actor, for both commands; two at once.
//   PL-13  a sale's read of the list and an approval wait for each other.
//   PL-15  a list that has not started (a wrong date) is replaced: only by a list that says so, prepared and approved like every other; the waiting one
//          never comes into force; a list that has started is never touched.
//   PL-14  a thousand lines; the wall of the tables; the other tenant sees nothing.
//   B5-5-INT-NN  the items of H-21.5, each by the cases that prove it.
// Usage: node tests/b05-price-list-postgres.mjs local <unix-socket-dir> <database>
import {harness,uuid,refusal,fmt,UNBOUND,AUTH} from './lib-b04.mjs';
import {provisionIsolation} from './lib-synthetic-root.mjs';
import {salesFixtures,withDetail,empty,iso,sha,sleep} from './b05-sales-fixtures.mjs';

const H=await harness('b05pl',['boss','boss2','seller','nob','other']),database=process.argv[4];
const {admin,P,S,key,as,unbound,nw,test,setup,finish}=H,F=salesFixtures(H,'b05pl');
const R3=['aud.audit_record','ops.command_receipt','ops.occurrence'],T8=['com.price_draft','com.price_line','com.price_rule','ops.artifact_provenance','ops.artifact_typed_subject','ops.evidence_artifact',...R3];
const effect=c=>T8.filter(t=>c[t]).map(t=>t+':'+c[t]).join(),NONE='',DRAFT=n=>T8.filter(t=>t!=='com.price_rule').map(t=>t+':'+(t==='com.price_line'?n:1)).join(),VERSION=['com.price_rule',...R3].map(t=>t+':1').join();
const INVALID='23514:price_list_request_invalid',BAD='23514:approve_price_request_invalid',HELD='55000:HELD: SYNTHETIC_MARKER_REQUIRED: price lists are synthetic-only until the marker rule changes',MISSING='55000:HELD: PRICE_LIST_MISSING: the business has no price list in force at that time; re-entry PreparePriceList and ApprovePrice';
const worlds=await setup({a:['maker','boss','boss2','seller','nob','owner'],b:['other','owner']},{}),A=worlds.a,B=worlds.b;
const lists=(who,X,b)=>as(who,tx=>tx`SELECT * FROM api.price_lists(${S(who)},${X.T}::uuid,${b}::uuid)`),lines=(who,X,id)=>as(who,tx=>tx`SELECT * FROM api.price_list_lines(${S(who)},${X.T}::uuid,${id}::uuid)`);
const {prepare,approve}=F,L=(it,uom,p)=>({item_id:it,uom_id:uom,unit_price:p});
const D=(b,rev,...ls)=>({scope_id:b.scope,expected_revision:rev,lines:ls}),V=(b,d,over={})=>({scope_id:b.scope,price_rule_id:d.price_rule_id,proof_id:d.proof_id,effective_from:iso(300),...over});
const publish=async(who,X,b,rev,ls,over={})=>{const d=await prepare(who,X,{...D(b,rev),lines:ls});return {...d,...await approve(who,X,V(b,d,over))};};
const inForce=(X,b,at)=>F.inside(X.T,tx=>tx`SELECT (api._price_version_at(${X.T}::uuid,${b.scope}::uuid,${at}::timestamptz)).id id`).then(r=>r[0].id);

await test('PL-01',async(o,ok)=>{
  for(const s of ['api.prepare_price_list(text,uuid,jsonb,text)','api.approve_price(text,uuid,jsonb,text)','api.price_lists(text,uuid,uuid)','api.price_list_lines(text,uuid,uuid)']){o[s]=await F.fn(s);ok(F.isPublic(o[s]),s+': definer-owned, pinned, application writer only');}
  for(const s of ['api._price_line_fault(uuid,uuid,uuid[],uuid[],timestamptz)','api._price_version_at(uuid,uuid,timestamptz)'])ok(F.isPrivate(await F.fn(s)),s+': private');
  for(const [a,h] of [['PreparePriceList','prepare_price_list'],['ApprovePrice','approve_price']]){const k=o[a]=await F.k1(a);ok(k.s==='SUPPORTED'&&k.sk==='NONMONETARY'&&k.h===h&&!k.f&&k.k5===`MANDATORY:{${h}}`,a+': K-1 SUPPORTED, K-5');}
  for(const [t,n] of [['com.price_draft',6],['com.price_line',4],['com.price_rule',7]]){const x=o[t]=await F.table(t);ok(x.good&&x.fks===n,t+': row security, guards, policies, indexes');}
  const f=await admin`SELECT pg_get_constraintdef(oid) d FROM pg_constraint WHERE contype='f' AND (conrelid='com.price_rule'::regclass OR conname='configuration_source_member_com_price_rule_fkey')`;const has=s=>f.some(x=>x.d.startsWith(s));
  ok(has('FOREIGN KEY (tenant_id, proof_ref) REFERENCES ops.evidence_artifact(tenant_id, id)')&&has('FOREIGN KEY (tenant_id, scope_id) REFERENCES iam.scope_registry(tenant_id, id)')&&has('FOREIGN KEY (tenant_id) REFERENCES sas.tenant(id)')
    &&has('FOREIGN KEY (tenant_id, com_price_rule_id) REFERENCES com.price_rule(tenant_id, id)'),'the three foreign keys of T-074, and FE-093');
  const [h]=await admin`SELECT count(*)::int n FROM pg_constraint WHERE conname='source_member_com_price_rule_id_held'`;ok(h.n===1,'the source member itself stays held');
});

await F.profileVersion();const EA=await F.entity(A),EB=await F.entity(B),BA=await F.business(A,EA.E),BA2=await F.business(A,EA.E),BB=await F.business(B,EB.E);
for(const a of ['PreparePriceList','ApprovePrice','SetSalesSettings','SetBusinessItemProfile']){for(const b of [BA,BA2])for(const k of ['boss','boss2'])await F.grantAt(A,k,a,b.scope);await F.grantAt(B,'other',a,BB.scope);await F.grantAt(A,'nob',a,BA2.scope);await F.grantAt(A,'boss',a,A.R);}
for(const a of ['RegisterItem','PublishConversion','RegisterParty']){await A.grant('boss',a);await B.grant('other',a);}
await test('PL-02',async(o,ok)=>{
  const a=await nw(()=>prepare('boss',A,{...D(BA,0,L(uuid(),uuid(),'1')),x:1}));o.shape=a.out;ok(a.out===INVALID&&empty(a.changed),'a wrong request: 23514');
  const b=await nw(()=>prepare('boss',A,D(BA,0,L(uuid(),uuid(),'1'))));o.draft=b.out;ok(b.out===HELD&&effect(b.changed)===NONE,'a draft: HELD');
  const c=await nw(()=>approve('boss',A,V(BA,{price_rule_id:uuid(),proof_id:uuid()})));o.version=c.out;ok(c.out===HELD&&effect(c.changed)===NONE,'an approval: HELD');
});
await provisionIsolation(admin,database);await F.profilesOn();
const kg=await F.unit(A,'KG','MASS',3),pcs=await F.unit(A,'PCS','COUNT',0),box=await F.unit(A,'BOX','COUNT',0),bkg=await F.unit(B,'KG','MASS',3);
const [i1,i2,i3,i4]=await Promise.all(['Sweet one','Sweet two','Not here','Not for sale'].map(n=>F.item('boss',A,n,n==='Sweet two'?pcs:kg))),ib=await F.item('other',B,'Foreign',bkg);
await F.conv('boss',A,box,pcs,'12','1',{item_id:i2});
await F.profile('boss',A,BA,i1,kg);await F.profile('boss',A,BA,i2,pcs);await F.profile('boss',A,BA,i4,kg,{can_sell:false,roles:['RAW_MATERIAL']});await F.profile('boss',A,BA2,i1,kg);await F.profile('other',B,BB,ib,bkg);await sleep(400);

let D1,V1;const LS=[L(i1,kg,'320.5'),L(i2,pcs,'25.00'),L(i2,box,'290')];
await test('PL-03',async(o,ok)=>{
  o.none=await refusal(()=>inForce(A,BA,iso()));ok(o.none===MISSING,'no list yet: a sale is HELD by name');
  const x=await nw(async()=>{D1=await prepare('boss',A,{...D(BA,0,...LS),note:'first'});});o.out=x.out;o.changed=effect(x.changed);ok(x.out==='OK'&&o.changed===DRAFT(3),'one draft, three lines, one proof, one receipt, one audit row');
  const [d]=await admin`SELECT *, tenant_id=${A.T} t FROM com.price_draft WHERE id=${D1.price_rule_id}`;ok(d.t&&d.currency==='XTS'&&d.line_count==='3'&&d.base_revision==='0'&&d.note==='first'&&d.prepared_by===P.boss&&d.business_id===BA.id&&D1.line_count==='3'&&!D1.replayed,'the head');
  const l=await lines('boss',A,D1.price_rule_id);ok(l.map(r=>[r.line_no,r.item_name,r.unit_code,r.unit_price].join('/')).join()==='1/Sweet one/KG/320.5,2/Sweet two/PCS/25,3/Sweet two/BOX/290','the lines');
  const [p]=await admin`SELECT a.object_bytes b, a.content_hash h, a.state s, a.media_type m, v.kind k, v.subject_kind sk, v.subject_ref r, v.scope_id sc, v.content_hash vh, v.source_result=c.native_evidence_result bound, c.id cid, t.subject_kind tk, t.subject_ref tr
    FROM ops.evidence_artifact a JOIN ops.artifact_provenance v ON v.artifact_id=a.id JOIN ops.command_receipt c ON c.id=v.producer_receipt_id JOIN ops.artifact_typed_subject t ON t.provenance_id=v.id WHERE a.id=${D1.proof_id}`;
  const doc=JSON.parse(p.b.toString('utf8'));o.doc=doc;
  ok(sha(p.b)===p.h&&p.vh===p.h&&p.s==='QUARANTINED'&&p.m==='application/json'&&p.k==='PRICE_LIST_DRAFT'&&p.sk==='SERVER_DERIVED'&&p.r===D1.price_rule_id&&p.sc===BA.scope&&p.bound&&p.cid===D1.command_receipt_id&&p.tk==='SERVER_DERIVED'&&p.tr===D1.price_rule_id,'the proof is bound to the receipt and the draft');
  ok(doc.price_rule_id===D1.price_rule_id&&doc.business_id===BA.id&&doc.currency==='XTS'&&doc.lines.map(r=>[r.line_no,r.item_id,r.uom_id,r.unit_price].join('/')).join()===[[1,i1,kg,'320.5'],[2,i2,pcs,'25'],[3,i2,box,'290']].map(r=>r.join('/')).join(),'and holds the exact list');
  const forge=over=>refusal(()=>admin.begin(tx=>tx`INSERT INTO ops.artifact_provenance (id,tenant_id,artifact_id,scope_id,producer_receipt_id,kind,subject_kind,subject_ref,content_hash,verification_state,source_payload)
    SELECT ${uuid()},tenant_id,artifact_id,scope_id,producer_receipt_id,${over.kind??'PRICE_LIST_DRAFT'},'SERVER_DERIVED',${over.ref??D1.price_rule_id},${over.hash??p.h},'QUARANTINED',source_payload FROM ops.artifact_provenance WHERE artifact_id=${D1.proof_id}`));
  o.forge={subject:await forge({ref:uuid()}),hash:await forge({hash:'0'.repeat(64)}),kind:await forge({kind:'RPT_SOURCE_MANIFEST'})};ok(o.forge.subject.startsWith('23514')&&o.forge.hash.startsWith('23514')&&o.forge.kind!=='OK','another subject, hash or kind does not bind');
  const [r]=await lists('boss',A,BA.id);ok(r.state==='DRAFT'&&r.proof_id===D1.proof_id&&r.prepared_by===P.boss&&r.revision===null&&r.approved_by===null,'the screen shows a draft');
});

await test('PL-04',async(o,ok)=>{
  const ef=iso(-1000),x=await nw(async()=>{V1=await approve('boss2',A,V(BA,D1,{effective_from:ef}));});o.out=x.out;o.changed=effect(x.changed);ok(x.out==='OK'&&o.changed===VERSION,'one version, one receipt, one occurrence, one audit row');
  const [r]=await admin`SELECT * FROM com.price_rule WHERE id=${D1.price_rule_id}`,[p]=await admin`SELECT content_hash h FROM ops.evidence_artifact WHERE id=${D1.proof_id}`;o.definition=r.definition;const q=r.definition.parameters;
  ok(V1.price_version_id===D1.price_rule_id&&V1.revision==='1'&&r.state==='ACTIVE'&&r.rule_key==='price-list'&&r.revision==='1'&&r.effective_to===null&&r.proof_ref===D1.proof_id&&r.approved_by===P.boss2&&+r.effective_from===Date.parse(ef),'price_version_id is the rule');
  ok(Object.keys(r.definition).sort().join()==='artifact_hash,effective_from,family,parameters,schema_version'&&r.definition.family==='PRICE_RULE'&&r.definition.artifact_hash===p.h&&Date.parse(r.definition.effective_from)===Date.parse(ef)
    &&Object.keys(q).sort().join()==='currency,price_basis,proof_id,rule_definition_id,rule_handler,scope_id'&&q.scope_id===BA.scope&&q.proof_id===D1.proof_id&&q.currency==='XTS','the definition of T-074, nothing more');
  const [c]=await admin`SELECT c.effect_refs::text e, c.result_projection rp, c.scope_id=${BA.scope} sc FROM ops.command_receipt c WHERE c.id=${V1.command_receipt_id}`;ok(c.e==='[]'&&c.sc&&JSON.stringify(c.rp)===JSON.stringify({price_version_id:D1.price_rule_id}),'the result of C-041; no effect');
  ok(await inForce(A,BA,iso())===D1.price_rule_id,'a sale finds it');o.before=await refusal(()=>inForce(A,BA,iso(-60000)));ok(o.before===MISSING,'not before its start');
  const y=await nw(()=>approve('boss',A,V(BA,D1)));o.again=y.out;ok(y.out==='23505:price_rule_already_approved'&&effect(y.changed)===NONE,'once only');
});

let D2;
await test('PL-05',async(o,ok)=>{
  D2=await prepare('boss',A,D(BA,1,L(i1,kg,'330')));
  for(const [k,ef,want] of [['past',iso(-3000),'23514:effective_time_not_live'],['too_far',iso(367*864e5),'23514:effective_time_not_live']]){const x=await nw(()=>approve('boss',A,V(BA,D2,{effective_from:ef})));o[k]=x.out;ok(x.out===want&&effect(x.changed)===NONE,k+': '+want);}
  const at=iso(1500);await approve('boss',A,V(BA,D2,{effective_from:at}));let s=(await lists('boss',A,BA.id)).map(r=>r.state).join();ok(s==='SCHEDULED,IN_FORCE','one in force, one to come');
  ok(await inForce(A,BA,iso())===D1.price_rule_id&&await inForce(A,BA,iso(2000))===D2.price_rule_id,'a sale takes the one of its time');
  const D3=await prepare('boss',A,D(BA,2,L(i1,kg,'340'))),x=await nw(()=>approve('boss',A,V(BA,D3,{effective_from:at})));o.same_start=x.out;ok(x.out==='23514:effective_time_not_after_previous_version','the next starts later');
  await sleep(1600);const r=await lists('boss',A,BA.id);o.states=r.map(z=>z.state);ok(o.states.join()==='DRAFT,IN_FORCE,PAST'&&+r[2].effective_to===+r[1].effective_from&&r[1].effective_to===null,'the earlier one ends when the next starts');
  ok((await lines('boss',A,D2.price_rule_id)).length===1,'every version is the whole list');
  await approve('boss',A,V(BA,D3));await sleep(400);
});

await test('PL-06',async(o,ok)=>{
  const a=await nw(()=>prepare('boss',A,D(BA,1,...LS))),b=await nw(()=>prepare('boss',A,D(BA,9,...LS)));o.old=a.out;o.future=b.out;ok([a,b].every(x=>x.out==='23514:price_list_revision_conflict'&&effect(x.changed)===NONE),'made from an older version, or from none there is');
  const [x,y]=[await prepare('boss',A,D(BA,3,L(i1,kg,'1'))),await prepare('boss2',A,D(BA,3,L(i1,kg,'2')))];
  const r=await Promise.all([refusal(()=>approve('boss',A,V(BA,x))),refusal(()=>approve('boss2',A,V(BA,y)))]);o.race=r.sort();ok(o.race.join()==='23514:price_list_changed_since_prepared,OK','two drafts of one version: one of them wins');
  ok((await lists('boss',A,BA.id)).filter(z=>z.state==='STALE').length===1,'the other one is shown as stale');await sleep(400);
});

const rev=async b=>Number((await admin`SELECT coalesce(max(revision),0)::int n FROM com.price_rule WHERE scope_id=${b.scope}`)[0].n);
await test('PL-07',async(o,ok)=>{
  const n=await rev(BA),d=await prepare('boss',A,D(BA,n,L(i1,kg,'350'))),e=await prepare('boss',A,D(BA,n,L(i1,kg,'360'))),b=await prepare('other',B,D(BB,0,L(ib,bkg,'1')));
  for(const [k,q,want] of [['of_another_draft',V(BA,d,{proof_id:e.proof_id}),'23514:price_proof_mismatch'],['unknown_proof',V(BA,d,{proof_id:uuid()}),'23514:price_proof_mismatch'],['foreign_proof',V(BA,d,{proof_id:b.proof_id}),'23514:price_proof_mismatch'],
    ['unknown_rule',V(BA,d,{price_rule_id:uuid()}),'23503:price_rule_unknown'],['foreign_rule',V(BA,b),'23503:price_rule_unknown'],['of_another_business',V(BA2,d),'23503:price_rule_unknown']]){const x=await nw(()=>approve('boss',A,q));o[k]=x.out;ok(x.out===want&&effect(x.changed)===NONE,k+': '+want);}
});

await test('PL-08',async(o,ok)=>{
  const c=await F.party('boss',A);await F.settings('boss',A,{business_id:BA.id,expected_revision:0,walk_in_customer_id:c,price_needs_second_person:true});
  const d=await prepare('boss',A,D(BA,await rev(BA),L(i1,kg,'351'))),x=await nw(()=>approve('boss',A,V(BA,d)));o.same=x.out;ok(x.out==='23514:price_same_person'&&effect(x.changed)===NONE,'on: who prepared it may not approve it');
  const y=await refusal(()=>approve('boss2',A,V(BA,d)));o.second=y;ok(y==='OK','another person may');await sleep(400);
  await F.settings('boss',A,{business_id:BA.id,expected_revision:1,price_needs_second_person:false});const m=await rev(BA),z=await refusal(()=>publish('boss',A,BA,m,[L(i1,kg,'352')]));o.off=z;ok(z==='OK','off (the default): one person may do both');await sleep(400);
});

await test('PL-09',async(o,ok)=>{
  const n=await rev(BA);for(const [k,l,want] of [['unknown_item',L(uuid(),kg,'1'),'23503:price_item_unknown'],['foreign_item',L(ib,bkg,'1'),'23503:price_item_unknown'],['unknown_unit',L(i1,uuid(),'1'),'23503:price_unit_unknown'],['foreign_unit',L(i1,bkg,'1'),'23503:price_unit_unknown'],
    ['not_in_business',L(i3,kg,'1'),'23514:price_item_not_sold_here'],['not_for_sale',L(i4,kg,'1'),'23514:price_item_not_sold_here'],['no_conversion',L(i1,pcs,'1'),'23514:price_unit_without_conversion'],['another_items_conversion',L(i1,box,'1'),'23514:price_unit_without_conversion']]){
    const x=await nw(()=>prepare('boss',A,D(BA,n,L(i2,pcs,'1'),l)));o[k]=x.out;const d=await withDetail(()=>prepare('boss',A,D(BA,n,L(i2,pcs,'1'),l)));ok(d===want+' [line 2]'&&effect(x.changed)===NONE,k+': '+want+' at line 2');}
  // judged again on the day it starts: the item is no longer sold from tomorrow
  const day=864e5,d=await prepare('boss',A,D(BA,n,L(i2,pcs,'9')));await F.profile('boss',A,BA,i2,pcs,{expected_revision:1,effective_from:iso(day),can_sell:false,roles:['RAW_MATERIAL']});
  o.later=await withDetail(()=>approve('boss',A,V(BA,d,{effective_from:iso(2*day)})));ok(o.later==='23514:price_item_not_sold_here [line 1]','not sold on the day the list starts');
  o.sooner=await refusal(()=>approve('boss',A,V(BA,d)));ok(o.sooner==='OK','still sold today');o.newest=await refusal(()=>prepare('boss',A,D(BA,n+1,L(i2,pcs,'9'))));ok(o.newest==='23514:price_item_not_sold_here','a new draft follows the newest profile');await sleep(400);
});

await test('PL-10',async(o,ok)=>{
  const g=D(BA2,0,L(i1,kg,'1')),line=over=>({...g,lines:[L(i1,kg,'1'),{...L(i1,pcs,'1'),...over}]});let n=0;
  for(const [k,q] of [['x',{...g,x:1}],['expected_revision',{...g,expected_revision:'0'}],['expected_revision',{...g,expected_revision:-1}],['note',{...g,note:''}],['note',{...g,note:5}],['note',{...g,note:'n'.repeat(401)}],['lines',{...g,lines:{}}],['lines',{...g,lines:[]}],['lines',{scope_id:g.scope_id,expected_revision:0}],
    ['lines',{...g,lines:Array.from({length:1001},()=>L(i1,kg,'1'))}],['line 2',line({x:1})],['line 2',line({item_id:'x'})],['line 2',line({uom_id:null})],['line 2',line({unit_price:1})],['line 2',line({unit_price:'0'})],['line 2',line({unit_price:'0.00'})],['line 2',line({unit_price:'-1'})],['line 2',line({unit_price:'1.123456789'})],
    ['line 2',line({unit_price:'01'})],['line 2',line({unit_price:'1e3'})],['line 2',line({unit_price:'1'.repeat(19)})],['line 2',{...g,lines:[L(i1,kg,'1'),'x']}],['line 2',{...g,lines:[L(i1,kg,'1'),L(i1,kg,'2')]}]]){const d=await withDetail(()=>prepare('boss',A,q));o['p'+(++n)]=d;ok(d===INVALID+' ['+k+']','prepare '+n+': names '+k);}
  for(const q of [[],'x',{},{...g,scope_id:1}]){const x=await nw(()=>prepare('boss',A,q));ok(x.out===INVALID&&empty(x.changed),'not a request: 23514');}
  const v=V(BA2,{price_rule_id:uuid(),proof_id:uuid()});
  for(const [k,q] of [['x',{...v,x:1}],['price_rule_id',{...v,price_rule_id:'x'}],['proof_id',{...v,proof_id:null}],['effective_from',{...v,effective_from:'tomorrow'}],['effective_from',{...v,effective_from:'2026-02-30T00:00:00Z'}],['effective_from',{...v,effective_from:'2026-02-03T00:00:00'}],['effective_from',{...v,effective_from:5}]]){
    const d=await withDetail(()=>approve('boss',A,q));o['a'+(++n)]=d;ok(d===BAD+' ['+k+']','approve '+n+': names '+k);}
});

await test('PL-11',async(o,ok)=>{
  const w={scope_id:BA.scope,x:1};
  for(const [k,f,want] of [['unbound',()=>unbound(tx=>tx`SELECT * FROM api.prepare_price_list(${S('boss')},${A.T}::uuid,${tx.json(D(BA,0,...LS))},${key('u')})`),UNBOUND],['prepare_no_grant',()=>prepare('seller',A,w),AUTH],['approve_no_grant',()=>approve('seller',A,w),AUTH],
    ['prepare_other_business_only',()=>prepare('nob',A,w),AUTH],['approve_other_business_only',()=>approve('nob',A,w),AUTH],['foreign_tenant',()=>prepare('other',A,w),AUTH],['foreign_scope',()=>prepare('boss',A,{scope_id:BB.scope}),AUTH],['unknown_scope',()=>approve('boss',A,{scope_id:uuid()}),AUTH],
    ['read_no_grant',()=>lists('seller',A,BA.id),AUTH],['read_other_business_only',()=>lists('nob',A,BA.id),AUTH],['lines_no_grant',()=>lines('seller',A,D1.price_rule_id),AUTH],['lines_other_business_only',()=>lines('nob',A,D1.price_rule_id),AUTH],['lines_unknown',()=>lines('boss',A,uuid()),AUTH],['lines_foreign',()=>lines('other',B,D1.price_rule_id),AUTH]]){
    const x=await nw(f);o[k]=x.out;ok(x.out===want&&empty(x.changed),k+': '+want);}
  const x=await nw(()=>prepare('boss',A,{scope_id:A.R,expected_revision:0,lines:LS}));o.tenant_scope=x.out;ok(x.out==='23514:price_scope_not_business','a price list belongs to one business');
  o.owner=await refusal(()=>lists('maker',A,BA.id));ok(o.owner==='OK','the tenant\'s owner reads without a grant');
});

await test('PL-12',async(o,ok)=>{
  const n=await rev(BA2),k=key('p'),q=D(BA2,n,L(i1,kg,'10.50')),d=await prepare('boss',A,q,k);
  const a=await nw(async()=>{const r=await prepare('boss',A,{...q,lines:[L(i1,kg,'10.5')]},k);ok(r.replayed&&r.price_rule_id===d.price_rule_id&&r.proof_id===d.proof_id&&r.line_count===d.line_count&&r.command_receipt_id===d.command_receipt_id&&String(r.audit_seq)===String(d.audit_seq),'the same list again: the stored result');});ok(a.out==='OK'&&effect(a.changed)===NONE,'the replay writes nothing');
  o.p_changed=await refusal(()=>prepare('boss',A,{...q,note:'n'},k));o.p_actor=await refusal(()=>prepare('boss2',A,q,k));o.p_scope=await refusal(()=>prepare('boss',A,{...q,scope_id:BA.scope},k));
  const k2=key('v'),v=V(BA2,d),e=await approve('boss',A,v,k2);
  const b=await nw(async()=>{const r=await approve('boss',A,v,k2);ok(r.replayed&&r.price_version_id===e.price_version_id&&r.revision===e.revision&&r.command_receipt_id===e.command_receipt_id&&String(r.audit_seq)===String(e.audit_seq),'the same approval again: the stored result');});ok(b.out==='OK'&&effect(b.changed)===NONE,'the replay writes nothing');
  o.v_changed=await refusal(()=>approve('boss',A,{...v,effective_from:iso(9000)},k2));o.v_actor=await refusal(()=>approve('boss2',A,v,k2));
  ok([o.p_changed,o.p_scope,o.v_changed].every(x=>x==='23505:idempotency_key_reused_with_different_payload')&&[o.p_actor,o.v_actor].every(x=>x==='23505:idempotency_key_reused_by_another_actor'),'another request, scope or person under the key');
  await sleep(400);const g=D(BA2,n+1,L(i1,kg,'11')),k3=key('r'),r=await Promise.all([1,2,3].map(()=>prepare('boss',A,g,k3).then(x=>x.replayed?'replay':'new:'+(o.d=x)?.price_rule_id.length,fmt)));o.one_key=r.sort();ok(o.one_key.join()==='new:36,replay,replay','three at once with one key: one draft');
  const z=await Promise.all(['boss','boss2'].map(w=>refusal(()=>approve(w,A,V(BA2,o.d)))));o.two=z.sort();ok(o.two.join()==='23505:price_rule_already_approved,OK','two approvals at once: one version');delete o.d;await sleep(400);
});

await test('PL-13',async(o,ok)=>{
  const d=await prepare('boss',A,D(BA2,await rev(BA2),L(i1,kg,'12'))),s=F.session();let done=false,p;
  try{await s.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT api._price_version_at(${A.T}::uuid,${BA2.scope}::uuid,now())`;
      const v=V(BA2,d,{effective_from:iso(2500)});p=approve('boss',A,v).then(()=>{done=true;});o.waits=await F.waiting();ok(o.waits&&!done,'an approval waits for a sale that has read the list');});
    await p;ok(done,'and goes on when it is finished');}finally{await s.end();}
});

await test('PL-15',async(o,ok)=>{
  const b=await F.business(A,EA.E,'Synthetic third');for(const a of ['PreparePriceList','ApprovePrice','SetBusinessItemProfile'])for(const k of ['boss','boss2'])await F.grantAt(A,k,a,b.scope);
  await F.profile('boss',A,b,i1,kg);await sleep(400);const day=864e5,states=async()=>(await lists('boss',A,b.id)).map(z=>z.state).join(),put=async(over,ef,who='boss')=>{const n=await rev(b),d=await prepare('boss',A,{...D(b,n,L(i1,kg,String(100+n))),...over});return {d,go:()=>approve(who,A,V(b,d,{effective_from:ef}))};};
  const one=await put({},iso(-1000));await one.go();const wrong=await put({},iso(360*day));await wrong.go();
  const NOT='23514:effective_time_not_after_previous_version';
  for(const [k,ef] of [['today',iso(300)],['in_30_days',iso(30*day)]]){const p=await put({},ef),x=await nw(p.go);o[k]=x.out;ok(x.out===NOT&&effect(x.changed)===NONE,k+': not over a waiting list unseen');}
  const month=await put({replaces_waiting:true},iso(30*day)),x=await nw(()=>month.go());o.out=x.out;ok(x.out==='OK'&&effect(x.changed)===VERSION,'a list that says so takes its place: one version, nothing else changed');
  const s=await lists('boss',A,b.id),at=d=>s.find(z=>z.price_rule_id===d.price_rule_id);ok(at(wrong.d).state==='REPLACED'&&at(wrong.d).effective_to===null&&at(month.d).state==='SCHEDULED'&&at(month.d).replaces_waiting&&at(month.d).effective_to===null&&at(one.d).state==='IN_FORCE'&&+at(one.d).effective_to===+at(month.d).effective_from,'the wrong one is REPLACED, the first ends when the new one starts');
  ok(await inForce(A,b,iso(29*day))===one.d.price_rule_id&&await inForce(A,b,iso(31*day))===month.d.price_rule_id&&await inForce(A,b,iso(361*day))===month.d.price_rule_id,'at every later time the right list, also after the wrong date');
  const later=await put({replaces_waiting:true},iso(31*day)),y=await nw(later.go);o.later=y.out;ok(y.out===NOT&&effect(y.changed)===NONE,'a list that is to replace one never starts after it');
  const start=at(month.d).effective_from.toISOString(),same=await put({replaces_waiting:true},start);o.same=await refusal(same.go);ok(o.same==='OK'&&await inForce(A,b,iso(31*day))===same.d.price_rule_id,'at the same moment: the newer one');
  const now=await put({replaces_waiting:true},iso(400));await now.go();await sleep(500);o.states=await states();ok(await inForce(A,b,iso(31*day))===now.d.price_rule_id&&o.states==='IN_FORCE,REPLACED,STALE,REPLACED,STALE,STALE,REPLACED,PAST','now: every waiting list is replaced');
  const none=await put({replaces_waiting:true},iso(300));o.none=await refusal(none.go);await sleep(400);ok(o.none==='OK'&&(await states()).startsWith('IN_FORCE,PAST,'),'nothing waits: an ordinary next list; the one that had started is past, not replaced');
  const [e]=await admin`SELECT convert_from(object_bytes,'UTF8')::jsonb->'replaces_waiting' r FROM ops.evidence_artifact WHERE id=${now.d.proof_id}`,[f]=await admin`SELECT convert_from(object_bytes,'UTF8')::jsonb->'replaces_waiting' r FROM ops.evidence_artifact WHERE id=${one.d.proof_id}`;ok(e.r===true&&f.r===false,'the paper that is approved says it');
  const k=key('w'),q=D(b,await rev(b),L(i1,kg,'9'));await prepare('boss',A,q,k);o.replay=await refusal(()=>prepare('boss',A,{...q,replaces_waiting:false},k));o.changed=await refusal(()=>prepare('boss',A,{...q,replaces_waiting:true},k));ok(o.replay==='OK'&&o.changed==='23505:idempotency_key_reused_with_different_payload','said false is not said; said true is another request');
  o.bad=await withDetail(()=>prepare('boss',A,{...q,replaces_waiting:'yes'}));ok(o.bad===INVALID+' [replaces_waiting]','true or false only');
});

await test('PL-14',async(o,ok)=>{
  const many=await Promise.all(Array.from({length:40},(_,i)=>F.item('boss',A,'Bulk '+i,pcs)));for(const m of many)await F.profile('boss',A,BA2,m,pcs);
  const units=await Promise.all(Array.from({length:24},(_,i)=>F.unit(A,'PACK'+i,'COUNT',0)));for(const [i,u] of units.entries())await F.conv('boss',A,u,pcs,String(i+2),'1');
  const big=many.flatMap(m=>[pcs,...units].map((u,i)=>L(m,u,String(i+1))));o.lines=big.length;const t=Date.now(),d=await prepare('boss',A,D(BA2,await rev(BA2),...big));o.prepare_ms=Date.now()-t;const t2=Date.now();await approve('boss',A,V(BA2,d,{effective_from:iso(6000)}));o.approve_ms=Date.now()-t2;
  ok(big.length===1000&&d.line_count==='1000'&&o.prepare_ms<5000&&o.approve_ms<5000,'a thousand lines, prepared and approved');
  for(const t of ['com.price_draft','com.price_line','com.price_rule'])for(const s of [`UPDATE ${t} SET id=id`,`DELETE FROM ${t}`,`TRUNCATE ${t} CASCADE`]){const x=await refusal(()=>admin.begin(tx=>tx.unsafe(s)));o[s]=x;ok(x!=='OK',s+': refused');}
  for(const t of ['com.price_draft','com.price_line','com.price_rule']){const x=await refusal(()=>admin.begin(tx=>tx.unsafe(`INSERT INTO ${t} SELECT * FROM ${t} LIMIT 1`)));o['own insert '+t]=x;ok(x.startsWith('55000:HELD: '+t+' is produced only by its B05 command'),t+': no other producer');}
  const seen=await F.inside(B.T,tx=>tx`SELECT (SELECT count(*)::int FROM com.price_rule) r, (SELECT count(*)::int FROM com.price_line) l, (SELECT count(*)::int FROM com.price_draft) d`);o.seen=seen[0];ok(seen[0].r===0&&seen[0].l===1&&seen[0].d===1,'the other tenant sees its own draft only');
});

await F.integrity({'B5-5-INT-02':['PL-12'],'B5-5-INT-03':['PL-14'],'B5-5-INT-10':['PL-01','PL-14'],'B5-5-INT-11':['PL-11'],'B5-5-INT-12':['PL-03','PL-04'],'B5-5-INT-13':['PL-02'],'B5-5-INT-15':['PL-10','PL-15'],'B5-5-INT-16':['PL-01'],'B5-5-INT-17':['PL-14']});
await finish('b05_price_list_postgres');
