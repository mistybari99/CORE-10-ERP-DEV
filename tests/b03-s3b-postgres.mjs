// B03 pre-build slice S3b (migration 062, provisional): item, variant, conversion, barcode, retirement (receipt key b03_s3b_postgres).
// Real PostgreSQL, an ACTUAL restricted LOGIN role, SYNTHETIC data only, a throwaway database armed for synthetic units (S3a, D-10).
//   I-01  T/241 mdm.item, T/242 mdm.item_variant, T/238 mdm.conversion, T/237 mdm.barcode_alias, T/243 mdm.master_retirement: FORCE RLS,
//         append-only, producer guard, no client privilege; AP07-D3 factors numeric(38,12) > 0; AP07-D4 barcode scheme trio both-or-neither;
//         T/243 evidence_id NOT NULL and the subject kind enum.
//   I-02  RegisterItem (C/18): item, receipt, occurrence, audit; item_code server-derived; no variant; tracking UNKNOWN (never inferred, D-09);
//         replay writes only the authority decision; changed payload / other actor 23505.
//   I-03  RegisterItem HELD before authority, nothing written: variant_attributes (C032 variant/pack branch), alias (T/239, Q-1).
//   I-04  RegisterItem refused, nothing written: invalid shape 23514; unknown / other-tenant base unit 23503; unbound; no grant.
//   I-05  PublishConversion (C/19): global same-dimension conversion and an item-specific cross-dimension rule, stored as the exact rational;
//         replay.
//   I-06  PublishConversion refused, nothing written: factor 0 / negative / scale 13 / JSON number (23514); same unit; global cross-dimension;
//         an existing inverse; same start 23505; earlier start 23514; unknown unit / item 23503.
//   I-07  RegisterBarcode (C/169) parent 0.4: alias at a scope; replay; collision 23505 (no silent merge); selected scheme branch HELD
//         (Q-2, OD-A5 NONE), pack branch and variant branch HELD (C032) before authority; unknown item 23503; the same key with
//         another item refused 23505 (review 062 round 2).
//   I-08  RetireMasterIdentity (C/170) K-1 HELD, no K-5 row: validated, then 55000 RETIREMENT_EVIDENCE_PAIR_NOT_ADMITTED before authority;
//         T/243 refuses even the owner.
//   I-09  producer guard: a direct owner insert into item / variant / conversion / barcode is 55000.
//   I-10  registry K-1 / K-5; every receipt of this run RECORDED with effect_refs [] and committed_at NULL.
//   I-11  (lessons 058-061) exact catalog: the constraint set of each table (both sides in code-unit order), CHECK (false) item_variant_unadmitted
//         and master_retirement_unadmitted (no producer: refused also with triggers bypassed), exact triggers and policies (no INSERT policy
//         without a producer), every foreign key led by an index; the guard trigger function has no EXECUTE grant; no reader or PUBLIC privilege.
//   I-12  writer census over every schema (source text incl. quoted names and MERGE, or a SQL-body dependency): each table has exactly its
//         S3b writer (variant and retirement none); writers definer-owned with a pinned search_path, executable by the app role only;
//         mdm._tenant_root an invoker helper for the definer only; no new SECURITY DEFINER outside api; the key and pair advisory locks.
//   I-13  exact refusal texts with KEY and re-entry: the per-table producer guards and the writers' holds.
//   I-14  read committed (C1E03 before any write), caller context restored after a write and after a refused replay, strict ISO-8601
//         effective_from with an explicit offset, a start in the past refused, absent and JSON-null optional keys replay as one request,
//         marker death (units invisible: unit_unknown), tenant isolation (B sees and uses none of A's items or units), and a tenant that
//         is not ACTIVE refused 55000 HELD: tenant not ACTIVE before authority, nothing written.
//   I-15  (review 062 round 1) effective_from at most 366 days ahead (S-1); no inverse across an item rule and a global rule, either way, under one
//         lock per unordered unit pair (S-2); PublishConversion replays the same instant under another offset, item_id null as absent, and
//         the same factors written differently (S-5, N-1); (round 2) the same key with another numerator, swapped factors, another
//         item, rounding or start is refused 23505.
// Usage: node tests/b03-s3b-postgres.mjs local <unix-socket-dir> <database>
import {harness,uuid,one,refusal,UNBOUND,AUTH} from './lib-b03.mjs';

const H=await harness('s3b',['adm','adm2','nob','bown','cown']);
const {admin,S,key,as,unbound,nw,test,setup,finish}=H;
const empty=c=>Object.keys(c).length===0;
const onlyDecisions=c=>Object.keys(c).every(k=>k==='iam.scope_decision');
const HELD_KEY=(m,k)=>m.startsWith('55000:HELD: '+k+':');
const call=fn=>(who,X,req,ik)=>as(who,tx=>tx.unsafe(`SELECT * FROM api.${fn}($1,$2::uuid,$3::jsonb,$4)`,[S(who),X.T,req,ik]).then(one));
const regItem=call('register_item'),pubConv=call('publish_conversion'),regBarcode=call('register_barcode'),retire=call('retire_master_identity');
const TABLES=['mdm.item','mdm.item_variant','mdm.conversion','mdm.barcode_alias','mdm.master_retirement'];
const soon=(ms=60_000)=>new Date(Date.now()+ms).toISOString();
const VARIANT_HELD="HELD: BARCODE_VARIANT_BRANCH_HELD: RegisterBarcode variant_id (variant branch, C032: mdm.item_variant has no producer in B03); re-entry C032 closed: CP0021/CP0023 reuse proof or a reviewed AP07 delta";
// the same instant written with another explicit offset (+06:00)
const at6=iso=>new Date(Date.parse(iso)+6*3_600_000).toISOString().slice(0,23)+'+06:00';

