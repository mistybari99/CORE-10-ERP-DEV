// B04 engine E1 (card #169, migration 113): the shared native journal engine api._post_native_journal, receipt key b04_ej_postgres.
// The H-21.5 engine integrity suite for the journal part (C10-OWNER-MASTER H-20.2, H-20.3, H-21.2(a), H-21.4 E1, H-21.5). Real PostgreSQL,
// SYNTHETIC data only, a throwaway database migrated through the whole chain (tests/postgres.py B04 loop, slice key ej).
//   EJ-01  structure and authority: the engine is a private SECURITY DEFINER function owned by c10_definer with a pinned search_path, no app,
//          reader or PUBLIC EXECUTE, no K-1 / K-5 row (no public command); the 113 guard and dimension triggers are SECURITY INVOKER.
//   EJ-02  unarmed database: an invalid request is 23514 first; a valid one is 55000 JOURNAL_NOT_ADMITTED (no live synthetic marker); nothing written.
//   EJ-03  committed balanced posting (two lines): one journal and two lines, nothing else; SUBLEDGER route, the live marker, no request or review,
//          the period that covers posted_at, a canonical basis digest; every line carries business and site (H-21.2a) and the exact base; the
//          caller's tenant context and the engine flag are restored, so a direct insert later in the same transaction is still refused.
//   EJ-04  balanced at commit with two lines or more and exact conversion: unbalanced and one-line requests refused, a three-line journal and a
//          foreign-currency line (base = round(amount * rate, 8), the rounded pair balancing) accepted; an inexact base is refused by its CHECK.
//   EJ-05  idempotent replay: the same request returns the same journal and writes nothing (also two concurrent callers and a caller in another
//          session time zone: the digest carries posted_at in UTC); a changed basis for the
//          same effect slot is 23505 journal_effect_slot_conflict; the same lines in another slot are another journal.
//   EJ-06  one writer per effect: the owner, the definer without the engine flag and the app role cannot insert a journal or a line; posted
//          journals and lines cannot be updated or deleted.
//   EJ-07  period and account: no period for posted_at, a CLOSED period, an inactive account, an account of another entity and an unknown account
//          are refused, nothing written.
//   EJ-08  business and site on every line: a site of another business, a business not linked to the journal's entity (or not yet at posted_at),
//          another tenant's business or site and a line without a site are refused; dimension_ref stays NULL.
//   EJ-09  reversal by link only: every line mirrored (same account, business, site, currency, amount and rate, sides swapped), replay of the
//          reversal, one reversal per journal, an unknown or another tenant's original refused, lines and an original together refused.
//   EJ-10  tenant isolation and synthetic never promoted: the definer in another tenant's context sees none of the journals; a tenant not ACTIVE
//          is refused; with the marker dead (provisioner changes shape) or in a copied database (marker attested for another database) the
//          engine refuses 55000 and no journal or line is visible to the definer.
//   EJ-11  rollback: a posting inside a transaction that fails later leaves nothing; REPEATABLE READ is refused before any write.
//   EJ-12  request shape: malformed effect kind or slot, side, currency, uuid, amount or rate (more than 26 digits or 12 places), a non-array or
//          short line list: 23514, nothing written.
//   EJ-13  NOT_RUN with re-entry: the H-21.5 items that need a public writer of a subledger effect (one audit row per command, authorization before
//          field refusal, movement and journal in one transaction, no negative stock without a setting, FEFO, the moving-average worked example).
// Usage: node tests/b04-eng-journal-postgres.mjs local <unix-socket-dir> <database>
import {harness,uuid,refusal,ROUTE_MEMBERS} from './lib-b04.mjs';
import {provisionIsolation} from './lib-synthetic-root.mjs';
import {decideFor} from './lib-settings-flow.mjs';

const H=await harness('b04ej',['poster','other']);
const {admin,w,P,census,delta,nw,test,notRun,setup,finish}=H;
const empty=c=>Object.keys(c).length===0;
const same=(c,want)=>JSON.stringify(Object.entries(c).sort())===JSON.stringify(Object.entries(want).sort());
const ROLL=new Error('rollback');
const rolledBack=async f=>{try{await admin.begin(async tx=>{await f(tx);throw ROLL;});}catch(e){if(e!==ROLL)throw e;}};

const worlds=await setup({a:[...ROUTE_MEMBERS,'poster'],b:[...ROUTE_MEMBERS,'other']},{beforePin:async o=>({pa:await H.routePolicy(o.a,'PostJournal'),pb:await H.routePolicy(o.b,'PostJournal')})});
const A=worlds.a,B=worlds.b,POLICY=worlds.extra.pa.policyVersionId,POLICY_B=worlds.extra.pb.policyVersionId;
const R={
  unarmed:'55000:HELD: JOURNAL_NOT_ADMITTED: the native journal engine posts only inside a live synthetic isolation context (H-21.2, 084 Q-1(a))',
  guard:'55000:HELD: JOURNAL_ENGINE_ONLY: fin.journal is written only by the private native engine api._post_native_journal',
  guard_line:'55000:HELD: JOURNAL_ENGINE_ONLY: fin.journal_line is written only by the private native engine api._post_native_journal',
  invalid:'23514:journal_request_invalid',line:'23514:journal_line_invalid',two:'23514:journal_needs_two_lines',
};

