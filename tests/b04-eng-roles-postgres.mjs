// B04 engine, account roles (migrations 122 and 135 PROVISIONAL; Center K-149 (1), ruled 2026-12-24), receipt key b04_ar_postgres: which account of its
// chart a legal entity, or one business of it, uses for each role an engine command posts to. Center H-20.3, H-21.2(a), H-21.5, D-03. Real
// PostgreSQL, SYNTHETIC data only, a throwaway database migrated through the whole chain (tests/postgres.py B04 loop, key ar).
//   AR-01  structure: the command (definer-owned, pinned search_path, EXECUTE for the application writer only), the private resolver, K-1
//          SUPPORTED NONMONETARY, K-5 MANDATORY; the table: forced row security, append-only, INSERT for the definer only, both policies on the
//          live marker, every foreign key led by an index; nothing replaced.
//   AR-02  no live marker: malformed 23514; a granted, valid call is HELD; nothing written.
//   AR-03  the worked example: the entity's default for all twelve roles (135 adds the three of a sale); every business resolves it; one row, receipt and audit row per call.
//   AR-04  a business's own account goes first, only for that business and only for that role; cleared, it is the entity's default again; set
//          again it counts again.
//   AR-05  never a guess: a role without an account, before its start, for another entity or with an account that is no longer active: HELD by
//          name; a business row does not become the entity's default.
//   AR-06  effective dates: a change counts from its start and not before; the past resolves as it was; revision, order and date rules.
//   AR-07  authorization before field refusal: unbound, no grant, a grant at the root or the business only, unknown and foreign entity: 42501.
//   AR-08  each role takes only its kind of account; another entity's, an unknown, an inactive and a foreign-currency account are refused;
//          a business of another entity is refused; every malformed member is 23514; nothing written.
//   AR-09  a balance-sheet role has its accounts for itself, whatever scope, order or time; expense roles may share one.
//   AR-10  replay, changed payload, another actor; the caller's context given back; two calls at once with one key and with two keys.
//   AR-11  a change and a command that has read the role never cross: the change waits until the command is finished, and the other way round.
//   AR-12  tenant isolation; one writer: the owner's own insert, the application and a change of history are refused.
// Fixture rows that no admitted writer can produce yet (legal entity, businesses) are direct synthetic rows, disclosed here (the
// b04-eng-stock shape). The resolver is private and is called as the owner in the tenant's context.
// Usage: node tests/b04-eng-roles-postgres.mjs local <unix-socket-dir> <database>
import postgres from 'postgres';
import {harness,uuid,refusal,fmt,UNBOUND,AUTH,ROUTE_MEMBERS} from './lib-b04.mjs';
import {provisionIsolation} from './lib-synthetic-root.mjs';

const [, , , socketDir, database]=process.argv;
const H=await harness('b04ar',['acct','acct2','nob','other']);
const {admin,w,P,S,key,as,nw,test,setup,finish}=H;
const one=r=>r[0],empty=c=>Object.keys(c).length===0,sleep=ms=>new Promise(r=>setTimeout(r,ms));
const session=()=>postgres({host:socketDir,user:'postgres',database,max:1,onnotice:()=>{}});
const until=async(f,ms=8000)=>{const t=Date.now();while(Date.now()-t<ms){if(await f())return true;await sleep(50);}return false;};
const ROLES={INVENTORY:'ASSET',SUPPLIER_ADVANCE:'ASSET',GOODS_RECEIVED_NOT_INVOICED:'LIABILITY',SUPPLIER_PAYABLE:'LIABILITY',OPENING_EQUITY:'EQUITY',COST_OF_GOODS:'EXPENSE',
  STOCK_WASTE:'EXPENSE',STOCK_COUNT_DIFFERENCE:'EXPENSE',CASH_OVER_SHORT:'EXPENSE',SALES_REVENUE:'INCOME',SALES_DISCOUNT:'INCOME',CUSTOMER_RECEIVABLE:'ASSET'};
const INVALID='23514:account_role_request_invalid',unassigned=r=>'55000:HELD: ACCOUNT_ROLE_UNASSIGNED: '+r+' has no account at that date; re-entry SetAccountRole for the legal entity or the business';
const effect=c=>['fin.account_role_assignment','ops.command_receipt','ops.occurrence','aud.audit_record'].filter(t=>c[t]).map(t=>t+':'+c[t]).join();
const NONE='',ONE='fin.account_role_assignment:1,ops.command_receipt:1,ops.occurrence:1,aud.audit_record:1';

