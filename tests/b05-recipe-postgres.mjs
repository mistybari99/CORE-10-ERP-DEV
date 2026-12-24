// B05 card B5-1 #187 recipe / BOM (C-211 PublishRecipeBOM r1; migration 130 PROVISIONAL, K-150 (1)-(8)), receipt key b05_recipe_postgres. Center H-21.4, H-21.5.
// Real PostgreSQL, SYNTHETIC data only, a throwaway database migrated through the whole chain. The B5-1-INT cases are those of b05/design/contracts.json.
//   B5-1-RB-01  storage: keys, rules, the forward edge FE-095, K-1 and K-5.
//   B5-1-RB-02  the production capability: as shipped nobody has it and both commands stay HELD; then every state of an assignment.
//   B5-1-RB-03  the worked example: every row of a recipe.
//   B5-1-RB-04  the shape of a request; what a recipe line may not name.
//   B5-1-RB-05  the goods: made here, kept in stock, not set aside, in the business's own profile when the recipe starts.
//   B5-1-RB-06  revisions and their time.
//   B5-1-RB-07  no circle, at any depth and in time; another business is another tree.
//   B5-1-RB-08  at most 20 levels, also when two trees are joined.
//   B5-1-RB-09  the review: another person, exactly this recipe, once; a unit that changed since.
//   B5-1-RB-10  the recipe method: none, one, two.
//   B5-1-RB-11  at once: one revision, one circle, one key.
//   B5-1-RB-12  the read.
//   B5-1-RB-13  a long one: 300 lines.
//   B5-1-INT-02 replay; -03 one writer; -07 exact quantities; -10 row security; -11 authority first; -12 one audit row; -13 synthetic only; -15 rollback;
//   -16 definer functions; -17 the read across tenants.
//   B5-1-RB-14  NOT_RUN: what r1 holds, with its re-entry.
// Disclosed: legal entities, businesses, the recipe method and the capability pack.production with its assignment are direct synthetic rows, because no admitted
// writer produces them. For the capability the suite drops the CHECK of 013 / 053 in this throwaway database (as tests/b02-profile-activation-postgres.mjs does);
// B5-1-RB-02 first shows the database as shipped, where can_manufacture and every recipe are HELD. C-311 is promoted here only.
// Usage: node tests/b05-recipe-postgres.mjs local <unix-socket-dir> <database>
import {harness,uuid,refusal,fmt,one,DAY,ROUTE_MEMBERS} from './lib-b04.mjs';

const H=await harness('b05rb',['cook','cook2','rootonly','shoponly','setter','other']);
const {admin,w,P,S,key,as,nw,census,delta,test,notRun,setup,finish}=H;
const empty=c=>Object.keys(c).length===0,sleep=ms=>new Promise(r=>setTimeout(r,ms)),iso=(ms=0)=>new Date(Date.now()+ms).toISOString();
const detail=async f=>{try{await f();return 'OK';}catch(e){return fmt(e)+(e?.detail?' ['+e.detail+']':'');}};
const ROLL=new Error('rollback'),HELD_CAP='55000:HELD: PRODUCTION_CAPABILITY_HELD';
const worlds=await setup({a:[...ROUTE_MEMBERS,'cook','cook2','rootonly','shoponly','setter'],b:[...ROUTE_MEMBERS,'other']},{beforePin:async o=>{await H.routePolicy(o.a,'PostJournal');await H.routePolicy(o.b,'PostJournal');}});
const A=worlds.a,B=worlds.b;
for(const X of [A,B])await as('owner',tx=>tx`SELECT api.register_action(${S('owner')},${X.T}::uuid,${X.R}::uuid,'PublishRecipeBOM'::text,'NONMONETARY'::text)`);

// ---------------------------------------------------------------- businesses
const PROFILE=uuid(),FROM=new Date('2025-01-01T00:00:00Z');
await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${PROFILE},1,now(),now(),${'b05rb-'+PROFILE.slice(0,8)},
  ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',parameters:{profile_key:'b05rb-'+PROFILE.slice(0,8),required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:uuid()}})},'READY')`;
const entity=async X=>{const E=uuid();await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
    VALUES (${E},${X.T},1,now(),now(),'Synthetic legal entity',NULL,'XTS','ACTIVE',${'le-'+E.slice(0,8)},'XX',now()-interval '600 days')`;
  await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${uuid()},${X.T},'ENTITY',${E},now()-interval '600 days')`;return E;};