// fixtures: legal entities (direct synthetic rows, the b04-s1 shape), a business linked to an entity from a date, one site of it
const entity=async(T)=>{const E=uuid();
  await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
    VALUES (${E},${T},1,now(),now(),'Synthetic legal entity',NULL,'XTS','ACTIVE',${'le-'+E.slice(0,8)},'XX',now()-interval '30 days')`;return E;};
const PROFILE=uuid();
await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${PROFILE},1,now(),now(),${'b04ej-'+PROFILE.slice(0,8)},
  ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
    parameters:{profile_key:'b04ej-'+PROFILE.slice(0,8),required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:uuid()}})},'READY')`;
await A.grant('owner','CreateSite');await B.grant('other','CreateSite');
const business=async(X,who,E,since='2025-01-01T00:00:00Z')=>{const Bz=uuid();
  await admin`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key)
    VALUES (${Bz},${X.T},1,now(),now(),'Synthetic business',${PROFILE},'ACTIVE',${'setup-b04ej-'+Bz.slice(0,8)})`;
  await admin`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to)
    VALUES (${uuid()},${X.T},1,now(),now(),${Bz},${E},${new Date(since)},NULL)`;return Bz;};
const site=async(X,who,Bz)=>{const SI=uuid(),d=await decideFor(admin,X,P)(who,'CreateSite');
  await admin`INSERT INTO org.site (id,tenant_id,version,created_at,updated_at,business_id,site_code,name,site_kind,state,effective_from,actor_id,authority_decision_id,idempotency_key,payload_hash)
    VALUES (${SI},${X.T},1,now(),now(),${Bz},${'ej-'+SI.slice(0,8)},'Synthetic shop','SHOP','ACTIVE',now(),${P[who]},${d},${'k-ej-'+SI.slice(0,8)},${'0'.repeat(64)})`;return SI;};
const EA=await entity(A.T),EA2=await entity(A.T),EB=await entity(B.T);
const BA=await business(A,'owner',EA),SA=await site(A,'owner',BA),SA2=await site(A,'owner',BA);
const BA2=await business(A,'owner',EA2),SA3=await site(A,'owner',BA2);            // another entity's business
const BLATE=await business(A,'owner',EA,'2026-06-01T00:00:00Z'),SLATE=await site(A,'owner',BLATE);   // linked to EA only from June 2026
const BB=await business(B,'other',EB),SB=await site(B,'other',BB);

const occ=async(T=A.T,tx=admin)=>{const id=uuid();await tx`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
  VALUES (${id},${T},1,now(),now(),'fin.journal',${id},${'0'.repeat(64)},${P.poster},now(),now(),'RECORDED')`;return id;};
// the engine, called as the owner (it runs as c10_definer)
const post=({T=A.T,E=EA,o,kind='FIN_JOURNAL',slot='s1',policy=POLICY,at='2026-01-10T10:00:00Z',lines,original=null},tx=admin)=>
  tx`SELECT api._post_native_journal(${T}::uuid,${E}::uuid,${o}::uuid,${kind}::text,${slot}::text,${policy}::uuid,${at}::timestamptz,
     ${lines===null?null:tx.json(lines)}::jsonb,${original}::uuid) AS id`.then(r=>r[0].id);
const L=(account,side,amt,o2={})=>({account_id:account,business_id:o2.b??BA,site_id:o2.s??SA,side,transaction_amount:String(amt),currency:o2.cur??'XTS',fx_rate:String(o2.fx??'1')});
const pair=(dr,cr,amt,o2={})=>[L(dr,'DEBIT',amt,o2),L(cr,'CREDIT',amt,o2)];
const period=(T,E,s,e,tx=admin)=>tx`SELECT api._publish_synthetic_fiscal_period(${T}::uuid,${E}::uuid,${s}::date,${e}::date) AS id`.then(r=>r[0].id);
const account=(T,E,code,kind='ASSET',tx=admin)=>tx`SELECT api._publish_synthetic_account(${T}::uuid,${E}::uuid,${code},${kind},NULL::text) AS id`.then(r=>r[0].id);
const seen=(T,tx=admin)=>tx.begin?tx.begin(async t=>see(t,T)):see(tx,T);
const see=async(t,T)=>{await t`SET LOCAL ROLE c10_definer`;await t`SELECT set_config('c10.aud_tenant',${T},true)`;
  return (await t`SELECT (SELECT count(*)::int FROM fin.journal) j,(SELECT count(*)::int FROM fin.journal_line) l`)[0];};

// ======================================================================== structure (no marker needed)
await test('EJ-01',async(o,ok)=>{
  const [f]=await admin`SELECT p.prosecdef def, pg_get_userbyid(p.proowner) owner, p.proconfig::text cfg, p.provolatile vol,
      has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app, has_function_privilege('c10_app_reader',p.oid,'EXECUTE') reader,
      EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) pub,
      has_function_privilege('c10_definer',p.oid,'EXECUTE') definer
    FROM pg_proc p WHERE p.oid='api._post_native_journal(uuid,uuid,uuid,text,text,uuid,timestamptz,jsonb,uuid)'::regprocedure`;
  o.engine=f;ok(f?.def&&f.owner==='c10_definer'&&f.cfg==='{"search_path=pg_catalog, pg_temp"}'&&f.vol==='v','engine: definer-owned SECURITY DEFINER, pinned search_path');
  ok(f&&!f.app&&!f.reader&&!f.pub&&f.definer,'engine: no app, reader or PUBLIC EXECUTE');
  o.k1=(await admin`SELECT count(*)::int n FROM iam.grantable_action WHERE handler IN ('_post_native_journal','post_native_journal')`)[0].n;
  ok(o.k1===0,'no K-1 row: the engine is not a command');
  o.k5=(await admin`SELECT count(*)::int n FROM sas.action_work_class WHERE handler_migration='113'`)[0].n;ok(o.k5===0,'no K-5 row from 113');
  o.helpers=(await admin`SELECT p.proname||':'||p.prosecdef||':'||coalesce(p.proconfig::text,'') h FROM pg_proc p WHERE p.pronamespace='fin'::regnamespace
    AND p.proname IN ('guard_e1_native_journal_insert','check_e1_journal_line_dimension') ORDER BY 1`).map(r=>r.h);
  ok(JSON.stringify(o.helpers)===JSON.stringify(['check_e1_journal_line_dimension:false:{"search_path=pg_catalog, pg_temp"}','guard_e1_native_journal_insert:false:{"search_path=pg_catalog, pg_temp"}']),
    'the 113 trigger functions are SECURITY INVOKER with a pinned search_path');
  o.rows=(await admin`SELECT (SELECT count(*)::int FROM fin.journal) j,(SELECT count(*)::int FROM fin.journal_line) l`)[0];ok(o.rows.j===0&&o.rows.l===0,'the journal starts empty');
});

// ======================================================================== unarmed
const [{m:pre}]=await admin`SELECT foundation.live_synthetic_marker() AS m`;
await test('EJ-02',async(o,ok)=>{
  o.armed_before=Boolean(pre);ok(!pre,'the database is not armed yet');
  const o1=uuid();
  const a=await nw(()=>post({o:o1,lines:null}));o.neither=a.out;ok(a.out===R.invalid&&empty(a.changed),'neither lines nor original: 23514 first, nothing written');
  const b=await nw(()=>post({o:o1,lines:[{}],original:uuid()}));o.both=b.out;ok(b.out===R.invalid&&empty(b.changed),'lines and an original together: 23514');
  const c=await nw(()=>post({o:o1,lines:pair(uuid(),uuid(),'1')}));o.unarmed=c.out;ok(c.out===R.unarmed&&empty(c.changed),'no live marker: 55000 JOURNAL_NOT_ADMITTED, nothing written');
});

const MK=pre??await provisionIsolation(admin,process.argv[4]);
const PJAN=await period(A.T,EA,'2026-01-01','2026-01-31'),PFEB=await period(A.T,EA,'2026-02-01','2026-02-28');
await period(A.T,EA2,'2026-01-01','2026-01-31');await period(B.T,EB,'2026-01-01','2026-01-31');
const ACASH=await account(A.T,EA,'1000'),AREV=await account(A.T,EA,'4000','INCOME'),AEXP=await account(A.T,EA,'5000','EXPENSE'),AEA2=await account(A.T,EA2,'1000'),ABX=await account(B.T,EB,'1000');
let J1,O1,JB;

// ======================================================================== committed posting
await test('EJ-03',async(o,ok)=>{
  O1=await occ();
  const r=await nw(()=>post({o:O1,lines:pair(ACASH,AREV,'100.50')}));
  o.changed=r.changed;ok(/^[0-9a-f-]{36}$/.test(r.out),'posted: returns the journal id');J1=r.out;
  ok(same(r.changed,{'fin.journal':1,'fin.journal_line':2}),'exactly one journal and two lines, nothing else (no receipt, audit or effect row)');
  const [j]=await admin`SELECT posting_route,synthetic_marker_id=${MK} AS marked,posting_basis_request_id,review_id,period_id=${PJAN} AS period,posting_basis_digest,
      entity_id=${EA} AS entity,occurrence_id=${O1} AS occ,effect_kind,effect_slot,policy_version_id=${POLICY} AS policy,original_journal_id FROM fin.journal WHERE id=${J1}`;
  o.journal=j;ok(j?.posting_route==='SUBLEDGER'&&j.marked&&j.posting_basis_request_id===null&&j.review_id===null&&j.period&&j.entity&&j.occ&&j.policy
    &&j.effect_kind==='FIN_JOURNAL'&&j.effect_slot==='s1'&&j.original_journal_id===null&&/^[0-9a-f]{64}$/.test(j.posting_basis_digest),'journal: SUBLEDGER, live marker, period, digest, no request or review');
  o.lines=(await admin`SELECT line_no,account_id=${ACASH} AS cash,debit_base::text dr,credit_base::text cr,transaction_amount::text amt,currency,fx_rate::text fx,
      business_id=${BA} AS biz,site_id=${SA} AS site,dimension_ref FROM fin.journal_line WHERE journal_id=${J1} ORDER BY line_no`);
  ok(o.lines.length===2&&o.lines.every(l=>l.biz&&l.site&&l.dimension_ref===null&&l.currency==='XTS'&&Number(l.fx)===1&&Number(l.amt)===100.5),'every line: business, site, amount, currency, rate');
  ok(o.lines[0].cash&&Number(o.lines[0].dr)===100.5&&Number(o.lines[0].cr)===0&&Number(o.lines[1].cr)===100.5&&Number(o.lines[1].dr)===0,'debit and credit base exact');
  // caller context and engine flag restored; a direct insert later in the same transaction is still refused
  const ctx=await nw(()=>admin.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant','caller-context',true)`;
    await post({o:await occ(A.T,tx),slot:'ctx',lines:pair(ACASH,AREV,'1')},tx);
    o.after_ctx=(await tx`SELECT current_setting('c10.aud_tenant',true) c, coalesce(current_setting('c10.e1_native_journal',true),'') f`)[0];
    const oc=await occ(A.T,tx);await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;
    await tx`INSERT INTO fin.journal (id,tenant_id,version,created_at,updated_at,entity_id,period_id,occurrence_id,effect_kind,effect_slot,policy_version_id,posted_at,posting_route,posting_basis_digest,synthetic_marker_id)
      VALUES (${uuid()},${A.T},1,now(),now(),${EA},${PJAN},${oc},'FIN_JOURNAL','ctx2',${POLICY},'2026-01-10T10:00:00Z','SUBLEDGER',${'e'.repeat(64)},${MK})`;}));
  o.ctx=ctx.out;ok(o.after_ctx?.c==='caller-context'&&o.after_ctx?.f==='','caller tenant context and engine flag restored after the call');
  ok(ctx.out===R.guard,'a direct insert after the engine in the same transaction is refused (the engine flag is not left set)');ok(empty(ctx.changed),'the refused transaction leaves nothing');
});