const worlds=await setup({a:[...ROUTE_MEMBERS,'acct','acct2','nob'],b:['other']},{});
const A=worlds.a,B=worlds.b;
const set=(who,X,q,ik=key('ar'),conn)=>as(who,tx=>tx`SELECT * FROM api.set_account_role(${S(who)},${X.T}::uuid,${tx.json(q)},${ik})`.then(one),conn).then(async r=>{const ms=Date.parse(q.effective_from)-Date.now();if(q.business_id&&ms>0&&ms<1000)await new Promise(z=>setTimeout(z,ms+20));return r;});   // a business's row starts at or after the clock
const grantAt=(X,who,scope,action='SetAccountRole')=>admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
  VALUES (${uuid()},${X.T},1,${X.vf},${X.vf},${X.m[who]},${action},${scope},NULL,NULL,${X.vf},NULL,NULL,'ALLOW')`;

// ======================================================================== structure
await test('AR-01',async(o,ok)=>{
  const fn=async sig=>(await admin`SELECT p.prosecdef def, pg_get_userbyid(p.proowner) owner, p.proconfig::text cfg, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app,
      has_function_privilege('c10_app_reader',p.oid,'EXECUTE') reader, EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) pub
    FROM pg_proc p WHERE p.oid=${sig}::regprocedure`)[0];
  const c=o.command=await fn('api.set_account_role(text,uuid,jsonb,text)'),r=o.resolver=await fn('api._account_role_at(uuid,uuid,uuid,text,timestamptz)');
  ok(c.def&&c.owner==='c10_definer'&&c.cfg==='{"search_path=pg_catalog, pg_temp"}'&&c.app&&!c.reader&&!c.pub,'the command: definer-owned, pinned search_path, EXECUTE for the application writer only');
  ok(!r.def&&r.owner==='c10_definer'&&r.cfg==='{"search_path=pg_catalog, pg_temp"}'&&!r.app&&!r.reader&&!r.pub,'the resolver: private, invoker, definer-owned, pinned search_path');
  [o.k1]=await admin`SELECT g.subject_kind sk, g.handler h, g.state s, g.first_owner_default f, (SELECT c.work_class||':'||c.handlers::text FROM sas.action_work_class c WHERE c.action_key=g.action_key) k5
    FROM iam.grantable_action g WHERE g.action_key='SetAccountRole'`;
  ok(o.k1?.s==='SUPPORTED'&&o.k1.sk==='NONMONETARY'&&o.k1.h==='set_account_role'&&!o.k1.f&&o.k1.k5==='MANDATORY:{set_account_role}','K-1 SUPPORTED NONMONETARY, no default grant, K-5 MANDATORY');
  const [t]=await admin`SELECT c.relrowsecurity rls, c.relforcerowsecurity force, has_table_privilege('c10_definer',c.oid,'INSERT') ins, has_table_privilege('c10_definer',c.oid,'UPDATE,DELETE') upd,
      has_table_privilege('c10_app_writer',c.oid,'SELECT,INSERT,UPDATE,DELETE') OR has_table_privilege('c10_app_reader',c.oid,'SELECT') app,
      (SELECT array_agg(t.tgname::text||':'||t.tgenabled::text ORDER BY t.tgname) FROM pg_trigger t WHERE t.tgrelid=c.oid AND NOT t.tgisinternal) trg,
      (SELECT array_agg(p.polname::text||':'||p.polcmd::text||':'||pg_get_userbyid(p.polroles[1])||':'||(coalesce(pg_get_expr(p.polqual,p.polrelid),pg_get_expr(p.polwithcheck,p.polrelid)) LIKE '%rls_tenant%live_synthetic_marker%')::text ORDER BY p.polname) FROM pg_policy p WHERE p.polrelid=c.oid) pol,
      (SELECT array_agg(k.conname::text) FROM pg_constraint k WHERE k.conrelid=c.oid AND k.contype='f' AND NOT EXISTS (SELECT FROM pg_index i WHERE i.indrelid=c.oid
        AND (i.indkey::int2[])[0:array_length(k.conkey,1)-1]=k.conkey)) unindexed, (SELECT count(*)::int FROM pg_constraint k WHERE k.conrelid=c.oid AND k.contype='f') fks
    FROM pg_class c WHERE c.oid='fin.account_role_assignment'::regclass`;o.table=t;
  ok(t.rls&&t.force&&t.ins&&!t.upd&&!t.app,'the table: forced row security, INSERT for the definer only, nothing for the application');
  ok(JSON.stringify(t.trg)==='["guard_account_role_producer:O","preserve_account_role_history:O"]'&&JSON.stringify(t.pol)==='["c10_definer_insert:a:c10_definer:true","c10_definer_select:r:c10_definer:true"]','the producer guard, the append-only guard, both policies on tenant and live marker');
  ok(t.unindexed===null&&t.fks===7,'seven foreign keys, each led by an index');
});

// ---------------------------------------------------------------- entities (with their ENTITY scope) and businesses
const entity=async X=>{const E=uuid(),L=uuid();
  await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
    VALUES (${E},${X.T},1,now(),now(),'Synthetic legal entity',NULL,'XTS','ACTIVE',${'le-'+E.slice(0,8)},'XX',now()-interval '600 days')`;
  await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${L},${X.T},'ENTITY',${E},now()-interval '600 days')`;return {E,L};};
const EA=await entity(A),EA2=await entity(A),EA3=await entity(A),EB=await entity(B);
for(const x of [EA,EA2,EA3])for(const k of ['acct','acct2'])await grantAt(A,k,x.L);await grantAt(B,'other',EB.L);
const now=(ms=0)=>new Date(Date.now()+ms).toISOString();
const rq=(role,acct,rev=0,over={})=>({entity_id:EA.E,role_key:role,account_id:acct,expected_revision:rev,effective_from:now(rev||over.business_id?400:-1000),...over});

// ======================================================================== no live marker
await test('AR-02',async(o,ok)=>{
  o.armed=Boolean((await admin`SELECT foundation.live_synthetic_marker() m`)[0].m);ok(!o.armed,'the database is not armed yet');
  const a=await nw(()=>set('acct',A,{entity_id:'x'}));o.shape=a.out;ok(a.out===INVALID&&empty(a.changed),'malformed: 23514');
  const b=await nw(()=>set('acct',A,rq('INVENTORY',uuid())));o.valid=b.out;
  ok(b.out==='55000:HELD: SYNTHETIC_MARKER_REQUIRED: account roles are synthetic-only until the marker rule changes'&&effect(b.changed)===NONE,'no live marker: HELD, nothing written');
});
await provisionIsolation(admin,database);

const PROFILE=uuid();
await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${PROFILE},1,now(),now(),${'b04ar-'+PROFILE.slice(0,8)},
  ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
    parameters:{profile_key:'b04ar-'+PROFILE.slice(0,8),required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:uuid()}})},'READY')`;
