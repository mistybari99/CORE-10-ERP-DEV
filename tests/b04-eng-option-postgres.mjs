// B04 engine, the options of a business: one store and one command (migration 165 PROVISIONAL; Center K-162 (1), ruled 2026-12-25), receipt key
// b04_op_postgres. Real PostgreSQL, SYNTHETIC data only, a throwaway database migrated through the whole chain (tests/postgres.py B04 loop, key op).
// The migration registers no option of its own (each option comes with the command that reads it), so the suite registers its own, named test.*.
//   OP-01  structure: the command and the read (definer-owned, pinned search_path, EXECUTE for the application writer only), the private readers, K-1
//          and K-5, forced row security, the guards, no foreign key without an index; what a definition may say.
//   OP-02  no live marker: malformed 23514; a granted, valid call and the console read are HELD; nothing written.
//   OP-03  the default, the entity's value, a business's own value, none and back again; one row, receipt and audit row per call.
//   OP-04  kinds: what each kind takes, how it is written, where an option may be set; a reader asked for the wrong kind or an unknown option.
//   OP-05  time: from now, from a day, the past as it was, a later revision that takes the place of one that waits, revision and range rules.
//   OP-06  the second person: every change that loosens is HELD without a review, and no other; what was reviewed, by whom, once; a workspace
//          without an approval setting cannot open the review yet, and can tighten.
//   OP-07  the rule of OP-06 against a model: a few hundred random histories, compared at every moment.
//   OP-08  authorization before field refusal: unbound, no grant, a grant at the root or the business only, unknown and foreign entity: 42501.
//   OP-09  replay, changed payload, another actor; the caller's context given back; two calls at once.
//   OP-10  a change and a command that has read an option never cross, in both directions.
//   OP-11  the console read: options, values, what waits, requests; who may read.
//   OP-12  tenant isolation; one writer: the owner's own insert, the application and a change of history are refused.
// Usage: node tests/b04-eng-option-postgres.mjs local <unix-socket-dir> <database>
import postgres from 'postgres';
import {harness,uuid,refusal,fmt,UNBOUND,AUTH,ROUTE_MEMBERS,accountRoles} from './lib-b04.mjs';
import {provisionIsolation} from './lib-synthetic-root.mjs';

const [, , , socketDir, database]=process.argv;
const H=await harness('b04op',['acct','acct2','nob','other','solo']);
const {admin,w,P,S,key,as,nw,test,setup,finish}=H;
const ACT='SetBusinessOption',INVALID='23514:option_request_invalid',HELD_REVIEW='55000:HELD: OPTION_CHANGE_NEEDS_REVIEW: this change loosens a control; re-entry the same request reviewed by another person (review_id)';
const one=r=>r[0],empty=c=>Object.keys(c).length===0,sleep=ms=>new Promise(r=>setTimeout(r,ms)),now=(ms=0)=>new Date(Date.now()+ms).toISOString();
const until=async(f,ms=8000)=>{const t=Date.now();while(Date.now()-t<ms){if(await f())return true;await sleep(50);}return false;};
const session=()=>postgres({host:socketDir,user:'postgres',database,max:1,onnotice:()=>{}});
const effect=c=>['pol.option_value','ops.command_receipt','ops.occurrence','aud.audit_record'].filter(t=>c[t]).map(t=>t+':'+c[t]).join(),ONE='pol.option_value:1,ops.command_receipt:1,ops.occurrence:1,aud.audit_record:1';
const HOUR=3600_000;

const worlds=await setup({a:[...ROUTE_MEMBERS,'acct','acct2','nob'],b:[...ROUTE_MEMBERS,'other'],c:[...ROUTE_MEMBERS,'solo']},{beforePin:async o=>{await H.routePolicy(o.a,'PostJournal');}});
const A=worlds.a,B=worlds.b,C=worlds.c,{ask:askRole,vote}=accountRoles(H);
const define=(k,kind,def,none,loosens,place,tx=admin)=>tx`INSERT INTO pol.option_definition (option_key,value_kind,default_value,none_allowed,loosens,place,handler_migration,purpose)
  VALUES (${k},${kind},${def},${none},${loosens},${place},'165','a synthetic option of the test suite')`;