let A,B,U={},I1,I2;
try{
let C;({A,B,C}=await setup({A:['adm','adm2','nob'],B:['bown'],C:['cown']}));
const m=await H.normalMode();if(m.optional!=='ADMIT')throw new Error('NORMAL mode not armed');
for(const [c,d,p] of [['kg','MASS',3],['g','MASS',0],['pc','COUNT',0],['box','COUNT',0],['l','VOLUME',3]])
  U[c]=(await admin`SELECT api._publish_synthetic_unit(${A.T}::uuid,${c},${d},${p}::integer) AS id`)[0].id;
const UB=(await admin`SELECT api._publish_synthetic_unit(${B.T}::uuid,'kg','MASS',3) AS id`)[0].id;
for(const k of ['adm','adm2'])for(const a of ['RegisterItem','PublishConversion','RegisterBarcode'])await A.grant(k,a);
const UC=(await admin`SELECT api._publish_synthetic_unit(${C.T}::uuid,'pc','COUNT',0) AS id`)[0].id;
for(const a of ['RegisterItem','PublishConversion','RegisterBarcode']){await B.grant('bown',a);await C.grant('cown',a);}
const item=(o={})=>({item_name:'Synthetic Item '+uuid().slice(0,6),item_kind:'GOODS',base_uom_id:U.pc,...o});

await test('I-01',async(o,ok)=>{
  for(const t of TABLES){
    const [x]=await admin`SELECT c.relrowsecurity AND c.relforcerowsecurity AS rls,
      EXISTS(SELECT FROM pg_trigger g WHERE g.tgrelid=c.oid AND NOT g.tgisinternal AND (g.tgtype&1)=0 AND (g.tgtype&56)=56) AS append_only,
      EXISTS(SELECT FROM pg_trigger g WHERE g.tgrelid=c.oid AND g.tgname LIKE 'guard_b03_%') AS guard,
      has_table_privilege('c10_app_writer',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') AS client
      FROM pg_class c WHERE c.oid=to_regclass(${t})`;
    o[t]=x;ok(x&&x.rls&&x.append_only&&x.guard&&!x.client,`${t}: RLS, append-only, guard, no client privilege`);
  }
  o.factor_types=(await admin`SELECT attname||':'||format_type(atttypid,atttypmod) t FROM pg_attribute WHERE attrelid='mdm.conversion'::regclass AND attname IN ('numerator','denominator') ORDER BY 1`).map(r=>r.t);
  ok(JSON.stringify(o.factor_types)===JSON.stringify(['denominator:numeric(38,12)','numerator:numeric(38,12)']),'factors numeric(38,12)');
  const cons=t=>admin`SELECT pg_get_constraintdef(oid) d FROM pg_constraint WHERE conrelid=to_regclass(${t})`.then(r=>r.map(x=>x.d));
  const cv=await cons('mdm.conversion');ok(cv.some(d=>d.includes('numerator > (0)'))&&cv.some(d=>d.includes('denominator > (0)')),'factors > 0');
  const bc=await cons('mdm.barcode_alias');ok(bc.some(d=>d.includes('num_nonnulls(scheme_definition_id, scheme_digest, issuer_namespace)')),'scheme trio both-or-neither');
  const [ev]=await admin`SELECT attnotnull n FROM pg_attribute WHERE attrelid='mdm.master_retirement'::regclass AND attname='evidence_id'`;ok(ev?.n===true,'retirement evidence_id NOT NULL');
  ok((await cons('mdm.item')).includes('FOREIGN KEY (tenant_id, base_uom_id) REFERENCES mdm.unit(tenant_id, id) ON DELETE RESTRICT'),'item base unit composite FK');
});

await test('I-02',async(o,ok)=>{
  const ik=key('item'),req=item();
  const r=await nw(async()=>{I1=await regItem('adm',A,req,ik);return 'OK';});o.out=r.out;o.changed=r.changed;
  ok(r.out==='OK'&&r.changed['mdm.item']===1&&r.changed['ops.command_receipt']===1&&r.changed['ops.occurrence']===1&&r.changed['aud.audit_record']===1&&!r.changed['mdm.item_variant'],'item, receipt, occurrence, audit; no variant');
  ok(I1.variant_id===null&&I1.tracking_state==='UNKNOWN','no variant; tracking UNKNOWN');
  const [it]=await admin`SELECT item_code,state,kind,base_uom_id FROM mdm.item WHERE id=${I1.item_id}`;o.item=it;
  ok(it.item_code==='I-'+I1.item_id.replace(/-/g,'')&&it.state==='ACTIVE'&&it.base_uom_id===U.pc,'server-derived code, ACTIVE, base unit');
  const rp=await nw(async()=>{const x=await regItem('adm',A,req,ik);o.replayed=x.replayed===true&&x.item_id===I1.item_id;return 'OK';});
  ok(o.replayed&&onlyDecisions(rp.changed),'replay');
  o.changed_payload=await refusal(()=>regItem('adm',A,{...req,item_kind:'SERVICE'},ik));o.other_actor=await refusal(()=>regItem('adm2',A,req,ik));
  ok(o.changed_payload==='23505:idempotency_key_reused_with_different_payload'&&o.other_actor==='23505:idempotency_key_reused_by_another_actor','23505');
  I2=await regItem('adm',A,item({base_uom_id:U.kg}),key('item2'));
});

await test('I-03',async(o,ok)=>{
  const cases={variant_attributes:[{variant_attributes:{schema_version_id:uuid(),values:[]}},'VARIANT_BRANCH_HELD'],alias:[{alias:'syn-alias'},'ITEM_ALIAS_HELD']};
  for(const [n,[over,k]] of Object.entries(cases)){
    const r=await nw(()=>regItem('adm',A,item(over),key('h')));const nob=await refusal(()=>regItem('nob',A,item(over),key('hn')));
    o[n]={out:r.out,ungranted:nob};ok(HELD_KEY(r.out,k)&&r.out.includes('re-entry'),`${n}: 55000 ${k}`);ok(HELD_KEY(nob,k),`${n}: before authority`);ok(empty(r.changed),`${n}: nothing written`);}
});

await test('I-04',async(o,ok)=>{
  const bad={empty_name:item({item_name:''}),bad_kind:item({item_kind:'a b'}),extra:{...item(),extra:1},bad_uuid:item({base_uom_id:'x'}),no_unit:{item_name:'x',item_kind:'GOODS'}};
  for(const [n,req] of Object.entries(bad)){const r=await nw(()=>regItem('adm',A,req,key('b')));o[n]=r.out;ok(r.out.startsWith('23514:')&&empty(r.changed),`${n}: 23514, nothing written`);}
  const unk=await nw(()=>regItem('adm',A,item({base_uom_id:uuid()}),key('u')));const other=await nw(()=>regItem('adm',A,item({base_uom_id:UB}),key('o')));
  o.unknown_unit=unk.out;o.other_tenant_unit=other.out;ok(unk.out==='23503:unit_unknown'&&other.out==='23503:unit_unknown','unit 23503');
  ok(onlyDecisions(unk.changed)&&onlyDecisions(other.changed),'nothing written');
  const u=await nw(()=>unbound(tx=>tx.unsafe(`SELECT * FROM api.register_item($1,$2::uuid,$3::jsonb,$4)`,[S('adm'),A.T,item(),key('ub')])));
  const n=await nw(()=>regItem('nob',A,item(),key('n')));const x=await nw(()=>regItem('bown',A,item(),key('x')));
  Object.assign(o,{unbound:u.out,no_grant:n.out,other_tenant_actor:x.out});
  ok(u.out===UNBOUND&&n.out===AUTH&&x.out.startsWith('42501:'),'authority refused');for(const y of [u,n,x])ok(empty(y.changed),'nothing written');
});

let C1;
await test('I-05',async(o,ok)=>{
  const req={from_uom_id:U.kg,to_uom_id:U.g,numerator:'1000',denominator:'1',rounding:'HALF_EVEN',effective_from:soon(1000)},ik=key('conv');
  const r=await nw(async()=>{C1=await pubConv('adm',A,req,ik);return 'OK';});o.out=r.out;o.changed=r.changed;
  ok(r.out==='OK'&&r.changed['mdm.conversion']===1&&r.changed['ops.command_receipt']===1&&C1.state==='ACTIVE','global conversion');
  const [c]=await admin`SELECT numerator::text n,denominator::text d,item_id FROM mdm.conversion WHERE id=${C1.conversion_id}`;o.row=c;
  ok(c.n==='1000.000000000000'&&c.d==='1.000000000000'&&c.item_id===null,'exact rational, global');
  const rp=await nw(async()=>{const x=await pubConv('adm',A,req,ik);o.replayed=x.replayed&&x.conversion_id===C1.conversion_id;return 'OK';});ok(o.replayed&&onlyDecisions(rp.changed),'replay');
  const it=await nw(()=>pubConv('adm',A,{from_uom_id:U.pc,to_uom_id:U.kg,numerator:'0.250000000001',denominator:'1',rounding:'HALF_UP',effective_from:soon(1000),item_id:I1.item_id},key('conv-i')));
  o.item_specific=it.out;ok(it.out==='OK'&&it.changed['mdm.conversion']===1,'item-specific cross-dimension rule');
});

await test('I-06',async(o,ok)=>{
  const c=(x={})=>({from_uom_id:U.box,to_uom_id:U.pc,numerator:'12',denominator:'1',rounding:'HALF_EVEN',effective_from:soon(3_600_000),...x});
  const bad={zero:c({numerator:'0'}),negative:c({denominator:'-1'}),scale_13:c({numerator:'0.0000000000001'}),json_number:c({numerator:12}),
    same_unit:c({to_uom_id:U.box}),bad_rounding:c({rounding:'half up'}),extra:{...c(),x:1}};
  for(const [n,req] of Object.entries(bad)){const r=await nw(()=>pubConv('adm',A,req,key('cb')));o[n]=r.out;ok(r.out.startsWith('23514:')&&empty(r.changed),`${n}: 23514, nothing written`);}
  const run=async(n,req)=>{const r=await nw(()=>pubConv('adm',A,req,key('cr')));o[n]=r.out;ok(onlyDecisions(r.changed),`${n}: nothing written`);return r.out;};
  ok(await run('global_cross_dimension',c({to_uom_id:U.kg}))==='23514:conversion_dimension_mismatch','global cross-dimension');
  ok(await run('inverse',c({from_uom_id:U.g,to_uom_id:U.kg}))==='23514:conversion_inverse_exists','inverse refused');
  ok(await run('unknown_unit',c({to_uom_id:uuid()}))==='23503:unit_unknown','unknown unit');
  ok(await run('unknown_item',c({item_id:uuid()}))==='23503:item_unknown','unknown item');
  const at=soon(7_200_000);ok((await pubConv('adm',A,c({effective_from:at}),key('cs')).then(()=>'OK',e=>e.message))==='OK','first box->pc');
  ok(await run('same_start',c({effective_from:at,numerator:'10'}))==='23505:conversion_exists','same start 23505');
  ok(await run('earlier_start',c({effective_from:soon(3_600_000)}))==='23514:conversion_not_later','earlier start 23514');
});

await test('I-07',async(o,ok)=>{
  const b=(x={})=>({item_id:I1.item_id,code:'2000000000017',scheme:'EAN13',scope_id:A.R,...x}),ik=key('bc');
  const r=await nw(async()=>{o.result=await regBarcode('adm',A,b(),ik);return 'OK';});o.out=r.out;o.changed=r.changed;
  ok(r.out==='OK'&&r.changed['mdm.barcode_alias']===1&&o.result.state==='ACTIVE','alias registered');
  const [row]=await admin`SELECT scheme_definition_id,scheme_digest,issuer_namespace,variant_id FROM mdm.barcode_alias WHERE id=${o.result.barcode_id}`;
  ok(row.scheme_definition_id===null&&row.scheme_digest===null&&row.issuer_namespace===null&&row.variant_id===null,'parent 0.4 row: no scheme trio');
  const rp=await nw(async()=>{const x=await regBarcode('adm',A,b(),ik);o.replayed=x.replayed&&x.barcode_id===o.result.barcode_id;return 'OK';});ok(o.replayed&&onlyDecisions(rp.changed),'replay');
  const bk=await nw(()=>regBarcode('adm',A,b({item_id:I2.item_id}),ik));o.changed_item_same_key=bk.out;
  ok(bk.out==='23505:idempotency_key_reused_with_different_payload'&&onlyDecisions(bk.changed),'same key, another item: 23505');
  o.collision=await refusal(()=>regBarcode('adm',A,b({item_id:I2.item_id}),key('bc2')));ok(o.collision==='23505:barcode_collision','collision explicit');
  const held={scheme:[b({code:'2000000000024',scheme_definition_id:uuid(),scheme_digest:'a'.repeat(64),issuer_namespace:'synthetic'}),'BARCODE_SCHEME_BRANCH_HELD'],
    pack:[b({code:'2000000000031',package_unit_id:U.box}),'BARCODE_PACK_BRANCH_HELD']};
  for(const [n,[req,k]] of Object.entries(held)){const x=await nw(()=>regBarcode('adm',A,req,key('bh')));const y=await refusal(()=>regBarcode('nob',A,req,key('bhn')));
    o[n]={out:x.out,ungranted:y};ok(HELD_KEY(x.out,k)&&HELD_KEY(y,k)&&empty(x.changed),`${n}: ${k} before authority, nothing written`);}
  o.unknown_item=await refusal(()=>regBarcode('adm',A,b({code:'2000000000048',item_id:uuid()}),key('bu')));ok(o.unknown_item==='23503:item_unknown','unknown item');
  // review 062 round 1 S-3: the variant branch is HELD before authority (C032), not refused after it
  const vx=await nw(()=>regBarcode('adm',A,b({code:'2000000000055',variant_id:uuid()}),key('bv')));o.variant=vx.out;
  o.variant_ungranted=await refusal(()=>regBarcode('nob',A,b({code:'2000000000055',variant_id:uuid()}),key('bvn')));
  ok(vx.out==='55000:'+VARIANT_HELD&&o.variant_ungranted==='55000:'+VARIANT_HELD&&empty(vx.changed),'variant_id: BARCODE_VARIANT_BRANCH_HELD before authority, nothing written');
  o.invalid=await refusal(()=>regBarcode('adm',A,b({code:'bad code'}),key('bi')));ok(o.invalid.startsWith('23514:'),'invalid 23514');
});

await test('I-08',async(o,ok)=>{
  o.k1=(await admin`SELECT state||':'||handler_migration s FROM iam.grantable_action WHERE action_key='RetireMasterIdentity'`)[0]?.s;
  o.k5=(await admin`SELECT count(*)::int n FROM sas.action_work_class WHERE action_key='RetireMasterIdentity'`)[0].n;
  ok(o.k1==='HELD:062'&&o.k5===0,'K-1 HELD, no K-5 row');
  const req={subject_ref:I1.item_id,subject_kind:'mdm.item',reason:'synthetic retirement',evidence_id:uuid()};
  const r=await nw(()=>retire('adm',A,req,key('rt')));o.out=r.out;ok(HELD_KEY(r.out,'RETIREMENT_EVIDENCE_PAIR_NOT_ADMITTED')&&r.out.includes('Q-1'),'HELD');ok(empty(r.changed),'nothing written');
  o.ungranted=await refusal(()=>retire('nob',A,req,key('rtn')));ok(HELD_KEY(o.ungranted,'RETIREMENT_EVIDENCE_PAIR_NOT_ADMITTED'),'before authority');
  o.invalid=await refusal(()=>retire('adm',A,{...req,subject_kind:'x.y'},key('rti')));ok(o.invalid.startsWith('23514:'),'validated first');
  const ins=await nw(()=>admin`INSERT INTO mdm.master_retirement (id,tenant_id,occurrence_id,version,created_at,state,subject_ref,subject_kind,successor_ref,reason,evidence_id,subject_ref_kind,successor_ref_kind)
    VALUES (${uuid()},${A.T},NULL,1,now(),'RETIRED',${I1.item_id},'mdm.item',NULL,'x',${uuid()},'mdm.item',NULL)`);
  o.owner_insert=ins.out;ok(HELD_KEY(ins.out,'RETIREMENT_EVIDENCE_PAIR_NOT_ADMITTED')&&empty(ins.changed),'owner insert held');
});

await test('I-09',async(o,ok)=>{
  const at=new Date();
  const ins={item:tx=>tx`INSERT INTO mdm.item (id,tenant_id,version,created_at,updated_at,item_code,name,kind,base_uom_id,state,command_receipt_id)
      VALUES (${uuid()},${A.T},1,${at},${at},'X1','x','GOODS',${U.pc},'ACTIVE',${uuid()})`,
    variant:tx=>tx`INSERT INTO mdm.item_variant (id,tenant_id,version,created_at,updated_at,item_id,variant_code,attributes,state)
      VALUES (${uuid()},${A.T},1,${at},${at},${I1.item_id},'V1','{}'::jsonb,'ACTIVE')`,
    conversion:tx=>tx`INSERT INTO mdm.conversion (id,tenant_id,version,created_at,updated_at,from_uom_id,to_uom_id,item_id,numerator,denominator,rounding,effective_from,occurrence_id)
      VALUES (${uuid()},${A.T},1,${at},${at},${U.l},${U.kg},NULL,1,1,'HALF_UP',${at},NULL)`,
    barcode:tx=>tx`INSERT INTO mdm.barcode_alias (id,tenant_id,occurrence_id,version,created_at,state,item_id,variant_id,code,scheme,scope_id)
      VALUES (${uuid()},${A.T},NULL,1,${at},'ACTIVE',${I1.item_id},NULL,'X1','EAN13',${A.R})`};
  for(const [n,f] of Object.entries(ins)){const r=await nw(()=>admin.begin(f));o[n]=r.out;ok(r.out.startsWith('55000:HELD: '),`${n}: direct insert refused`);ok(empty(r.changed),'nothing written');}
});

await test('I-10',async(o,ok)=>{
  o.k1=(await admin`SELECT action_key||':'||state||':'||handler_migration AS r FROM iam.grantable_action WHERE handler_migration='062' ORDER BY action_key COLLATE "C"`).map(r=>r.r);
  o.k5=(await admin`SELECT action_key||':'||work_class AS r FROM sas.action_work_class WHERE handler_migration='062' ORDER BY action_key COLLATE "C"`).map(r=>r.r);
  ok(JSON.stringify(o.k1)===JSON.stringify(['PublishConversion:SUPPORTED:062','RegisterBarcode:SUPPORTED:062','RegisterItem:SUPPORTED:062','RetireMasterIdentity:HELD:062']),'K-1');
  ok(JSON.stringify(o.k5)===JSON.stringify(['PublishConversion:MANDATORY','RegisterBarcode:MANDATORY','RegisterItem:MANDATORY']),'K-5');
  const [r]=await admin`SELECT count(*)::int n,count(*) FILTER (WHERE state<>'RECORDED' OR effect_refs<>'[]'::jsonb OR committed_at IS NOT NULL)::int bad
    FROM ops.command_receipt WHERE action_key IN ('RegisterItem','PublishConversion','RegisterBarcode','RetireMasterIdentity')`;
  o.receipts=r;ok(r.n>=5&&r.bad===0,'no false committed receipt');
});
const TX={"VARIANT_TABLE": "HELD: VARIANT_BRANCH_HELD: mdm.item_variant has no producer in B03 (CP0023 private variant contract not found in local source); re-entry C032 closed: CP0021/CP0023 reuse proof or a reviewed AP07 delta", "RETIRE_TABLE": "HELD: RETIREMENT_EVIDENCE_PAIR_NOT_ADMITTED: mdm.master_retirement has no producer in B03 (evidence_id NOT NULL, no admitted retirement evidence pair); re-entry MC04 19:53 Q-1 S3b (HELD): native MDM owner, exact subject-kind resolver, same-tenant typed FK, same-kind successor, reviewed crosswalk and the admitted pair delta, only for a proven subject type", "ITEM_GUARD": "HELD: ITEM_PRODUCER_ONLY: mdm.item is produced only by its B03 S3b writer api.register_item (C/18 RegisterItem 0.4); re-entry another producer only with its own K-1 row, K-3 owner and independent review", "CONVERSION_GUARD": "HELD: CONVERSION_PRODUCER_ONLY: mdm.conversion is produced only by its B03 S3b writer api.publish_conversion (C/19 PublishConversion 0.4, AP07-D3); re-entry another producer only with its own K-1 row, K-3 owner and independent review", "BARCODE_GUARD": "HELD: BARCODE_PRODUCER_ONLY: mdm.barcode_alias is produced only by its B03 S3b writer api.register_barcode (C/169 RegisterBarcode parent 0.4); re-entry another producer only with its own K-1 row, K-3 owner and independent review", "VARIANT_ARG": "HELD: VARIANT_BRANCH_HELD: RegisterItem variant_attributes (variant/pack branch, C032); re-entry C032 closed: CP0021/CP0023 reuse proof or a reviewed AP07 delta", "ALIAS_ARG": "HELD: ITEM_ALIAS_HELD: RegisterItem alias (T/239 identity crosswalk); re-entry B03 S5 crosswalk (MC04 19:53 Q-1 accepted no alias evidence pair)", "SCHEME_ARG": "HELD: BARCODE_SCHEME_BRANCH_HELD: RegisterBarcode selected 0.2-d07 qualified scheme branch (DENY_NO_BUILD; OD-A5 safe default NONE); re-entry MC04 19:53 Q-2 (TRADE_SCAN_SCHEME, schema 0.1-cp0024-r2-design-trade_scan_scheme, AP07-D2: certified handler, consumer, proof and admission; DENY_NO_BUILD until then)", "PACK_ARG": "HELD: BARCODE_PACK_BRANCH_HELD: RegisterBarcode pack branch (C032); re-entry the CP0021 UNIT_PACK reuse proof", "RETIRE_ARG": "HELD: RETIREMENT_EVIDENCE_PAIR_NOT_ADMITTED: RetireMasterIdentity mdm.item (evidence_id NOT NULL; no admitted retirement evidence pair); re-entry MC04 19:53 Q-1 S3b (HELD): native MDM owner, exact subject-kind resolver, same-tenant typed FK, same-kind successor, reviewed crosswalk and the admitted pair delta, only for a proven subject type; then the T/239 crosswalk-reviewed guard (S5)"};
const asDefiner=f=>admin.begin(async tx=>{await tx`SET LOCAL ROLE c10_definer`;return f(tx);});
await test('I-11',async(o,ok)=>{
  const CONS={"mdm.barcode_alias": ["CHECK (((code COLLATE \"C\") ~ '^[A-Za-z0-9_.:/-]{1,160}$'::text))", "CHECK (isfinite(created_at))", "CHECK (((issuer_namespace COLLATE \"C\") ~ '^[A-Za-z0-9_.:/-]{1,160}$'::text))", "CHECK ((num_nonnulls(scheme_definition_id, scheme_digest, issuer_namespace) = ANY (ARRAY[0, 3])))", "CHECK (((scheme COLLATE \"C\") ~ '^[A-Z0-9][A-Z0-9_]{0,63}$'::text))", "CHECK (((scheme_digest COLLATE \"C\") ~ '^[0-9a-f]{64}$'::text))", "CHECK ((state = 'ACTIVE'::text))", "CHECK ((version >= 0))", "FOREIGN KEY (tenant_id, item_id) REFERENCES mdm.item(tenant_id, id) ON DELETE RESTRICT", "FOREIGN KEY (tenant_id, item_id, variant_id) REFERENCES mdm.item_variant(tenant_id, item_id, id) ON DELETE RESTRICT", "FOREIGN KEY (tenant_id, occurrence_id) REFERENCES ops.occurrence(tenant_id, id) ON DELETE RESTRICT", "FOREIGN KEY (tenant_id) REFERENCES sas.tenant(id) ON DELETE RESTRICT", "FOREIGN KEY (tenant_id, scope_id) REFERENCES iam.scope_registry(tenant_id, id) ON DELETE RESTRICT", "PRIMARY KEY (id)", "UNIQUE (tenant_id, id)", "UNIQUE (tenant_id, scope_id, scheme, code)"], "mdm.conversion": ["CHECK ((denominator > (0)::numeric))", "CHECK ((from_uom_id <> to_uom_id))", "CHECK (isfinite(created_at))", "CHECK (isfinite(effective_from))", "CHECK ((isfinite(updated_at) AND (updated_at >= created_at)))", "CHECK ((numerator > (0)::numeric))", "CHECK (((rounding COLLATE \"C\") ~ '^[A-Z][A-Z_]{0,63}$'::text))", "CHECK ((version >= 0))", "FOREIGN KEY (tenant_id, from_uom_id) REFERENCES mdm.unit(tenant_id, id) ON DELETE RESTRICT", "FOREIGN KEY (tenant_id, item_id) REFERENCES mdm.item(tenant_id, id) ON DELETE RESTRICT", "FOREIGN KEY (tenant_id, occurrence_id) REFERENCES ops.occurrence(tenant_id, id) ON DELETE RESTRICT", "FOREIGN KEY (tenant_id) REFERENCES sas.tenant(id) ON DELETE RESTRICT", "FOREIGN KEY (tenant_id, to_uom_id) REFERENCES mdm.unit(tenant_id, id) ON DELETE RESTRICT", "PRIMARY KEY (id)", "UNIQUE NULLS NOT DISTINCT (tenant_id, from_uom_id, to_uom_id, item_id, effective_from)", "UNIQUE (tenant_id, id)"], "mdm.item": ["CHECK ((((char_length(btrim(name)) >= 1) AND (char_length(btrim(name)) <= 200)) AND (name = btrim(name))))", "CHECK (isfinite(created_at))", "CHECK ((isfinite(updated_at) AND (updated_at >= created_at)))", "CHECK (((item_code COLLATE \"C\") ~ '^[A-Za-z0-9_.:/-]{1,160}$'::text))", "CHECK (((kind COLLATE \"C\") ~ '^[A-Z][A-Z_]{0,63}$'::text))", "CHECK ((state = 'ACTIVE'::text))", "CHECK ((version >= 0))", "FOREIGN KEY (tenant_id, base_uom_id) REFERENCES mdm.unit(tenant_id, id) ON DELETE RESTRICT", "FOREIGN KEY (tenant_id, command_receipt_id) REFERENCES ops.command_receipt(tenant_id, id) ON DELETE RESTRICT", "FOREIGN KEY (tenant_id) REFERENCES sas.tenant(id) ON DELETE RESTRICT", "PRIMARY KEY (id)", "UNIQUE (tenant_id, command_receipt_id)", "UNIQUE (tenant_id, id)", "UNIQUE (tenant_id, item_code)"], "mdm.item_variant": ["CHECK (false)", "CHECK (isfinite(created_at))", "CHECK ((isfinite(updated_at) AND (updated_at >= created_at)))", "CHECK ((jsonb_typeof(attributes) = 'object'::text))", "CHECK (((state COLLATE \"C\") ~ '^[A-Za-z0-9_.:/-]{1,160}$'::text))", "CHECK (((variant_code COLLATE \"C\") ~ '^[A-Za-z0-9_.:/-]{1,160}$'::text))", "CHECK ((version >= 0))", "FOREIGN KEY (tenant_id, item_id) REFERENCES mdm.item(tenant_id, id) ON DELETE RESTRICT", "FOREIGN KEY (tenant_id) REFERENCES sas.tenant(id) ON DELETE RESTRICT", "PRIMARY KEY (id)", "UNIQUE (tenant_id, id)", "UNIQUE (tenant_id, item_id, id)", "UNIQUE (tenant_id, item_id, variant_code)"], "mdm.master_retirement": ["CHECK (((char_length(btrim(reason)) >= 1) AND (char_length(btrim(reason)) <= 2000)))", "CHECK (false)", "CHECK (isfinite(created_at))", "CHECK (((state COLLATE \"C\") ~ '^[A-Za-z0-9_.:/-]{1,160}$'::text))", "CHECK (((subject_kind COLLATE \"C\") ~ '^[A-Za-z0-9_.:/-]{1,160}$'::text))", "CHECK ((subject_ref_kind = ANY (ARRAY['org.business'::text, 'org.site'::text, 'mdm.item'::text, 'mdm.party'::text, 'hr.worker'::text, 'ast.asset'::text, 'ops.occurrence'::text, 'ops.evidence_artifact'::text, 'pol.policy_version'::text, 'pro.profile_version'::text, 'int.adapter_version'::text])))", "CHECK ((successor_ref IS DISTINCT FROM subject_ref))", "CHECK (((successor_ref IS NULL) = (successor_ref_kind IS NULL)))", "CHECK ((successor_ref_kind = ANY (ARRAY['mdm.item'::text, 'mdm.item_variant'::text, 'mdm.party'::text])))", "CHECK ((version >= 0))", "FOREIGN KEY (tenant_id, evidence_id) REFERENCES ops.evidence_artifact(tenant_id, id) ON DELETE RESTRICT", "FOREIGN KEY (tenant_id, occurrence_id) REFERENCES ops.occurrence(tenant_id, id) ON DELETE RESTRICT", "FOREIGN KEY (tenant_id) REFERENCES sas.tenant(id) ON DELETE RESTRICT", "PRIMARY KEY (id)", "UNIQUE (tenant_id, id)"]};
  for(const t of TABLES){
    const got=(await admin`SELECT pg_get_constraintdef(oid) d FROM pg_constraint WHERE conrelid=to_regclass(${t})`).map(r=>r.d).sort();
    o['constraints:'+t]=got;ok(JSON.stringify(got)===JSON.stringify([...CONS[t]].sort()),`${t}: exact constraint set`);}
  o.unadmitted=(await admin`SELECT conrelid::regclass::text||':'||conname AS c FROM pg_constraint WHERE pg_get_constraintdef(oid)='CHECK (false)'
    AND conrelid=ANY(${['mdm.party','mdm.party_role','mdm.party_contact','mdm.attribute_version','mdm.master_retirement','mdm.unit','mdm.item','mdm.item_variant','mdm.conversion','mdm.barcode_alias']}::regclass[]) ORDER BY 1`).map(r=>r.c).sort();
  ok(JSON.stringify(o.unadmitted)===JSON.stringify(['mdm.attribute_version:attribute_version_unadmitted','mdm.item_variant:item_variant_unadmitted','mdm.master_retirement:master_retirement_unadmitted','mdm.party_contact:party_contact_unadmitted']),'CHECK (false) on the two tables without a producer (and 060\'s two)');
  for(const t of TABLES){
    const tr=(await admin`SELECT tgname||':'||tgtype||':'||tgfoid::regproc AS t FROM pg_trigger WHERE tgrelid=to_regclass(${t}) AND NOT tgisinternal`).map(r=>r.t).sort();
    o['triggers:'+t]=tr;ok(JSON.stringify(tr)===JSON.stringify(['guard_b03_item_producer:7:mdm.guard_b03_item_insert','preserve_b03_item_history:58:iam.reject_identity_retarget']),`${t}: exact triggers`);
    const rel=t.split('.')[1],pr=(await admin`SELECT policyname||':'||cmd||':'||roles::text||':'||coalesce(qual,'')||':'||coalesce(with_check,'') AS p FROM pg_policies WHERE schemaname='mdm' AND tablename=${rel}`).map(r=>r.p).sort();
    const sel='c10_definer_select:SELECT:{c10_definer}:(tenant_id = aud.rls_tenant()):',ins='c10_definer_insert:INSERT:{c10_definer}::(tenant_id = aud.rls_tenant())';
    const want=['mdm.item_variant','mdm.master_retirement'].includes(t)?[sel]:[ins,sel];
    o['policies:'+t]=pr;ok(JSON.stringify(pr)===JSON.stringify(want.sort()),`${t}: exact policies (no INSERT policy without a producer)`);
    const [p]=await admin`SELECT has_table_privilege('c10_definer',${t},'INSERT') di, has_table_privilege('c10_app_reader',${t},'SELECT') r, has_table_privilege('public',${t},'SELECT,INSERT') p`;
    o['privileges:'+t]=p;ok(p.r===false&&p.p===false,`${t}: no reader or PUBLIC privilege`);
    ok(p.di===!['mdm.item_variant','mdm.master_retirement'].includes(t),`${t}: definer INSERT only where a producer exists`);}
  o.unindexed_fk=(await admin`SELECT c.conrelid::regclass::text||':'||c.conname AS f FROM pg_constraint c WHERE c.contype='f' AND c.conrelid=ANY(${TABLES}::regclass[])
      AND NOT EXISTS (SELECT FROM pg_index i WHERE i.indrelid=c.conrelid AND cardinality(i.indkey::int2[])>=cardinality(c.conkey)
        AND (SELECT array_agg(k ORDER BY k) FROM unnest((i.indkey::int2[])[0:cardinality(c.conkey)-1]) k)=(SELECT array_agg(k ORDER BY k) FROM unnest(c.conkey) k))`).map(r=>r.f).sort();
  ok(o.unindexed_fk.length===0,'every foreign key is led by an index');
  const [g]=await admin`SELECT p.proacl IS NULL OR NOT EXISTS (SELECT FROM aclexplode(p.proacl) a WHERE a.grantee<>p.proowner) AS owner_only,
      has_function_privilege('c10_definer',p.oid,'EXECUTE') AS definer, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') AS app
    FROM pg_proc p WHERE p.oid='mdm.guard_b03_item_insert()'::regprocedure`;
  o.guard_fn=g;ok(g?.owner_only===true&&g.definer===false&&g.app===false,'guard trigger function: no EXECUTE grant');
});

await test('I-12',async(o,ok)=>{
  const writers=async rel=>(await admin`SELECT DISTINCT n.nspname||'.'||p.proname AS f FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname NOT IN ('pg_catalog','information_schema')
        AND (p.prosrc ~* ${'(insert[[:space:]]+into|update|delete[[:space:]]+from|merge[[:space:]]+into)[[:space:]]+"?mdm"?[[:space:]]*[.][[:space:]]*"?'+rel+'"?([^a-z0-9_]|$)'}
             OR EXISTS (SELECT FROM pg_depend d WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.refclassid='pg_class'::regclass AND d.refobjid=to_regclass(${'mdm.'+rel})))`).map(r=>r.f).sort();
  const want={item:['api.register_item'],conversion:['api.publish_conversion'],barcode_alias:['api.register_barcode'],item_variant:[],master_retirement:[]};
  for(const [rel,w] of Object.entries(want)){o['writers:'+rel]=await writers(rel);ok(JSON.stringify(o['writers:'+rel])===JSON.stringify(w),`mdm.${rel}: writers exactly ${w.join(',')||'none'}`);}
  o.definer_outside_api=(await admin`SELECT p.proname FROM pg_proc p JOIN pg_namespace s ON s.oid=p.pronamespace WHERE s.nspname NOT IN ('pg_catalog','information_schema','api') AND p.prosecdef`).map(r=>r.proname).sort();
  ok(JSON.stringify(o.definer_outside_api)===JSON.stringify(['require_enforcement_current','require_settings_audit','require_settings_audit_matches']),'no SECURITY DEFINER outside api');
  for(const f of ['api.register_item(text,uuid,jsonb,text)','api.publish_conversion(text,uuid,jsonb,text)','api.register_barcode(text,uuid,jsonb,text)','api.retire_master_identity(text,uuid,jsonb,text)']){
    const [x]=await admin`SELECT p.prosecdef AND p.proconfig::text LIKE '%search_path=pg_catalog, pg_temp%' AND pg_get_userbyid(p.proowner)='c10_definer' AS pinned,
        has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app, has_function_privilege('c10_app_reader',p.oid,'EXECUTE') reader, has_function_privilege('public',p.oid,'EXECUTE') pub
      FROM pg_proc p WHERE p.oid=${f}::regprocedure`;
    o[f]=x;ok(x.pinned===true&&x.app===true&&x.reader===false&&x.pub===false,`${f}: definer-owned, pinned, app role only`);}
  const [r]=await admin`SELECT p.prosecdef d, has_function_privilege('c10_definer',p.oid,'EXECUTE') definer, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app,
      has_function_privilege('public',p.oid,'EXECUTE') pub FROM pg_proc p WHERE p.oid='mdm._tenant_root(uuid)'::regprocedure`;
  o.tenant_root=r;ok(r.d===false&&r.definer===true&&r.app===false&&r.pub===false,'mdm._tenant_root: invoker helper for the definer only');
  const src=async(f,s)=>(await admin`SELECT strpos(prosrc,${s})>0 AS l FROM pg_proc WHERE oid=${f}::regprocedure`)[0].l;
  o.locks={
    item_key:await src('api.register_item(text,uuid,jsonb,text)',"pg_advisory_xact_lock(hashtextextended('mdm.item.key:'||p_tenant::text||':'||p_idempotency_key, 0))"),
    conversion_key:await src('api.publish_conversion(text,uuid,jsonb,text)',"pg_advisory_xact_lock(hashtextextended('mdm.conversion.key:'||p_tenant::text||':'||p_idempotency_key, 0))"),
    conversion_pair:await src('api.publish_conversion(text,uuid,jsonb,text)',"pg_advisory_xact_lock(hashtextextended('mdm.conversion:'||p_tenant::text||':'||least(fu,tu)::text||':'||greatest(fu,tu)::text, 0))"),
    barcode_key:await src('api.register_barcode(text,uuid,jsonb,text)',"pg_advisory_xact_lock(hashtextextended('mdm.barcode_alias.key:'||p_tenant::text||':'||p_idempotency_key, 0))"),
    barcode_alias:await src('api.register_barcode(text,uuid,jsonb,text)',"pg_advisory_xact_lock(hashtextextended('mdm.barcode_alias:'||p_tenant::text||':'||sc::text||':'||(q->>'scheme')||':'||(q->>'code'), 0))")};
  ok(Object.values(o.locks).every(v=>v===true),'idempotency-key and pair / alias advisory locks');
});

await test('I-13',async(o,ok)=>{
  const at=new Date();
  const direct={
    item:[tx=>tx`INSERT INTO mdm.item (id,tenant_id,version,created_at,updated_at,item_code,name,kind,base_uom_id,state,command_receipt_id)
      VALUES (${uuid()},${A.T},1,${at},${at},'X2','x','GOODS',${U.pc},'ACTIVE',${uuid()})`,TX.ITEM_GUARD],
    conversion:[tx=>tx`INSERT INTO mdm.conversion (id,tenant_id,version,created_at,updated_at,from_uom_id,to_uom_id,item_id,numerator,denominator,rounding,effective_from,occurrence_id)
      VALUES (${uuid()},${A.T},1,${at},${at},${U.l},${U.kg},NULL,1,1,'HALF_UP',${at},NULL)`,TX.CONVERSION_GUARD],
    barcode:[tx=>tx`INSERT INTO mdm.barcode_alias (id,tenant_id,occurrence_id,version,created_at,state,item_id,variant_id,code,scheme,scope_id)
      VALUES (${uuid()},${A.T},NULL,1,${at},'ACTIVE',${I1.item_id},NULL,'X2','EAN13',${A.R})`,TX.BARCODE_GUARD],
    variant:[tx=>tx`INSERT INTO mdm.item_variant (id,tenant_id,version,created_at,updated_at,item_id,variant_code,attributes,state)
      VALUES (${uuid()},${A.T},1,${at},${at},${I1.item_id},'V2','{}'::jsonb,'ACTIVE')`,TX.VARIANT_TABLE],
    retirement:[tx=>tx`INSERT INTO mdm.master_retirement (id,tenant_id,occurrence_id,version,created_at,state,subject_ref,subject_kind,successor_ref,reason,evidence_id,subject_ref_kind,successor_ref_kind)
      VALUES (${uuid()},${A.T},NULL,1,${at},'RETIRED',${I1.item_id},'mdm.item',NULL,'x',${uuid()},'mdm.item',NULL)`,TX.RETIRE_TABLE]};
  for(const [n,[f,txt]] of Object.entries(direct)){const r=await nw(()=>admin.begin(f));o[n]=r.out;ok(r.out==='55000:'+txt,`${n}: direct insert refused, exact text with KEY and re-entry`);ok(empty(r.changed),`${n}: nothing written`);}
  // physical holds: with triggers bypassed (replica) the two tables without a producer still refuse every row
  const bypass={item_variant:direct.variant[0],master_retirement:direct.retirement[0]};
  for(const [n,f] of Object.entries(bypass)){
    const r=await nw(()=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await f(tx);}));
    o['bypass:'+n]=r.out;ok(r.out===`23514:new row for relation "${n}" violates check constraint "${n}_unadmitted"`,`${n}: CHECK (false) with triggers bypassed`);ok(empty(r.changed),'nothing written');}
  const holds={variant_attributes:[()=>regItem('adm',A,item({variant_attributes:{schema_version_id:uuid(),values:[]}}),key('x')),TX.VARIANT_ARG],
    alias:[()=>regItem('adm',A,item({alias:'syn-alias'}),key('x')),TX.ALIAS_ARG],
    scheme:[()=>regBarcode('adm',A,{item_id:I1.item_id,code:'2000000000062',scheme:'EAN13',scope_id:A.R,scheme_definition_id:uuid(),scheme_digest:'a'.repeat(64),issuer_namespace:'synthetic'},key('x')),TX.SCHEME_ARG],
    pack:[()=>regBarcode('adm',A,{item_id:I1.item_id,code:'2000000000079',scheme:'EAN13',scope_id:A.R,package_unit_id:U.box},key('x')),TX.PACK_ARG],
    retire:[()=>retire('adm',A,{subject_ref:I1.item_id,subject_kind:'mdm.item',reason:'synthetic retirement',evidence_id:uuid()},key('x')),TX.RETIRE_ARG]};
  for(const [n,[f,txt]] of Object.entries(holds)){const r=await nw(f);o['hold:'+n]=r.out;ok(r.out==='55000:'+txt,`${n}: exact hold text`);ok(empty(r.changed),`${n}: nothing written`);}
});