const business=async(X,E)=>{const Bz=uuid(),SC=uuid();
  await admin.begin(async tx=>{
    await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key)
      VALUES (${Bz},${X.T},1,now(),now(),'Synthetic business',${PROFILE},'ACTIVE',${'setup-b04ar-'+Bz.slice(0,8)})`;
    await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to)
      VALUES (${uuid()},${X.T},1,now(),now(),${Bz},${E},${new Date('2025-01-01T00:00:00Z')},NULL)`;
    await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from,valid_to) VALUES (${SC},${X.T},'BUSINESS',${E},${Bz},${new Date('2025-01-01T00:00:00Z')},NULL)`;});
  return {id:Bz,scope:SC};};
const BA=await business(A,EA.E),BA2=await business(A,EA.E),BX=await business(A,EA2.E),BB=await business(B,EB.E);
let n=1000;
const account=(kind,{X=A,E=EA.E,cur=null}={})=>admin`SELECT api._publish_synthetic_account(${X.T}::uuid,${E}::uuid,${String(++n)},${kind},${cur}::text) AS id`.then(r=>r[0].id);
const shut=(id,state='CLOSED')=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE fin.account SET state=${state} WHERE id=${id}`;});
// the resolver as an engine command calls it: as the definer, in the tenant's context
const at=(role,biz=null,{when=null,X=A,E=EA.E,tx=admin}={})=>{const run=async t=>{await t`SELECT set_config('c10.aud_tenant',${X.T},true)`;await t`SET LOCAL ROLE c10_definer`;
    const r=await t`SELECT api._account_role_at(${X.T}::uuid,${E}::uuid,${biz}::uuid,${role},coalesce(${when}::timestamptz,clock_timestamp())) a`;await t`RESET ROLE`;return r[0].a;};
  return tx===admin?admin.begin(run):run(tx);};
const rows=async(E=EA.E)=>(await admin`SELECT count(*)::int n FROM fin.account_role_assignment WHERE entity_id=${E}`)[0].n;

// ======================================================================== the worked example
const ACC={};
await test('AR-03',async(o,ok)=>{
  o.calls=[];
  for(const [r,k] of Object.entries(ROLES)){ACC[r]=await account(k);let v;const x=await nw(async()=>{v=await set('acct',A,rq(r,ACC[r]));});o.calls.push(x.out+' '+effect(x.changed));
    if(r==='INVENTORY')ACC.first=v;}
  ok(o.calls.length===12&&o.calls.every(x=>x==='OK '+ONE),'twelve roles: each call writes one revision, one receipt, one occurrence and one audit row');
  const got=[];for(const b of [null,BA.id,BA2.id])for(const r of Object.keys(ROLES))got.push(await at(r,b)===ACC[r]);ok(got.length===36&&got.every(Boolean),'the entity and both businesses resolve every role to the entity\'s account');
  const v=ACC.first,[row]=await admin`SELECT entity_id=${EA.E} e, business_id b, role_key r, account_id a, revision::text rev, predecessor_id p, command_receipt_id c, synthetic_marker_id=foundation.live_synthetic_marker() m FROM fin.account_role_assignment WHERE id=${v.assignment_id}`;
  ok(v.revision==='1'&&v.replayed===false&&row.e&&row.b===null&&row.r==='INVENTORY'&&row.a===ACC.INVENTORY&&row.rev==='1'&&row.p===null&&row.c===v.command_receipt_id&&row.m,'the stored revision is the one asked for');
  const [rc]=await admin`SELECT c.action_key ak, c.state, c.scope_id=${EA.L} sc, c.actor_id a, c.effect_refs e, x.origin_namespace ns, x.origin_id oi FROM ops.command_receipt c JOIN ops.occurrence x ON x.id=c.occurrence_id WHERE c.id=${v.command_receipt_id}`;
  ok(rc.ak==='SetAccountRole'&&rc.state==='RECORDED'&&rc.sc&&rc.a===P.acct&&JSON.stringify(rc.e)==='[]'&&rc.ns==='fin.account_role_assignment'&&rc.oi===v.assignment_id,'one receipt at the entity\'s scope');
  const au=await admin`SELECT actor_id a, seq::text s FROM aud.audit_record WHERE action_key='SetAccountRole' AND subject_id=${v.assignment_id}`;ok(au.length===1&&au[0].a===P.acct&&au[0].s===String(v.audit_seq),'one audit row, by the person who set it');
});