// ======================================================================== balanced at commit, exact conversion
await test('EJ-04',async(o,ok)=>{
  const a=await nw(async()=>post({o:await occ(),slot:'unb',lines:[L(ACASH,'DEBIT','100'),L(AREV,'CREDIT','99.99999999')]}));o.unbalanced=a.out;
  ok(a.out==='23514:journal_unbalanced'&&same(a.changed,{'ops.occurrence':1}),'unbalanced: 23514 journal_unbalanced, no journal or line');
  const b=await nw(async()=>post({o:await occ(),slot:'one',lines:[L(ACASH,'DEBIT','1')]}));o.one_line=b.out;
  ok(b.out===R.two&&same(b.changed,{'ops.occurrence':1}),'one line: 23514 journal_needs_two_lines');
  const c=await nw(async()=>post({o:await occ(),slot:'three',lines:[L(ACASH,'DEBIT','30'),L(AREV,'CREDIT','10'),L(AREV,'CREDIT','20')]}));o.three=c.out;
  ok(/^[0-9a-f-]{36}$/.test(c.out)&&same(c.changed,{'ops.occurrence':1,'fin.journal':1,'fin.journal_line':3}),'three balanced lines accepted');
  // a foreign-currency line: 10 XTT at 1.5 = 15 base; a rate with nine places rounds to 8 (0.333333333 -> 0.33333333) and the pair still balances
  const d=await nw(async()=>post({o:await occ(),slot:'fx',lines:[L(AEXP,'DEBIT','10',{cur:'XTT',fx:'1.5'}),L(ACASH,'CREDIT','15'),
    L(AEXP,'DEBIT','1',{cur:'XTT',fx:'0.333333333'}),L(ACASH,'CREDIT','0.33333333')]}));o.fx=d.out;
  ok(/^[0-9a-f-]{36}$/.test(d.out),'foreign-currency lines with exact rounded bases accepted');
  o.fx_lines=(await admin`SELECT line_no,debit_base::text dr,credit_base::text cr,transaction_amount::text amt,fx_rate::text fx,currency FROM fin.journal_line WHERE journal_id=${d.out} ORDER BY line_no`);
  ok(Number(o.fx_lines[0]?.dr)===15&&o.fx_lines[0]?.currency==='XTT'&&Number(o.fx_lines[2]?.dr)===0.33333333,'base = round(amount * rate, 8)');
  const e=await nw(async()=>post({o:await occ(),slot:'fxu',lines:[L(AEXP,'DEBIT','10',{cur:'XTT',fx:'1.5'}),L(ACASH,'CREDIT','10')]}));o.fx_unbalanced=e.out;
  ok(e.out==='23514:journal_unbalanced','the base, not the amount, must balance');
  // an inexact base written as the engine is refused by journal_line_exact_conversion (rolled back)
  let inexact;
  await rolledBack(async tx=>{const id=uuid(),oo=await occ(A.T,tx);await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;await tx`SELECT set_config('c10.e1_native_journal','1',true)`;
    await tx`SET LOCAL ROLE c10_definer`;
    await tx`INSERT INTO fin.journal (id,tenant_id,version,created_at,updated_at,entity_id,period_id,occurrence_id,effect_kind,effect_slot,policy_version_id,posted_at,posting_route,posting_basis_digest,synthetic_marker_id)
      VALUES (${id},${A.T},1,now(),now(),${EA},${PJAN},${oo},'FIN_JOURNAL','inexact',${POLICY},'2026-01-10T10:00:00Z','SUBLEDGER',${'f'.repeat(64)},${MK})`;
    inexact=await refusal(()=>tx`INSERT INTO fin.journal_line (id,tenant_id,version,created_at,updated_at,journal_id,line_no,account_id,debit_base,credit_base,transaction_amount,currency,fx_rate,business_id,site_id)
      VALUES (${uuid()},${A.T},1,now(),now(),${id},1,${AEXP},15.00000001,0,10,'XTT',1.5,${BA},${SA})`);});
  o.inexact=inexact;ok(inexact?.startsWith('23514:')&&inexact.includes('journal_line_exact_conversion'),'an inexact base: 23514 journal_line_exact_conversion');
});