const business=async(X,E)=>{const Bz=uuid(),SC=uuid();await admin.begin(async tx=>{
    await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key) VALUES (${Bz},${X.T},1,now(),now(),'Synthetic business',${PROFILE},'ACTIVE',${'setup-b05rb-'+Bz.slice(0,8)})`;
    await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to) VALUES (${uuid()},${X.T},1,now(),now(),${Bz},${E},${FROM},NULL)`;
    await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from,valid_to) VALUES (${SC},${X.T},'BUSINESS',${E},${Bz},${FROM},NULL)`;});return {id:Bz,scope:SC,X};};
const EA=await entity(A),EB=await entity(B);
const BA=await business(A,EA),BA2=await business(A,EA),BZ=await business(A,EA),BB=await business(B,EB);
const grantAt=(X,who,action,scope)=>admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
  VALUES (${uuid()},${X.T},1,${X.vf},${X.vf},${X.m[who]},${action},${scope},NULL,NULL,${X.vf},NULL,NULL,'ALLOW')`;
for(const k of ['cook','cook2','rootonly'])await A.grant(k,'PublishRecipeBOM');await B.grant('other','PublishRecipeBOM');
for(const [k,bs] of [['cook',[BA,BA2,BZ]],['cook2',[BA]],['shoponly',[BA]]])for(const b of bs)await grantAt(A,k,'PublishRecipeBOM',b.scope);await grantAt(B,'other','PublishRecipeBOM',BB.scope);

// ---------------------------------------------------------------- the command
const publish=(who,X,q,ik=key('rb'),conn=w)=>as(who,tx=>tx`SELECT * FROM api.publish_recipe_bom(${S(who)},${X.T}::uuid,${tx.json(q)},${ik})`.then(one),conn);
const ask=(who,X,payload,scope=X.R,action='PublishRecipeBOM')=>as(who,tx=>tx`SELECT * FROM api.request_action(${S(who)},${X.T}::uuid,${scope}::uuid,${action}::text,${tx.json(payload)}::jsonb,'synthetic recipe'::text,'{}'::uuid[],NULL::bigint,
  ${new Date(Date.now()+DAY)}::timestamptz,${key('ra')}::text)`.then(one));
const vote=async(who,X,id,decision='APPROVE')=>{const [i]=await admin`SELECT r.version::int v, r.payload_hash::text h, s.id stage, s.stage_key sk, s.policy_version_id route FROM pol.action_request r JOIN pol.approval_stage_assignment s ON (s.tenant_id,s.request_id)=(r.tenant_id,r.id) WHERE r.id=${id}`;
  return as(who,tx=>tx`SELECT * FROM api.review_action(${S(who)},${X.T}::uuid,${id}::uuid,${decision},'synthetic review','{}'::uuid[],${i.v}::bigint,${i.sk},${i.h},${i.route}::uuid,${i.stage}::uuid,${key('rv')})`.then(one));};
const approved=async(q,{who='cook',X=A}={})=>{const r=await ask(who,X,q);await vote('rev1',X,r.request_id);return {...q,review_id:(await vote('rev2',X,r.request_id)).review_id};};
const make=async(q,o={})=>publish(o.who??'cook',o.X??A,await approved(q,o),o.ik);
let nn=0;const L=(item_id,qty,uom_id,over={})=>({line_key:'L'+(++nn),item_id,qty:String(qty),uom_id,...over});
const Q=(output_item_id,lines,over={})=>({business_id:BA.id,output_item_id,revision:1,input_lines:lines,planned_yield:'10',routing_ref:null,effective_from:iso(8000),...over});
const TABLES=['mfg.recipe_version','mfg.bom','mfg.bom_line'],clean=c=>!TABLES.some(t=>c[t])&&!c['pol.review_intent_consumption']&&!c['ops.command_receipt'];
// each: [request (or a promise of one) , the refusal, options]; the paper is approved first, the refusal is of the publication and leaves nothing
const refused=async(ok,o,cases)=>{for(const [k,[q,want,opt={}]] of Object.entries(cases)){const a=await approved(await q,opt),d=await nw(()=>publish(opt.who??'cook',opt.X??A,a));o[k]=d.out;ok(d.out.startsWith(want)&&clean(d.changed),k+': '+want);}};

// ======================================================================== before a synthetic context
await test('B5-1-INT-13',async(o,ok)=>{
  o.unarmed=await nw(()=>publish('cook',A,{...Q(uuid(),[L(uuid(),1,uuid())]),review_id:uuid()}));ok(o.unarmed.out.startsWith('55000:HELD: SYNTHETIC_CONTEXT_REQUIRED')&&empty(o.unarmed.changed),'without a live synthetic context nothing is published');
  o.marker=(await admin`SELECT c.relname::text t, a.attnotnull nn, (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid=c.oid AND contype='f' AND conkey=ARRAY[a.attnum]) fk FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid WHERE c.oid='mfg.recipe_version'::regclass AND a.attname='synthetic_marker_id'`)[0];
  ok(o.marker?.nn&&o.marker.fk.includes('foundation.synthetic_isolation_marker(id)'),'every recipe names its synthetic context');
  o.pol=(await admin`SELECT c.relname||':'||p.polcmd::text n, coalesce(pg_get_expr(p.polqual,p.polrelid),pg_get_expr(p.polwithcheck,p.polrelid)) e FROM pg_policy p JOIN pg_class c ON c.oid=p.polrelid WHERE c.relnamespace='mfg'::regnamespace ORDER BY 1`);
  ok(o.pol.length===6&&o.pol.every(p=>p.e.includes('rls_tenant()')&&p.e.includes('live_synthetic_marker()')),'the three tables are read and written under the live context only');
});
await H.normalMode();

// ---------------------------------------------------------------- goods
for(const a of ['RegisterItem','PublishConversion'])await A.grant('setter',a);await B.grant('other','RegisterItem');
const unit=(T,c,d,p)=>admin`SELECT api._publish_synthetic_unit(${T}::uuid, ${c}, ${d}, ${p}::integer) AS id`.then(r=>r[0].id);
const U={kg:await unit(A.T,'kg','MASS',3),g:await unit(A.T,'g','MASS',0),tola:await unit(A.T,'tola','MASS',3),pinch:await unit(A.T,'pinch','MASS',0),pc:await unit(A.T,'pc','COUNT',0),sack:await unit(A.T,'sack','MASS',0)},UB=await unit(B.T,'kg','MASS',3);
const regItem=(who,T,name,uom)=>as(who,tx=>tx`SELECT * FROM api.register_item(${S(who)}, ${T}::uuid, ${tx.json({item_name:name,item_kind:'GOODS',base_uom_id:uom})}, ${key('i')})`.then(r=>r[0].item_id));
const conv=(from,to,n,d,over={})=>as('setter',tx=>tx`SELECT * FROM api.publish_conversion(${S('setter')}, ${A.T}::uuid, ${tx.json({from_uom_id:from,to_uom_id:to,numerator:n,denominator:d,rounding:'HALF_EVEN',effective_from:iso(-1000),...over})}, ${key('c')})`);
await conv(U.g,U.kg,'1','1000');await conv(U.pinch,U.kg,'1','3');await conv(U.sack,U.kg,'50','1');
const [{n:NUM115}]=await admin`SELECT handler_migration n FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile'`;
await admin`SELECT iam._promote_grantable_action('SetBusinessItemProfile','set_business_item_profile',${NUM115},'999')`;
for(const b of [BA,BA2,BZ])await grantAt(A,'setter','SetBusinessItemProfile',b.scope);await grantAt(B,'other','SetBusinessItemProfile',BB.scope);
const setProfile=(b,item,over={},who='setter',uom=U.kg)=>as(who,tx=>tx`SELECT * FROM api.set_business_item_profile(${S(who)}, ${b.X.T}::uuid, ${tx.json({business_id:b.id,item_id:item,expected_revision:0,effective_from:iso(250),roles:['RAW_MATERIAL','SELLABLE'],can_buy:true,can_sell:true,can_stock:true,
  can_manufacture:false,can_rent:false,can_maintain:false,accounting_class:'INVENTORY',tracking_mode:'BULK',expiry_required:false,valuation_method:'MOVING_AVERAGE',negative_stock_allowed:false,stock_uom_id:uom,purchase_uom_id:uom,sales_uom_id:uom,...over})}, ${key('p')})`);
const MADE={can_manufacture:true},I={};
const goods=async(names,over,bs=[BA])=>{for(const n of names){I[n]=await regItem('setter',A.T,'Synthetic '+n,U.kg);for(const b of bs)await setProfile(b,I[n],over);}};
await goods(['sugar','milk','flour'],{},[BA,BA2]);
const method=async(X,version,from='2025-01-01T00:00:00Z',to=null)=>{const id=uuid();await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
  await tx`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
    VALUES (${id},${X.T},'recipe_method',${version},${X.R},'c10.recipe-method/1',${uuid()},${'d'.repeat(64)},${uuid()},${from},${to})`;});return id;};