await define('test.allow_more','BOOL','false',false,'TRUE','BOTH');await define('test.must_ask','BOOL','true',false,'FALSE','ENTITY');await define('test.pack','BOOL','false',false,'NEVER','BUSINESS');
await define('test.limit','AMOUNT','1000',true,'HIGHER','BOTH');await define('test.days','WHOLE',null,true,'HIGHER','BOTH');await define('test.floor','PERCENT','10',false,'LOWER','BOTH');
const grantAt=(X,who,scope,action=ACT)=>admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
  VALUES (${uuid()},${X.T},1,${X.vf},${X.vf},${X.m[who]},${action},${scope},NULL,NULL,${X.vf},NULL,NULL,'ALLOW')`;
const entity=async(X,people=[])=>{const E=uuid(),L=uuid();
  await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
    VALUES (${E},${X.T},1,now(),now(),'Synthetic legal entity',NULL,'XTS','ACTIVE',${'le-'+E.slice(0,8)},'XX',now()-interval '600 days')`;
  await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${L},${X.T},'ENTITY',${E},now()-interval '600 days')`;
  for(const k of people)await grantAt(X,k,L);return {E,L};};
const EA=await entity(A,['acct','acct2']),EB=await entity(B,['other']),EC=await entity(C,['solo']);
for(const k of ['acct','acct2'])await A.grant(k,ACT);await C.grant('solo',ACT);
const set=(who,X,q,ik=key('op'),conn=w)=>as(who,tx=>tx`SELECT * FROM api.set_business_option(${S(who)},${X.T}::uuid,${tx.json(q)},${ik})`.then(one),conn);
const rq=(option_key,value,expected_revision=0,over={})=>({entity_id:EA.E,option_key,...(value===null?{mode:'NONE'}:value===undefined?{mode:'INHERIT'}:{mode:'VALUE',value}),reason:'synthetic reason',expected_revision,...over});
const ask=(who,X,q,action=ACT)=>askRole(who,X,q,action);
const approved=async(q,{who='acct',X=A}={})=>{const r=await ask(who,X,q);await vote('rev1',X,r.request_id);return {...q,review_id:(await vote('rev2',X,r.request_id)).review_id};};
const change=async(q,o={})=>set(o.who??'acct',o.X??A,await approved(q,o),o.ik);
const readUi=(who,X,scope,E)=>as(who,tx=>tx`SELECT api.ui_business_options(${S(who)},${X.T}::uuid,${scope}::uuid,${E}::uuid) r`.then(r=>r[0].r));
// the readers as an engine command calls them: as the definer, in the tenant's context
const reader=fn=>(k,biz=null,{when=null,X=A,E=EA.E,tx=admin}={})=>{const run=async t=>{await t`SELECT set_config('c10.aud_tenant',${X.T},true)`;await t`SET LOCAL ROLE c10_definer`;
    const r=await t`SELECT ${t.unsafe(fn)}(${X.T}::uuid,${E}::uuid,${biz}::uuid,${k},coalesce(${when}::timestamptz,clock_timestamp()))::text v`;await t`RESET ROLE`;return r[0].v;};
  return tx===admin?admin.begin(run):run(tx);};
const on=reader('api._option_on'),number=reader('api._option_number');

// ======================================================================== structure
await test('OP-01',async(o,ok)=>{
  o.fns=await admin`SELECT p.oid::regprocedure::text f, p.prosecdef def, pg_get_userbyid(p.proowner)='c10_definer' own, p.proconfig::text cfg, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app,
      has_function_privilege('c10_app_reader',p.oid,'EXECUTE') reader, EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) pub FROM pg_proc p
    WHERE p.oid::regprocedure::text ~ '^(api\\.(set_business_option|ui_business_options|_option_on|_option_number)|pol\\.(option_|guard_option))' ORDER BY 1`;
  const pub=o.fns.filter(x=>/^api\.(set|ui)/.test(x.f)),priv=o.fns.filter(x=>!pub.includes(x));
  ok(pub.length===2&&pub.every(x=>x.def&&x.own&&x.app&&!x.reader&&!x.pub&&x.cfg.startsWith('{"search_path=pg_catalog, pg_temp"')),'the command and the read: definer-owned, pinned search_path, EXECUTE for the application writer only');
  ok(priv.length===7&&priv.every(x=>!x.def&&!x.app&&!x.reader&&!x.pub&&x.cfg==='{"search_path=pg_catalog, pg_temp"}'),'seven private functions, with the caller\'s rights');
  [o.k1]=await admin`SELECT g.subject_kind sk, g.handler h, g.state s, g.first_owner_default f, (SELECT c.work_class||':'||c.handlers::text FROM sas.action_work_class c WHERE c.action_key=g.action_key) k5 FROM iam.grantable_action g WHERE g.action_key=${ACT}`;
  ok(o.k1?.s==='SUPPORTED'&&o.k1.sk==='NONMONETARY'&&o.k1.h==='set_business_option'&&!o.k1.f&&o.k1.k5==='MANDATORY:{set_business_option}','K-1 SUPPORTED NONMONETARY, no default grant, K-5 MANDATORY');
  o.tables={};for(const n of ['pol.option_definition','pol.option_value']){const [t]=await admin`SELECT c.relrowsecurity AND c.relforcerowsecurity rls, has_table_privilege('c10_definer',c.oid,'INSERT') ins, has_table_privilege('c10_definer',c.oid,'UPDATE,DELETE') upd,
      has_table_privilege('c10_app_writer',c.oid,'SELECT,INSERT,UPDATE,DELETE') OR has_table_privilege('c10_app_reader',c.oid,'SELECT') app,
      (SELECT array_agg(t.tgname::text||':'||t.tgenabled::text ORDER BY t.tgname) FROM pg_trigger t WHERE t.tgrelid=c.oid AND NOT t.tgisinternal) trg,
      (SELECT array_agg(p.polname::text||':'||p.polcmd::text||':'||pg_get_userbyid(p.polroles[1])||':'||(coalesce(pg_get_expr(p.polqual,p.polrelid),pg_get_expr(p.polwithcheck,p.polrelid)) LIKE '%rls_tenant%live_synthetic_marker%')::text ORDER BY p.polname) FROM pg_policy p WHERE p.polrelid=c.oid) pol,
      (SELECT array_agg(k.conname::text) FROM pg_constraint k WHERE k.conrelid=c.oid AND k.contype='f' AND NOT EXISTS (SELECT FROM pg_index i WHERE i.indrelid=c.oid
        AND (i.indkey::int2[])[0:array_length(k.conkey,1)-1]=k.conkey)) unindexed, (SELECT count(*)::int FROM pg_constraint k WHERE k.conrelid=c.oid AND k.contype='f') fks FROM pg_class c WHERE c.oid=${n}::regclass`;o.tables[n]=t;}
  const d=o.tables['pol.option_definition'],v=o.tables['pol.option_value'];
  ok(d.rls&&v.rls&&!d.app&&!v.app&&!d.ins&&!d.upd&&v.ins&&!v.upd,'forced row security, nothing for the application; the definer reads the definitions and only adds values');
  ok(JSON.stringify(d.trg)==='["immutable_option_definition:O"]'&&JSON.stringify(v.trg)==='["guard_option_value_producer:O","preserve_option_value_history:O"]'&&JSON.stringify(v.pol)==='["c10_definer_insert:a:c10_definer:true","c10_definer_select:r:c10_definer:true"]','the producer guard, the append-only guards, both policies on tenant and live marker');
  ok(v.unindexed===null&&v.fks===7,'seven foreign keys, each led by an index');
  o.shipped=(await admin`SELECT option_key k FROM pol.option_definition WHERE option_key NOT LIKE 'test.%' ORDER BY 1`).map(r=>r.k);
  const back=async(...a)=>{let r;await admin.begin(async tx=>{r=await refusal(()=>tx.savepoint(z=>define(...a,z)));throw new Error('back');}).catch(e=>{if(e.message!=='back')throw e;});return r;};
  o.bad={name:await back('nodot','BOOL','false',false,'NEVER','BOTH'),default_shape:await back('test.x','PERCENT','10.0',false,'NEVER','BOTH'),default_of_kind:await back('test.x','BOOL','yes',false,'NEVER','BOTH'),none_switch:await back('test.x','BOOL','true',true,'NEVER','BOTH'),
    no_default:await back('test.x','AMOUNT',null,false,'NEVER','BOTH'),direction_number:await back('test.x','AMOUNT','1',false,'TRUE','BOTH'),direction_switch:await back('test.x','BOOL','true',false,'HIGHER','BOTH')};
  ok(Object.values(o.bad).every(x=>x.startsWith('23514:'))&&await back('test.x','AMOUNT',null,true,'HIGHER','BOTH')==='OK','a definition that contradicts itself is refused');
  for(const [k,f] of [['update',()=>admin`UPDATE pol.option_definition SET default_value='true' WHERE option_key='test.pack'`],['delete',()=>admin`DELETE FROM pol.option_definition WHERE option_key='test.pack'`]]){o[k]=await refusal(f);ok(o[k]!=='OK','a definition does not change: '+k);}
});

// ======================================================================== no live marker
await test('OP-02',async(o,ok)=>{
  o.armed=Boolean(one(await admin`SELECT foundation.live_synthetic_marker() m`).m);ok(!o.armed,'the database is not armed yet');
  const a=await nw(()=>set('acct',A,{entity_id:'x'}));o.shape=a.out;ok(a.out===INVALID&&empty(a.changed),'malformed: 23514');
  const b=await nw(()=>set('acct',A,rq('test.days','30')));o.valid=b.out;ok(b.out.startsWith('55000:HELD: SYNTHETIC_MARKER_REQUIRED')&&effect(b.changed)==='','no live marker: HELD, nothing written');
  o.read=await refusal(()=>readUi('acct',A,EA.L,EA.E));ok(o.read.startsWith('55000:HELD: SYNTHETIC_CONTEXT_REQUIRED'),'the console read is HELD too, never an empty list');
});
await provisionIsolation(admin,database);
const PROFILE=uuid();
await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${PROFILE},1,now(),now(),${'b04op-'+PROFILE.slice(0,8)},
  ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
    parameters:{profile_key:'b04op-'+PROFILE.slice(0,8),required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:uuid()}})},'READY')`;
