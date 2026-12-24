// B04 engine E1 follow-up (card #344 EJ-13, migration 117 PROVISIONAL; successor of PR #379): the journal balance check at COMMIT runs as the
// definer, receipt key b04_ec_postgres. Center H-20.3 (a balanced journal at commit with two lines or more), H-21.5. Real PostgreSQL,
// SYNTHETIC data only, a throwaway database migrated through the whole chain (tests/postgres.py B04 loop, slice key ec).
//   EC-01  structure: api._check_native_journal_balance is a SECURITY DEFINER trigger function owned by c10_definer with a pinned
//          search_path and no PUBLIC, application or reader EXECUTE; the two 084 constraint triggers keep their names and are AFTER INSERT,
//          FOR EACH ROW, DEFERRABLE INITIALLY DEFERRED, enabled, bound to it; 084's fin.check_b04_journal_balanced still exists and is bound
//          to nothing; the application role holds no privilege on the journal tables and none on either engine; 117 adds no K-1 / K-5 row.
//   EC-02  a restricted application role (not superuser, no BYPASSRLS, not a member of c10_definer) commits a balanced journal: the journal,
//          its two lines and the occurrence written in the same transaction persist; base totals equal.
//   EC-03  an unbalanced journal at the application role's COMMIT, debit-heavy and credit-heavy: 23514 journal_unbalanced; the journal,
//          its lines and the occurrence written in the same transaction do not survive (independent read afterwards, census unchanged).
//   EC-04  a one-line journal never reaches COMMIT: the engine refuses it 23514 journal_needs_two_lines for the application role too (113);
//          the occurrence written before it in the same transaction does not survive.
//   EC-05  the check reads the INSERTED row's tenant, never the session's: with the session context naming another tenant a balanced journal
//          passes and an unbalanced one is refused (SET CONSTRAINTS ALL IMMEDIATE), and the caller's context is the same after the check,
//          also after a refused check inside a savepoint, whose transaction still cannot commit; with the checks made IMMEDIATE before
//          the posting, the journal row is checked while it has no line: 23514 journal_needs_two_lines.
//          Each trigger decides alone: a line added after the journal was checked, and a journal without lines, are refused at COMMIT.
//   EC-06  two tenants in one application-role transaction: both balanced, both persist; one unbalanced, neither persists.
//   EC-07  the cluster owner under a live marker: balanced commits, unbalanced is 23514 (as before 117).
//   EC-08  the application role cannot execute the checker (42501).
//   EC-09  fail closed: a journal the definer can no longer see when it is checked (the synthetic marker no longer live in this database)
//          is refused 55000 JOURNAL_NOT_ADMITTED, for the owner too.
// The application role reaches the private engine only through a fixture: a SECURITY DEFINER wrapper created by this suite in its throwaway
// database, owned by c10_definer, EXECUTE to c10_app_writer. It writes one occurrence and calls api._post_native_journal. No migration grants
// that; the first public writer carries its own authorization, receipt and audit row (EJ-13 re-entry). Legal entities, businesses and sites
// are direct synthetic rows (the b04-eng-journal shape).
// Usage: node tests/b04-eng-commit-postgres.mjs local <unix-socket-dir> <database>
import {harness,uuid,refusal,fmt,ROUTE_MEMBERS} from './lib-b04.mjs';
import {provisionIsolation} from './lib-synthetic-root.mjs';
import {decideFor} from './lib-settings-flow.mjs';

const H=await harness('b04ec',['poster','other']);
const {admin,w,P,census,delta,nw,test,setup,finish}=H;
const empty=c=>Object.keys(c).length===0;
const same=(c,want)=>JSON.stringify(Object.entries(c).sort())===JSON.stringify(Object.entries(want).sort());
const ROLL=new Error('rollback');
const rolledBack=async f=>{try{await admin.begin(async tx=>{await f(tx);throw ROLL;});}catch(e){if(e!==ROLL)throw e;}};
const CHECKER='api._check_native_journal_balance()';

const worlds=await setup({a:[...ROUTE_MEMBERS,'poster'],b:[...ROUTE_MEMBERS,'other']},{beforePin:async o=>({pa:await H.routePolicy(o.a,'PostJournal'),pb:await H.routePolicy(o.b,'PostJournal')})});
const A=worlds.a,B=worlds.b,POLICY=worlds.extra.pa.policyVersionId,POLICY_B=worlds.extra.pb.policyVersionId;