// ======================================================================== storage
await test('B5-1-RB-01',async(o,ok)=>{
  o.cons=Object.fromEntries((await admin`SELECT conrelid::regclass::text||'.'||conname n, pg_get_constraintdef(oid) d FROM pg_constraint WHERE connamespace='mfg'::regnamespace OR conname='configuration_source_member_mfg_recipe_version_fkey'`).map(r=>[r.n,r.d]));
  const has=(n,d)=>ok(o.cons[n]===d,n+': '+d);
  has('mfg.bom_line.bom_line_one_number','UNIQUE (tenant_id, bom_id, line_no)');has('mfg.bom_line.bom_line_one_key','UNIQUE (tenant_id, bom_id, line_key)');
  has('mfg.recipe_version.recipe_version_one_revision','UNIQUE (tenant_id, business_id, output_item_id, revision)');has('mfg.recipe_version.recipe_version_one_start','UNIQUE (tenant_id, business_id, output_item_id, effective_from)');
  has('mfg.recipe_version.recipe_version_one_receipt','UNIQUE (tenant_id, command_receipt_id)');has('mfg.bom.bom_one_per_recipe','UNIQUE (tenant_id, recipe_version_id)');
  has('mfg.bom.bom_of_its_recipe','FOREIGN KEY (tenant_id, business_id, output_item_id, revision, effective_from, recipe_version_id) REFERENCES mfg.recipe_version(tenant_id, business_id, output_item_id, revision, effective_from, id) ON DELETE RESTRICT');
  has('ops.configuration_source_member.configuration_source_member_mfg_recipe_version_fkey','FOREIGN KEY (tenant_id, mfg_recipe_version_id) REFERENCES mfg.recipe_version(tenant_id, id) ON DELETE RESTRICT');
  ok(!Object.keys(o.cons).some(k=>/routing/.test(k)),'the routing reference has no foreign key (K-150 (3))');
  o.k1=(await admin`SELECT state||':'||subject_kind||':'||first_owner_default r FROM iam.grantable_action WHERE action_key='PublishRecipeBOM'`)[0]?.r;ok(o.k1==='SUPPORTED:NONMONETARY:false','K-1');
  o.k5=(await admin`SELECT work_class r FROM sas.action_work_class WHERE action_key='PublishRecipeBOM'`)[0]?.r;ok(o.k5==='MANDATORY','K-5');
  o.family=(await admin`SELECT pol.valid_definition_family('recipe_method','c10.recipe-method/1') a, pol.valid_definition_family('recipe_method','v1') b, pol.valid_definition_family('method_version_ref','v1') c, pol.valid_definition_family('recipe','c10.recipe-method/1') d`)[0];
  ok(o.family.a&&!o.family.b&&o.family.c&&!o.family.d,'one new definition family with one schema; the others as before');
});

// ======================================================================== the production capability
const CAP=uuid(),CAPV=uuid(),CAPX=uuid();
const assign=async(b,over={})=>{const id=uuid(),r={cap:CAP,from:FROM,to:null,...over};await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
  await tx`INSERT INTO pro.capability_assignment (id,tenant_id,version,created_at,updated_at,business_id,capability_id,method_version_ref,valid_from,valid_to,activation_method_member_id) VALUES (${id},${b.X.T},1,now(),now(),${b.id},${r.cap},${uuid()},${r.from},${r.to},NULL)`;
  if(r.event)await tx`INSERT INTO pro.capability_assignment_event ${tx(await eventRow(tx,b.X.T,id,r.event))}`;});return id;};
const eventRow=async(tx,T,assignment,kind)=>{const cols=(await tx`SELECT attname::text n, format_type(atttypid,NULL) t FROM pg_attribute WHERE attrelid='pro.capability_assignment_event'::regclass AND attnum>0 AND NOT attisdropped AND attnotnull AND attgenerated=''`),r={};
  const set={tenant_id:T,assignment_id:assignment,event_kind:kind,seq:1,version:1};for(const c of cols)r[c.n]=set[c.n]??(c.t==='uuid'?uuid():c.t.startsWith('timestamp')?new Date():/int/.test(c.t)?1:c.t.startsWith('char')?'0'.repeat(64):'fixture');return r;};
const unassign=id=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`DELETE FROM pro.capability_assignment_event WHERE assignment_id=${id}`;await tx`DELETE FROM pro.capability_assignment WHERE id=${id}`;});
await test('B5-1-RB-02',async(o,ok)=>{
  I.shipped=await regItem('setter',A.T,'Synthetic shipped',U.kg);
  o.shipped_profile=await refusal(()=>setProfile(BA,I.shipped,MADE));ok(o.shipped_profile.startsWith('55000:HELD: MANUFACTURE_CAPABILITY_HELD'),'as shipped: a good made here is HELD');
  await setProfile(BA,I.shipped);await sleep(400);
  await refused(ok,o,{shipped_recipe:[Q(I.shipped,[L(I.sugar,1,U.kg)]),HELD_CAP]});
  o.shipped_capability=await refusal(()=>admin`INSERT INTO pol.capability (id,version,created_at,updated_at,action_key,handler_key,schema_version,proof_ref,state,proof_ref_kind,proof_tenant_id) VALUES (${uuid()},1,now(),now(),'pack.production','h','v1',${uuid()},'ACTIVE','aud.evidence_receipt',${A.T})`);
  ok(o.shipped_capability.includes('capability_platform_attestation_dependency'),'as shipped: the capability cannot exist');
  await admin.begin(async tx=>{await tx`ALTER TABLE pol.capability DROP CONSTRAINT capability_platform_attestation_dependency`;await tx`SET LOCAL session_replication_role=replica`;
    for(const [id,k,st] of [[CAP,'pack.production','ACTIVE'],[CAPX,'pack.other','ACTIVE'],[CAPV,'pack.production','REGISTERED']])
      await tx`INSERT INTO pol.capability (id,version,created_at,updated_at,action_key,handler_key,schema_version,proof_ref,state,proof_ref_kind,proof_tenant_id) VALUES (${id},1,now(),now(),${k},'handler.fixture',${id===CAPV?'v0':'v1'},${uuid()},${st},'aud.evidence_receipt',${A.T})`;});
  I.trial=await regItem('setter',A.T,'Synthetic trial',U.kg);
  for(const [k,over,want] of [['other_capability',{cap:CAPX},false],['capability_not_active',{cap:CAPV},false],['not_yet',{from:new Date(Date.now()+DAY)},false],['ended',{to:new Date(Date.now()-1000)},false],['ends_later',{to:new Date(Date.now()+DAY)},false],['paused',{event:'PAUSE'},false],['withdrawn',{event:'WITHDRAW'},false],['resumed',{event:'RESUME'},true]]){
    const id=await assign(BZ,over);o[k]=await refusal(()=>as('setter',async tx=>{await tx`SELECT * FROM api.set_business_item_profile(${S('setter')}, ${A.T}::uuid, ${tx.json({business_id:BZ.id,item_id:I.trial,expected_revision:0,effective_from:iso(250),roles:['SELLABLE'],can_buy:false,can_sell:true,can_stock:true,can_manufacture:true,
      can_rent:false,can_maintain:false,accounting_class:'INVENTORY',tracking_mode:'BULK',expiry_required:false,valuation_method:'MOVING_AVERAGE',negative_stock_allowed:false,stock_uom_id:U.kg,purchase_uom_id:U.kg,sales_uom_id:U.kg})}, ${key('p')})`;throw ROLL;}));
    ok(want?o[k]==='rollback':o[k].startsWith('55000:HELD: MANUFACTURE_CAPABILITY_HELD'),k+(want?': made here':': HELD'));await unassign(id);}
  await assign(BA);await assign(BA2);await assign(BB);
  o.of_one_business=await refusal(()=>setProfile(BZ,I.trial,MADE));ok(o.of_one_business.startsWith('55000:HELD: MANUFACTURE_CAPABILITY_HELD'),'the capability of one business is not that of another');
});
const PAUSE_BA2=async f=>{const [{id}]=await admin`SELECT id FROM pro.capability_assignment WHERE business_id=${BA2.id}`;await unassign(id);await f();await assign(BA2);};

await goods(['sweet','curd','syrup','cake','dough'],MADE,[BA,BA2]);
await goods(['rice','rice2','p','q','r','s','t','u','x1','x2','x3','x4','y1','y2','z1','long'],MADE);
await sleep(500);

// ======================================================================== none, one, two recipe methods
await test('B5-1-RB-10',async(o,ok)=>{
  await refused(ok,o,{none:[Q(I.rice,[L(I.sugar,1,U.kg)]),'55000:HELD: RECIPE_METHOD_NOT_REGISTERED']});
});
const MREF=await method(A,'recipe/1');await method(B,'recipe/1');