const business=async(X,E)=>{const Bz=uuid(),SC=uuid();
  await admin.begin(async tx=>{
    await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key) VALUES (${Bz},${X.T},1,now(),now(),'Synthetic business',${PROFILE},'ACTIVE',${'setup-b04op-'+Bz.slice(0,8)})`;
    await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to) VALUES (${uuid()},${X.T},1,now(),now(),${Bz},${E},${new Date('2025-01-01T00:00:00Z')},NULL)`;
    await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from,valid_to) VALUES (${SC},${X.T},'BUSINESS',${E},${Bz},${new Date('2025-01-01T00:00:00Z')},NULL)`;});return {id:Bz,scope:SC};};
const BA=await business(A,EA.E),BA2=await business(A,EA.E);

// ======================================================================== the worked example
await test('OP-03',async(o,ok)=>{
  o.shipped=await number('test.days');ok(o.shipped===null&&await number('test.limit')==='1000'&&await on('test.pack',BA.id)==='false','before anybody set anything: the product\'s default, none included');
  let v;const x=await nw(async()=>{v=await set('acct',A,rq('test.days','30'));});ok(x.out==='OK'&&effect(x.changed)===ONE&&v.revision==='1'&&v.replayed===false,'one revision, one receipt, one occurrence, one audit row');
  o.entity=[await number('test.days'),await number('test.days',BA.id),await number('test.days',BA2.id)];ok(o.entity.join()==='30,30,30','the entity\'s value counts for every business of it');
  await set('acct',A,rq('test.days','7',0,{business_id:BA.id}));o.own=[await number('test.days'),await number('test.days',BA.id),await number('test.days',BA2.id)];ok(o.own.join()==='30,7,30','a business\'s own value goes first, for that business only');
  await change(rq('test.days',null,1,{business_id:BA.id}));ok(await number('test.days',BA.id)===null&&await number('test.days')==='30','none is a value of its own: no limit for that business, although the entity has one');
  await set('acct',A,rq('test.days',undefined,2,{business_id:BA.id}));ok(await number('test.days',BA.id)==='30','back to the entity\'s value');
  await change(rq('test.days',undefined,1));o.back=[await number('test.days'),await number('test.days',BA.id)];ok(o.back.every(z=>z===null),'the entity back to the product\'s default');
  await set('acct',A,rq('test.pack','true',0,{business_id:BA.id}));ok(await on('test.pack',BA.id)==='true'&&await on('test.pack',BA2.id)==='false','a switch for one business');
  const [row]=await admin`SELECT entity_id=${EA.E} e, business_id b, option_key k, mode m, value v, reason r, revision::text rev, predecessor_id p, effective_from=created_at now, command_receipt_id c, synthetic_marker_id=foundation.live_synthetic_marker() mk FROM pol.option_value WHERE id=${v.option_value_id}`;
  ok(row.e&&row.b===null&&row.k==='test.days'&&row.m==='VALUE'&&row.v==='30'&&row.r==='synthetic reason'&&row.rev==='1'&&row.p===null&&row.now&&row.c===v.command_receipt_id&&row.mk,'the stored revision is the one asked for, from the moment it was carried out');
  const [rc]=await admin`SELECT c.action_key ak, c.state, c.scope_id=${EA.L} sc, c.actor_id a, x.origin_namespace ns, x.origin_id oi FROM ops.command_receipt c JOIN ops.occurrence x ON x.id=c.occurrence_id WHERE c.id=${v.command_receipt_id}`;
  ok(rc.ak===ACT&&rc.state==='RECORDED'&&rc.sc&&rc.a===P.acct&&rc.ns==='pol.option_value'&&rc.oi===v.option_value_id,'one receipt at the entity\'s scope');
  const au=await admin`SELECT actor_id a, seq::text s FROM aud.audit_record WHERE action_key=${ACT} AND subject_id=${v.option_value_id}`;ok(au.length===1&&au[0].a===P.acct&&au[0].s===String(v.audit_seq),'one audit row, by the person who set it');
});

// ======================================================================== kinds and places
await test('OP-04',async(o,ok)=>{
  const canon=(k,v)=>admin`SELECT pol.option_canonical(${k},${v}::text) c`.then(r=>r[0].c);
  const table={BOOL:[['true','true'],['false','false'],['TRUE',null],['1',null],['',null]],WHOLE:[['0','0'],['30','30'],['030',null],['-1',null],['1.0',null],['1234567890',null],[' 1',null],['1\n',null]],
    AMOUNT:[['0','0'],['12.50','12.5'],['1000.00','1000'],['0.000001','0.000001'],['1.0000001',null],['-5',null],['1e3',null],['.5',null],['1,000',null],['NaN',null],['99999999999999','99999999999999'],['999999999999999',null]],
    PERCENT:[['0','0'],['100','100'],['100.0000','100'],['100.0001',null],['999',null],['2.50','2.5'],['0.00001',null],['5%',null]],OTHER:[['1',null]]};
  o.canon=[];for(const [k,l] of Object.entries(table))for(const [v,want] of l){const got=await canon(k,v);if(got!==want)o.canon.push([k,v,got]);}ok(o.canon.length===0,'each kind takes exactly its own writing: '+JSON.stringify(o.canon));
  const no=async(k,want,q)=>{const x=await nw(()=>set('acct',A,q));o[k]=x.out;ok(x.out===want&&effect(x.changed)==='',k+': '+want);};
  await no('unknown','23514:option_unknown',rq('test.nothing','1'));await no('value_of_kind','23514:option_value_invalid',rq('test.limit','ten'));await no('percent_over','23514:option_value_invalid',rq('test.floor','101'));
  await no('none_not_allowed','23514:option_needs_a_value',rq('test.floor',null));await no('none_switch','23514:option_needs_a_value',rq('test.pack',null,0,{business_id:BA.id}));
  await no('of_a_business','23514:option_is_of_a_business',rq('test.pack','true'));await no('of_the_entity','23514:option_is_of_the_entity',rq('test.must_ask','true',0,{business_id:BA.id}));
  const good=rq('test.limit','500');for(const [k,over] of [['extra',{note:'x'}],['value_number',{value:500}],['value_missing',{value:undefined}],['value_with_none',{mode:'NONE'}],['value_with_inherit',{mode:'INHERIT'}],['mode',{mode:'OFF'}],['reason_missing',{reason:undefined}],
    ['reason_blank',{reason:'   '}],['reason_long',{reason:'x'.repeat(501)}],['reason_control',{reason:'a\nb'}],['revision_text',{expected_revision:'0'}],['revision_negative',{expected_revision:-1}],['revision_part',{expected_revision:0.5}],['date',{effective_from:'tomorrow'}],
    ['date_impossible',{effective_from:'2027-02-30T00:00:00Z'}],['business',{business_id:'x'}],['review',{review_id:'x'}],['key',{option_key:7}]])await no('shape_'+k,INVALID,{...good,...over});
  o.wrong=[await refusal(()=>on('test.limit')),await refusal(()=>number('test.pack',BA.id)),await refusal(()=>on('test.nothing')),await refusal(()=>number('test.nothing')),await refusal(()=>on('test.pack',BA.id,{E:null}))];
  ok(o.wrong.slice(0,4).every(x=>x.startsWith('55000:HELD: OPTION_UNKNOWN'))&&o.wrong[4]===INVALID,'a reader never guesses: another kind, an option nobody registered, no entity');
  // the storage itself holds a value to its definition (the command's own role, past the command)
  const raw=(k,m,v,biz)=>refusal(()=>admin.begin(async t=>{await t`SELECT set_config('c10.aud_tenant',${A.T},true)`;await t`SET LOCAL ROLE c10_definer`;await t`INSERT INTO pol.option_value (id,tenant_id,version,created_at,updated_at,entity_id,business_id,option_key,mode,value,reason,revision,effective_from,predecessor_id,command_receipt_id,synthetic_marker_id)
    SELECT ${uuid()}::uuid,${A.T}::uuid,1,now(),now(),${EA.E}::uuid,${biz}::uuid,${k},${m},${v},'x',1,now(),NULL,command_receipt_id,synthetic_marker_id FROM pol.option_value WHERE tenant_id=${A.T} LIMIT 1`;}));
  o.raw=[await raw('test.limit','VALUE','10.50',null),await raw('test.floor','NONE',null,null),await raw('test.pack','VALUE','true',null),await raw('test.must_ask','VALUE','true',BA.id),await raw('test.nothing','VALUE','true',BA.id)];
  ok(o.raw.every(x=>x==='23514:option_value_not_of_definition'),'the table refuses a value that is not of its definition');
});

// ======================================================================== time
await test('OP-05',async(o,ok)=>{
  const F=await entity(A,['acct']),q=(v,rev,over={})=>rq('test.pack',v,rev,{entity_id:F.E,business_id:BF.id,...over}),BF=await business(A,F.E),see=when=>on('test.pack',BF.id,{E:F.E,when});
  const t0=now(-1000);await set('acct',A,q('true',0,{effective_from:now(HOUR)}));o.first=[await see(null),await see(now(HOUR-5000)),await see(now(HOUR+5000)),await see(t0)];ok(o.first.join()==='false,false,true,false','from its day on, not before');
  await set('acct',A,q('false',1,{effective_from:now(3*HOUR)}));o.two=[await see(now(2*HOUR)),await see(now(4*HOUR))];ok(o.two.join()==='true,false','a second one after the first');
  // a later revision that starts earlier takes the place of both that wait
  const v=await set('acct',A,q('false',2,{effective_from:now(HOUR/2)}));o.replaced=[await see(null),await see(now(2*HOUR)),await see(now(4*HOUR))];ok(v.revision==='3'&&o.replaced.join()==='false,false,false','a later revision that starts earlier takes the place of what still waits');
  await set('acct',A,q('true',3));await sleep(20);ok(await see(null)==='true'&&await see(t0)==='false','now counts at once, and the past stays as it was');
  const no=async(k,want,x)=>{const y=await nw(()=>set('acct',A,x));o[k]=y.out;ok(y.out===want&&effect(y.changed)==='',k+': '+want);};
  await no('past','23514:effective_time_not_live',q('false',4,{effective_from:now(-1000)}));await no('too_far','23514:effective_time_not_live',q('false',4,{effective_from:now(367*24*HOUR)}));
  await no('stale_revision','23514:option_revision_conflict',q('false',3));await no('ahead','23514:option_revision_conflict',q('false',9));
  await no('same_again','23514:option_nothing_to_change',q('true',4));await no('nothing_to_clear','23514:option_nothing_to_change',rq('test.limit',undefined,0,{entity_id:F.E}));
  await no('not_of_entity','23514:option_business_not_of_entity',rq('test.pack','true',0,{entity_id:F.E,business_id:BA.id}));
  // the same value again is something when it takes the place of another one that waits
  await set('acct',A,q('false',4,{effective_from:now(HOUR)}));const keep=await set('acct',A,q('true',5));ok(keep.revision==='6'&&await see(now(2*HOUR))==='true','the value of today again, to call off a change that waits');
});

// ======================================================================== the second person
await test('OP-06',async(o,ok)=>{
  const F=await entity(A,['acct','acct2']),BF=await business(A,F.E),q=(k,v,rev=0,over={})=>rq(k,v,rev,{entity_id:F.E,...over}),own={business_id:BF.id};
  const held=async(k,x)=>{const y=await nw(()=>set('acct',A,x));o[k]=y.out;ok(y.out===HELD_REVIEW&&effect(y.changed)==='',k+': HELD, nothing written');};
  const no=async(k,want,x,who='acct')=>{const y=await nw(()=>set(who,A,x));o[k]=y.out;ok(y.out===want&&effect(y.changed)==='',k+': '+want);};
  // the first change away from the default already counts
  await held('switch_on',q('test.allow_more','true'));await held('switch_on_business',q('test.allow_more','true',0,own));await held('control_off',q('test.must_ask','false'));await held('limit_up',q('test.limit','1000.01'));await held('limit_none',q('test.limit',null));
  await held('floor_down',q('test.floor','9.9999'));await held('limit_up_business',q('test.limit','1001',0,own));await held('limit_none_business',q('test.limit',null,0,own));
  // tightening, and what is no control, needs nobody
  await set('acct',A,q('test.limit','800'));await set('acct',A,q('test.limit','300',0,own));await set('acct',A,q('test.floor','20'));await set('acct',A,q('test.allow_more','false',0,own));await set('acct',A,q('test.pack','true',0,own));await set('acct',A,q('test.pack','false',1,own));
  await held('back_up',q('test.limit','800',1,own));await held('back_to_entity',q('test.limit',undefined,1,own));await held('back_to_default',q('test.limit',undefined,1));await held('floor_back',q('test.floor',undefined,1));
  // a stricter value that waits is not called off by one person
  await set('acct',A,q('test.limit','100',1,{effective_from:now(HOUR)}));await held('call_off_a_stricter_one',q('test.limit','800',2));await held('call_off_later',q('test.limit','500',2,{effective_from:now(2*HOUR)}));
  await held('own_value_past_a_stricter_one',q('test.limit','300',1,{...own,effective_from:now(HOUR/2),mode:'INHERIT',value:undefined}));
  const B3=await business(A,F.E),three={business_id:B3.id};await set('acct',A,q('test.limit','90',0,three));await set('acct',A,q('test.limit','40',1,{...three,effective_from:now(HOUR)}));await held('call_off_a_stricter_one_of_the_business',q('test.limit','60',2,three));
  await held('business_back_to_a_looser_entity',q('test.limit',undefined,2,three));
  const B2=await business(A,F.E);await held('own_value_beside_a_stricter_one',q('test.limit','800',0,{business_id:B2.id}));await set('acct',A,q('test.limit','90',0,{business_id:B2.id}));
  // asked: other people decide; what was reviewed, by the person who asked, for this action, once
  const good=q('test.limit','5000',2),r=await ask('acct',A,good);o.self=await refusal(()=>vote('acct',A,r.request_id));ok(o.self.startsWith('42501:'),'the requester cannot review');
  const half=await vote('rev1',A,r.request_id);await no('one_vote','23514:request_not_approved',{...good,review_id:half.review_id});const full={...good,review_id:(await vote('rev2',A,r.request_id)).review_id};
  for(const [k,over] of [['value',{value:'5001'}],['reason',{reason:'another reason'}],['place',{business_id:BF.id,expected_revision:1}],['date',{effective_from:now(HOUR)}]])await no('other_'+k,'23514:adopt_effect_digest_mismatch',{...full,...over});
  await no('another_person','42501:adopter_not_requester',full,'acct2');await no('unknown_review','23503:option_review_unknown',{...good,review_id:uuid()});
  await A.grant('acct','SetAccountRole');const oa=await ask('acct',A,good,'SetAccountRole');await vote('rev1',A,oa.request_id);const ov=await vote('rev2',A,oa.request_id);await no('review_of_another_action','23503:option_review_unknown',{...good,review_id:ov.review_id});
  const rj=await ask('acct',A,good),rv=await vote('rev1',A,rj.request_id,'REJECT');await no('rejected','23514:review_not_an_approval',{...good,review_id:rv.review_id});
  const rival=await approved(good),v=await nw(()=>set('acct',A,full));ok(v.out==='OK'&&v.changed['pol.option_value']===1&&v.changed['ops.command_receipt']===1&&v.changed['pol.review_intent_consumption']===1&&await number('test.limit',null,{E:F.E})==='5000'&&await number('test.limit',BF.id,{E:F.E})==='300','reviewed: one revision, one receipt, the approval is used; the business keeps its own');
  const [c]=await admin`SELECT c.request_ref=${r.request_id} rq, c.actor_id a, (SELECT state FROM pol.action_request WHERE id=${r.request_id}) st FROM pol.option_value x JOIN ops.command_receipt c ON c.id=x.command_receipt_id WHERE x.entity_id=${F.E} AND x.option_key='test.limit' AND x.business_id IS NULL ORDER BY x.revision DESC LIMIT 1`;
  ok(c.rq&&c.a===P.acct&&c.st==='ADOPTED','the receipt names the request and the person');await no('used_twice','23505:request_already_adopted',full);await no('overtaken','23514:option_revision_conflict',rival);
  // a workspace without any approval setting: one independent reviewer (K-176 (2); carried out in tests/b04-eng-default-request-postgres.mjs, EN-09)
  const qc=(v,rev=0)=>({...rq('test.limit',v,rev),entity_id:EC.E});o.solo={tighten:(await set('solo',C,qc('10'))).revision,loosen:await refusal(()=>set('solo',C,qc('11',1))),ask:(await ask('solo',C,qc('11',1))).required_reviewers};
  ok(o.solo.tighten==='1'&&o.solo.loosen===HELD_REVIEW&&o.solo.ask===1,'without a setting: tightening works, loosening waits for one reviewer, never free');
});

await test('OP-07',async(o,ok)=>{
  // a small generator with a fixed seed, so a failure can be repeated
  let seed=20261225;const rnd=n=>{seed=(seed+0x6D2B79F5)|0;let x=Math.imul(seed^seed>>>15,1|seed);x=x+Math.imul(x^x>>>7,61|x)^x;return Math.floor(((x^x>>>14)>>>0)/4294967296*n);};
  const defs={'test.limit':{l:'HIGHER',d:'1000',vals:['500','1000','2000',null]},'test.days':{l:'HIGHER',d:null,vals:['5','30',null]},'test.floor':{l:'LOWER',d:'10',vals:['5','10','20']},'test.allow_more':{l:'TRUE',d:'false',vals:['true','false']}};
  const looser=(l,a,b)=>{if(a===b)return false;if(l==='TRUE')return b==='true';if(a===null)return false;if(b===null)return true;return l==='HIGHER'?Number(b)>Number(a):Number(b)<Number(a);};
  const T0=Date.parse('2027-01-01T00:00:00Z'),day=t=>new Date(T0+t*86400_000);const biz=BA.id,src=one(await admin`SELECT command_receipt_id c, synthetic_marker_id m FROM pol.option_value LIMIT 1`);
  const at=(rows,b,t,d)=>{for(const place of b===null?[null]:[b,null]){const r=rows.filter(x=>x.b===place&&x.t<=t).at(-1);if(r&&r.mode!=='INHERIT')return r.v;}return d;};
  o.runs=0;o.loosening=0;o.wrong=[];const seenAll=new Set(),kinds={};
  for(let i=0;i<400;i++){const k=Object.keys(defs)[rnd(4)],{l,d,vals}=defs[k],rows=[],mk=first=>{const m=rnd(5)===0&&!first?'INHERIT':'VALUE',v=vals[rnd(vals.length)];return m==='INHERIT'?{mode:m,v:null}:{mode:v===null?'NONE':'VALUE',v};};
    for(let j=rnd(6);j>0;j--){const b=rnd(2)?biz:null;rows.push({b,t:rnd(10),...mk(!rows.some(x=>x.b===b))});}
    const c={b:rnd(2)?biz:null,t:rnd(10)};Object.assign(c,mk(!rows.some(x=>x.b===c.b)));
    let want=false;for(let t=c.t;t<=11;t++)want||=looser(l,at(rows,c.b,t,d),at([...rows,c],c.b,t,d));
    let got,seen;await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;const E=uuid(),n={};
      for(const r of rows){const p=String(r.b);n[p]=(n[p]??0)+1;await tx`INSERT INTO pol.option_value (id,tenant_id,version,created_at,updated_at,entity_id,business_id,option_key,mode,value,reason,revision,effective_from,predecessor_id,command_receipt_id,synthetic_marker_id)
        VALUES (${uuid()},${A.T},1,'2026-12-01','2026-12-01',${E},${r.b},${k},${r.mode},${r.v},'model',${n[p]},${day(r.t)},${n[p]>1?uuid():null},${uuid()},${src.m})`;}
      got=one(await tx`SELECT pol.option_change_loosens(${A.T}::uuid,${E}::uuid,${c.b}::uuid,${k},${c.mode},${c.v}::text,${day(c.t)}::timestamptz) v`).v;
      seen=(await tx`SELECT (SELECT value FROM pol.option_in_force(${A.T}::uuid,${E}::uuid,${c.b}::uuid,${k},${day(0)}::timestamptz+make_interval(days=>g))) v FROM generate_series(0,11) g ORDER BY g`).map(r=>r.v);throw new Error('back');}).catch(e=>{if(e.message!=='back')throw e;});
    o.runs++;o.loosening+=want;seenAll.add(JSON.stringify([k,rows,c]));const kind=(c.b?'business ':'entity ')+c.mode+(want?' loosens':' does not');kinds[kind]=(kinds[kind]??0)+1;if(got!==want||seen.some((v,t)=>v!==at(rows,c.b,t,d)))o.wrong.push({k,rows,c,want,got,seen});}
  o.different=seenAll.size;o.kinds=kinds;ok(o.different>350&&Object.keys(kinds).length>=10&&Object.values(kinds).every(n=>n>=3),'the histories differ, and every kind of change is among them: '+JSON.stringify(kinds));
  if(o.wrong.length)o.wrong=o.wrong.slice(0,2);ok(o.runs===400&&o.loosening>50&&o.loosening<350&&o.wrong.length===0,'the value in force and the rule agree with the model in 400 random histories, '+o.loosening+' of them loosening');
});

// ======================================================================== authority
const ROLL=new Error('roll');
await test('OP-08',async(o,ok)=>{
  const good=rq('test.limit','700'),bad={...good,option_key:7};
  const u=await nw(()=>w.begin(tx=>tx`SELECT * FROM api.set_business_option(${S('acct')},${A.T}::uuid,${tx.json(good)},${key('u')})`));o.unbound=u.out;ok(u.out===UNBOUND&&empty(u.changed),'an unbound subject: 42501');
  o.unbound_shape=await refusal(()=>w.begin(tx=>tx`SELECT * FROM api.set_business_option(${S('acct')},${A.T}::uuid,'[]'::jsonb,${key('u')})`));ok(o.unbound_shape===UNBOUND,'also before the shape');
  await grantAt(A,'nob',A.R);await grantAt(A,'nob',BA.scope);
  for(const [k,who,q] of [['no_grant','nob',good],['no_grant_own_business','nob',{...good,business_id:BA.id}],['no_grant_malformed','nob',bad],['unknown_entity','acct',{...good,entity_id:uuid()}],['foreign_entity','acct',{...good,entity_id:EB.E}],['foreign_malformed','acct',{...bad,entity_id:EB.E}]]){
    const x=await nw(()=>set(who,A,q));o[k]=x.out;ok(x.out===AUTH&&effect(x.changed)==='',k+': 42501');}
  const x=await nw(()=>set('other',A,good));o.other_tenant=x.out;ok(x.out.startsWith('42501:')&&effect(x.changed)==='','a member of another tenant: 42501');
  let halted;await as('acct',async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE sas.tenant SET state='SUSPENDED' WHERE id=${A.T}`;await tx`SET LOCAL session_replication_role=origin`;
    halted=await refusal(()=>tx.savepoint(z=>z`SELECT * FROM api.set_business_option(${S('acct')},${A.T}::uuid,${z.json(good)},${key('t')})`));throw ROLL;},admin).catch(e=>{if(e!==ROLL)throw e;});
  o.tenant=halted;ok(halted==='55000:HELD: tenant not ACTIVE','a tenant that is not ACTIVE: HELD');
  let gate;await as('acct',async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`DELETE FROM sas.action_work_class WHERE action_key=${ACT}`;await tx`SET LOCAL session_replication_role=origin`;
    gate=await refusal(()=>tx.savepoint(z=>z`SELECT * FROM api.set_business_option(${S('acct')},${A.T}::uuid,${z.json(good)},${key('t')})`));throw ROLL;},admin).catch(e=>{if(e!==ROLL)throw e;});
  o.gate=gate;ok(gate.startsWith('55000:HELD: resource admission'),'it asks the resource gate');
});