// fixtures: legal entity, business linked to it, one site (direct synthetic rows)
const entity=async T=>{const E=uuid();
  await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
    VALUES (${E},${T},1,now(),now(),'Synthetic legal entity',NULL,'XTS','ACTIVE',${'le-'+E.slice(0,8)},'XX',now()-interval '30 days')`;return E;};
const PROFILE=uuid();
await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${PROFILE},1,now(),now(),${'b04ec-'+PROFILE.slice(0,8)},
  ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
    parameters:{profile_key:'b04ec-'+PROFILE.slice(0,8),required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:uuid()}})},'READY')`;
await A.grant('owner','CreateSite');await B.grant('other','CreateSite');
const business=async(X,E)=>{const Bz=uuid();
  await admin`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key)
    VALUES (${Bz},${X.T},1,now(),now(),'Synthetic business',${PROFILE},'ACTIVE',${'setup-b04ec-'+Bz.slice(0,8)})`;
  await admin`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to)
    VALUES (${uuid()},${X.T},1,now(),now(),${Bz},${E},${new Date('2025-01-01T00:00:00Z')},NULL)`;return Bz;};
const site=async(X,who,Bz)=>{const SI=uuid(),d=await decideFor(admin,X,P)(who,'CreateSite');
  await admin`INSERT INTO org.site (id,tenant_id,version,created_at,updated_at,business_id,site_code,name,site_kind,state,effective_from,actor_id,authority_decision_id,idempotency_key,payload_hash)
    VALUES (${SI},${X.T},1,now(),now(),${Bz},${'ec-'+SI.slice(0,8)},'Synthetic shop','SHOP','ACTIVE',now(),${P[who]},${d},${'k-ec-'+SI.slice(0,8)},${'0'.repeat(64)})`;return SI;};
const EA=await entity(A.T),EB=await entity(B.T);
const BA=await business(A,EA),SA=await site(A,'owner',BA),BB=await business(B,EB),SB=await site(B,'other',BB);
const period=(T,E,s,e)=>admin`SELECT api._publish_synthetic_fiscal_period(${T}::uuid,${E}::uuid,${s}::date,${e}::date) AS id`.then(r=>r[0].id);
const account=(T,E,code,kind='ASSET')=>admin`SELECT api._publish_synthetic_account(${T}::uuid,${E}::uuid,${code},${kind},NULL::text) AS id`.then(r=>r[0].id);
const L=(account,side,amt,b=BA,s=SA)=>({account_id:account,business_id:b,site_id:s,side,transaction_amount:String(amt),currency:'XTS',fx_rate:'1'});
const AT='2026-01-10T10:00:00Z';

// ======================================================================== structure (no marker needed)
await test('EC-01',async(o,ok)=>{
  const [f]=await admin`SELECT p.prosecdef def, pg_get_userbyid(p.proowner) owner, p.proconfig::text cfg, p.prorettype::regtype::text ret,
      has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app, has_function_privilege('c10_app_reader',p.oid,'EXECUTE') reader,
      EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) pub
    FROM pg_proc p WHERE p.oid=${CHECKER}::regprocedure`;
  o.checker=f;ok(f?.def&&f.owner==='c10_definer'&&f.cfg==='{"search_path=pg_catalog, pg_temp"}'&&f.ret==='trigger','checker: definer-owned SECURITY DEFINER trigger function, pinned search_path');
  ok(f&&!f.app&&!f.reader&&!f.pub,'checker: no application, reader or PUBLIC EXECUTE');
  o.triggers=(await admin`SELECT t.tgrelid::regclass::text tbl, t.tgname, t.tgfoid::regprocedure::text fn, t.tgdeferrable d, t.tginitdeferred i, t.tgenabled::text en,
      t.tgtype::int ty, t.tgconstraint<>0 AS con, t.tgqual IS NULL AS unconditional FROM pg_trigger t WHERE t.tgname IN ('check_b04_journal_balanced','check_b04_journal_line_balanced') ORDER BY 1`);
  // tgtype 5 = ROW (1) + INSERT (4), AFTER (no BEFORE bit 2, no INSTEAD bit 64)
  ok(o.triggers.length===2&&o.triggers[0].tbl==='fin.journal'&&o.triggers[0].tgname==='check_b04_journal_balanced'
    &&o.triggers[1].tbl==='fin.journal_line'&&o.triggers[1].tgname==='check_b04_journal_line_balanced'
    &&o.triggers.every(t=>t.fn===CHECKER&&t.d&&t.i&&t.en==='O'&&t.ty===5&&t.con&&t.unconditional),'both constraint triggers: same names, AFTER INSERT FOR EACH ROW, no WHEN condition, deferred, enabled, bound to the checker');
  o.old=(await admin`SELECT (SELECT count(*)::int FROM pg_proc WHERE oid='fin.check_b04_journal_balanced()'::regprocedure) fn,
      (SELECT count(*)::int FROM pg_trigger WHERE tgfoid='fin.check_b04_journal_balanced()'::regprocedure) bound`)[0];
  ok(o.old.fn===1&&o.old.bound===0,'084 fin.check_b04_journal_balanced is kept and bound to nothing');
  o.app=(await admin`SELECT has_table_privilege('c10_app_writer','fin.journal','SELECT,INSERT,UPDATE,DELETE') j, has_table_privilege('c10_app_writer','fin.journal_line','SELECT,INSERT,UPDATE,DELETE') l,
      has_function_privilege('c10_app_writer','api._post_native_journal(uuid,uuid,uuid,text,text,uuid,timestamptz,jsonb,uuid)','EXECUTE') e1,
      has_function_privilege('c10_app_writer','api._post_stock_movement(uuid,uuid,text,uuid,timestamptz,jsonb,uuid)','EXECUTE') e2`)[0];
  ok(!o.app.j&&!o.app.l&&!o.app.e1&&!o.app.e2,'the application role: no privilege on fin.journal or fin.journal_line, no EXECUTE on either engine');
  o.registry=(await admin`SELECT (SELECT count(*)::int FROM iam.grantable_action WHERE handler LIKE '%check_native_journal%') k1,
      (SELECT count(*)::int FROM sas.action_work_class WHERE '_check_native_journal_balance'=ANY(handlers)) k5`)[0];
  ok(o.registry.k1===0&&o.registry.k5===0,'no K-1 or K-5 row: the checker is not a command');
});

const [{m:pre}]=await admin`SELECT foundation.live_synthetic_marker() AS m`;
if(!pre)await provisionIsolation(admin,process.argv[4]);
await period(A.T,EA,'2026-01-01','2026-01-31');await period(B.T,EB,'2026-01-01','2026-01-31');
const ACASH=await account(A.T,EA,'1000'),AREV=await account(A.T,EA,'4000','INCOME'),BCASH=await account(B.T,EB,'1000'),BREV=await account(B.T,EB,'4000','INCOME');
// the fixture wrapper (this throwaway database only): one occurrence and one engine call, callable by the application role
await admin.unsafe(`BEGIN;
  CREATE FUNCTION api.ec_fixture_post(p_tenant uuid, p_entity uuid, p_actor uuid, p_slot text, p_policy uuid, p_at timestamptz, p_lines jsonb,
                                      OUT occurrence_id uuid, OUT journal_id uuid)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
  DECLARE ctx0 text := current_setting('c10.aud_tenant', true);
  BEGIN
      occurrence_id := gen_random_uuid();
      PERFORM api._aud_context(p_tenant);
      INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
        VALUES (occurrence_id,p_tenant,1,now(),now(),'fin.journal',occurrence_id::text,repeat('0',64),p_actor,now(),now(),'RECORDED');
      PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
      journal_id := api._post_native_journal(p_tenant, p_entity, occurrence_id, 'FIN_JOURNAL', p_slot, p_policy, p_at, p_lines, NULL);
  END $$;
  ALTER FUNCTION api.ec_fixture_post(uuid,uuid,uuid,text,uuid,timestamptz,jsonb) OWNER TO c10_definer;
  REVOKE ALL ON FUNCTION api.ec_fixture_post(uuid,uuid,uuid,text,uuid,timestamptz,jsonb) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION api.ec_fixture_post(uuid,uuid,uuid,text,uuid,timestamptz,jsonb) TO c10_app_writer;
  COMMIT;`);
const WA={T:A.T,E:EA,actor:P.poster,policy:POLICY},WB={T:B.T,E:EB,actor:P.other,policy:POLICY_B};
const post=(tx,W,slot,lines)=>tx`SELECT * FROM api.ec_fixture_post(${W.T}::uuid,${W.E}::uuid,${W.actor}::uuid,${slot}::text,${W.policy}::uuid,${AT}::timestamptz,${tx.json(lines)}::jsonb)`.then(r=>r[0]);
const good=(amt='100.50')=>[L(ACASH,'DEBIT',amt),L(AREV,'CREDIT',amt)];
const bad=()=>[L(ACASH,'DEBIT','100'),L(AREV,'CREDIT','99.99999999')];            // debit-heavy by the smallest unit
const badCr=()=>[L(ACASH,'DEBIT','99.99999999'),L(AREV,'CREDIT','100')];          // credit-heavy by the smallest unit
const goodB=()=>[L(BCASH,'DEBIT','7',BB,SB),L(BREV,'CREDIT','7',BB,SB)],badB=()=>[L(BCASH,'DEBIT','7',BB,SB),L(BREV,'CREDIT','6',BB,SB)];
const read=async id=>(await admin`SELECT (SELECT count(*)::int FROM fin.journal WHERE id=${id}) j, count(*)::int n, coalesce(sum(debit_base),0)::text dr, coalesce(sum(credit_base),0)::text cr
  FROM fin.journal_line WHERE journal_id=${id}`)[0];
const occurrence=async id=>(await admin`SELECT count(*)::int n FROM ops.occurrence WHERE id=${id}`)[0].n;
// one application-role transaction; `seen` keeps what the callback returned before COMMIT, whether the COMMIT then succeeds or not
const appTx=async f=>{const seen={};try{await w.begin(async tx=>{Object.assign(seen,await f(tx));});return {out:'COMMITTED',...seen};}catch(e){return {out:fmt(e),...seen};}};

// ======================================================================== the application role commits
await test('EC-02',async(o,ok)=>{
  const [who]=await w`SELECT current_user::text u, session_user::text s`;
  const [r]=await admin`SELECT NOT rolsuper AND NOT rolbypassrls AND pg_has_role(oid,'c10_app_writer','member') AND NOT pg_has_role(oid,'c10_definer','member') AS restricted
    FROM pg_roles WHERE rolname=${who.u}`;
  o.role=r;ok(r?.restricted&&who.u===who.s,'the session role is restricted: not superuser, no BYPASSRLS, not a member of c10_definer');
  o.read=await refusal(()=>w`SELECT count(*) FROM fin.journal_line`);ok(o.read.startsWith('42501:'),'it cannot read fin.journal_line');
  o.engine=await refusal(()=>w`SELECT api._post_native_journal(${A.T}::uuid,${EA}::uuid,${uuid()}::uuid,'FIN_JOURNAL','x',${POLICY}::uuid,${AT}::timestamptz,'[]'::jsonb,NULL::uuid)`);
  ok(o.engine.startsWith('42501:'),'it cannot call the private engine');
  const before=await census();
  const t=await appTx(async tx=>{const p=await post(tx,WA,'good',good());const [u]=await tx`SELECT current_user::text u`;return {...p,inside:u.u};});
  o.commit=t.out;ok(t.out==='COMMITTED'&&t.inside===who.u,'balanced: the application role\'s COMMIT succeeds');
  o.changed=delta(before,await census());ok(same(o.changed,{'ops.occurrence':1,'fin.journal':1,'fin.journal_line':2}),'exactly one occurrence, one journal and two lines');
  o.journal=await read(t.journal_id);ok(o.journal.j===1&&o.journal.n===2&&Number(o.journal.dr)===100.5&&Number(o.journal.cr)===100.5,'two lines, base totals equal');
  ok(await occurrence(t.occurrence_id)===1,'the occurrence written in the same transaction persists');
});

await test('EC-03',async(o,ok)=>{
  const before=await census();
  const t=await appTx(tx=>post(tx,WA,'bad',bad()));
  o.commit=t.out;ok(t.out==='23514:journal_unbalanced','unbalanced: 23514 journal_unbalanced at the application role\'s COMMIT');
  ok(/^[0-9a-f-]{36}$/.test(t.journal_id??''),'the engine had returned a journal id before COMMIT');
  o.after=await read(t.journal_id);ok(o.after.j===0&&o.after.n===0,'no journal and no line survive');
  ok(await occurrence(t.occurrence_id)===0,'the occurrence written in the same transaction does not survive');
  o.changed=delta(before,await census());ok(empty(o.changed),'census unchanged');
  const c=await appTx(tx=>post(tx,WA,'bad-cr',badCr()));
  o.credit_heavy=c.out;ok(c.out==='23514:journal_unbalanced'&&(await read(c.journal_id)).j===0&&empty(delta(before,await census())),'credit-heavy: 23514 journal_unbalanced too, nothing survives');
});

await test('EC-04',async(o,ok)=>{
  const before=await census();
  const t=await appTx(tx=>post(tx,WA,'one',[L(ACASH,'DEBIT','5')]));
  o.commit=t.out;ok(t.out==='23514:journal_needs_two_lines'&&t.journal_id===undefined,'one line: 23514 journal_needs_two_lines from the engine, before COMMIT');
  ok((await admin`SELECT count(*)::int n FROM fin.journal WHERE effect_slot='one'`)[0].n===0&&empty(delta(before,await census())),'nothing survives, census unchanged');
});

// ======================================================================== the row's tenant, the caller's context
await test('EC-05',async(o,ok)=>{
  const t=await appTx(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${B.T},true)`;
    const p=await post(tx,WA,'ctx-good',good('3'));await tx`SET CONSTRAINTS ALL IMMEDIATE`;
    const [c]=await tx`SELECT current_setting('c10.aud_tenant',true) c`;return {...p,ctx:c.c};});
  o.good=t.out;o.ctx=t.ctx;ok(t.out==='COMMITTED','session context names another tenant: the balanced journal of tenant A still passes');
  ok(t.ctx===B.T,'the caller\'s tenant context is unchanged after the check');
  ok((await read(t.journal_id)).n===2,'its two lines persist');
  const before=await census();
  const u=await appTx(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${B.T},true)`;
    const p=await post(tx,WA,'ctx-bad',bad());await tx`SET CONSTRAINTS ALL IMMEDIATE`;return p;});
  o.bad=u.out;ok(u.out==='23514:journal_unbalanced','session context names another tenant: the unbalanced journal is still refused');
  ok(empty(delta(before,await census())),'the refused transaction leaves nothing');
  // a refused check inside a savepoint: the caller's context is restored, and the transaction still cannot commit
  const sp=await appTx(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${B.T},true)`;const p=await post(tx,WA,'ctx-sp',bad());
    const inner=await refusal(()=>tx.savepoint(s=>s`SET CONSTRAINTS ALL IMMEDIATE`));const [c]=await tx`SELECT current_setting('c10.aud_tenant',true) c`;return {...p,inner,ctx:c.c};});
  o.savepoint={inner:sp.inner,ctx:sp.ctx===B.T,commit:sp.out};
  ok(sp.inner==='23514:journal_unbalanced'&&sp.ctx===B.T,'refused inside a savepoint: the caller\'s tenant context is as it was');
  ok(sp.out==='23514:journal_unbalanced'&&empty(delta(before,await census())),'and the COMMIT is still refused, nothing written');
  // the checks made IMMEDIATE before the posting: the journal row is checked while it has no line
  const im=await appTx(async tx=>{await tx`SET CONSTRAINTS ALL IMMEDIATE`;return post(tx,WA,'ctx-imm',good('4'));});
  o.immediate=im.out;ok(im.out==='23514:journal_needs_two_lines'&&empty(delta(before,await census())),'checks made IMMEDIATE before the posting: 23514 journal_needs_two_lines, nothing written');
  // each of the two triggers decides alone (C10-REVIEW on #416): rows written as the definer with the engine's own flag, past the engine
  const engineRow=async(tx,f)=>{await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${A.T},true), set_config('c10.e1_native_journal','1',true)`;const r=await f();
    await tx`SELECT set_config('c10.e1_native_journal','',true)`;await tx`RESET ROLE`;return r.count;};
  let added=0;const late=await refusal(()=>admin.begin(async tx=>{const p=await post(tx,WA,'line-late',good('6'));await tx`SET CONSTRAINTS ALL IMMEDIATE`;await tx`SET CONSTRAINTS ALL DEFERRED`;
    added=await engineRow(tx,()=>tx`INSERT INTO fin.journal_line (id,tenant_id,version,created_at,updated_at,journal_id,line_no,account_id,debit_base,credit_base,transaction_amount,currency,fx_rate,dimension_ref,business_id,site_id)
      SELECT gen_random_uuid(),tenant_id,1,now(),now(),journal_id,3,account_id,debit_base,credit_base,transaction_amount,currency,fx_rate,dimension_ref,business_id,site_id FROM fin.journal_line WHERE journal_id=${p.journal_id} AND line_no=1`);}).then(()=>'COMMITTED'));
  o.late_line=[added,late];ok(added===1&&late==='23514:journal_unbalanced'&&empty(delta(before,await census())),'a line added after the journal was checked and found good: the line is checked itself, 23514 at COMMIT');
  let bare=0;const noLines=await refusal(()=>admin.begin(async tx=>{
    bare=await engineRow(tx,()=>tx`INSERT INTO fin.journal (id,tenant_id,version,created_at,updated_at,entity_id,period_id,occurrence_id,effect_kind,effect_slot,policy_version_id,original_journal_id,posted_at,posting_basis_digest,
        posting_route,posting_basis_request_id,review_id,synthetic_marker_id)
      SELECT gen_random_uuid(),tenant_id,1,now(),now(),entity_id,period_id,occurrence_id,effect_kind,'no-lines',policy_version_id,NULL,posted_at,posting_basis_digest,posting_route,NULL,NULL,synthetic_marker_id
        FROM fin.journal WHERE id=${t.journal_id}`);}).then(()=>'COMMITTED'));
  o.no_lines=[bare,noLines];ok(bare===1&&noLines==='23514:journal_needs_two_lines'&&empty(delta(before,await census())),'a journal without any line: 23514 at COMMIT');
});