// ======================================================================== the worked example
let R1,Q1,K1=key('first');const ROUTING=uuid();
await test('B5-1-RB-03',async(o,ok)=>{
  // one batch gives 12.5 kg of sweet from 10 kg milk, 2 500 g sugar and half a sack... of flour: 0.5 is finer than a sack is counted, so 1 sack
  const q=Q(I.sweet,[L(I.milk,'10.000',U.kg,{line_key:'milk'}),L(I.sugar,'2500',U.g,{line_key:'sugar'}),L(I.flour,'1',U.sack,{line_key:'flour'}),L(I.sugar,'0.125',U.kg,{line_key:'sugar-on-top',lot_id:null,serial_ids:[]})],{planned_yield:'12.500',routing_ref:ROUTING});
  Q1=await approved(q);const c0=await census();R1=await publish('cook',A,Q1,K1);o.changed=delta(c0,await census());o.result=R1;
  ok(R1.state==='ACTIVE'&&R1.replayed===false&&Array.isArray(R1.evidence_ids)&&!R1.evidence_ids.length,'the answer of C-211');
  const [r]=await admin`SELECT v.*, i.item_code, b.id bom, b.bom_key, b.revision::int brev, b.base_output_qty::text y, b.business_id bb, b.state bs, b.effective_from bf FROM mfg.recipe_version v JOIN mdm.item i ON i.id=v.output_item_id JOIN mfg.bom b ON b.recipe_version_id=v.id WHERE v.id=${R1.subject_ref}`;o.head=r;
  ok(r.recipe_key===r.item_code&&r.bom_key===r.item_code&&r.business_id===BA.id&&r.bb===BA.id&&Number(r.revision)===1&&r.brev===1&&r.method_ref===MREF&&r.routing_ref===ROUTING&&r.state==='ACTIVE'&&r.bs==='ACTIVE'&&r.y==='12.500000000000'
    &&r.effective_from.toISOString()===q.effective_from&&r.bf.toISOString()===q.effective_from&&r.command_receipt_id===R1.command_receipt_id,'the recipe and its head: key of the good, revision 1, the one method, the routing as given, the yield of one batch');
  o.lines=(await admin`SELECT line_no::int n, line_key k, item_id i, qty::text q, uom_id u, base_qty::text b FROM mfg.bom_line WHERE bom_id=${r.bom} ORDER BY line_no`).map(l=>({...l}));
  const want=[['milk',I.milk,'10.000000000000',U.kg,'10.000000000000'],['sugar',I.sugar,'2500.000000000000',U.g,'2.500000000000'],['flour',I.flour,'1.000000000000',U.sack,'50.000000000000'],['sugar-on-top',I.sugar,'0.125000000000',U.kg,'0.125000000000']];
  ok(JSON.stringify(o.lines)===JSON.stringify(want.map(([k,i,q2,u,b],n)=>({n:n+1,k,i,q:q2,u,b}))),'four inputs in their order, as written and in the unit of the good; one good may come twice');
  ok(!['inv.movement','fin.journal','inv.stock_account'].some(t=>o.changed[t])&&o.changed['mfg.recipe_version']===1&&o.changed['mfg.bom']===1&&o.changed['mfg.bom_line']===4,'one recipe, one head, four lines; no stock moves and nothing is posted');
});

await test('B5-1-INT-02',async(o,ok)=>{
  const a=await nw(async()=>{const r=await publish('cook',A,Q1,K1);o.again=r;return r.replayed&&r.subject_ref===R1.subject_ref&&r.command_receipt_id===R1.command_receipt_id&&r.audit_seq===R1.audit_seq?'SAME':'OTHER';});
  ok(a.out==='SAME'&&clean(a.changed)&&!a.changed['aud.audit_record'],'the same request with its key: the first answer, nothing new');
  o.other_body=await refusal(()=>publish('cook',A,{...Q1,planned_yield:'13'},K1));ok(o.other_body.startsWith('23505:idempotency_key_reused_with_different_payload'),'the key with another recipe');
  o.other_person=await refusal(()=>publish('cook2',A,Q1,K1));ok(o.other_person.startsWith('23505:idempotency_key_reused_by_another_actor'),'the key of another person');
  o.new_key=(await nw(()=>publish('cook',A,Q1)));ok(o.new_key.out==='23505:request_already_adopted'&&clean(o.new_key.changed),'the same approval with a new key: spent');
});

await test('B5-1-INT-12',async(o,ok)=>{
  o.rows=(await admin`SELECT action_key a, subject_table t, seq, scope_id s, actor_id p FROM aud.audit_record WHERE tenant_id=${A.T} AND (subject_id=${R1.subject_ref} OR subject_id IN (SELECT id FROM pol.review_intent_consumption WHERE apply_receipt_id=${R1.command_receipt_id}))`);
  const own=o.rows.filter(r=>r.t==='mfg.recipe_version');ok(own.length===1&&own[0].a==='PublishRecipeBOM'&&own[0].seq===R1.audit_seq&&own[0].s===BA.scope&&own[0].p===P.cook,'one audit row for the recipe: who, where, in the answer');
  ok(o.rows.length===2,'and the one of the approval it used up (052)');
  o.receipts=(await admin`SELECT count(*)::int n FROM ops.command_receipt WHERE action_key='PublishRecipeBOM'`)[0].n;ok(o.receipts===1,'one receipt');
});

await test('B5-1-INT-03',async(o,ok)=>{
  const ROW={'mfg.recipe_version':tx=>tx`INSERT INTO mfg.recipe_version SELECT (jsonb_populate_record(v,jsonb_build_object('id',${uuid()}::text,'revision',99,'effective_from',now()+interval '99 days'))).* FROM mfg.recipe_version v LIMIT 1`,
    'mfg.bom':tx=>tx`INSERT INTO mfg.bom SELECT (jsonb_populate_record(v,jsonb_build_object('id',${uuid()}::text))).* FROM mfg.bom v LIMIT 1`,'mfg.bom_line':tx=>tx`INSERT INTO mfg.bom_line SELECT (jsonb_populate_record(v,jsonb_build_object('id',${uuid()}::text,'line_no',99,'line_key','x'))).* FROM mfg.bom_line v LIMIT 1`};
  for(const t of TABLES){
    o[t+' insert']=await refusal(()=>admin.begin(tx=>ROW[t](tx)));ok(o[t+' insert'].startsWith('55000:HELD: '+t+' is produced only by its B05 command'),t+': a direct row is refused, the administrator included');
    for(const [k,s] of [['update',`UPDATE ${t} SET id=id`],['delete',`DELETE FROM ${t}`],['truncate',`TRUNCATE ${t} CASCADE`]]){o[t+' '+k]=await refusal(()=>admin.begin(async tx=>{await tx.unsafe(s);throw ROLL;}));ok(o[t+' '+k]!=='rollback'&&o[t+' '+k]!=='OK',t+': no '+k);}
    o[t+' app']=await refusal(()=>w.begin(tx=>tx.unsafe(`SELECT 1 FROM ${t}`)));ok(o[t+' app'].startsWith('42501:'),t+': nothing for the application');
    const [p]=await admin`SELECT has_table_privilege('c10_definer',${t},'SELECT') AND has_table_privilege('c10_definer',${t},'INSERT') rw, has_table_privilege('c10_definer',${t},'UPDATE') OR has_table_privilege('c10_definer',${t},'DELETE') OR has_table_privilege('c10_definer',${t},'TRUNCATE') more`;ok(p.rw&&!p.more,t+': the command reads and adds, no more');}
});