await test('I-14',async(o,ok)=>{
  // read committed
  for(const fn of ['register_item','publish_conversion','register_barcode']){
    const rr=await nw(()=>H.w.begin('isolation level repeatable read',tx=>tx.unsafe(`SELECT * FROM api.${fn}($1,$2::uuid,$3::jsonb,$4)`,[S('adm'),A.T,{},key('rr')])));
    o['repeatable_read:'+fn]=rr.out;ok(rr.out.startsWith('C1E03:'),fn+': REPEATABLE READ refused C1E03 first');ok(empty(rr.changed),fn+': nothing written');}
  // caller context restored after a write and after a refused replay
  const X=uuid(),ik=key('ctx'),req=item();
  o.ctx=await as('adm',async tx=>{await tx`SELECT set_config('c10.aud_tenant',${X},true)`;
    await tx.unsafe(`SELECT * FROM api.register_item($1,$2::uuid,$3::jsonb,$4)`,[S('adm'),A.T,req,ik]);const a=(await tx`SELECT current_setting('c10.aud_tenant',true) c`)[0].c;
    let dup;try{await tx.savepoint(sp=>sp.unsafe(`SELECT * FROM api.register_item($1,$2::uuid,$3::jsonb,$4)`,[S('adm'),A.T,{...req,item_kind:'SERVICE'},ik]));}catch(e){dup=e.code;}
    const b=(await tx`SELECT current_setting('c10.aud_tenant',true) c`)[0].c;return {a,b,dup};});
  ok(o.ctx?.a===X&&o.ctx?.b===X&&o.ctx?.dup==='23505','caller context restored after a write and after a refused replay');
  // strict effective_from and a start in the past
  const cv=x=>({from_uom_id:U.l,to_uom_id:U.kg,numerator:'1',denominator:'1',rounding:'HALF_UP',item_id:I1.item_id,effective_from:soon(10_800_000),...x});
  const base=new Date(Date.now()+10_800_000).toISOString();
  for(const [n,v] of Object.entries({no_offset:base.slice(0,19),space:base.slice(0,19).replace('T',' ')+'Z',date_only:base.slice(0,10),epoch:'epoch',now:'now'})){
    const r=await nw(()=>pubConv('adm',A,cv({effective_from:v}),key('si')));o['instant:'+n]=r.out;ok(r.out==='23514:conversion_request_invalid'&&empty(r.changed),`effective_from ${n}: 23514, nothing written`);}
  const off=await nw(()=>pubConv('adm',A,cv({effective_from:base.slice(0,19)+'-06:00'}),key('so')));o['instant:offset']=off.out;ok(off.out==='OK'&&off.changed['mdm.conversion']===1,'explicit offset accepted');
  const past=await nw(()=>pubConv('adm',A,cv({from_uom_id:U.g,to_uom_id:U.pc,effective_from:soon(-3_600_000)}),key('sp')));o.past=past.out;
  ok(past.out==='23514:effective_time_not_live'&&onlyDecisions(past.changed),'a start in the past refused, nothing but the decision written');
  // absent and JSON-null optional keys are one request
  const nk=key('null'),nreq=item();const first=await regItem('adm',A,nreq,nk);
  const again=await nw(async()=>{const x=await regItem('adm',A,{...nreq,alias:null,variant_attributes:null},nk);o.null_replay=x.replayed===true&&x.item_id===first.item_id;return 'OK';});
  ok(again.out==='OK'&&o.null_replay&&onlyDecisions(again.changed),'RegisterItem: JSON-null optional keys replay as the same request');
  const bk=key('bnull'),breq={item_id:I1.item_id,code:'2000000000086',scheme:'EAN13',scope_id:A.R};const bf=await regBarcode('adm',A,breq,bk);
  const bagain=await nw(async()=>{const x=await regBarcode('adm',A,{...breq,variant_id:null,package_unit_id:null,scheme_digest:null},bk);o.bnull_replay=x.replayed===true&&x.barcode_id===bf.barcode_id;return 'OK';});
  ok(bagain.out==='OK'&&o.bnull_replay&&onlyDecisions(bagain.changed),'RegisterBarcode: JSON-null optional keys replay as the same request');
  // tenant isolation: B sees and uses none of A's items or units
  const seen=T=>asDefiner(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${T},true)`;return (await tx`SELECT count(*)::int n FROM mdm.item WHERE tenant_id=${A.T}`)[0].n;});
  o.a_sees_a=await seen(A.T);o.b_sees_a=await seen(B.T);ok(o.a_sees_a>0&&o.b_sees_a===0,'tenant B context sees none of A\'s items');
  const bi=await nw(()=>regBarcode('bown',B,{item_id:I1.item_id,code:'2000000000093',scheme:'EAN13',scope_id:B.R},key('bi')));o.b_uses_a_item=bi.out;
  ok(bi.out==='23503:item_unknown'&&onlyDecisions(bi.changed),'B cannot alias A\'s item');
  const bu=await nw(()=>pubConv('bown',B,{from_uom_id:U.kg,to_uom_id:U.g,numerator:'1000',denominator:'1',rounding:'HALF_EVEN',effective_from:soon(10_000)},key('bu')));o.b_uses_a_units=bu.out;
  ok(bu.out==='23503:unit_unknown'&&onlyDecisions(bu.changed),'B cannot convert A\'s units');
  const bs=await nw(()=>regBarcode('adm',A,{item_id:I1.item_id,code:'2000000000109',scheme:'EAN13',scope_id:B.R},key('bs')));o.a_uses_b_scope=bs.out;
  ok(bs.out===AUTH&&empty(bs.changed),'A cannot register at B\'s scope');
  // marker death: synthetic units are invisible, so no item or conversion can be built on them
  await admin.unsafe('ALTER ROLE c10_synthetic_provisioner LOGIN');
  try{
    const di=await nw(()=>regItem('adm',A,item(),key('dead')));o.dead_item=di.out;ok(di.out==='23503:unit_unknown'&&onlyDecisions(di.changed),'marker dead: RegisterItem unit_unknown');
    const dc=await nw(()=>pubConv('adm',A,{from_uom_id:U.box,to_uom_id:U.pc,numerator:'6',denominator:'1',rounding:'HALF_EVEN',effective_from:soon(20_000_000)},key('deadc')));o.dead_conversion=dc.out;
    ok(dc.out==='23503:unit_unknown'&&onlyDecisions(dc.changed),'marker dead: PublishConversion unit_unknown');
  }finally{await admin.unsafe('ALTER ROLE c10_synthetic_provisioner NOLOGIN');}
  // a tenant that is not ACTIVE (tenant C, suspended for the rest of this run): refused before authority, nothing written
  await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE sas.tenant SET state='SUSPENDED' WHERE id=${C.T}`;});
  const cases={item:()=>regItem('cown',C,{item_name:'Synthetic C',item_kind:'GOODS',base_uom_id:UC},key('c1')),
    conversion:()=>pubConv('cown',C,{from_uom_id:UC,to_uom_id:uuid(),numerator:'1',denominator:'1',rounding:'HALF_UP',effective_from:soon(10_000)},key('c2')),
    barcode:()=>regBarcode('cown',C,{item_id:uuid(),code:'2000000000116',scheme:'EAN13',scope_id:C.R},key('c3'))};
  for(const [n,f] of Object.entries(cases)){const r=await nw(f);o['suspended:'+n]=r.out;ok(r.out==='55000:HELD: tenant not ACTIVE','not ACTIVE: '+n);ok(empty(r.changed),`${n}: nothing written`);}
});
await test('I-15',async(o,ok)=>{
  const I3=await regItem('adm',A,item(),key('i3'));
  const dz=(await admin`SELECT api._publish_synthetic_unit(${A.T}::uuid,'dz','COUNT',0) AS id`)[0].id;
  // S-1: a start beyond the horizon is refused; inside it is accepted
  const far=await nw(()=>pubConv('adm',A,{from_uom_id:U.l,to_uom_id:U.pc,numerator:'1',denominator:'1',rounding:'HALF_UP',item_id:I3.item_id,effective_from:'9999-12-31T23:59:59Z'},key('far')));
  const over=await nw(()=>pubConv('adm',A,{from_uom_id:U.l,to_uom_id:U.pc,numerator:'1',denominator:'1',rounding:'HALF_UP',item_id:I3.item_id,effective_from:soon(367*86_400_000)},key('over')));
  o.far=far.out;o.over_horizon=over.out;
  ok(far.out==='23514:effective_time_not_live'&&onlyDecisions(far.changed),'9999-12-31 refused');
  ok(over.out==='23514:effective_time_not_live'&&onlyDecisions(over.changed),'367 days ahead refused');
  const inside=await nw(()=>pubConv('adm',A,{from_uom_id:U.l,to_uom_id:U.pc,numerator:'1',denominator:'1',rounding:'HALF_UP',item_id:I3.item_id,effective_from:soon(300*86_400_000)},key('inside')));
  o.inside_horizon=inside.out;ok(inside.out==='OK'&&inside.changed['mdm.conversion']===1,'300 days ahead accepted');
  // S-2: an item rule that inverts a global rule (global kg->g from I-05) is refused, and a global rule that inverts an item rule
  const iv=await nw(()=>pubConv('adm',A,{from_uom_id:U.g,to_uom_id:U.kg,numerator:'1',denominator:'2',rounding:'HALF_UP',item_id:I3.item_id,effective_from:soon(10_000)},key('iv')));
  o.item_inverse_of_global=iv.out;ok(iv.out==='23514:conversion_inverse_exists'&&onlyDecisions(iv.changed),'item rule inverting a global rule refused');
  const it=await nw(()=>pubConv('adm',A,{from_uom_id:dz,to_uom_id:U.pc,numerator:'12',denominator:'1',rounding:'HALF_UP',item_id:I3.item_id,effective_from:soon(10_000)},key('it')));
  o.item_rule=it.out;ok(it.out==='OK','item rule dz->pc');
  const gv=await nw(()=>pubConv('adm',A,{from_uom_id:U.pc,to_uom_id:dz,numerator:'1',denominator:'12',rounding:'HALF_UP',effective_from:soon(10_000)},key('gv')));
  o.global_inverse_of_item=gv.out;ok(gv.out==='23514:conversion_inverse_exists'&&onlyDecisions(gv.changed),'global rule inverting an item rule refused');
  // S-5 / N-1: replay normalisation
  const ef=soon(20_000),ik=key('norm'),req={from_uom_id:dz,to_uom_id:U.box,numerator:'0.5',denominator:'1',rounding:'HALF_UP',effective_from:ef};
  const first=await pubConv('adm',A,req,ik);
  for(const [n,r] of Object.entries({offset:{...req,effective_from:at6(ef)},item_null:{...req,item_id:null},factors:{...req,numerator:'0.500',denominator:'1.0'}})){
    const x=await nw(async()=>{const y=await pubConv('adm',A,r,ik);return y.replayed===true&&y.conversion_id===first.conversion_id?'REPLAYED':'NEW';});
    o['replay:'+n]=x.out;ok(x.out==='REPLAYED'&&onlyDecisions(x.changed),`replay ${n}: the same request`);}
  // review 062 round 2: the same key with another payload is refused, never replayed
  for(const [n,r] of Object.entries({numerator:{...req,numerator:'0.6'},swapped:{...req,numerator:'1',denominator:'0.5'},item:{...req,item_id:I3.item_id},
      rounding:{...req,rounding:'HALF_EVEN'},start:{...req,effective_from:soon(30_000)}})){
    const x=await nw(()=>pubConv('adm',A,r,ik));o['changed:'+n]=x.out;
    ok(x.out==='23505:idempotency_key_reused_with_different_payload'&&onlyDecisions(x.changed),`same key, another ${n}: 23505`);}
});
}catch(e){H.OUT.setup={status:'FAIL',failed:['exception: '+(e?.message??e)]};}
await finish('b03_s3b_postgres');