// ======================================================================== idempotent replay
await test('EJ-05',async(o,ok)=>{
  const a=await nw(()=>post({o:O1,lines:pair(ACASH,AREV,'100.50')}));o.replay=a.out;ok(a.out===J1&&empty(a.changed),'replay: the same journal, nothing written');
  const a2=await nw(()=>post({o:O1,lines:pair(ACASH,AREV,'100.5')}));ok(a2.out===J1&&empty(a2.changed),'replay: the same amount in another decimal spelling is the same basis');
  // the basis digest carries posted_at in UTC, so a caller in another session time zone replays the same journal
  const tz=await nw(()=>admin.begin(async tx=>{await tx`SET LOCAL TimeZone='Asia/Dhaka'`;return post({o:O1,lines:pair(ACASH,AREV,'100.50')},tx);}));
  o.replay_other_timezone=tz.out;ok(tz.out===J1&&empty(tz.changed),'replay from a session in Asia/Dhaka: the same journal, nothing written');
  const b=await nw(()=>post({o:O1,lines:pair(ACASH,AREV,'100.51')}));o.changed_lines=b.out;ok(b.out==='23505:journal_effect_slot_conflict'&&empty(b.changed),'changed lines, same slot: 23505');
  const c=await nw(()=>post({o:O1,at:'2026-01-11T10:00:00Z',lines:pair(ACASH,AREV,'100.50')}));ok(c.out==='23505:journal_effect_slot_conflict'&&empty(c.changed),'changed posted_at, same slot: 23505');
  const d=await nw(()=>post({o:O1,lines:pair(ACASH,AREV,'100.50',{s:SA2})}));ok(d.out==='23505:journal_effect_slot_conflict'&&empty(d.changed),'changed site, same slot: 23505');
  const e=await nw(()=>post({o:O1,slot:'s2',lines:pair(ACASH,AREV,'100.50')}));o.other_slot=e.out;
  ok(/^[0-9a-f-]{36}$/.test(e.out)&&e.out!==J1&&same(e.changed,{'fin.journal':1,'fin.journal_line':2}),'the same lines in another slot: another journal');
  const era=await nw(()=>post({o:O1,at:'2026-01-10 10:00:00+00 BC',lines:pair(ACASH,AREV,'100.50')}));
  ok(era.out==='23505:journal_effect_slot_conflict'&&empty(era.changed),'different UTC era cannot replay the same slot');
  // two concurrent callers of the same request: one journal (advisory lock on the slot, then replay)
  const o2=await occ();const both=await Promise.all([post({o:o2,slot:'race',lines:pair(ACASH,AREV,'7')}),post({o:o2,slot:'race',lines:pair(ACASH,AREV,'7')})]);
  o.race=both;ok(both[0]===both[1],'two concurrent identical requests return the same journal');
  ok((await admin`SELECT count(*)::int n FROM fin.journal WHERE occurrence_id=${o2}`)[0].n===1,'and only one journal exists');
});