await test('B5-1-INT-16',async(o,ok)=>{
  for(const [sig,app] of [['api.publish_recipe_bom(text,uuid,jsonb,text)',true],['api.recipe_bom_versions(text,uuid,uuid,uuid)',true],['api.set_business_item_profile(text,uuid,jsonb,text)',true],['api._business_has_capability(uuid,uuid,text,timestamptz)',false],['api._recipe_request(jsonb)',false],['api._recipe_levels(uuid,uuid,uuid[],timestamptz,boolean,uuid)',false]]){
    const [f]=await admin`SELECT p.prosecdef def, pg_get_userbyid(p.proowner) owner, p.proconfig::text cfg, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app, EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) pub FROM pg_proc p WHERE p.oid=${sig}::regprocedure`;o[sig]=f;
    ok(f.def===app&&f.app===app&&f.owner==='c10_definer'&&f.cfg==='{"search_path=pg_catalog, pg_temp"}'&&!f.pub,sig+(app?': definer, fixed path, for the application':': private'));}
});

// ======================================================================== authority
await test('B5-1-INT-11',async(o,ok)=>{
  const q=Q(I.rice,[L(uuid(),1,uuid())]),a=await approved(q),bad={...q,business_id:uuid(),review_id:uuid()};   // a real approval of an unknown input
  for(const [k,who,x] of [['tenant_grant_only','rootonly',a],['no_grant','setter',a],['other_tenant','other',a],['unknown_business','cook',bad],['foreign_business','cook',{...a,business_id:BB.id}],['business_not_granted','cook2',{...a,business_id:BA2.id}]]){
    const d=await nw(()=>publish(who,A,x));o[k]=d.out;ok(d.out==='42501:authority held'&&empty(d.changed),k+': no authority, and nothing about the goods is said');}
  o.with_authority=await refusal(()=>publish('cook',A,a));ok(o.with_authority==='23503:stock_item_unknown','who may publish is told what is wrong');
  o.unbound=await refusal(()=>w.begin(tx=>tx`SELECT * FROM api.publish_recipe_bom(${S('cook')},${A.T}::uuid,${tx.json(a)},${key('un')})`));ok(o.unbound.startsWith('42501:'),'an unproven caller');
  o.shop_only_asks=await refusal(()=>ask('shoponly',A,q));o.shop_only_at_shop=await refusal(()=>ask('shoponly',A,q,BA.scope));ok(o.shop_only_asks==='42501:authority held'&&o.shop_only_at_shop==='42501:authority held','disclosed: who may publish in one business only cannot ask for the review yet (052: a request is made with tenant authority)');
  o.unknown_review=await refusal(()=>publish('cook',A,{...q,review_id:uuid()}));ok(o.unknown_review==='23503:recipe_review_unknown','an unknown review');
});

// ======================================================================== shape
await test('B5-1-RB-04',async(o,ok)=>{
  const base={...Q(I.rice,[L(I.sugar,1,U.kg)]),review_id:uuid()},line=base.input_lines[0],INV='23514:publish_recipe_request_invalid';
  const no=k=>{const x={...base};delete x[k];return x;},ln=over=>({...base,input_lines:[{...line,...over}]}),lno=k=>{const x={...line};delete x[k];return {...base,input_lines:[x]};};
  const bad={array:[base],text:'x',extra:{...base,note:'x'},no_lines:{...base,input_lines:[]},lines_text:{...base,input_lines:'x'},too_many:{...base,input_lines:Array.from({length:1001},(_,i)=>({...line,line_key:'k'+i}))},yield_zero:{...base,planned_yield:'0'},yield_zero2:{...base,planned_yield:'0.000'},
    yield_number:{...base,planned_yield:10},yield_minus:{...base,planned_yield:'-1'},yield_13:{...base,planned_yield:'1.0000000000001'},yield_big:{...base,planned_yield:'1'+'0'.repeat(26)},yield_exp:{...base,planned_yield:'1e3'},revision_zero:{...base,revision:0},revision_text:{...base,revision:'1'},revision_half:{...base,revision:1.5},
    from_no_zone:{...base,effective_from:'2027-01-01T00:00:00'},from_infinity:{...base,effective_from:'infinity'},from_13th:{...base,effective_from:'2027-13-01T00:00:00Z'},routing_text:{...base,routing_ref:'x'},
    line_text:{...base,input_lines:['x']},line_extra:ln({note:'x'}),line_key_blank:ln({line_key:''}),line_key_space:ln({line_key:'a b'}),line_zero:ln({qty:'0'}),line_number:ln({qty:1}),line_minus:ln({qty:'-1'}),line_item_text:ln({item_id:'x'}),line_uom_null:ln({uom_id:null}),same_key:{...base,input_lines:[line,{...line,item_id:I.milk}]}};
  for(const k of ['business_id','output_item_id','revision','input_lines','planned_yield','effective_from','review_id'])bad['no_'+k]=no(k);for(const k of ['line_key','item_id','qty','uom_id'])bad['line_no_'+k]=lno(k);
  const c0=await census();for(const [k,q] of Object.entries(bad)){o[k]=await refusal(()=>publish('cook',A,q));ok(o[k]===INV,k);}
  for(const [k,v] of [['lot_id',uuid()],['serial_ids',[uuid()]],['source_line_id',uuid()],['location_id',uuid()],['lot_id','x']]){const r=await detail(()=>publish('cook',A,ln({[k]:v})));o['held_'+k+typeof v]=r;ok(r===`23514:recipe_names_goods_not_stock [${k}]`,'a recipe line names no '+k);}
  o.two_held=await detail(()=>publish('cook',A,ln({location_id:uuid(),lot_id:uuid()})));ok(o.two_held.endsWith('[location_id,lot_id]'),'all of them named');
  for(const [k,ik] of [['key_blank',''],['key_long','k'.repeat(161)],['key_null',null]]){o[k]=await refusal(()=>publish('cook',A,base,ik));ok(o[k]===INV,k);}
  o.routing_left_out=await refusal(()=>publish('cook',A,no('routing_ref')));ok(o.routing_left_out==='23503:recipe_review_unknown','the routing may be left out: the shape is accepted');
  ok(clean(delta(c0,await census())),'nothing was written');
});