await test('OP-09',async(o,ok)=>{
  const F=await entity(A,['acct','acct2']),q=(v,rev=0,over={})=>rq('test.limit',v,rev,{entity_id:F.E,...over});
  for(const [kind,x] of [['free',q('600',0,{effective_from:now(60_000)})],['reviewed',await approved(rq('test.days',null,0,{entity_id:F.E,...{mode:'VALUE',value:'9'}}))]]){
    const k=key('once'),v=await set('acct',A,x,k);let r;const y=await nw(async()=>{r=await set('acct',A,x,k);});
    ok(y.out==='OK'&&r.replayed===true&&r.option_value_id===v.option_value_id&&r.revision===v.revision&&r.command_receipt_id===v.command_receipt_id&&r.audit_seq===v.audit_seq&&r.effective_from.getTime()===v.effective_from.getTime()&&effect(y.changed)==='',kind+': a retry with the same key: the stored result, nothing written');
    for(const [n1,ch] of [['value',{value:'601'}],['reason',{reason:'other'}],['option',{option_key:'test.floor',value:'50'}],['mode',{mode:'NONE',value:undefined}],['revision',{expected_revision:5}],['date',{effective_from:now(90_000)}],['review',{review_id:kind==='reviewed'?null:(await approved(q('5000'))).review_id}]]){
      const z=await nw(()=>set('acct',A,{...x,...ch},k));o[kind+'_changed_'+n1]=z.out;ok(z.out==='23505:idempotency_key_reused_with_different_payload'&&effect(z.changed)==='',kind+': the key with another '+n1+': 23505');}
    const z=await nw(()=>set('acct2',A,x,k));o[kind+'_actor']=z.out;ok(z.out==='23505:idempotency_key_reused_by_another_actor'&&effect(z.changed)==='',kind+': the key by another person: 23505');}
  const same=q('600',1,{effective_from:undefined}),ks=key('w');const s1=await set('acct',A,{...same,value:'590.00'},ks),s2=await set('acct',A,{...same,value:'590',effective_from:null,review_id:null,business_id:null},ks);ok(s2.replayed&&s2.option_value_id===s1.option_value_id,'the same amount written another way, and null for what was left out, are the same request');
  const kc=key('ctx'),ctx=()=>as('acct',async tx=>{await tx`SELECT set_config('c10.aud_tenant','sentinel',true)`;const v1=one(await tx`SELECT * FROM api.set_business_option(${S('acct')},${A.T}::uuid,${tx.json(q('580',2))},${kc})`);return [v1.replayed,one(await tx`SELECT current_setting('c10.aud_tenant',true) c`).c].join();});
  o.context=[await ctx(),await ctx()];ok(o.context.join(' ')==='false,sentinel true,sentinel','the caller\'s tenant context is given back after a change and after a replay');
  const kr=key('race'),call=(who,ik)=>set(who,A,q('570',3),ik).then(v=>v.replayed?'replay':'set',e=>fmt(e));o.race_key=(await Promise.all([call('acct',kr),call('acct',kr)])).sort();ok(o.race_key.join()==='replay,set','two calls at once with one key: one revision, one replay');
  const two=who=>set(who,A,q('560',4)).then(()=>'set',e=>fmt(e));o.race_two=(await Promise.all([two('acct'),two('acct2')])).sort();ok(o.race_two.join()==='23514:option_revision_conflict,set','two people at once: one revision, the other is told the revision moved');
});