// ======================================================================== one writer per effect
await test('EJ-06',async(o,ok)=>{
  const jx=await nw(()=>admin`INSERT INTO fin.journal (id,tenant_id,version,created_at,updated_at,entity_id,period_id,occurrence_id,effect_kind,effect_slot,policy_version_id,posted_at,posting_route,posting_basis_digest,synthetic_marker_id)
    VALUES (${uuid()},${A.T},1,now(),now(),${EA},${PJAN},${O1},'FIN_JOURNAL','own',${POLICY},'2026-01-10T10:00:00Z','SUBLEDGER',${'a'.repeat(64)},${MK})`);
  o.owner_journal=jx.out;ok(jx.out===R.guard&&empty(jx.changed),'owner insert into fin.journal: 55000 JOURNAL_ENGINE_ONLY');
  // the definer without the engine flag; then a journal written as the engine and a line appended by the owner in the same transaction
  let noflag,noflagLine,ownerLine;
  await rolledBack(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;await tx`SET LOCAL ROLE c10_definer`;
    noflag=await refusal(()=>tx.savepoint(s=>s`INSERT INTO fin.journal (id,tenant_id,version,created_at,updated_at,entity_id,period_id,occurrence_id,effect_kind,effect_slot,policy_version_id,posted_at,posting_route,posting_basis_digest,synthetic_marker_id)
      VALUES (${uuid()},${A.T},1,now(),now(),${EA},${PJAN},${O1},'FIN_JOURNAL','nf',${POLICY},'2026-01-10T10:00:00Z','SUBLEDGER',${'a'.repeat(64)},${MK})`));
    const id=uuid();await tx`SELECT set_config('c10.e1_native_journal','1',true)`;
    await tx`INSERT INTO fin.journal (id,tenant_id,version,created_at,updated_at,entity_id,period_id,occurrence_id,effect_kind,effect_slot,policy_version_id,posted_at,posting_route,posting_basis_digest,synthetic_marker_id)
      VALUES (${id},${A.T},1,now(),now(),${EA},${PJAN},${O1},'FIN_JOURNAL','own2',${POLICY},'2026-01-10T10:00:00Z','SUBLEDGER',${'a'.repeat(64)},${MK})`;
    await tx`RESET ROLE`;
    // the definer with the flag cleared again cannot add a line to that journal either
    await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.e1_native_journal','',true)`;
    noflagLine=await refusal(()=>tx.savepoint(s=>s`INSERT INTO fin.journal_line (id,tenant_id,version,created_at,updated_at,journal_id,line_no,account_id,debit_base,credit_base,transaction_amount,currency,fx_rate,business_id,site_id)
      VALUES (${uuid()},${A.T},1,now(),now(),${id},1,${ACASH},1,0,1,'XTS',1,${BA},${SA})`));
    await tx`RESET ROLE`;await tx`SELECT set_config('c10.e1_native_journal','1',true)`;
    ownerLine=await refusal(()=>tx`INSERT INTO fin.journal_line (id,tenant_id,version,created_at,updated_at,journal_id,line_no,account_id,debit_base,credit_base,transaction_amount,currency,fx_rate,business_id,site_id)
      VALUES (${uuid()},${A.T},1,now(),now(),${id},1,${ACASH},1,0,1,'XTS',1,${BA},${SA})`);});
  o.definer_without_flag=noflag;ok(noflag===R.guard,'the definer without the engine flag: 55000 JOURNAL_ENGINE_ONLY');
  o.definer_line_without_flag=noflagLine;ok(noflagLine===R.guard_line,'the definer without the engine flag cannot add a line: 55000 JOURNAL_ENGINE_ONLY');
  o.owner_line=ownerLine;ok(ownerLine===R.guard_line,'owner insert into fin.journal_line: 55000 JOURNAL_ENGINE_ONLY');
  for(const t of ['fin.journal','fin.journal_line']){const r=await refusal(()=>w`INSERT INTO ${w.unsafe(t)} (id) VALUES (${uuid()})`);o['app_'+t]=r;ok(r.startsWith('42501:'),t+': app role 42501');}
  const u=await refusal(()=>admin`UPDATE fin.journal SET effect_slot='x' WHERE id=${J1}`),dl=await refusal(()=>admin`DELETE FROM fin.journal_line WHERE journal_id=${J1}`);
  o.update=u;o.delete=dl;ok(u==='23514:journal identity is immutable'&&dl==='23514:journal_line identity is immutable','posted journal and lines are append-only');
});