// ======================================================================== a business's own account
await test('AR-04',async(o,ok)=>{
  const own=await account('ASSET');await set('acct',A,rq('INVENTORY',own,0,{business_id:BA.id}));
  ok(await at('INVENTORY',BA.id)===own,'the business resolves its own account');
  ok(await at('INVENTORY',BA2.id)===ACC.INVENTORY&&await at('INVENTORY')===ACC.INVENTORY,'the other business and the entity keep the default');
  ok(await at('STOCK_WASTE',BA.id)===ACC.STOCK_WASTE,'its other roles too');
  const nul=await nw(()=>set('acct',A,rq('INVENTORY',null,1,{business_id:BA.id})));o.clear=nul.out;await sleep(600);
  ok(nul.out==='OK'&&await at('INVENTORY',BA.id)===ACC.INVENTORY,'cleared: the entity\'s default again');
  const twice=await nw(()=>set('acct',A,rq('INVENTORY',null,2,{business_id:BA.id})));o.clear_twice=twice.out;ok(twice.out==='23514:account_role_nothing_to_clear'&&effect(twice.changed)===NONE,'clearing what is cleared: 23514');
  const first=await nw(()=>set('acct',A,rq('INVENTORY',null,0,{business_id:BA2.id})));o.clear_first=first.out;ok(first.out==='23514:account_role_nothing_to_clear'&&effect(first.changed)===NONE,'clearing what was never set: 23514');
  const ent=await nw(()=>set('acct',A,rq('INVENTORY',null,1)));o.clear_default=ent.out;ok(ent.out==='23514:account_role_default_needs_account'&&effect(ent.changed)===NONE,'the entity\'s default cannot be cleared: 23514');
  await set('acct',A,rq('INVENTORY',own,2,{business_id:BA.id}));await sleep(600);ok(await at('INVENTORY',BA.id)===own,'set again: its own account again');
});

// ======================================================================== never a guess
await test('AR-05',async(o,ok)=>{
  o.none=await refusal(()=>at('INVENTORY',BX.id,{E:EA2.E}));ok(o.none===unassigned('INVENTORY'),'an entity without roles: HELD, by the name of the role');
  const x=await account('ASSET',{E:EA2.E});await set('acct',A,rq('INVENTORY',x,0,{entity_id:EA2.E,business_id:BX.id}));
  ok(await at('INVENTORY',BX.id,{E:EA2.E})===x,'the business of that entity set its own');
  o.not_default=await refusal(()=>at('INVENTORY',null,{E:EA2.E}));ok(o.not_default===unassigned('INVENTORY'),'that does not become the entity\'s default');
  o.other_role=await refusal(()=>at('STOCK_WASTE',BX.id,{E:EA2.E}));ok(o.other_role===unassigned('STOCK_WASTE'),'nor an account for another role');
  o.before=await refusal(()=>at('STOCK_WASTE',BA.id,{when:now(-3600_000)}));ok(o.before===unassigned('STOCK_WASTE'),'a date before the first revision: HELD, today\'s account is not used for the past');
  await set('acct',A,rq('INVENTORY',null,1,{entity_id:EA2.E,business_id:BX.id}));await sleep(600);
  o.cleared=await refusal(()=>at('INVENTORY',BX.id,{E:EA2.E}));ok(o.cleared===unassigned('INVENTORY'),'cleared without a default: HELD');
  const g=await account('EXPENSE',{E:EA2.E});await set('acct',A,rq('COST_OF_GOODS',g,0,{entity_id:EA2.E}));await shut(g);
  o.closed=await refusal(()=>at('COST_OF_GOODS',null,{E:EA2.E}));ok(o.closed.startsWith('55000:HELD: ACCOUNT_ROLE_ACCOUNT_NOT_ACTIVE: the account of COST_OF_GOODS is not active'),'an account that is no longer active: HELD');
  await shut(g,'ACTIVE');
  for(const [k,f] of [['no_role',()=>at(null)],['no_entity',()=>at('INVENTORY',null,{E:null})],['endless',()=>at('INVENTORY',null,{when:'infinity'})]]){o[k]=await refusal(f);ok(o[k]===INVALID,k+': 23514');}
});