// ======================================================================== exact quantities
await test('B5-1-INT-07',async(o,ok)=>{
  const lines=(...x)=>Q(I.rice,x);
  await refused(ok,o,{finer_than_unit:[lines(L(I.sugar,'0.5',U.g)),'23514:stock_qty_precision'],yield_finer:[{...lines(L(I.sugar,1,U.kg)),planned_yield:'1.0001'},'23514:stock_qty_precision'],inexact:[lines(L(I.sugar,1,U.kg),L(I.milk,1,U.pinch)),'23514:stock_conversion_inexact'],
    no_rule:[lines(L(I.sugar,1,U.tola)),'23514:stock_conversion_missing'],other_dimension:[lines(L(I.sugar,1,U.pc)),'23514:stock_conversion_missing'],unknown_unit:[lines(L(I.sugar,1,uuid())),'23503:stock_unit_unknown'],unknown_item:[lines(L(uuid(),1,U.kg)),'23503:stock_item_unknown'],
    foreign_unit:[lines(L(I.sugar,1,UB)),'23503:stock_unit_unknown'],unknown_output:[Q(uuid(),[L(I.sugar,1,U.kg)]),'23503:recipe_output_unknown']});
  const a=await approved(lines(L(I.sugar,1,U.kg),L(I.milk,1,U.kg),L(I.milk,1,U.pinch)));o.line_named=await detail(()=>publish('cook',A,a));ok(o.line_named==='23514:stock_conversion_inexact [3]','the line is named');
  // three pinches are exactly one kg; the smallest quantity a gram can give
  const r=await make({...lines(L(I.sugar,3,U.pinch),L(I.milk,1,U.g)),planned_yield:'0.001'});
  o.exact=(await admin`SELECT array_agg(l.base_qty::text ORDER BY l.line_no) b, b.base_output_qty::text y FROM mfg.bom b JOIN mfg.bom_line l ON l.bom_id=b.id WHERE b.recipe_version_id=${r.subject_ref} GROUP BY b.id`)[0];ok(o.exact.b.join()==='1.000000000000,0.001000000000'&&o.exact.y==='0.001000000000','exact, never rounded');
});

// ======================================================================== the goods
await test('B5-1-RB-05',async(o,ok)=>{
  for(const n of ['bought','machine','oven','asleep','late'])I[n]=await regItem('setter',A.T,'Synthetic '+n,U.kg);
  const GEAR={roles:['EQUIPMENT'],accounting_class:'ASSET',can_stock:false,can_sell:false};
  await setProfile(BA,I.bought);await setProfile(BA,I.machine,GEAR);await setProfile(BA,I.asleep,MADE);await setProfile(BA,I.oven,{roles:['EQUIPMENT','SELLABLE'],accounting_class:'ASSET',can_stock:false,...MADE});await sleep(400);
  await as('setter',tx=>tx`SELECT * FROM api.set_business_item_profile(${S('setter')}, ${A.T}::uuid, ${tx.json({business_id:BA.id,item_id:I.asleep,expected_revision:1,effective_from:iso(200),state:'SUSPENDED'})}, ${key('p')})`);
  await setProfile(BA,I.late,{...MADE,effective_from:iso(30000)});await sleep(400);
  const one1=[L(I.sugar,1,U.kg)];
  await refused(ok,o,{not_made_here:[Q(I.bought,one1),'23514:recipe_output_not_made_here'],not_kept:[Q(I.oven,one1),'23514:recipe_output_not_stocked'],output_asleep:[Q(I.asleep,one1),'55000:ITEM_PROFILE_SUSPENDED'],input_not_kept:[Q(I.dough,[L(I.sugar,1,U.kg),L(I.machine,1,U.kg)]),'23514:recipe_input_not_stocked'],
    input_asleep:[Q(I.dough,[L(I.asleep,1,U.kg)]),'55000:ITEM_PROFILE_SUSPENDED'],not_in_this_business:[Q(I.sweet,[L(I.rice,1,U.kg)],{business_id:BA2.id}),'55000:ITEM_PROFILE_MISSING'],before_its_profile:[Q(I.late,one1),'55000:ITEM_PROFILE_MISSING']});
  o.when_it_starts=await refusal(async()=>make(Q(I.late,one1,{effective_from:iso(40000)})));ok(o.when_it_starts==='OK','the profile that will be in force when the recipe starts decides');
  await PAUSE_BA2(async()=>refused(ok,o,{capability_gone:[Q(I.sweet,one1,{business_id:BA2.id}),HELD_CAP]}));
});

// ======================================================================== revisions
await test('B5-1-RB-06',async(o,ok)=>{
  const q=(revision,ms,yield1='10')=>Q(I.cake,[L(I.flour,1,U.kg)],{revision,effective_from:iso(ms),planned_yield:yield1});
  await refused(ok,o,{starts_at_two:[q(2,8000),'23514:recipe_revision_conflict'],yesterday:[q(1,-DAY),'23514:effective_time_not_live'],too_far:[q(1,367*DAY),'23514:effective_time_not_live']});
  const r1=await make(q(1,10000));o.first=r1.state;
  await refused(ok,o,{one_again:[q(1,20000),'23514:recipe_revision_conflict'],three:[q(3,20000),'23514:recipe_revision_conflict'],not_later:[{...q(2,0),effective_from:(await admin`SELECT effective_from f FROM mfg.recipe_version WHERE id=${r1.subject_ref}`)[0].f.toISOString()},'23514:recipe_not_after_previous'],earlier:[q(2,8000),'23514:recipe_not_after_previous']});
  await make(q(2,20000,'11'));o.rows=(await admin`SELECT revision::int r FROM mfg.recipe_version WHERE output_item_id=${I.cake} ORDER BY 1`).map(x=>x.r);ok(o.rows.join()==='1,2','the first stays, the second follows');
  o.other_business=await refusal(()=>make(Q(I.cake,[L(I.sugar,1,U.kg)],{business_id:BA2.id})));ok(o.other_business==='OK','another business counts its own revisions of the same good');
});

// ======================================================================== no circle
await test('B5-1-RB-07',async(o,ok)=>{
  const of=(out,inp,over={})=>Q(I[out],[L(I.sugar,1,U.kg),...inp.map(k=>L(I[k],1,U.kg))],over),SELF='23514:recipe_made_of_itself';
  await refused(ok,o,{itself:[of('p',['p']),SELF]});
  await make(of('p',['q']));await make(of('q',['r','s']));await make(of('s',['t']));
  await refused(ok,o,{two:[of('r',['p']),SELF],three:[of('t',['p']),SELF],through_the_middle:[of('t',['u','q']),SELF]});
  o.side=await refusal(()=>make(of('u',['s','t'])));ok(o.side==='OK','two ways to the same good are no circle');
  o.other_business=[await refusal(()=>make(Q(I.sweet,[L(I.syrup,1,U.kg)],{business_id:BA2.id}))),await refusal(()=>make(Q(I.syrup,[L(I.sweet,1,U.kg)]))),await refusal(()=>make(Q(I.syrup,[L(I.sweet,1,U.kg)],{business_id:BA2.id})))];
  ok(o.other_business[0]==='OK'&&o.other_business[1]==='OK'&&o.other_business[2].startsWith(SELF),'each business has its own tree');
  // in time: x1 is made of x2 until its second recipe starts in 30 s
  await make(of('x1',['x2']));await make(of('x1',['x3'],{revision:2,effective_from:iso(30000)}));
  await refused(ok,o,{while_it_stands:[of('x2',['x1']),SELF],a_later_recipe:[of('x3',['x1']),SELF]});
  o.after_it=await refusal(async()=>make(of('x2',['x1'],{effective_from:iso(32000)})));ok(o.after_it==='OK','once the old recipe has ended it closes no circle');
});