await test('OP-10',async(o,ok)=>{
  const F=await entity(A,['acct']),q=(v,rev)=>rq('test.limit',v,rev,{entity_id:F.E}),waits=async()=>one(await admin`SELECT count(*)::int n FROM pg_locks l JOIN pg_stat_activity a ON a.pid=l.pid WHERE l.locktype='advisory' AND NOT l.granted AND a.datname=current_database()`).n;
  const s1=session(),s2=session();let done=false,p;
  try{
    await s1.begin(async tx=>{o.read=await number('test.limit',null,{E:F.E,tx});const both=session();try{o.two_readers=await both.begin(t=>on('test.allow_more',null,{E:F.E,tx:t}));}finally{await both.end();}
      p=set('acct',A,q('400',0)).then(()=>{done=true;return 'OK';},e=>{done=true;return fmt(e);});o.change_waited=await until(async()=>await waits()===1)&&!done;});
    ok(await p==='OK'&&o.read==='1000'&&o.change_waited&&o.two_readers==='false','the change waits until the command that read the option is finished; two commands do not wait for each other');
    done=false;await s1.begin(async tx=>{o.switch_read=await on('test.allow_more',null,{E:F.E,tx});p=set('acct',A,{...q('false',0),option_key:'test.allow_more'}).then(()=>{done=true;return 'OK';},e=>{done=true;return fmt(e);});o.switch_waited=await until(async()=>await waits()===1)&&!done;});
    ok(await p==='OK'&&o.switch_read==='false'&&o.switch_waited,'the same for a command that read a switch');
    let release;const gate=new Promise(r=>{release=r;});const hold=as('acct',async tx=>{await tx`SELECT * FROM api.set_business_option(${S('acct')},${A.T}::uuid,${tx.json(q('300',1))},${key('h')})`;await gate;});
    try{o.change_open=await until(async()=>one(await admin`SELECT count(*)::int n FROM pg_locks WHERE locktype='advisory' AND granted AND mode='ExclusiveLock' AND objsubid=1 AND ((classid::bigint<<32)|objid::bigint)=hashtextextended(${'pol.option:'+A.T+':'+F.E},0)`).n===1);
      p=s2.begin(tx=>number('test.limit',null,{E:F.E,tx,when:now(HOUR)}));o.command_waited=await until(async()=>await waits()===1);}finally{release();}
    await hold;ok(o.change_open&&o.command_waited&&await p==='300','the command waits for the open change and then follows it');
  }finally{await s1.end();await s2.end();}
});