await test('EC-06',async(o,ok)=>{
  const b0=await census();
  const t=await appTx(async tx=>{const a=await post(tx,WA,'two-a',good('11'));const b=await post(tx,WB,'two-b',goodB());return {a,b};});
  o.both=t.out;ok(t.out==='COMMITTED','two tenants, both balanced: COMMIT succeeds');
  ok(same(delta(b0,await census()),{'ops.occurrence':2,'fin.journal':2,'fin.journal_line':4}),'both journals persist');
  o.tenants=(await admin`SELECT tenant_id=${A.T} AS a, count(*)::int n FROM fin.journal_line WHERE journal_id IN (${t.a?.journal_id},${t.b?.journal_id}) GROUP BY 1 ORDER BY 1`);
  ok(o.tenants.length===2&&o.tenants.every(x=>x.n===2),'two lines in each tenant');
  const b1=await census();
  const u=await appTx(async tx=>{const a=await post(tx,WA,'mix-a',good('12'));const b=await post(tx,WB,'mix-b',badB());return {a,b};});
  o.mixed=u.out;ok(u.out==='23514:journal_unbalanced','tenant A balanced, tenant B unbalanced: 23514');
  ok(empty(delta(b1,await census()))&&(await read(u.a.journal_id)).j===0,'neither journal persists');
});