// ======================================================================== depth
await test('B5-1-RB-08',async(o,ok)=>{
  await Promise.all(['c','d'].map(async t=>{for(let i=0;i<=10;i++){const n=t+i;I[n]=await regItem('setter',A.T,'Synthetic '+n,U.kg);await setProfile(BA,I[n],MADE);}}));await sleep(400);
  await Promise.all(['c','d'].map(async t=>{for(let i=0;i<10;i++)await make(Q(I[t+i],[L(I[t+(i+1)],1,U.kg)]));}));   // two trees of ten levels
  await refused(ok,o,{joined_21:[Q(I.c10,[L(I.d0,1,U.kg)]),'23514:recipe_too_deep']});
  o.joined_20=await refusal(()=>make(Q(I.c10,[L(I.d1,1,U.kg)])));ok(o.joined_20==='OK','ten and nine levels joined by one: twenty');
  await refused(ok,o,{one_below:[Q(I.d10,[L(I.sugar,1,U.kg)]),'23514:recipe_too_deep'],one_above:[Q(I.z1,[L(I.c0,1,U.kg)]),'23514:recipe_too_deep'],still_a_circle:[Q(I.d10,[L(I.c0,1,U.kg)]),'23514:recipe_made_of_itself']});
});

// ======================================================================== the review
await test('B5-1-RB-09',async(o,ok)=>{
  const q=Q(I.dough,[L(I.flour,2,U.kg)],{effective_from:iso(20000)}),a=await approved(q);
  const no=async(k,f,want,l)=>{const d=await nw(f);o[k]=d.out;ok(d.out.startsWith(want)&&clean(d.changed),l);};
  await no('not_the_same',()=>publish('cook',A,{...a,planned_yield:'11'}),'23514:adopt_effect_digest_mismatch','exactly what was reviewed');
  await no('other_line',()=>publish('cook',A,{...a,input_lines:[{...a.input_lines[0],qty:'3'}]}),'23514:adopt_effect_digest_mismatch','each line of it');
  await no('another_person',()=>publish('cook2',A,a),'42501:adopter_not_requester','who asked publishes');
  const r=await ask('cook',A,q);o.own_vote=await refusal(async()=>{await A.grant('cook','ReviewAction');await vote('cook',A,r.request_id);});ok(o.own_vote!=='OK','nobody reviews their own recipe: '+o.own_vote);
  const v1=await vote('rev1',A,r.request_id);await no('one_vote',()=>publish('cook',A,{...q,review_id:v1.review_id}),'23514:request_not_approved','one vote of two');
  const r2=await ask('cook',A,q),v2=await vote('rev1',A,r2.request_id,'REJECT');await no('rejected',()=>publish('cook',A,{...q,review_id:v2.review_id}),'23514:review_not_an_approval','a refusal is no approval');
  // an approval of another command
  await as('owner',tx=>tx`SELECT api.register_action(${S('owner')},${A.T}::uuid,${A.R}::uuid,'DefineFiscalPeriod'::text,'NONMONETARY'::text)`);await A.grant('cook','DefineFiscalPeriod');
  const f=await ask('cook',A,q,A.R,'DefineFiscalPeriod');await vote('rev1',A,f.request_id);const fv=await vote('rev2',A,f.request_id);await no('of_another_command',()=>publish('cook',A,{...q,review_id:fv.review_id}),'23503:recipe_review_unknown','an approval of another command');
  // the unit changes between the review and the publication
  const c=Q(I.dough,[L(I.flour,1,U.sack)],{effective_from:iso(20000)}),ca=await approved(c);await conv(U.sack,U.kg,'40','1',{effective_from:iso(1500)});
  o.unit_changed=await detail(()=>publish('cook',A,ca));ok(o.unit_changed.startsWith('55000:HELD: RECIPE_UNIT_CHANGED')&&o.unit_changed.endsWith('[1]'),'a sack that became smaller after the review: HELD, the line named');
  o.reviewed_again=await refusal(()=>make({...c,input_lines:[L(I.flour,1,U.sack)]}));ok(o.reviewed_again==='OK','reviewed again with the new sack: published');
  o.new_sack=(await admin`SELECT l.base_qty::text b FROM mfg.bom_line l JOIN mfg.bom b ON b.id=l.bom_id WHERE b.output_item_id=${I.dough}`)[0].b;ok(o.new_sack==='40.000000000000','the factor in force when the recipe starts');
  o.first_recipe=(await admin`SELECT base_qty::text b FROM mfg.bom_line WHERE line_key='flour'`)[0].b;ok(o.first_recipe==='50.000000000000','a published recipe keeps its quantity');
});

// ======================================================================== at once
const hold=async(f,n=2)=>{const conns=await Promise.all(Array.from({length:n},()=>w.reserve().then(c=>c.release())));void conns;return Promise.all(f.map(x=>refusal(x)));};
await test('B5-1-RB-11',async(o,ok)=>{
  const [a,b]=[await approved(Q(I.y1,[L(I.y2,1,U.kg)])),await approved(Q(I.y2,[L(I.y1,1,U.kg)]))];
  o.circle=await hold([()=>publish('cook',A,a),()=>publish('cook',A,b)]);ok(o.circle.filter(x=>x==='OK').length===1&&o.circle.some(x=>x.startsWith('23514:recipe_made_of_itself')),'two halves of a circle at once: one');
  const [c,d]=[await approved(Q(I.x4,[L(I.sugar,1,U.kg)])),await approved(Q(I.x4,[L(I.sugar,2,U.kg)],{effective_from:iso(9000)}),{who:'cook2'})];
  o.revision=await hold([()=>publish('cook',A,c),()=>publish('cook2',A,d)]);ok(o.revision.filter(x=>x==='OK').length===1&&o.revision.some(x=>x.startsWith('23514:recipe_revision_conflict')),'one revision at once: one');
  const e=await approved(Q(I.rice2,[L(I.sugar,1,U.kg)])),k=key('same');const r=await Promise.all([publish('cook',A,e,k),publish('cook',A,e,k)]);o.key=r.map(x=>x.replayed);ok(r[0].subject_ref===r[1].subject_ref&&r.filter(x=>x.replayed).length===1,'one key at once: one recipe, one replay');
});

// ======================================================================== rollback
await test('B5-1-INT-15',async(o,ok)=>{
  const a=await approved(Q(I.curd,[L(I.milk,1,U.kg),L(I.sugar,1,U.kg)]));
  const back=await nw(()=>as('cook',async tx=>{await tx`SELECT * FROM api.publish_recipe_bom(${S('cook')},${A.T}::uuid,${tx.json(a)},${key('back')})`;throw ROLL;}));o.caller=back;ok(back.out==='rollback'&&empty(back.changed),'the caller goes back: nothing stays');
  await admin.unsafe(`CREATE FUNCTION public.b05rb_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.line_no=2 THEN RAISE EXCEPTION 'planted failure' USING ERRCODE='58000'; END IF; RETURN NEW; END $$; CREATE TRIGGER z_fail BEFORE INSERT ON mfg.bom_line FOR EACH ROW EXECUTE FUNCTION public.b05rb_fail()`);
  const mid=await nw(()=>publish('cook',A,a));o.middle=mid;ok(mid.out.startsWith('58000:planted failure')&&empty(mid.changed),'a failure at the second line: no recipe, no head, no receipt, the approval unspent');
  await admin.unsafe('DROP TRIGGER z_fail ON mfg.bom_line; DROP FUNCTION public.b05rb_fail()');
  o.after=await refusal(()=>publish('cook',A,a));ok(o.after==='OK','the same approval still publishes');
});