// ======================================================================== period and account
await test('EJ-07',async(o,ok)=>{
  const a=await nw(async()=>post({o:await occ(),slot:'np',at:'2026-03-15T10:00:00Z',lines:pair(ACASH,AREV,'1')}));o.no_period=a.out;
  ok(a.out==='23514:journal_no_period_for_posted_at'&&same(a.changed,{'ops.occurrence':1}),'no period covers posted_at: 23514');
  const b=await nw(async()=>post({o:await occ(),slot:'oe',lines:pair(AEA2,AREV,'1')}));o.other_entity_account=b.out;
  ok(b.out==='23514:journal_line_account_not_in_journal_entity'&&same(b.changed,{'ops.occurrence':1}),'account of another entity: 23514');
  const c=await nw(async()=>post({o:await occ(),slot:'ua',lines:pair(uuid(),AREV,'1')}));o.unknown_account=c.out;
  ok(c.out.startsWith('23503:')&&c.out.includes('journal_line_tenant_id_account_id_fkey')&&same(c.changed,{'ops.occurrence':1}),'unknown account: 23503 by the account FK');
  const d=await nw(async()=>post({o:await occ(),slot:'xa',lines:pair(ABX,AREV,'1')}));o.cross_tenant_account=d.out;
  ok(d.out.startsWith('23503:')&&d.out.includes('journal_line_tenant_id_account_id_fkey')&&same(d.changed,{'ops.occurrence':1}),"another tenant's account: 23503 by the tenant-composite account FK");
  // a CLOSED period and an inactive account, written by the definer under the live marker only inside a rolled-back transaction
  let closed,inactive;
  await rolledBack(async tx=>{const cp=uuid(),ia=uuid();
    await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;
    await tx`INSERT INTO fin.fiscal_period (id,tenant_id,version,created_at,updated_at,entity_id,starts_on,ends_on,state,synthetic_marker_id) VALUES (${cp},${A.T},1,now(),now(),${EA},'2025-12-01','2025-12-31','CLOSED',${MK})`;
    await tx`INSERT INTO fin.account (id,tenant_id,version,created_at,updated_at,entity_id,account_code,account_kind,currency,state,synthetic_marker_id) VALUES (${ia},${A.T},1,now(),now(),${EA},'1999','ASSET',NULL,'INACTIVE',${MK})`;
    await tx`RESET ROLE`;
    closed=await refusal(async()=>tx.savepoint(async s=>post({o:await occ(A.T,s),slot:'cl',at:'2025-12-10T10:00:00Z',lines:pair(ACASH,AREV,'1')},s)));
    inactive=await refusal(async()=>tx.savepoint(async s=>post({o:await occ(A.T,s),slot:'ia',lines:pair(ia,AREV,'1')},s)));});
  o.closed=closed;o.inactive=inactive;
  ok(closed==='23514:journal_period_not_open','CLOSED period: 23514 journal_period_not_open');
  ok(inactive==='23514:journal_line_account_not_active','inactive account: 23514 journal_line_account_not_active');
});

// ======================================================================== business and site on every line
await test('EJ-08',async(o,ok)=>{
  const cases={
    site_of_other_business:[pair(ACASH,AREV,'1',{s:SA3}),'23503:'],
    business_of_other_entity:[pair(ACASH,AREV,'1',{b:BA2,s:SA3}),'23514:journal_line_business_not_in_journal_entity'],
    business_linked_later:[pair(ACASH,AREV,'1',{b:BLATE,s:SLATE}),'23514:journal_line_business_not_in_journal_entity'],
    other_tenant_business:[pair(ACASH,AREV,'1',{b:BB,s:SB}),'23514:journal_line_business_not_in_journal_entity'],
    unknown_site:[pair(ACASH,AREV,'1',{s:uuid()}),'23503:'],
    no_site:[[{...L(ACASH,'DEBIT','1'),site_id:undefined},L(AREV,'CREDIT','1')],R.line],
    no_business:[[{...L(ACASH,'DEBIT','1'),business_id:undefined},L(AREV,'CREDIT','1')],R.line],
  };
  for(const [k,[lines,want]] of Object.entries(cases)){const r=await nw(async()=>post({o:await occ(),slot:'d-'+k,lines}));o[k]=r.out;
    ok(want.endsWith(':')?r.out.startsWith(want):r.out===want,k+': '+want+' (got '+r.out+')');ok(same(r.changed,{'ops.occurrence':1}),k+': no journal or line written');}
  ok(o.site_of_other_business.includes('journal_line_site_of_business_fk'),'a site of another business: refused by journal_line_site_of_business_fk');
  o.dimension_ref=(await admin`SELECT count(*)::int n FROM fin.journal_line WHERE dimension_ref IS NOT NULL`)[0].n;ok(o.dimension_ref===0,'dimension_ref stays NULL');
  o.null_dimension=(await admin`SELECT count(*)::int n FROM fin.journal_line WHERE business_id IS NULL OR site_id IS NULL`)[0].n;ok(o.null_dimension===0,'no line without business and site');
});

