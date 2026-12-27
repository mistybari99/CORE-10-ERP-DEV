// B04 engine, a workspace makes its own units (migration 254, C-330; Center K-201, K-214), receipt key b04_un_postgres. H-21.39 (5), H-20.3.
// Real PostgreSQL, SYNTHETIC data only, a throwaway database migrated through the whole chain (key un).
//   UN-01  structure: one command for the application, the table still behind its one private writer, the registry.
//   UN-02  before a live marker: HELD.
//   UN-03  who may: at the root of the workspace; a stopped tenant; the resource gate.
//   UN-04  the request: its shape, its code, what it measures, its decimals.
//   UN-05  a unit: one row, no money, no approval; again with its key; not changed and not removed.
//   UN-06  one code once in a workspace, whatever the capitals; another workspace has its own.
//   UN-07  at the same time: one code twice, the same command twice.
//   UN-08  from nothing to an item: unit, conversion and item by public commands alone; the page's read shows them.
//   UN-09  NOT_RUN: what this card leaves open, with its re-entry.
// Usage: node tests/b04-eng-unit-postgres.mjs local <unix-socket-dir> <database>
import postgres from 'postgres';
import {harness,uuid,refusal,fmt,one,UNBOUND,AUTH} from './lib-b04.mjs';

const H=await harness('b04un',['maker2','second','nob','site','other']);
const {admin,w,P,S,key,as,nw,test,notRun,setup,finish}=H;
const empty=c=>Object.keys(c).length===0,sleep=ms=>new Promise(r=>setTimeout(r,ms)),ACT='PublishUnit';
const value=async f=>{try{return await f();}catch(e){return fmt(e);}};
const ROLL=new Error('rollback'),BAD='23514:publish_unit_request_invalid',KIND='23514:unit_dimension_unknown',USED='23505:unit_code_exists';
const worlds=await setup({a:['owner','maker2','second','nob','site'],b:['other']}),A=worlds.a,B=worlds.b;
for(const a of [ACT,'RegisterItem','PublishConversion'])await A.grant('maker2',a);
await A.grant('second',ACT);await B.grant('other',ACT);
// a member who holds the right at one legal entity only (its rows are direct synthetic rows, disclosed)
{const E=uuid(),L=uuid();
  await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
    VALUES (${E},${A.T},1,now(),now(),'Synthetic legal entity',NULL,'XTS','ACTIVE',${'le-'+E.slice(0,8)},'XX',now()-interval '600 days')`;
  await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${L},${A.T},'ENTITY',${E},now()-interval '600 days')`;
  await admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
    VALUES (${uuid()},${A.T},1,${A.vf},${A.vf},${A.m.site},${ACT},${L},NULL,NULL,${A.vf},NULL,NULL,'ALLOW')`;}

const [, , , socketDir, database]=process.argv,session=()=>postgres({host:socketDir,user:'postgres',database,max:1,onnotice:()=>{}});
const make=(who,X,q,ik=key('un'),conn=w)=>as(who,tx=>tx`SELECT * FROM api.publish_unit(${S(who)},${X.T}::uuid,${tx.json(q)},${ik})`.then(one),conn);
const Q=(unit_code,dimension='MASS',precision=3)=>({unit_code,dimension,precision});
const refused=async(ok,o,cases)=>{for(const [k,[f,want]] of Object.entries(cases)){const x=await nw(f);o[k]=x.out;ok((x.out===want||x.out.startsWith(want+':'))&&empty(x.changed),`${k}: ${want} (${x.out})`);}};
const codes=async X=>(await admin`SELECT unit_code||':'||dimension||':'||"precision" u FROM mdm.unit WHERE tenant_id=${X.T} ORDER BY unit_code COLLATE "C"`).map(r=>r.u);

await test('UN-01',async(o,ok)=>{
  const [f]=await admin`SELECT p.prosecdef def, pg_get_userbyid(p.proowner) owner, p.proconfig::text cfg, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app, has_function_privilege('c10_app_reader',p.oid,'EXECUTE') reader,
      EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) pub FROM pg_proc p WHERE p.oid='api.publish_unit(text,uuid,jsonb,text)'::regprocedure`;o.fn=f;
  ok(f.def&&f.owner==='c10_definer'&&f.cfg==='{"search_path=pg_catalog, pg_temp"}'&&f.app&&!f.reader&&!f.pub,'the application writer only');
  o.writers=(await admin`SELECT p.oid::regproc::text n FROM pg_proc p JOIN pg_namespace s ON s.oid=p.pronamespace WHERE s.nspname NOT IN ('pg_catalog','information_schema') AND p.prosrc ~* 'insert\\s+into\\s+mdm\\.unit\\M' ORDER BY 1`).map(r=>r.n);
  ok(o.writers.join()==='api._publish_synthetic_unit','the row has one writer, the private one of 061');
  o.app=(await admin`SELECT has_function_privilege('c10_app_writer','api._publish_synthetic_unit(uuid,text,text,integer)','EXECUTE') f, has_table_privilege('c10_app_writer','mdm.unit','SELECT,INSERT,UPDATE,DELETE') t`)[0];ok(!o.app.f&&!o.app.t,'the application reaches neither the private writer nor the table');
  const [g]=await admin`SELECT subject_kind k, handler h, state s, first_owner_default f, (SELECT work_class FROM sas.action_work_class WHERE action_key=${ACT}) c FROM iam.grantable_action WHERE action_key=${ACT}`;o.registry=g;
  ok(g.k==='NONMONETARY'&&g.h==='publish_unit'&&g.s==='SUPPORTED'&&!g.f&&g.c==='MANDATORY','the registry');
});

await test('UN-02',async(o,ok)=>{await refused(ok,o,{held:[()=>make('maker2',A,Q('kg')),'55000:HELD: SYNTHETIC_CONTEXT_REQUIRED']});});
await H.normalMode();

await test('UN-03',async(o,ok)=>{
  const q=Q('kg');const u=await nw(()=>w.begin(tx=>tx`SELECT * FROM api.publish_unit(${S('maker2')},${A.T}::uuid,'[]'::jsonb,${key('u')})`));o.unbound=u.out;ok(u.out===UNBOUND&&empty(u.changed),'an unbound subject, before the shape');
  await refused(ok,o,{no_grant:[()=>make('nob',A,q),AUTH],at_one_entity_only:[()=>make('site',A,q),AUTH],other_workspace:[()=>make('other',A,q),AUTH],into_other_workspace:[()=>make('maker2',B,q),AUTH]});
  o.nowhere=(await nw(()=>make('maker2',{T:uuid()},q))).out;ok(o.nowhere==='55000:HELD: tenant not ACTIVE','a workspace that is not there');
  const inside=async(prep,want,k)=>{let r;await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await prep(tx);await tx`SET LOCAL session_replication_role=origin`;
    r=await refusal(async()=>{await as('maker2',z=>z`SELECT * FROM api.publish_unit(${S('maker2')},${A.T}::uuid,${z.json(q)},${key('t')})`,{begin:f=>tx.savepoint(f)});});throw ROLL;}).catch(e=>{if(e!==ROLL)throw e;});o[k]=r;ok(r.startsWith(want),k+': '+want);};
  await inside(tx=>tx`UPDATE sas.tenant SET state='SUSPENDED' WHERE id=${A.T}`,'55000:HELD: tenant not ACTIVE','stopped');
  await inside(tx=>tx`DELETE FROM sas.action_work_class WHERE action_key=${ACT}`,'55000:HELD: resource admission','no_class');
  await inside(tx=>tx`UPDATE iam.authority_grant SET revoked_at=now() WHERE membership_id=${A.m.maker2} AND action_key=${ACT}`,AUTH,'right_taken_back');
});

await test('UN-04',async(o,ok)=>{
  const C=over=>()=>make('maker2',A,{...Q('kg'),...over});
  await refused(ok,o,{list:[()=>make('maker2',A,[Q('kg')]),BAD],member:[C({note:'x'}),BAD],no_code:[C({unit_code:undefined}),BAD],code_number:[C({unit_code:5}),BAD],code_empty:[C({unit_code:''}),BAD],code_digit_first:[C({unit_code:'5kg'}),BAD],code_digits:[C({unit_code:'10'}),BAD],
    code_space:[C({unit_code:'k g'}),BAD],code_space_after:[C({unit_code:'kg '}),BAD],code_line:[C({unit_code:'kg\n'}),BAD],code_look_alike:[C({unit_code:'\u043ag'}),BAD],code_long:[C({unit_code:'k'.repeat(25)}),BAD],
    no_kind:[C({dimension:undefined}),BAD],kind_number:[C({dimension:1}),BAD],kind_other:[C({dimension:'WEIGHT'}),KIND],kind_small:[C({dimension:'mass'}),KIND],kind_space:[C({dimension:'MASS '}),KIND],kind_empty:[C({dimension:''}),KIND],
    no_decimals:[C({precision:undefined}),BAD],decimals_text:[C({precision:'3'}),BAD],decimals_minus:[C({precision:-1}),BAD],decimals_part:[C({precision:1.5}),BAD],decimals_many:[C({precision:13}),BAD],key:[()=>make('maker2',A,Q('kg'),'a key'),BAD],no_key:[()=>make('maker2',A,Q('kg'),null),BAD]});
  o.snapshot=(await nw(()=>make('maker2',A,Q('kg'),key('s'),{begin:f=>w.begin('ISOLATION LEVEL REPEATABLE READ',f)}))).out;ok(o.snapshot.startsWith('C1E03:'),'an older snapshot is refused');
  // the binding of the subject refuses an old snapshot too; without it, the first answer is the command's own
  o.own_check=await refusal(()=>w.begin('ISOLATION LEVEL REPEATABLE READ',tx=>tx`SELECT * FROM api.publish_unit(${S('maker2')},${A.T}::uuid,${tx.json(Q('kg'))},${key('s')})`));ok(o.own_check.startsWith('C1E03:'),'the command itself refuses an older snapshot, before anything else');
  for(const [i,d] of ['COUNT','MASS','VOLUME','LENGTH','AREA','TIME'].entries()){const x=(await nw(()=>make('maker2',A,Q('z-'+d.toLowerCase(),d,i*2+(i===5?2:0))))).out;o[d]=x;ok(x==='OK',d+' is taken');}
  o.long=(await nw(()=>make('maker2',A,Q('z'.repeat(24))))).out;ok(o.long==='OK','24 characters are taken');
});

await test('UN-05',async(o,ok)=>{
  const k=key('once');let v;const x=await nw(async()=>{v=await make('maker2',A,Q('kg'),k);});o.out=x.out;o.changed=x.changed;
  ok(x.out==='OK'&&v.replayed===false&&x.changed['mdm.unit']===1&&x.changed['ops.command_receipt']===1&&x.changed['ops.occurrence']===1&&Object.keys(x.changed).every(t=>['mdm.unit','ops.command_receipt','ops.occurrence','aud.audit_record','iam.scope_decision','iam.authority_decision'].includes(t)),'one unit and nothing else ('+Object.keys(x.changed).join(',')+')');
  const [r]=await admin`SELECT u.unit_code c, u.dimension d, u."precision"::int p, u.tenant_id=${A.T} t, (SELECT count(*)::int FROM ops.command_receipt c WHERE c.id=${v.command_receipt_id} AND c.actor_id=${P.maker2} AND c.scope_id=mdm._tenant_root(${A.T}::uuid)) rc,
      (SELECT count(*)::int FROM aud.audit_record a WHERE a.subject_table='mdm.unit' AND a.subject_id=u.id AND a.actor_id=${P.maker2} AND a.seq=${v.audit_seq}) au FROM mdm.unit u WHERE u.id=${v.unit_id}`;o.row=r;
  ok(r.c==='kg'&&r.d==='MASS'&&r.p===3&&r.t&&r.rc===1&&r.au===1,'the unit as asked, its receipt and its audit say who');
  let z;const y=await nw(async()=>{z=await make('maker2',A,Q('kg'),k);});ok(y.out==='OK'&&z.replayed&&z.unit_id===v.unit_id&&z.command_receipt_id===v.command_receipt_id&&z.audit_seq===v.audit_seq&&!y.changed['mdm.unit']&&!y.changed['ops.command_receipt'],'again with its key: the stored answer');
  await refused(ok,o,{key_other:[()=>make('maker2',A,Q('kg','MASS',2),k),'23505:idempotency_key_reused_with_different_payload'],key_person:[()=>make('second',A,Q('kg'),k),'23505:idempotency_key_reused_by_another_actor']});
  o.keep=[await refusal(()=>admin`UPDATE mdm.unit SET "precision"=0 WHERE id=${v.unit_id}`),await refusal(()=>admin`DELETE FROM mdm.unit WHERE id=${v.unit_id}`),await refusal(()=>as('maker2',tx=>tx`SELECT * FROM mdm.unit`))];ok(o.keep.every(x=>x!=='OK'),'nothing changed, nothing removed, nothing read past the commands');
  const [m]=await admin`SELECT (SELECT count(*)::int FROM fin.journal) j, (SELECT count(*)::int FROM pol.action_request) q`;ok(m.j===0&&m.q===0,'no money, no request');
});

await test('UN-06',async(o,ok)=>{
  await refused(ok,o,{same:[()=>make('second',A,Q('kg')),USED],capitals:[()=>make('second',A,Q('KG')),USED],one_capital:[()=>make('maker2',A,Q('Kg','COUNT',0)),USED]});
  o.detail=await as('second',tx=>tx`SELECT * FROM api.publish_unit(${S('second')},${A.T}::uuid,${tx.json(Q('KG'))},${key('d')})`).then(()=>'OK',e=>e.detail);ok(o.detail==='unit kg','the answer says which unit has it');
  o.other=(await nw(()=>make('other',B,Q('KG','MASS',0)))).out;ok(o.other==='OK'&&(await codes(B)).join()==='KG:MASS:0'&&(await codes(A)).includes('kg:MASS:3'),'another workspace has its own units');
});

await test('UN-07',async(o,ok)=>{
  // one command holds its transaction open; the other waits for it, and then sees what it did
  const waits=async(hold,then)=>{const a=session(),b=session();let done=false,free,ready_;const gate=new Promise(r=>free=r),started=new Promise(r=>ready_=r);
    try{const first=a.begin(async tx=>{await hold({begin:f=>tx.savepoint(f)});ready_();await gate;}).then(()=>'OK',e=>{ready_();return fmt(e);});await started;const second=value(()=>then(b)).then(v=>{done=true;return typeof v==='string'?v:'OK';});await sleep(700);const early=done;free();return [early?'did not wait':'waited',await first,await second].join('|');}finally{await Promise.all([a.end(),b.end()]);}};
  o.one_code=await waits(s=>make('maker2',A,Q('box','COUNT',0),key('r'),s),s=>make('second',A,Q('BOX','COUNT',0),key('r'),s));ok(o.one_code==='waited|OK|'+USED,'one code at the same moment in two spellings: the first has it');
  const k=key('same'),tw=[session(),session()];try{o.same=(await Promise.all(tw.map(c=>value(()=>make('maker2',A,Q('roll','LENGTH',2),k,c)).then(v=>v.replayed===undefined?v:String(v.replayed))))).sort();}finally{await Promise.all(tw.map(c=>c.end()));}
  ok(o.same.join()==='false,true'&&(await codes(A)).filter(x=>x.startsWith('roll')).length===1,'the same command twice at once: one unit');
});

await test('UN-08',async(o,ok)=>{
  const g=await make('maker2',A,Q('g','MASS',0)),kg=(await admin`SELECT id FROM mdm.unit WHERE tenant_id=${A.T} AND unit_code='kg'`)[0].id;
  const item=await as('maker2',tx=>tx`SELECT * FROM api.register_item(${S('maker2')},${A.T}::uuid,${tx.json({item_name:'Synthetic screws',item_kind:'GOODS',base_uom_id:g.unit_id})},${key('it')})`.then(one));
  const conv=(f,t)=>as('maker2',tx=>tx`SELECT * FROM api.publish_conversion(${S('maker2')},${A.T}::uuid,${tx.json({from_uom_id:f,to_uom_id:t,numerator:'1000',denominator:'1',rounding:'HALF_UP',effective_from:new Date(Date.now()+60_000).toISOString()})},${key('cv')})`.then(one));
  const c=await conv(kg,g.unit_id);o.made=[Boolean(item.item_id),c.state];ok(item.item_id&&c.state==='ACTIVE','an item and a conversion on units made by command');
  const box=(await admin`SELECT id FROM mdm.unit WHERE tenant_id=${A.T} AND unit_code='box'`)[0].id;o.kinds=await refusal(()=>conv(box,g.unit_id));ok(o.kinds==='23514:conversion_dimension_mismatch','what it measures is what the conversion asks for');
  await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE sas.tenant SET bootstrap_principal_id=${P.nob} WHERE id=${A.T}`;await tx`SET LOCAL session_replication_role=origin`;
    o.read=await as('nob',async z=>(await z`SELECT * FROM api.ui_item_master(${S('nob')},${A.T}::uuid,mdm._tenant_root(${A.T}::uuid))`).filter(r=>r.kind==='UNIT').length,{begin:f=>tx.savepoint(f)}).catch(fmt);throw ROLL;}).catch(e=>{if(e!==ROLL)throw e;});
  ok(o.read===(await codes(A)).length,'the read behind the page shows every unit of the workspace, and no other');
});

notRun('UN-09','not built by this card',[
  'the console operation and the page (C10-CONNECT, C10-SCREENS), with who holds the right on the demo (K-197 (3))',
  'a unit made by mistake: it stays, unused; no command retires a unit (RetireMasterIdentity is on hold)',
  'units outside a live synthetic isolation context: Operational Activation']);
await finish('b04_un_postgres');