await test('OP-11',async(o,ok)=>{
  const F=await entity(A,['acct']),BF=await business(A,F.E),q=(k,v,rev=0,over={})=>rq(k,v,rev,{entity_id:F.E,...over});
  await set('acct',A,q('test.limit','700'));await set('acct',A,q('test.limit','50',0,{business_id:BF.id}));await set('acct',A,q('test.limit','60.5',1,{effective_from:now(HOUR)}));await set('acct',A,q('test.limit','55.5',2,{effective_from:now(HOUR/2)}));await set('acct',A,q('test.limit','40',3,{effective_from:now(2*HOUR)}));
  const r=await ask('acct',A,q('test.limit',null,4)),v=o.read=await readUi('acct',A,F.L,F.E),row=(k,b=null)=>v.rows.find(x=>x.option_key===k&&x.business_id===b);
  ok(v.currency==='XTS'&&v.options.filter(x=>x.option_key.startsWith('test.')).length===6&&v.options.find(x=>x.option_key==='test.floor').loosens==='LOWER','every option, with its default and its direction');
  ok(row('test.limit').value==='700'&&row('test.limit').source==='ENTITY'&&row('test.limit').revision===4&&row('test.limit',BF.id).value==='50'&&row('test.limit',BF.id).source==='BUSINESS'&&row('test.days').value===null&&row('test.days').source==='DEFAULT'&&row('test.days').revision===0,'what is in force, where it comes from, and the revision to name');
  ok(row('test.limit').waiting.map(x=>x.value).join()==='55.5,40','what waits for its day, without the one that was replaced');ok(!row('test.pack')&&!!row('test.pack',BF.id)&&!!row('test.must_ask')&&!row('test.must_ask',BF.id),'an option only where it may be set');
  ok(v.requests.length===1&&v.requests[0].request_id===r.request_id&&v.requests[0].mine&&v.requests[0].review_id===null&&v.requests[0].asked.mode==='NONE','the open request with exactly what was asked');
  await vote('rev1',A,r.request_id);const d=await vote('rev2',A,r.request_id);o.after=(await readUi('acct',A,F.L,F.E)).requests[0];ok(o.after.state==='APPROVED'&&o.after.review_id===d.review_id,'approved: with the review to carry it out');
  await set('acct',A,{...q('test.limit',null,4),review_id:d.review_id});o.done=(await readUi('acct',A,F.L,F.E)).requests.length;ok(o.done===0,'carried out: no open request any more');
  // the Owner of this synthetic workspace is not a member of it, so a member without any right takes that place in a rolled back transaction
  let owns;await as('nob',async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE sas.tenant SET bootstrap_principal_id=${P.nob} WHERE id=${A.T}`;await tx`SET LOCAL session_replication_role=origin`;
    owns=one(await tx`SELECT api.ui_business_options(${S('nob')},${A.T}::uuid,${A.R}::uuid,${F.E}::uuid) r`).r;throw ROLL;},admin).catch(e=>{if(e!==ROLL)throw e;});
  o.owner=owns?.rows.length;ok(o.owner===v.rows.length,'the Owner reads without a grant');
  o.probe=await readUi('acct',A,F.L,null);ok(JSON.stringify(o.probe)==='{"options":[]}','a probe without an entity reads nothing');
  o.refused=[await refusal(()=>readUi('nob',A,F.L,F.E)),await refusal(()=>readUi('acct',A,F.L,EA.E)),await refusal(()=>readUi('acct',A,BA.scope,EA.E)),await refusal(()=>readUi('acct',A,A.R,EB.E)),await refusal(()=>readUi('other',A,F.L,F.E)),
    await refusal(()=>w.begin(tx=>tx`SELECT api.ui_business_options(${S('acct')},${A.T}::uuid,${F.L}::uuid,${F.E}::uuid)`))];ok(o.refused.every(x=>x.startsWith('42501:'))&&o.refused[5]===UNBOUND,'no right, another entity, another tenant, an unbound subject: 42501');
});

await test('OP-12',async(o,ok)=>{
  const kb=key('same');await set('acct',A,rq('test.limit','650'),kb);const sb=await set('other',B,{...rq('test.limit','999'),entity_id:EB.E},kb);ok(sb.replayed===false&&await number('test.limit',null,{X:B,E:EB.E})==='999'&&await number('test.limit')==='650','the same key and option in another tenant is another call');
  o.crossed=await admin.begin(async t=>{await t`SELECT set_config('c10.aud_tenant',${A.T},true)`;await t`SET LOCAL ROLE c10_definer`;return one(await t`SELECT api._option_number(${B.T}::uuid,${EB.E}::uuid,NULL::uuid,'test.limit',now()+interval '1 minute')::text v`).v;});ok(o.crossed==='1000','in the context of one tenant the values of another are not there');
  const foreign=await approved({...rq('test.limit','5000',1)});await B.grant('other',ACT);const x=await nw(()=>set('other',B,{...rq('test.limit','5000',1),entity_id:EB.E,review_id:foreign.review_id}));o.foreign_review=x.out;ok(x.out==='23503:option_review_unknown'&&effect(x.changed)==='','a review of another tenant is unknown');
  o.owner=await refusal(()=>admin`INSERT INTO pol.option_value SELECT ${uuid()}::uuid,tenant_id,version,created_at,updated_at,entity_id,business_id,option_key,mode,value,reason,revision+90,effective_from,id,${uuid()}::uuid,synthetic_marker_id FROM pol.option_value LIMIT 1`);ok(o.owner.startsWith('55000:HELD: OPTION_PRODUCER_ONLY'),'the table owner\'s own insert: HELD');
  o.app=[await refusal(()=>as('acct',tx=>tx`SELECT * FROM pol.option_value`)),await refusal(()=>as('acct',tx=>tx`SELECT * FROM pol.option_definition`)),await refusal(()=>as('acct',tx=>tx`SELECT api._option_on(${A.T}::uuid,${EA.E}::uuid,NULL::uuid,'test.allow_more',now())`))];ok(o.app.every(z=>z.startsWith('42501:')),'the application reads neither table and calls no reader');
  for(const [k,f] of [['update',()=>admin`UPDATE pol.option_value SET value=value`],['delete',()=>admin`DELETE FROM pol.option_value`],['truncate',()=>admin`TRUNCATE pol.option_value`]]){o[k]=await refusal(f);ok(o[k]!=='OK','history: '+k+' refused');}
});

await finish('b04_op_postgres');