// ======================================================================== dates and revisions
await test('AR-06',async(o,ok)=>{
  const E=EA3.E,a1=await account('EXPENSE',{E}),a2=await account('EXPENSE',{E}),q=(a,rev,from)=>({entity_id:E,role_key:'STOCK_WASTE',account_id:a,expected_revision:rev,effective_from:from});
  for(const [k,from] of [['old',now(-9000)],['far',now(367*86400000)]]){const x=await nw(()=>set('acct',A,q(a1,0,from)));o[k]=x.out;ok(x.out==='23514:effective_time_not_live'&&effect(x.changed)===NONE,k+': 23514');}
  const T0=now(-1000);await set('acct',A,q(a1,0,T0));
  const late=now(86400000),v=await set('acct',A,q(a2,1,late));ok(v.revision==='2','a change scheduled for tomorrow');
  ok(await at('STOCK_WASTE',null,{E})===a1,'today still the first account');ok(await at('STOCK_WASTE',null,{E,when:late})===a2,'from its start on the second');
  ok(await at('STOCK_WASTE',null,{E,when:new Date(Date.parse(late)-1).toISOString()})===a1,'one millisecond before its start the first');
  ok(await at('STOCK_WASTE',null,{E,when:T0})===a1,'at the first start the first');
  const [r]=await admin`SELECT p.revision::int r FROM fin.account_role_assignment x JOIN fin.account_role_assignment p ON p.id=x.predecessor_id WHERE x.id=${v.assignment_id}`;ok(r?.r===1,'the revision names its predecessor');
  for(const [k,rev,from,want] of [['stale',1,now(2*86400000),'account_role_revision_conflict'],['ahead',3,now(2*86400000),'account_role_revision_conflict'],['before_previous',2,now(3600_000),'effective_time_not_after_previous_revision'],
    ['same_start',2,late,'effective_time_not_after_previous_revision'],['past',2,now(-1000),'effective_time_not_live']]){
    const x=await nw(()=>set('acct',A,q(a1,rev,from)));o[k]=x.out;ok(x.out==='23514:'+want&&effect(x.changed)===NONE,k+': 23514 '+want);}
  ok(await rows(E)===2,'two revisions, nothing else');
  {const x=await nw(()=>set('acct',A,rq('COST_OF_GOODS',ACC.COST_OF_GOODS,0,{business_id:BA2.id,effective_from:now(-300)})));o.business_back=x.out;ok(x.out==='23514:effective_time_not_live'&&effect(x.changed)===NONE,'a business\'s first row never starts in the past: the entity\'s account may have been posted to already');}
  // a business's own account has its date too: scheduled for tomorrow, today it is still the entity's default
  const BD=await business(A,EA.E),a1w=await account('EXPENSE'),own=await account('ASSET');await set('acct',A,rq('SUPPLIER_ADVANCE',own,0,{business_id:BD.id,effective_from:late}));
  o.business_scheduled=[await at('SUPPLIER_ADVANCE',BD.id)===ACC.SUPPLIER_ADVANCE,await at('SUPPLIER_ADVANCE',BD.id,{when:late})===own];ok(o.business_scheduled.every(Boolean),'a business\'s own account starts at its date, the default stands until then');
  // the business leaves the entity in 36 hours: the entity can still name an account for it before that, not after
  await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE org.business_entity SET valid_to=${now(36*3600_000)}::timestamptz WHERE business_id=${BD.id}`;});
  const gone=await nw(()=>set('acct',A,rq('STOCK_WASTE',a1w,0,{business_id:BD.id,effective_from:now(48*3600_000)}))),still=await nw(()=>set('acct',A,rq('STOCK_WASTE',a1w,0,{business_id:BD.id,effective_from:now(24*3600_000)})));o.link=[gone.out,still.out];
  ok(gone.out==='23514:account_role_business_not_of_entity'&&effect(gone.changed)===NONE&&still.out==='OK','the business must belong to the entity at the start of the revision');
});

const ROLL=new Error('rollback');
// ======================================================================== authorization before field refusal
await test('AR-07',async(o,ok)=>{
  const good=rq('INVENTORY',await account('ASSET'),1),bad={...good,role_key:7};
  const u=await nw(()=>w.begin(tx=>tx`SELECT * FROM api.set_account_role(${S('acct')},${A.T}::uuid,${tx.json(good)},${key('u')})`));o.unbound=u.out;ok(u.out===UNBOUND&&empty(u.changed),'an unbound subject: 42501');
  await grantAt(A,'nob',A.R);await grantAt(A,'nob',BA.scope);
  for(const [k,who,q] of [['no_grant','nob',good],['no_grant_malformed','nob',bad],['unknown_entity','acct',{...good,entity_id:uuid()}],['foreign_entity','acct',{...good,entity_id:EB.E}],['foreign_malformed','acct',{...bad,entity_id:EB.E}]]){
    const x=await nw(()=>set(who,A,q));o[k]=x.out;ok(x.out===AUTH&&effect(x.changed)===NONE,k+': 42501');}
  const x=await nw(()=>set('other',A,good));o.other_tenant=x.out;ok(x.out.startsWith('42501:')&&effect(x.changed)===NONE,'a member of another tenant: 42501');
  // the tenant stops while the call is on its way (rolled back)
  let halted;await as('acct',async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE sas.tenant SET state='SUSPENDED' WHERE id=${A.T}`;await tx`SET LOCAL session_replication_role=origin`;
    halted=await refusal(()=>tx.savepoint(z=>z`SELECT * FROM api.set_account_role(${S('acct')},${A.T}::uuid,${z.json(good)},${key('t')})`));throw ROLL;},admin).catch(e=>{if(e!==ROLL)throw e;});
  o.tenant=halted;ok(halted==='55000:HELD: tenant not ACTIVE','a tenant that is not ACTIVE: HELD');
  const f=await nw(()=>set('acct',A,bad));o.with_authority=f.out;ok(f.out===INVALID&&effect(f.changed)===NONE,'with authority the malformed field is named: 23514');
});