// ======================================================================== the owner, the checker itself, fail closed
await test('EC-07',async(o,ok)=>{
  const a=await nw(()=>admin.begin(tx=>post(tx,WA,'own-good',good('2'))).then(()=>'COMMITTED'));
  o.good=a.out;ok(a.out==='COMMITTED'&&same(a.changed,{'ops.occurrence':1,'fin.journal':1,'fin.journal_line':2}),'cluster owner, live marker, balanced: commits');
  const b=await nw(()=>admin.begin(tx=>post(tx,WA,'own-bad',bad())).then(()=>'COMMITTED'));
  o.bad=b.out;ok(b.out==='23514:journal_unbalanced'&&empty(b.changed),'cluster owner, unbalanced: 23514, nothing written');
});

await test('EC-08',async(o,ok)=>{
  o.app=await refusal(()=>w.unsafe(`SELECT ${CHECKER}`));ok(o.app.startsWith('42501:'),'the application role cannot execute the checker');
});

await test('EC-09',async(o,ok)=>{
  await rolledBack(async tx=>{
    const p=await post(tx,WA,'dead',good('9'));
    o.posted=/^[0-9a-f-]{36}$/.test(p.journal_id??'');   // posted under the live marker; its check is still queued
    // the copied-database shape of tests/b04-eng-stock-postgres.mjs ES-13: this database's marker is no longer live
    await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE foundation.synthetic_isolation_marker SET database_oid=0`;await tx`SET LOCAL session_replication_role=origin`;
    const [m]=await tx`SELECT foundation.live_synthetic_marker() m`;o.marker_live=m.m!==null;
    o.dead=await refusal(()=>tx.savepoint(s=>s`SET CONSTRAINTS ALL IMMEDIATE`.then(()=>'OK')));});
  ok(o.posted,'marker live: the engine posted the balanced journal (EC-05 shows the same journal shape passing the check)');
  ok(o.marker_live===false&&o.dead==='55000:HELD: JOURNAL_NOT_ADMITTED: a journal is checked at commit only inside a live synthetic isolation context (H-21.2, 084 Q-1(a))',
    'marker no longer live: the same journal, posted by the owner, is refused 55000 JOURNAL_NOT_ADMITTED when it is checked');
});

await finish('b04_ec_postgres');
