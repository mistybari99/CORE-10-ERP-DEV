// B03 pre-build slice S3b (migration 061, provisional): item, variant, conversion, barcode, retirement (receipt key b03_s3b_postgres).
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
//         (Q-2, OD-A5 NONE) and pack branch HELD (C032) before authority; unknown item / variant 23503.
//   I-08  RetireMasterIdentity (C/170) K-1 HELD, no K-5 row: validated, then 55000 RETIREMENT_EVIDENCE_PAIR_NOT_ADMITTED before authority;
//         T/243 refuses even the owner.
//   I-09  producer guard: a direct owner insert into item / variant / conversion / barcode is 55000.
//   I-10  registry K-1 / K-5; every receipt of this run RECORDED with effect_refs [] and committed_at NULL.
// Usage: node tests/b03-s3b-postgres.mjs local <unix-socket-dir> <database>
import {harness,uuid,one,refusal,UNBOUND,AUTH} from './lib-b03.mjs';

const H=await harness('s3b',['adm','adm2','nob','bown']);
const {admin,S,key,as,unbound,nw,test,setup,finish}=H;
const empty=c=>Object.keys(c).length===0;
const onlyDecisions=c=>Object.keys(c).every(k=>k==='iam.scope_decision');
const HELD_KEY=(m,k)=>m.startsWith('55000:HELD: '+k+':');
const call=fn=>(who,X,req,ik)=>as(who,tx=>tx.unsafe(`SELECT * FROM api.${fn}($1,$2::uuid,$3::jsonb,$4)`,[S(who),X.T,req,ik]).then(one));
const regItem=call('register_item'),pubConv=call('publish_conversion'),regBarcode=call('register_barcode'),retire=call('retire_master_identity');
const TABLES=['mdm.item','mdm.item_variant','mdm.conversion','mdm.barcode_alias','mdm.master_retirement'];
const soon=(ms=60_000)=>new Date(Date.now()+ms).toISOString();

let A,B,U={},I1,I2;
try{
({A,B}=await setup({A:['adm','adm2','nob'],B:['bown']}));
const m=await H.normalMode();if(m.optional!=='ADMIT')throw new Error('NORMAL mode not armed');
for(const [c,d,p] of [['kg','MASS',3],['g','MASS',0],['pc','COUNT',0],['box','COUNT',0],['l','VOLUME',3]])
  U[c]=(await admin`SELECT api._publish_synthetic_unit(${A.T}::uuid,${c},${d},${p}::integer) AS id`)[0].id;
const UB=(await admin`SELECT api._publish_synthetic_unit(${B.T}::uuid,'kg','MASS',3) AS id`)[0].id;
for(const k of ['adm','adm2'])for(const a of ['RegisterItem','PublishConversion','RegisterBarcode'])await A.grant(k,a);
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
  o.collision=await refusal(()=>regBarcode('adm',A,b({item_id:I2.item_id}),key('bc2')));ok(o.collision==='23505:barcode_collision','collision explicit');
  const held={scheme:[b({code:'2000000000024',scheme_definition_id:uuid(),scheme_digest:'a'.repeat(64),issuer_namespace:'synthetic'}),'BARCODE_SCHEME_BRANCH_HELD'],
    pack:[b({code:'2000000000031',package_unit_id:U.box}),'BARCODE_PACK_BRANCH_HELD']};
  for(const [n,[req,k]] of Object.entries(held)){const x=await nw(()=>regBarcode('adm',A,req,key('bh')));const y=await refusal(()=>regBarcode('nob',A,req,key('bhn')));
    o[n]={out:x.out,ungranted:y};ok(HELD_KEY(x.out,k)&&HELD_KEY(y,k)&&empty(x.changed),`${n}: ${k} before authority, nothing written`);}
  o.unknown_item=await refusal(()=>regBarcode('adm',A,b({code:'2000000000048',item_id:uuid()}),key('bu')));ok(o.unknown_item==='23503:item_unknown','unknown item');
  o.unknown_variant=await refusal(()=>regBarcode('adm',A,b({code:'2000000000055',variant_id:uuid()}),key('bv')));ok(o.unknown_variant==='23503:variant_unknown','unknown variant');
  o.invalid=await refusal(()=>regBarcode('adm',A,b({code:'bad code'}),key('bi')));ok(o.invalid.startsWith('23514:'),'invalid 23514');
});

await test('I-08',async(o,ok)=>{
  o.k1=(await admin`SELECT state||':'||handler_migration s FROM iam.grantable_action WHERE action_key='RetireMasterIdentity'`)[0]?.s;
  o.k5=(await admin`SELECT count(*)::int n FROM sas.action_work_class WHERE action_key='RetireMasterIdentity'`)[0].n;
  ok(o.k1==='HELD:061'&&o.k5===0,'K-1 HELD, no K-5 row');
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
  o.k1=(await admin`SELECT action_key||':'||state||':'||handler_migration AS r FROM iam.grantable_action WHERE handler_migration='061' ORDER BY action_key COLLATE "C"`).map(r=>r.r);
  o.k5=(await admin`SELECT action_key||':'||work_class AS r FROM sas.action_work_class WHERE handler_migration='061' ORDER BY action_key COLLATE "C"`).map(r=>r.r);
  ok(JSON.stringify(o.k1)===JSON.stringify(['PublishConversion:SUPPORTED:061','RegisterBarcode:SUPPORTED:061','RegisterItem:SUPPORTED:061','RetireMasterIdentity:HELD:061']),'K-1');
  ok(JSON.stringify(o.k5)===JSON.stringify(['PublishConversion:MANDATORY','RegisterBarcode:MANDATORY','RegisterItem:MANDATORY']),'K-5');
  const [r]=await admin`SELECT count(*)::int n,count(*) FILTER (WHERE state<>'RECORDED' OR effect_refs<>'[]'::jsonb OR committed_at IS NOT NULL)::int bad
    FROM ops.command_receipt WHERE action_key IN ('RegisterItem','PublishConversion','RegisterBarcode','RetireMasterIdentity')`;
  o.receipts=r;ok(r.n>=5&&r.bad===0,'no false committed receipt');
});
}catch(e){H.OUT.setup={status:'FAIL',failed:['exception: '+(e?.message??e)]};}
await finish('b03_s3b_postgres');