// ======================================================================== the account and the members
await test('AR-08',async(o,ok)=>{
  const kinds={};for(const k of ['ASSET','LIABILITY','EQUITY','INCOME','EXPENSE'])kinds[k]=await account(k);
  const E3={};for(const k of Object.keys(kinds))E3[k]=await account(k,{E:EA2.E});
  o.kinds={};for(const [r,k] of Object.entries(ROLES))for(const t of Object.keys(kinds)){if(t===k||(r==='CASH_OVER_SHORT'&&t==='INCOME')||(r==='SALES_DISCOUNT'&&t==='EXPENSE'))continue;const x=await nw(()=>set('acct',A,rq(r,kinds[t],1)));o.kinds[r+'/'+t]=x.out+effect(x.changed);}
  ok(Object.keys(o.kinds).length===46&&Object.values(o.kinds).every(x=>x==='23514:account_role_account_kind'),'every role with every wrong kind of account: 46 refusals, nothing written');
  const inc=await set('acct',A,rq('CASH_OVER_SHORT',kinds.INCOME,1));ok(inc.revision==='2','cash over and short also takes an income account');
  const dsc=await set('acct',A,rq('SALES_DISCOUNT',kinds.EXPENSE,1));ok(dsc.revision==='2','the sales discount also takes an expense account');
  const dead=await account('ASSET');await shut(dead);const cur=await account('ASSET',{cur:'USD'}),base=await account('ASSET',{cur:'XTS'});
  for(const [k,q,want] of [['unknown',rq('INVENTORY',uuid(),1),'23503:account_unknown'],['other_entity',rq('INVENTORY',E3.ASSET,1),'23503:account_unknown'],['inactive',rq('INVENTORY',dead,1),'23514:account_role_account_not_active'],
    ['foreign_currency',rq('INVENTORY',cur,1),'23514:account_role_account_currency'],['business_of_other_entity',rq('INVENTORY',kinds.ASSET,0,{business_id:BX.id}),'23514:account_role_business_not_of_entity'],
    ['business_unknown',rq('INVENTORY',kinds.ASSET,0,{business_id:uuid()}),'23514:account_role_business_not_of_entity'],['role_unknown',rq('PETTY_CASH',kinds.ASSET),'23514:account_role_unknown'],['role_case',rq('inventory',kinds.ASSET),'23514:account_role_unknown']]){
    const x=await nw(()=>set('acct',A,{...q,effective_from:now(400)}));o[k]=x.out;ok(x.out===want&&effect(x.changed)===NONE,k+': '+want);}
  const good=rq('INVENTORY',base,1);const {account_id:_,...noacct}=good;o.shape={};
  for(const [k,q] of [['extra',{...good,note:'x'}],['no_account_member',noacct],['account_number',{...good,account_id:5}],['account_text',{...good,account_id:'cash'}],['business_text',{...good,business_id:'x'}],['revision_text',{...good,expected_revision:'1'}],
    ['revision_negative',{...good,expected_revision:-1}],['revision_fraction',{...good,expected_revision:1.5}],['date_only',{...good,effective_from:'2026-12-24'}],['date_no_offset',{...good,effective_from:'2026-12-24T10:00:00'}],
    ['date_impossible',{...good,effective_from:'2026-02-30T10:00:00Z'}],['role_null',{...good,role_key:null}],['list',[good]]]){const x=await nw(()=>set('acct',A,q));o.shape[k]=x.out+effect(x.changed);}
  ok(Object.keys(o.shape).length===13&&Object.values(o.shape).every(x=>x===INVALID),'13 malformed requests: 23514, nothing written');
  const b=await set('acct',A,{...good,business_id:null,effective_from:now(400)});await sleep(600);ok(b.revision==='2'&&await at('INVENTORY')===base,'an account in the entity\'s base currency is taken; a null business is the entity\'s default');
});