// ======================================================================== the other tenant
let RB;
await test('B5-1-INT-10',async(o,ok)=>{
  const ib=await regItem('other',B.T,'Synthetic other tenant sweet',UB),ib2=await regItem('other',B.T,'Synthetic other tenant sugar',UB);await setProfile(BB,ib,MADE,'other',UB);await setProfile(BB,ib2,{},'other',UB);await sleep(400);
  RB=await make({...Q(ib,[{line_key:'a',item_id:ib2,qty:'1',uom_id:UB}]),business_id:BB.id},{who:'other',X:B});ok(RB.state==='ACTIVE','the other tenant has its own recipe');
  await refused(ok,o,{their_input:[Q(I.r,[L(ib2,1,U.kg)]),'23503:stock_item_unknown'],their_output:[Q(ib,[L(I.sugar,1,U.kg)]),'23503:recipe_output_unknown']});
  const seen=async T=>admin.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${T},true)`;await tx`SET LOCAL ROLE c10_definer`;const r={};for(const t of TABLES)r[t]=(await tx.unsafe(`SELECT count(*)::int n, count(DISTINCT tenant_id)::int t FROM ${t}`))[0];return r;});
  const total=Object.fromEntries(await Promise.all(TABLES.map(async t=>[t,(await admin.unsafe(`SELECT count(*)::int n FROM ${t}`))[0].n])));
  o.a=await seen(A.T);o.b=await seen(B.T);o.none=await seen('');
  for(const t of TABLES)ok(o.a[t].t===1&&o.b[t].n===1&&o.a[t].n+1===total[t]&&o.none[t].n===0,t+': each tenant its own rows, without a tenant none');
  o.foreign_line=await refusal(()=>admin.begin(async tx=>{await tx`ALTER TABLE mfg.bom_line DISABLE TRIGGER USER`;await tx`INSERT INTO mfg.bom_line SELECT ${uuid()},${B.T},bom_id,9,'z',item_id,1,uom_id,1 FROM mfg.bom_line WHERE tenant_id=${A.T} LIMIT 1`;}));ok(o.foreign_line.startsWith('23503:'),'the keys keep a line in its tenant');
});

// ======================================================================== the read
const read=(who,X,b,item=null)=>as(who,tx=>tx`SELECT * FROM api.recipe_bom_versions(${S(who)},${X.T}::uuid,${b}::uuid,${item}::uuid)`);
await test('B5-1-RB-12',async(o,ok)=>{
  const c=await read('cook',A,BA.id,I.cake);o.cake=c.map(r=>({rev:Number(r.revision),from:r.effective_from,to:r.effective_to,now:r.in_force,y:r.base_output_qty}));
  ok(c.length===2&&Number(c[0].revision)===2&&c[0].effective_to===null&&c[1].effective_to.getTime()===c[0].effective_from.getTime()&&c[0].base_output_qty==='11'&&c[1].base_output_qty==='10','newest first; each ends where the next starts');
  const s=(await read('shoponly',A,BA.id,I.sweet))[0];o.sweet=s;ok(s.recipe_version_id===R1.subject_ref&&s.output_item_name==='Synthetic sweet'&&s.method_ref===MREF&&s.routing_ref===ROUTING&&s.base_uom_id===U.kg&&s.lines.length===4&&s.lines[1].qty==='2500'&&s.lines[1].base_qty==='2.5'&&s.lines[1].uom_id===U.g&&s.lines[1].item_name==='Synthetic sugar','the whole recipe, for who may publish in that business');
  const wait=c[1].effective_from.getTime()-Date.now()+50;if(wait>0)await sleep(wait);
  const n=(await read('cook',A,BA.id,I.cake)).map(r=>r.in_force);o.in_force=n;const t=Date.now(),want=[t>=c[0].effective_from.getTime(),t>=c[1].effective_from.getTime()&&t<c[0].effective_from.getTime()];ok(n.join()===want.join()&&want.filter(Boolean).length===1,'one of them is in force');
  const all=await read('cook',A,BA.id),[{n:cnt}]=await admin`SELECT count(*)::int n FROM mfg.recipe_version WHERE business_id=${BA.id}`;o.all=all.length;ok(all.length===cnt&&cnt>30,'all recipes of the business and of no other');
  o.refused=[await refusal(()=>read('rootonly',A,BA.id)),await refusal(()=>read('shoponly',A,BA2.id)),await refusal(()=>read('cook',A,uuid())),await refusal(()=>read('cook',A,null))];ok(o.refused.every(x=>x==='42501:authority held'),'without authority in that business: nothing');
  const d=await nw(()=>read('cook',A,BA.id));ok(empty(d.changed),'a read writes nothing');
});
await test('B5-1-INT-17',async(o,ok)=>{
  o.foreign=[await refusal(()=>read('other',A,BA.id)),await refusal(()=>read('other',B,BA.id)),await refusal(()=>read('cook',B,BB.id)),await refusal(()=>read('cook',A,BB.id))];ok(o.foreign.every(x=>x==='42501:authority held'),'across tenants nothing, by either name');
  const own=await read('other',B,BB.id);o.own=own.length;ok(own.length===1&&own[0].recipe_version_id===RB.subject_ref,'the other tenant reads its own');
  o.their_item=(await read('other',B,BB.id,I.sweet)).length;ok(o.their_item===0,'a good of another tenant: no row');
});

// ======================================================================== a long recipe
await test('B5-1-RB-13',async(o,ok)=>{
  const a=await approved(Q(I.long,Array.from({length:300},(_,i)=>L(i%2?I.sugar:I.milk,i+1,U.g)))),t=Date.now(),r=await publish('cook',A,a);o.ms=Date.now()-t;
  o.sum=(await admin`SELECT count(*)::int n, trim_scale(sum(l.base_qty))::text s, max(l.line_no)::int m FROM mfg.bom_line l JOIN mfg.bom b ON b.id=l.bom_id WHERE b.recipe_version_id=${r.subject_ref}`)[0];ok(o.sum.n===300&&o.sum.m===300&&o.sum.s==='45.15','300 lines, 45.15 kg');ok(o.ms<5000,'in time: '+o.ms+' ms');
  o.too_big=await refusal(()=>ask('cook',A,Q(I.z1,Array.from({length:500},()=>L(I.sugar,1,U.g)))));ok(o.too_big==='23514:request_action_invalid','disclosed: the request route carries 64 KiB, not the 1000 lines of the contract');
});

// two methods in force: last, because it stops every recipe of the tenant
await test('B5-1-RB-10b',async(o,ok)=>{
  await method(A,'recipe/ended','2025-01-01T00:00:00Z','2025-02-01T00:00:00Z');await method(A,'recipe/later',iso(60*DAY));
  o.ended_or_later=await refusal(()=>make(Q(I.z1,[L(I.sugar,1,U.kg)])));ok(o.ended_or_later==='OK','a method that ended, or that starts after the recipe, does not count');
  await method(A,'recipe/2');await refused(ok,o,{two:[Q(I.z1,[L(I.sugar,1,U.kg)],{revision:2,effective_from:iso(20000)}),'55000:HELD: RECIPE_METHOD_AMBIGUOUS']});
});

notRun('B5-1-RB-14','PublishRecipeBOM r1 (K-150) leaves out: a producer of the capability pack.production (the suite lifts the hold of 013 / 053 in its own database); a requester with authority in one business only (052 takes a request with tenant authority only); a configuration source that names a recipe (FE-095 is a key, 055 has no producer of such a row); a routing with its own record.',
  ['the producer of pack.production named by control (K-157)','a typed request at the business scope (052)','the B05 configuration card','the manufacturing pack PM1']);
await finish('b05_recipe_postgres');