// ======================================================================== reversal by link only
await test('EJ-09',async(o,ok)=>{
  const ro=await occ();
  const a=await nw(()=>post({o:ro,slot:'rev',at:'2026-02-03T10:00:00Z',lines:null,original:J1}));o.reversal=a.out;
  ok(/^[0-9a-f-]{36}$/.test(a.out)&&same(a.changed,{'fin.journal':1,'fin.journal_line':2}),'reversal: one journal and the mirrored lines');
  const RV=a.out;
  const [j]=await admin`SELECT original_journal_id=${J1} AS linked, period_id=${PFEB} AS feb FROM fin.journal WHERE id=${RV}`;ok(j?.linked&&j.feb,'reversal names the original, posted in its own period');
  const mirror=(await admin`SELECT bool_and(r.account_id=x.account_id AND r.business_id=x.business_id AND r.site_id=x.site_id AND r.currency=x.currency
      AND r.transaction_amount=x.transaction_amount AND r.fx_rate=x.fx_rate AND r.debit_base=x.credit_base AND r.credit_base=x.debit_base) m, count(*)::int n
    FROM fin.journal_line r JOIN fin.journal_line x ON x.journal_id=${J1} AND x.line_no=r.line_no WHERE r.journal_id=${RV}`)[0];
  o.mirror=mirror;ok(mirror.m===true&&mirror.n===2,'every line mirrored: account, business, site, currency, amount, rate the same, sides swapped');
  const b=await nw(()=>post({o:ro,slot:'rev',at:'2026-02-03T10:00:00Z',lines:null,original:J1}));ok(b.out===RV&&empty(b.changed),'reversal replay: the same journal, nothing written');
  const c=await nw(async()=>post({o:await occ(),slot:'rev2',at:'2026-02-03T10:00:00Z',lines:null,original:J1}));o.second=c.out;
  ok(c.out.startsWith('23505:')&&c.out.includes('journal_one_reversal')&&same(c.changed,{'ops.occurrence':1}),'a second reversal: 23505 journal_one_reversal');
  const d=await nw(async()=>post({o:await occ(),slot:'rev3',lines:null,original:uuid()}));o.unknown=d.out;
  ok(d.out==='23503:journal_reversal_original_unknown'&&same(d.changed,{'ops.occurrence':1}),'unknown original: 23503');
  // another tenant's journal: post one in B, then reverse it from A
  JB=await post({T:B.T,E:EB,o:await occ(B.T),slot:'b1',policy:POLICY_B,lines:pair(ABX,await account(B.T,EB,'4000','INCOME'),'5',{b:BB,s:SB})});
  const e=await nw(async()=>post({o:await occ(),slot:'rev4',lines:null,original:JB}));o.foreign=e.out;
  ok(e.out==='23503:journal_reversal_original_unknown'&&same(e.changed,{'ops.occurrence':1}),"another tenant's journal as original: 23503, as unknown");
  const f=await nw(async()=>post({o:await occ(),slot:'rev5',lines:pair(AREV,ACASH,'100.50'),original:J1}));ok(f.out===R.invalid,'lines and an original together: 23514');
});