// ======================================================================== a balance-sheet role has its accounts for itself
await test('AR-09',async(o,ok)=>{
  const ANOTHER='23514:account_role_account_has_another_role',refuse=async(k,q)=>{const x=await nw(()=>set('acct',A,q));o[k]=x.out;ok(x.out===ANOTHER&&effect(x.changed)===NONE,k+': 23514');};
  await refuse('inventory_as_advance',rq('SUPPLIER_ADVANCE',ACC.INVENTORY,1));
  await refuse('advance_as_inventory_of_a_business',rq('INVENTORY',ACC.SUPPLIER_ADVANCE,0,{business_id:BA2.id}));
  await refuse('received_as_payable',rq('SUPPLIER_PAYABLE',ACC.GOODS_RECEIVED_NOT_INVOICED,1));
  const x=await account('LIABILITY');await set('acct',A,rq('SUPPLIER_PAYABLE',x,0,{business_id:BA.id,effective_from:now(30*86400000)}));
  await refuse('scheduled_payable_as_received',rq('GOODS_RECEIVED_NOT_INVOICED',x,1));
  const y=await account('LIABILITY');await set('acct',A,rq('SUPPLIER_PAYABLE',y,1));
  await refuse('former_payable_as_received',rq('GOODS_RECEIVED_NOT_INVOICED',ACC.SUPPLIER_PAYABLE,1));
  const same=await nw(()=>set('acct',A,rq('GOODS_RECEIVED_NOT_INVOICED',ACC.GOODS_RECEIVED_NOT_INVOICED,0,{business_id:BA.id})));o.same_role=same.out;ok(same.out==='OK','the same role of a business may name the entity\'s account');
  const w1=await nw(()=>set('acct',A,rq('STOCK_WASTE',ACC.COST_OF_GOODS,1)));o.expense_shared=w1.out;ok(w1.out==='OK','two expense roles may share an account');
  await refuse('receivable_as_inventory',rq('INVENTORY',ACC.CUSTOMER_RECEIVABLE,2));
  await refuse('advance_as_receivable',rq('CUSTOMER_RECEIVABLE',ACC.SUPPLIER_ADVANCE,1));
  const w2=await nw(()=>set('acct',A,rq('SALES_DISCOUNT',ACC.SALES_REVENUE,0,{business_id:BA.id})));o.discount_in_revenue=w2.out;ok(w2.out==='OK','the discount may go to the revenue account itself');
  // two changes at once that would give one account two roles: one of them is refused
  const z=await account('ASSET');const r=await Promise.all([refusal(()=>set('acct',A,rq('INVENTORY',z,0,{business_id:BA2.id}))),refusal(()=>set('acct2',A,rq('SUPPLIER_ADVANCE',z,0,{business_id:BA2.id})))]);
  o.race=r.sort();ok(o.race.join()==='23514:account_role_account_has_another_role,OK','two people at once: one account never gets two of these roles');
});

// ======================================================================== single effect
await test('AR-10',async(o,ok)=>{
  const q=rq('STOCK_COUNT_DIFFERENCE',await account('EXPENSE'),0,{business_id:BA.id}),k=key('once'),v=await set('acct',A,q,k);let r;
  const x=await nw(async()=>{r=await set('acct',A,q,k);});ok(x.out==='OK'&&r.replayed===true&&r.assignment_id===v.assignment_id&&r.revision==='1'&&r.command_receipt_id===v.command_receipt_id&&r.audit_seq===v.audit_seq&&effect(x.changed)===NONE,'a retry with the same key: the stored result, nothing written');
  const sameInstant=await set('acct',A,{...q,effective_from:q.effective_from.replace('Z','+00:00')},k);ok(sameInstant.replayed===true,'the same instant written with another offset is the same request');
  for(const [n1,ch] of [['account',{account_id:ACC.COST_OF_GOODS}],['business',{business_id:BA2.id}],['no_business',{business_id:null}],['role',{role_key:'STOCK_WASTE'}],['revision',{expected_revision:1}],['date',{effective_from:now(5000)}]]){
    const y=await nw(()=>set('acct',A,{...q,...ch},k));o['changed_'+n1]=y.out;ok(y.out==='23505:idempotency_key_reused_with_different_payload'&&effect(y.changed)===NONE,'the key with another '+n1+': 23505');}
  const z=await nw(()=>set('acct2',A,q,k));o.actor=z.out;ok(z.out==='23505:idempotency_key_reused_by_another_actor'&&effect(z.changed)===NONE,'the key by another person: 23505');
  const kc=key('ctx'),qc=rq('STOCK_COUNT_DIFFERENCE',ACC.STOCK_COUNT_DIFFERENCE,0,{business_id:BA2.id});
  const ctx=()=>as('acct',async tx=>{await tx`SELECT set_config('c10.aud_tenant','sentinel',true)`;const v1=one(await tx`SELECT * FROM api.set_account_role(${S('acct')},${A.T}::uuid,${tx.json(qc)},${kc})`);return [v1.replayed,(await tx`SELECT current_setting('c10.aud_tenant',true) c`)[0].c].join();});
  o.context=[await ctx(),await ctx()];ok(o.context.join(' ')==='false,sentinel true,sentinel','the caller\'s tenant context is given back after a change and after a replay');
  const qr=rq('COST_OF_GOODS',await account('EXPENSE'),0,{business_id:BA.id}),kr=key('race'),call=(who,ik)=>set(who,A,qr,ik).then(v1=>v1.replayed?'replay':'set',e=>fmt(e));
  o.race_key=(await Promise.all([call('acct',kr),call('acct',kr)])).sort();ok(o.race_key.join()==='replay,set','two calls at once with one key: one revision, one replay');
  const qs={...qr,business_id:BA2.id,effective_from:now(600)},call2=(who,ik)=>set(who,A,qs,ik).then(v1=>v1.replayed?'replay':'set',e=>fmt(e));
  o.race_two=(await Promise.all([call2('acct',key('r')),call2('acct2',key('r'))])).sort();ok(o.race_two.join()==='23514:account_role_revision_conflict,set','two people at once: one revision, the other is told the revision moved');
});