// ======================================================================== tenant isolation, synthetic never promoted
await test('EJ-10',async(o,ok)=>{
  o.a=await seen(A.T);o.b=await seen(B.T);ok(o.a.j>0&&o.a.l>0,'the definer in tenant A sees A journals and lines');
  ok(o.b.j===1&&o.b.l===2&&Boolean(JB),"the definer in tenant B sees only B's one journal and its two lines, none of A's");
  const RT=uuid();await admin`INSERT INTO sas.tenant (id,version,created_at,updated_at,name,plan_version_id,state,setup_key,bootstrap_principal_id,bootstrap_fingerprint)
    VALUES (${RT},1,now(),now(),'Synthetic reserved',${H.PLAN},'RESERVED',${'setup-b04ej-r-'+RT.slice(0,6)},${P.maker},${'3'.repeat(64)})`;
  const r=await nw(()=>post({T:RT,o:uuid(),slot:'rt',lines:pair(ACASH,AREV,'1')}));o.reserved=r.out;ok(r.out==='55000:HELD: tenant unknown or not ACTIVE'&&empty(r.changed),'tenant not ACTIVE: 55000');
  const u=await nw(()=>post({T:uuid(),o:uuid(),slot:'ut',lines:pair(ACASH,AREV,'1')}));ok(u.out==='55000:HELD: tenant unknown or not ACTIVE'&&empty(u.changed),'unknown tenant: 55000');
  // marker death: the provisioner role changes shape (the 061 U-06 / b04-s1 F-10 precedent)
  const o3=await occ();
  await admin.unsafe('ALTER ROLE c10_synthetic_provisioner LOGIN');
  try{
    o.dead=(await admin`SELECT foundation.live_synthetic_marker() m`)[0].m===null;ok(o.dead,'marker dead');
    const x=await nw(()=>post({o:o3,slot:'dead',lines:pair(ACASH,AREV,'1')}));o.dead_post=x.out;ok(x.out===R.unarmed&&empty(x.changed),'dead marker: the engine refuses 55000, nothing written');
    const y=await nw(()=>post({o:O1,lines:pair(ACASH,AREV,'100.50')}));ok(y.out===R.unarmed,'dead marker: even a replay is refused');
    o.dead_seen=await seen(A.T);ok(o.dead_seen.j===0&&o.dead_seen.l===0,'dead marker: no journal or line visible to the definer');
  }finally{await admin.unsafe('ALTER ROLE c10_synthetic_provisioner NOLOGIN');}
  o.again=await seen(A.T);ok(o.again.j===o.a.j&&o.again.l===o.a.l,'marker live again: visible again');
  // a copied / restored database: the marker attested for another database oid (simulated, rolled back)
  await rolledBack(async tx=>{
    await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE foundation.synthetic_isolation_marker SET database_oid=0`;await tx`SET LOCAL session_replication_role=origin`;
    o.copied_live=(await tx`SELECT foundation.live_synthetic_marker() m`)[0].m;
    o.copied_post=await refusal(()=>tx.savepoint(s=>post({o:o3,slot:'copy',lines:pair(ACASH,AREV,'1')},s)));
    o.copied_seen=await see(tx,A.T);});
  ok(o.copied_live===null&&o.copied_post===R.unarmed,'copied database: no live marker, the engine refuses 55000');
  ok(o.copied_seen?.j===0&&o.copied_seen?.l===0,'copied database: no journal or line visible to the definer');
  ok((await admin`SELECT foundation.live_synthetic_marker() m`)[0].m===MK,'the marker is live again after the rollback');
});

// ======================================================================== rollback and isolation level
await test('EJ-11',async(o,ok)=>{
  const before=await census();let inner;
  await rolledBack(async tx=>{inner=await post({o:await occ(A.T,tx),slot:'rb',lines:pair(ACASH,AREV,'3')},tx);
    o.inside=(await tx`SELECT count(*)::int n FROM fin.journal WHERE id=${inner}`)[0].n;});
  o.changed=delta(before,await census());ok(o.inside===1&&empty(o.changed),'a posting in a transaction that fails later leaves nothing');
  const rr=await nw(()=>admin.begin('isolation level repeatable read',async tx=>post({o:uuid(),slot:'rr',lines:pair(ACASH,AREV,'1')},tx)));o.repeatable_read=rr.out;
  ok(rr.out.startsWith('C1E03:')&&empty(rr.changed),'REPEATABLE READ refused before any write');
});

// ======================================================================== request shape
await test('EJ-12',async(o,ok)=>{
  const o4=await occ();
  const cases={
    effect_kind:[{kind:'bad kind!',lines:pair(ACASH,AREV,'1')},R.invalid],effect_slot:[{slot:'',lines:pair(ACASH,AREV,'1')},R.invalid],
    no_policy:[{policy:null,lines:pair(ACASH,AREV,'1')},R.invalid],
    side:[{lines:[{...L(ACASH,'DEBIT','1'),side:'debit'},L(AREV,'CREDIT','1')]},R.line],
    currency:[{lines:[L(ACASH,'DEBIT','1',{cur:'xts'}),L(AREV,'CREDIT','1',{cur:'xts'})]},R.line],
    negative:[{lines:[L(ACASH,'DEBIT','-1'),L(AREV,'CREDIT','-1')]},R.line],
    exponent:[{lines:[L(ACASH,'DEBIT','1e2'),L(AREV,'CREDIT','100')]},R.line],
    rate:[{lines:[L(ACASH,'DEBIT','1',{fx:'abc'}),L(AREV,'CREDIT','1')]},R.line],
    not_object:[{lines:[1,2]},R.line],not_array:[{lines:{a:1}},R.two],short:[{lines:[]},R.two],
    bad_uuid:[{lines:[{...L(ACASH,'DEBIT','1'),account_id:'not-a-uuid'},L(AREV,'CREDIT','1')]},R.line],
    too_many_places:[{lines:[L(ACASH,'DEBIT','1.0000000000004'),L(AREV,'CREDIT','1.0000000000004')]},R.line],
    too_many_digits:[{lines:[L(ACASH,'DEBIT','1'.repeat(27)),L(AREV,'CREDIT','1'.repeat(27))]},R.line],
    rate_places:[{lines:[L(ACASH,'DEBIT','1',{fx:'1.0000000000001'}),L(AREV,'CREDIT','1')]},R.line],
    zero_amount:[{lines:[L(ACASH,'DEBIT','0'),L(AREV,'CREDIT','0')]},'23514:'],
  };
  for(const [k,[q,want]] of Object.entries(cases)){const r=await nw(()=>post({o:o4,slot:'q-'+k,...q}));o[k]=r.out;
    ok(want.endsWith(':')?r.out.startsWith(want):r.out===want,k+': '+want+' (got '+r.out+')');ok(empty(r.changed),k+': nothing written');}
  ok(o.zero_amount?.includes('"journal_line_one_side"'),'zero amounts: refused by journal_line_one_side');
});

notRun('EJ-13','The engine is private (no command, no K-1 / K-5 row, no FIN_JOURNAL effect kind yet), so the H-21.5 items that belong to the public writer that calls it are proven with that writer: one audit row per command, authorization before field refusal, stock movement and journal in one transaction through one writer per effect, no negative stock without a setting, FEFO when tracked and the moving-average worked example. Known for that writer (review of #337, S1): 084 check_b04_journal_balanced is a SECURITY INVOKER deferred constraint trigger, so it runs at COMMIT as the session role; a writer called by an app role needs a K-3 handover of that check to a definer checker (the 098 / 103 api._check_* precedent) before its first commit; every EJ case here commits as the cluster owner.',
  ['E2 stock movement writer (card #170) calling api._post_native_journal in the same transaction','E4 ConfirmReceipt Dr Inventory / Cr GRNI (card #172) with its K-1 / K-5 rows and the FIN_JOURNAL effect kind','E7 TR-D lot / expiry with FEFO (card #175)']);

await finish('b04_ej_postgres');