// ======================================================================== a change and a command never cross
await test('AR-11',async(o,ok)=>{
  const waits=async()=>(await admin`SELECT count(*)::int n FROM pg_locks l JOIN pg_stat_activity a ON a.pid=l.pid WHERE l.locktype='advisory' AND NOT l.granted AND a.datname=current_database()`)[0].n;
  const a1=await account('EXPENSE'),cur=await at('COST_OF_GOODS',BA.id),s1=session(),s2=session();let done=false,p;
  try{
    // (a) a command has read the role and is not finished: the change waits
    await s1.begin(async tx=>{o.read=await at('COST_OF_GOODS',BA.id,{tx});const both=session();try{o.two_readers=await both.begin(t=>at('COST_OF_GOODS',BA2.id,{tx:t}).then(()=>'OK'));}finally{await both.end();}
      p=set('acct',A,rq('COST_OF_GOODS',a1,1,{business_id:BA.id,effective_from:now(5000)})).then(()=>{done=true;return 'OK';},e=>{done=true;return fmt(e);});
      o.change_waited=await until(async()=>await waits()===1)&&!done;});
    o.change=await p;ok(o.read===cur&&o.change_waited&&o.change==='OK','the change waits until the command that read the role is finished');ok(o.two_readers==='OK','two commands do not wait for each other');
    // (b) a change is not finished: the command waits, then sees it
    const a2=await account('EXPENSE');let release;const gate=new Promise(r=>{release=r;});
    const hold=H.as('acct',async tx=>{await tx`SELECT * FROM api.set_account_role(${S('acct')},${A.T}::uuid,${tx.json(rq('STOCK_WASTE',a2,0,{business_id:BA2.id}))},${key('h')})`;await gate;});
    try{o.change_open=await until(async()=>(await admin`SELECT count(*)::int n FROM pg_locks WHERE locktype='advisory' AND granted AND mode='ExclusiveLock' AND objsubid=1 AND ((classid::bigint<<32)|objid::bigint)=hashtextextended(${'fin.account_role:'+A.T+':'+EA.E},0)`)[0].n===1);
      p=s2.begin(tx=>at('STOCK_WASTE',BA2.id,{tx,when:now(600)}));o.command_waited=await until(async()=>await waits()===1);}finally{release();}
    await hold;ok(o.change_open&&o.command_waited&&await p===a2,'the command waits for the open change and then posts to the new account');
  }finally{await s1.end();await s2.end();}
});

// ======================================================================== tenants, one writer
await test('AR-12',async(o,ok)=>{
  const inv=await account('ASSET',{X:B,E:EB.E});await set('other',B,{entity_id:EB.E,role_key:'INVENTORY',account_id:inv,expected_revision:0,effective_from:now(-1000)});
  ok(await at('INVENTORY',BB.id,{X:B,E:EB.E})===inv,'the other tenant resolves its own');
  const x=await nw(()=>set('other',B,{entity_id:EB.E,role_key:'SUPPLIER_ADVANCE',account_id:ACC.SUPPLIER_ADVANCE,expected_revision:0,effective_from:now(-1000)}));o.foreign_account=x.out;ok(x.out==='23503:account_unknown'&&effect(x.changed)===NONE,'an account of another tenant is unknown');
  o.crossed=await refusal(()=>admin.begin(async t=>{await t`SELECT set_config('c10.aud_tenant',${A.T},true)`;await t`SET LOCAL ROLE c10_definer`;return t`SELECT api._account_role_at(${B.T}::uuid,${EB.E}::uuid,NULL::uuid,'INVENTORY',now())`;}));
  ok(o.crossed===unassigned('INVENTORY'),'in the context of one tenant the roles of another are not there');
  const kb=key('same');const qa=rq('STOCK_COUNT_DIFFERENCE',await account('EXPENSE'),1);await set('acct',A,qa,kb);
  const sb=await set('other',B,{entity_id:EB.E,role_key:'STOCK_WASTE',account_id:await account('EXPENSE',{X:B,E:EB.E}),expected_revision:0,effective_from:now(-1000)},kb);ok(sb.replayed===false,'the same key in another tenant is another call');
  const [src]=await admin`SELECT * FROM fin.account_role_assignment WHERE entity_id=${EA.E} LIMIT 1`;
  const ins=t=>t`INSERT INTO fin.account_role_assignment SELECT ${uuid()}::uuid,tenant_id,version,created_at,updated_at,entity_id,business_id,role_key,account_id,revision+90,effective_from+interval '900 days',id,command_receipt_id,synthetic_marker_id FROM fin.account_role_assignment WHERE id=${src.id}`;
  o.owner=await refusal(()=>ins(admin));ok(o.owner.startsWith('55000:HELD: ACCOUNT_ROLE_PRODUCER_ONLY'),'the table owner\'s own insert: HELD');
  o.app=await refusal(()=>as('acct',tx=>tx`SELECT * FROM fin.account_role_assignment`));ok(o.app.startsWith('42501:'),'the application cannot read the table');
  o.app_resolver=await refusal(()=>as('acct',tx=>tx`SELECT api._account_role_at(${A.T}::uuid,${EA.E}::uuid,NULL::uuid,'INVENTORY',now())`));ok(o.app_resolver.startsWith('42501:'),'nor call the resolver');
  for(const [k,f] of [['update',()=>admin`UPDATE fin.account_role_assignment SET account_id=account_id`],['delete',()=>admin`DELETE FROM fin.account_role_assignment`],['truncate',()=>admin`TRUNCATE fin.account_role_assignment`]]){o[k]=await refusal(f);ok(o[k]!=='OK','history: '+k+' refused ('+o[k]+')');}
});

await finish('b04_ar_postgres');
