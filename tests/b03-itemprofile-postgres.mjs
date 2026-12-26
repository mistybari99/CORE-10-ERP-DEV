// Center K-133 (Owner approval E-125, 2026-12-22): mdm.business_item_profile, C-311 SetBusinessItemProfile (api.set_business_item_profile,
// K-1 HELD at birth) and the internal resolver api._item_profile_at (migrations/NNN_b03_business_item_profile.sql). CLAUDE-DUET-MST-BUILD-01.
// PostgreSQL suite on the synthetic UI harness, copied below from ui/tests/lib-ui.mjs because a B03 suite imports only frozen run inputs and
// src/ (signed ES256 subject bound with api.bind_subject). SYNTHETIC ONLY: a throwaway
// database, synthetic principals, units, items and businesses, a synthetic signing key; nothing here is a deployment value or a secret.
// The database is migrated through the whole chain INCLUDING the business item profile migration by the caller (tools/migrate.py order).
// Test ids follow K-133 section 6 where they apply before E2 exists (IP-02/03/05/12/13/14 engine halves wait for E2):
//   IP-15a K-1: HELD at birth, opened by its own migration (C-311); put back on hold for one rolled back transaction the writer refuses
//          55000 SET_BUSINESS_ITEM_PROFILE_HELD even for a granted member; no row.
//   IP-15b promotion only through iam._promote_grantable_action (K-130): one history row; c10_app_writer cannot promote, and nobody twice.
//   IP-02  the same item is INVENTORY + stock in business 1 and an ASSET (EQUIPMENT) in business 2; the resolver returns each.
//   IP-03  the resolver: no profile, or an instant before revision 1 -> 55000 ITEM_PROFILE_MISSING (no silent default).
//   IP-04  compatibility matrix: every forbidden pair refused with its name (23514), held branches refused (55000), nothing written.
//   IP-05  a successor that changes class, stock keeping or stock unit -> 55000 CLASS_CHANGE_HELD; a same-class successor is revision 2.
//   IP-06  the revision in force at an instant: before revision 2's start the resolver returns revision 1, after it revision 2.
//   IP-07  idempotency: the same key and payload replays the same result (replayed = true, one receipt); a changed payload or another
//          actor with the same key -> 23505; roles in another order are the same request; a stale expected_revision -> 23514.
//   IP-08  isolation: a business or an item of another tenant is refused (42501 / 23503); the app role reads no profile row.
//   IP-09  authorization before field refusal: a member without the grant gets 42501 even for an invalid request; the root Owner without the
//          action grant is refused (reading never gives writing); a grant at the root only does not admit a business-scope write; a grant in one
//          business does not admit a write in a sibling business of the same tenant (zero rows written), while the same actor writes its own.
//   IP-10  no direct INSERT (even the superuser is refused by the producer guard), UPDATE or DELETE; one audit row per command.
//   IP-11  effective_from: strict ISO with an offset, live (not more than 5 s in the past), at most 366 days ahead, after the previous revision.
//   IP-13  units: the stock unit must be the item's base unit; a purchase or sales unit needs a published conversion in force.
//   IP-14  suspend: SUSPENDED carries the previous settings; the resolver then refuses 55000 ITEM_PROFILE_SUSPENDED; earlier instants keep
//          the ACTIVE revision; suspending twice is refused; a new ACTIVE revision resumes.
//   IP-16  every row carries this database's live synthetic marker.
// CLI: node tests/b03-itemprofile-postgres.mjs [local] <socket-dir> <database>   -> one receipt JSON {b03_itemprofile_postgres, failed, tests}
import {readdirSync} from 'node:fs';
import {createHash, generateKeyPairSync, randomUUID as uuid} from 'node:crypto';
import postgres from 'postgres';
import {SignJWT, importJWK} from 'jose';
import {seedPlan, world} from './lib-settings-flow.mjs';
import {provisionIsolation, syntheticRoot, platformGrant} from './lib-synthetic-root.mjs';
import {makeFixtures} from './lib-pg-fixtures.mjs';

const args = process.argv.slice(2); if (args[0] === 'local') args.shift();   // tests/postgres.py B03 runner form: local <socket-dir> <database>
const [socketDir, database] = args;
if (!socketDir || !database) throw new Error('usage: [local] <socket-dir> <database>');
// ---- Harness: the uiHarness of ui/tests/lib-ui.mjs, copied byte for byte apart from the import paths (a B03 suite imports only the frozen
// run inputs tests/lib-settings-flow.mjs, tests/lib-synthetic-root.mjs, tests/lib-pg-fixtures.mjs and src/; Q04a review round 1 S2).
const fmt=e=>e?.code?`${e.code}:${e.message}`:String(e?.message??e);
const refusal=async f=>{try{await f();return 'OK';}catch(e){return fmt(e);}};
const one=r=>r[0];
async function uiHarness(tag,names,{socketDir,database}){
  const admin=postgres({host:socketDir,user:'postgres',database,max:4,onnotice:()=>{}});
  const run=uuid().slice(0,8),W=`c10_${tag}_w_${run}`;
  await admin.unsafe(`CREATE ROLE ${W} LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE IN ROLE c10_app_writer`);
  const w=postgres({host:socketDir,user:W,database,max:4,onnotice:()=>{}});
  const P=Object.fromEntries(['maker','cfg','rev1','rev2','evaluator','setter',...names].map(n=>[n,uuid()]));const PLAN=uuid();
  // Provider subjects are synthetic UUIDs (the production verifier accepts only UUID subjects with a session id).
  const SUBJ={};const S=k=>(SUBJ[k]??=uuid());
  let nk=0;const key=t=>`${tag}-${t}-${run}-${++nk}`;
  const ISS='https://synthetic-idp.invalid/auth/v1',AUD='authenticated',KID=`${tag}-${run}`;
  const {privateKey,publicKey}=generateKeyPairSync('ec',{namedCurve:'P-256'});const j=publicKey.export({format:'jwk'});
  const signKey=await importJWK({...privateKey.export({format:'jwk'}),alg:'ES256'},'ES256');
  const token=async k=>new SignJWT({session_id:uuid()}).setProtectedHeader({alg:'ES256',kid:KID}).setIssuer(ISS).setAudience(AUD)
    .setSubject(S(k)).setIssuedAt().setExpirationTime('30m').sign(signKey);
  const bearer=async k=>'Bearer '+await token(k);
  // The adapter's verifier: the database re-verifies the signed token in api.bind_subject; this only names the claimed subject.
  const verify=async authorization=>{try{const t=authorization.replace(/^Bearer /,'');return JSON.parse(Buffer.from(t.split('.')[1],'base64url').toString()).sub??null;}catch{return null;}};
  const as=(k,f,conn=w)=>conn.begin(async tx=>{await tx`SELECT * FROM api.bind_subject(${await token(k)})`;return f(tx);});
  const census=async()=>{const rows=await admin`SELECT n.nspname||'.'||c.relname AS t,
      (xpath('/row/c/text()',query_to_xml(format('SELECT count(*) AS c FROM %I.%I',n.nspname,c.relname),false,true,'')))[1]::text::bigint AS n
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE c.relkind IN ('r','p') AND n.nspname NOT IN ('pg_catalog','information_schema','pg_toast')`;
    return Object.fromEntries(rows.map(r=>[r.t,Number(r.n)]));};
  const delta=(a,b)=>{const d={};for(const k of new Set([...Object.keys(a),...Object.keys(b)])){if(k==='iam.subject_binding')continue;
    const x=(b[k]??0)-(a[k]??0);if(x)d[k]=x;}return d;};
  const OUT={};
  const test=async(id,f)=>{const obs={},fails=[];const ok=(c,l)=>{if(!c)fails.push(l);};
    try{await f(obs,ok);}catch(e){fails.push('exception: '+fmt(e));}
    OUT[id]={status:fails.length?'FAIL':'PASS',observed:obs,...(fails.length?{failed:fails}:{})};};
  const setup=async(worlds)=>{
    await seedPlan(admin,P,PLAN,Object.fromEntries(Object.keys(P).map(k=>[k,S(k)])));
    const out={};for(const [wname,members] of Object.entries(worlds))out[wname]=await world(admin,P,PLAN,`${tag}-${wname}`,members);
    await admin`INSERT INTO iam.subject_trust_key (issuer,audience,kid,algorithm,public_x,public_y)
      VALUES (${ISS},${AUD},${KID},'ES256',${Buffer.from(j.x,'base64url')},${Buffer.from(j.y,'base64url')})`;
    return out;};
  // NORMAL resource mode (as tests/lib-b03.mjs normalMode): synthetic platform root, two-reviewer resource policy, one evaluation below quota.
  const ENV='synthetic-dev',PROV='synthetic-provider',PROJ='proj-'+tag;
  const normalMode=async()=>{
    const [{m:pre}]=await admin`SELECT foundation.live_synthetic_marker() AS m`;
    const marker=pre??await provisionIsolation(admin,database);const root=await syntheticRoot(admin);
    for(const [k,c] of [['cfg','ConfigureResourcePolicy'],['rev1','ReviewAction'],['rev2','ReviewAction'],['evaluator','EvaluateResourceBudget'],['setter','SetResourceMode']])
      await platformGrant(admin,root,{principal:P[k],capability:c,tenant:null});
    const rq=one(await as('cfg',tx=>tx`SELECT * FROM api.request_resource_policy(${S('cfg')},60,80,90,60,2,${new Date(Date.now()+3_600_000)},${key('req')})`));
    for(const rv of ['rev1','rev2'])await as(rv,tx=>tx`SELECT * FROM api.review_resource_policy(${S(rv)},${rq.request_id},'APPROVE','reviewed')`);
    await as('cfg',tx=>tx`SELECT * FROM api.apply_resource_policy(${S('cfg')},${rq.request_id})`);
    await admin`INSERT INTO sas.resource_project_binding (id,environment,provider,project_ref,isolation_marker_id,recorded_at) VALUES (${uuid()},${ENV},${PROV},${PROJ},NULL,now())`;
    await as('evaluator',async tx=>{const at=new Date(Date.now()-1000),id=uuid(),b=Buffer.from(JSON.stringify({project:PROJ,fixture:uuid()}));
      await admin`INSERT INTO sas.resource_measurement_evidence (id,environment,provider,project_ref,content_hash,media_type,object_bytes,isolation_marker_id,recorded_at)
        VALUES (${id},${ENV},${PROV},${PROJ},${createHash('sha256').update(b).digest('hex')},'application/json',${b},NULL,now())`;
      const mx=[{metric_key:'storage',measurement_status:'MEASURED',unit:'bytes',window_start:new Date(at.getTime()-1_800_000).toISOString(),
        window_end:new Date(at.getTime()-500).toISOString(),evidence_ref:id,usage:'10',quota:'100'}];
      return tx`SELECT * FROM api.evaluate_resource_budget(${S('evaluator')},${ENV},${PROV},${PROJ},${at},${tx.json(mx)},${key('eval')})`;});
    const [b]=await admin`SELECT id FROM sas.resource_budget WHERE project_ref=${PROJ} ORDER BY created_at DESC LIMIT 1`;
    await as('setter',tx=>tx`SELECT * FROM api.set_resource_mode(${S('setter')},${b.id},'NORMAL','synthetic UI suite: optional work admitted',0,${key('mode')})`);
    return {marker,env:ENV,provider:PROV,project:PROJ};};
  // Profile catalog (deployment-owned, no writer: 043 B-3), as tests/b02-profile-activation-postgres.mjs seeds it: two READY profile versions,
  // one ACTIVE business with its entity and BUSINESS scope, one PUBLISHED pack whose proof receipt is not a PASS (B-15 stands).
  const profileCatalog=async(A,tag)=>{
    const PROFILE={basic:uuid(),pharmacy:uuid()};
    const prof=(id,k,req)=>admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${id},1,now(),now(),${k},
      ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2026-01-01T00:00:00Z',
        parameters:{profile_key:k,required_methods:req,conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:uuid()}})},'READY')`;
    await prof(PROFILE.basic,'synthetic-basic-shop',[]);await prof(PROFILE.pharmacy,'synthetic-pharmacy',['cap.alpha']);
    const E=uuid(),since=new Date(A.vf.getTime()),BZ=uuid();
    await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
      VALUES (${E},${A.T},1,now(),now(),'Synthetic legal name',NULL,'BDT','ACTIVE',${'legal-'+tag},'BD',${since})`;
    await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${uuid()},${A.T},'ENTITY',${E},${since})`;
    await admin.begin(async tx=>{
      await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key) VALUES (${BZ},${A.T},1,now(),now(),'Synthetic shop',${PROFILE.basic},'ACTIVE',${'setup-'+tag})`;
      await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to) VALUES (${uuid()},${A.T},1,now(),now(),${BZ},${E},${since},NULL)`;
      await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from,valid_to) VALUES (${uuid()},${A.T},'BUSINESS',${E},${BZ},${since},NULL)`;});
    const {seedEvidence}=makeFixtures(admin,P.maker);
    const proof=await seedEvidence(A.T,A.R,A.vf,{key:tag+'-pack-proof',body:'{"proof":"not-run"}'});
    const PACK=uuid();
    await admin`INSERT INTO pro.pack_version (id,tenant_id,version,created_at,updated_at,pack_key,revision,definition,proof_ref,state,proof_ref_kind)
      VALUES (${PACK},${A.T},1,now(),now(),'synthetic-pos-pack',1,${admin.json({family:'PACK',schema_version:'pack.v1',artifact_hash:'f'.repeat(64),effective_from:'2026-01-01T00:00:00Z',
        parameters:{pack_key:'synthetic-pos-pack',action_keys:['cap.beta'],required_pack_ids:[],exclusive_pack_ids:[],proof_id:proof.receipt}})},${proof.receipt},'PUBLISHED','aud.evidence_receipt')`;
    return {PROFILE,business:BZ,pack:PACK};};
  const finish=async(receiptKey)=>{await w.end();await admin.end();
    const failed=Object.entries(OUT).filter(([,v])=>v.status!=='PASS').map(([k])=>k);
    console.log(JSON.stringify({[receiptKey]:failed.length?'fail':'pass',failed,tests:OUT},null,1));
    return failed.length===0;};
  // The same synthetic key as server trust (for a live local server: /api/v1/session verifies it before listing workspaces).
  const trust={issuer:ISS,audience:AUD,algorithm:'ES256',publicKeys:{keys:[{...j,kid:KID,alg:'ES256',use:'sig'}]}};
  // The DEMO environment marker (MC04 DEMO-ENV-r1 until the Lead's registry exists): this database's live synthetic isolation marker,
  // provisioned as the merged suites do it (tests/lib-synthetic-root.mjs). The console refuses every command without it (UI-06).
  const demoMarker=async()=>{const [{m}]=await admin`SELECT foundation.live_synthetic_marker() AS m`;return m??await provisionIsolation(admin,database);};
  return {admin,w,P,PLAN,S,key,token,bearer,verify,as,census,delta,test,setup,finish,normalMode,profileCatalog,demoMarker,OUT,run,trust};
}


const FILE = readdirSync(new URL('../migrations/', import.meta.url)).find(f => /^[0-9]{3}_b03_business_item_profile\.sql$/.test(f));
const NUM = FILE ? FILE.slice(0, 3) : null;
const ACT = 'SetBusinessItemProfile';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const iso = (ms = 0) => new Date(Date.now() + ms).toISOString();

const H = await uiHarness('k133', ['setter', 'setter2', 'rootonly', 'nogrant', 'bsetter'], {socketDir, database});
const {P, S, as, census, delta, test, setup, finish, key, w, admin} = H;
const set = (who, tenant, req, k = key('p')) => as(who, async tx => (await tx`SELECT * FROM api.set_business_item_profile(${S(who)}, ${tenant}::uuid, ${tx.json(req)}, ${k})`)[0]);
const trySet = (who, tenant, req, k) => refusal(() => set(who, tenant, req, k));
const resolve = (tenant, biz, item, at, ctx = tenant) => admin.begin(async tx => { await tx`SELECT set_config('c10.aud_tenant', ${ctx ?? ''}, true)`;
    await tx`SET LOCAL ROLE c10_definer`;
    return (await tx`SELECT (api._item_profile_at(${tenant}::uuid, ${biz}::uuid, ${item}::uuid, ${at}::timestamptz)).*`)[0]; });
const tryResolve = (...a) => refusal(() => resolve(...a));
const rows = (tenant, biz, item) => admin`SELECT revision::int, state, accounting_class, can_stock, roles FROM mdm.business_item_profile
    WHERE tenant_id=${tenant} AND business_id=${biz} AND item_id=${item} ORDER BY revision`;

let ok = false;
try {
    const {A, B} = await setup({A: ['maker', 'setter', 'setter2', 'rootonly', 'nogrant'], B: ['bsetter']});
    await H.normalMode();
    const {business: BZ1} = await H.profileCatalog(A, 'k133');
    // a second business of tenant A and one of tenant B, as the harness's profile catalog writes its business (fixture rows)
    const business = async (T, vf, name, tag) => {
        const [e] = await admin`SELECT id FROM org.legal_entity WHERE tenant_id=${T} ORDER BY created_at LIMIT 1`;
        let E = e?.id;
        if (!E) { E = crypto.randomUUID();
            await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
              VALUES (${E},${T},1,now(),now(),'Synthetic legal name',NULL,'BDT','ACTIVE',${'legal-' + tag},'BD',${vf})`;
            await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${crypto.randomUUID()},${T},'ENTITY',${E},${vf})`; }
        const [pv] = await admin`SELECT profile_version_id AS p FROM org.business WHERE profile_version_id IS NOT NULL LIMIT 1`;
        const id = crypto.randomUUID();
        await admin.begin(async tx => {
            await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key) VALUES (${id},${T},1,now(),now(),${name},${pv.p},'ACTIVE',${'setup-' + tag})`;
            await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to) VALUES (${crypto.randomUUID()},${T},1,now(),now(),${id},${E},${vf},NULL)`;
            await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from,valid_to) VALUES (${crypto.randomUUID()},${T},'BUSINESS',${E},${id},${vf},NULL)`; });
        return id;
    };
    const BZ2 = await business(A.T, A.vf, 'Synthetic paint and hardware', 'k133-b2');
    const BZB = await business(B.T, B.vf, 'Synthetic other tenant shop', 'k133-bb');
    const scopeOf = async (T, b) => (await admin`SELECT id FROM iam.scope_registry WHERE tenant_id=${T} AND scope_kind='BUSINESS' AND business_id=${b}`)[0].id;
    const grantAt = async (W, who, scope) => admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,
        amount_cap,valid_from,valid_to,revoked_at,effect) VALUES (${crypto.randomUUID()},${W.T},1,${W.vf},${W.vf},${W.m[who]},${ACT},${scope},NULL,NULL,${W.vf},NULL,NULL,'ALLOW')`;
    for (const b of [BZ1, BZ2]) await grantAt(A, 'setter', await scopeOf(A.T, b));
    await grantAt(A, 'setter2', await scopeOf(A.T, BZ2));
    await grantAt(B, 'bsetter', await scopeOf(B.T, BZB));
    await A.grant('rootonly', ACT);
    // units, items and one item-specific conversion, through the system's own writers (RegisterItem, PublishConversion at the root)
    await A.grant('setter', 'RegisterItem'); await A.grant('setter', 'PublishConversion'); await B.grant('bsetter', 'RegisterItem');
    const U = {};
    for (const [c, d, p] of [['kg', 'MASS', 3], ['g', 'MASS', 0], ['pc', 'COUNT', 0], ['box', 'COUNT', 0]])
        U[c] = (await admin`SELECT api._publish_synthetic_unit(${A.T}::uuid, ${c}, ${d}, ${p}::integer) AS id`)[0].id;
    const UB = (await admin`SELECT api._publish_synthetic_unit(${B.T}::uuid, 'kg', 'MASS', 3) AS id`)[0].id;
    const item = async (who, T, name, kind, uom) => (await as(who, tx => tx`SELECT * FROM api.register_item(${S(who)}, ${T}::uuid,
        ${tx.json({item_name: name, item_kind: kind, base_uom_id: uom})}, ${key('i')})`))[0].item_id;
    const flour = await item('setter', A.T, 'Synthetic flour', 'GOODS', U.kg);
    const mixer = await item('setter', A.T, 'Synthetic mixer', 'GOODS', U.pc);
    const delivery = await item('setter', A.T, 'Synthetic delivery', 'SERVICE', U.pc);
    const foreign = await item('bsetter', B.T, 'Synthetic other tenant item', 'GOODS', UB);
    await as('setter', tx => tx`SELECT * FROM api.publish_conversion(${S('setter')}, ${A.T}::uuid, ${tx.json({from_uom_id: U.g, to_uom_id: U.kg, numerator: '1',
        denominator: '1000', rounding: 'HALF_EVEN', effective_from: iso(-1000)})}, ${key('c')})`);
    const stock = (b, it, over = {}) => ({business_id: b, item_id: it, expected_revision: 0, effective_from: iso(500), roles: ['RAW_MATERIAL'],
        can_buy: true, can_sell: false, can_stock: true, can_manufacture: false, can_rent: false, can_maintain: false, accounting_class: 'INVENTORY',
        tracking_mode: 'BULK', expiry_required: false, valuation_method: 'MOVING_AVERAGE', negative_stock_allowed: false,
        stock_uom_id: U.kg, purchase_uom_id: U.kg, sales_uom_id: U.kg, ...over});
    const equipment = (b, it, over = {}) => stock(b, it, {roles: ['EQUIPMENT'], can_stock: false, accounting_class: 'ASSET', can_maintain: true,
        stock_uom_id: U.pc, purchase_uom_id: U.pc, sales_uom_id: U.pc, ...over});

    const OPEN = '211';   // the migration that opened the command (C-311)
    const registry = async () => (await admin`SELECT state, handler, handler_migration FROM iam.grantable_action WHERE action_key=${ACT}`)[0];
    const history = async () => (await admin`SELECT from_state||':'||from_migration||'->'||to_state||':'||to_migration AS r FROM iam.grantable_action_history WHERE action_key=${ACT}`).map(x => x.r);

    await test('IP-15a', async (o, ok) => {
        o.file = FILE ?? 'absent'; ok(!!FILE, 'migrations/NNN_b03_business_item_profile.sql exists');
        o.registry = await registry(); o.history = await history();
        ok(o.registry?.state === 'SUPPORTED' && o.registry.handler === 'set_business_item_profile' && o.registry.handler_migration === OPEN
            && JSON.stringify(o.history) === JSON.stringify([`HELD:${NUM}->SUPPORTED:${OPEN}`]), 'K-1 HELD at birth, opened once, by its own migration');
        // the hold itself: the row as it was at birth, for one transaction that is rolled back; the writer is asked by the granted member inside it
        const signed = await H.token('setter');
        o.held = await refusal(() => admin.begin(async tx => {
            await tx`ALTER TABLE iam.grantable_action DISABLE TRIGGER preserve_grantable_action`;
            await tx`UPDATE iam.grantable_action SET state='HELD', handler_migration=${NUM} WHERE action_key=${ACT}`;
            await tx`ALTER TABLE iam.grantable_action ENABLE TRIGGER preserve_grantable_action`;
            await tx`SET LOCAL ROLE c10_app_writer`;
            await tx`SELECT * FROM api.bind_subject(${signed})`;
            await tx`SELECT * FROM api.set_business_item_profile(${S('setter')}, ${A.T}::uuid, ${tx.json(stock(BZ1, flour))}, ${key('held')})`;
            throw new Error('the writer did not refuse'); }));
        ok(o.held.startsWith('55000:HELD: SET_BUSINESS_ITEM_PROFILE_HELD'), 'the writer refuses while HELD, even for a granted member');
        o.count = (await admin`SELECT count(*)::int AS n FROM mdm.business_item_profile`)[0].n;
        ok(o.count === 0 && (await registry()).state === 'SUPPORTED', 'nothing written, and the row stands as it was');
    });

    await test('IP-15b', async (o, ok) => {
        const promote = (conn, from, to) => refusal(() => conn.begin(tx => tx`SELECT iam._promote_grantable_action(${ACT}, 'set_business_item_profile', ${from}, ${to})`));
        o.app = await promote(w, NUM, '999');
        ok(o.app.startsWith('42501:'), 'the app role cannot promote');
        o.again = [await promote(admin, NUM, '999'), await promote(admin, OPEN, '999')];
        ok(o.again.every(x => x.startsWith('55000:grantable_action_not_held')), 'an open command is not opened a second time');
        ok((await registry()).handler_migration === OPEN && (await history()).length === 1, 'promoted once through the K-130 function, with one history row');
    });

    let r1 = null, r1t = null;
    await test('IP-02', async (o, ok) => {
        const a = stock(BZ1, flour); r1t = a.effective_from;
        r1 = await set('setter', A.T, a);
        o.r1 = {revision: Number(r1.revision), state: r1.state, replayed: r1.replayed};
        ok(Number(r1.revision) === 1 && r1.state === 'ACTIVE' && r1.replayed === false, 'revision 1 in business 1');
        const b = await set('setter', A.T, stock(BZ2, flour, {roles: ['EQUIPMENT'], can_stock: false, accounting_class: 'ASSET', can_buy: true, can_maintain: true}));
        o.r2 = Number(b.revision);
        await sleep(700);
        const p1 = await resolve(A.T, BZ1, flour, iso()), p2 = await resolve(A.T, BZ2, flour, iso());
        o.classes = [p1.accounting_class, p1.can_stock, p2.accounting_class, p2.can_stock];
        ok(JSON.stringify(o.classes) === JSON.stringify(['INVENTORY', true, 'ASSET', false]), 'the same item is stock in one business and an asset in the other');
    });

    await test('IP-03', async (o, ok) => {
        o.none = await tryResolve(A.T, BZ1, mixer, iso());
        o.before = await tryResolve(A.T, BZ1, flour, new Date(Date.parse(r1t) - 1000).toISOString());
        o.other_business = await tryResolve(A.T, BZB, flour, iso());
        o.no_context = await tryResolve(A.T, BZ1, flour, iso(), null);
        o.other_context = await tryResolve(A.T, BZ1, flour, iso(), B.T);
        ok([o.none, o.before, o.other_business, o.no_context, o.other_context].every(x => x === '55000:ITEM_PROFILE_MISSING'),
           'no profile in force, or no / another tenant context under c10_definer (RLS): ITEM_PROFILE_MISSING, never a default');
        o.policies = (await admin`SELECT policyname, coalesce(qual, with_check) AS q FROM pg_catalog.pg_policies WHERE schemaname='mdm' AND tablename='business_item_profile' ORDER BY 1`)
            .map(r => r.policyname + ':' + /live_synthetic_marker/.test(r.q) + ':' + /rls_tenant/.test(r.q));
        ok(JSON.stringify(o.policies) === JSON.stringify(['c10_definer_insert:true:true', 'c10_definer_select:true:true']),
           'both RLS policies need the tenant context and the live synthetic marker (as 061 mdm.unit)');
        o.app = await refusal(() => w.begin(tx => tx`SELECT api._item_profile_at(${A.T}::uuid, ${BZ1}::uuid, ${flour}::uuid, now())`));
        ok(o.app.startsWith('42501:'), 'the app role cannot call the resolver');
    });

    await test('IP-04', async (o, ok) => {
        const c0 = (await admin`SELECT count(*)::int AS n FROM mdm.business_item_profile`)[0].n;
        const cases = {
            stock_asset: [equipment(BZ1, mixer, {can_stock: true}), '23514:item_profile_stock_needs_inventory'],
            inventory_no_stock: [stock(BZ1, mixer, {can_stock: false, stock_uom_id: U.pc, purchase_uom_id: U.pc, sales_uom_id: U.pc}), '23514:item_profile_stock_needs_inventory'],
            asset_not_equipment: [equipment(BZ1, mixer, {roles: ['RAW_MATERIAL'], can_maintain: false}), '23514:item_profile_asset_needs_equipment'],
            sell_not_sellable: [stock(BZ1, mixer, {can_sell: true, stock_uom_id: U.pc, purchase_uom_id: U.pc, sales_uom_id: U.pc}), '23514:item_profile_sell_needs_sellable'],
            rent_not_equipment: [stock(BZ1, mixer, {can_rent: true, stock_uom_id: U.pc, purchase_uom_id: U.pc, sales_uom_id: U.pc}), '23514:item_profile_rent_maintain_need_equipment'],
            maintain_not_equipment: [stock(BZ1, mixer, {can_maintain: true, stock_uom_id: U.pc, purchase_uom_id: U.pc, sales_uom_id: U.pc}), '23514:item_profile_rent_maintain_need_equipment'],
            manufacture_packaging: [stock(BZ1, mixer, {roles: ['PACKAGING'], can_manufacture: true, stock_uom_id: U.pc, purchase_uom_id: U.pc, sales_uom_id: U.pc}), '23514:item_profile_manufacture_needs_material'],
            negative_no_stock: [equipment(BZ1, mixer, {accounting_class: 'EXPENSE', negative_stock_allowed: true}), '23514:item_profile_negative_needs_stock'],
            service_stock: [stock(BZ1, delivery, {stock_uom_id: U.pc, purchase_uom_id: U.pc, sales_uom_id: U.pc}), '23514:item_profile_service_no_stock_or_asset'],
            service_asset: [equipment(BZ1, delivery), '23514:item_profile_service_no_stock_or_asset'],
            serial: [stock(BZ1, mixer, {tracking_mode: 'SERIAL', stock_uom_id: U.pc, purchase_uom_id: U.pc, sales_uom_id: U.pc}), '55000:HELD: TRACKING_MODE_HELD'],
            expiry: [stock(BZ1, mixer, {expiry_required: true, stock_uom_id: U.pc, purchase_uom_id: U.pc, sales_uom_id: U.pc}), '23514:item_profile_expiry_needs_lot'],
            lot_no_stock: [equipment(BZ1, mixer, {tracking_mode: 'LOT'}), '23514:item_profile_lot_needs_stock'],
            manufacture: [stock(BZ1, mixer, {roles: ['SELLABLE'], can_manufacture: true, stock_uom_id: U.pc, purchase_uom_id: U.pc, sales_uom_id: U.pc}), '55000:HELD: MANUFACTURE_CAPABILITY_HELD'],
            fifo: [stock(BZ1, mixer, {valuation_method: 'FIFO', stock_uom_id: U.pc, purchase_uom_id: U.pc, sales_uom_id: U.pc}), '55000:HELD: VALUATION_METHOD_HELD'],
            account: [equipment(BZ1, mixer, {account_override_id: crypto.randomUUID()}), '55000:HELD: ACCOUNT_OVERRIDE_HELD'],
            variant: [equipment(BZ1, mixer, {variant_id: crypto.randomUUID()}), '55000:HELD: VARIANT_BRANCH_HELD'],
            unknown_role: [equipment(BZ1, mixer, {roles: ['TOOL']}), '23514:item_profile_request_invalid'],
            duplicate_role: [equipment(BZ1, mixer, {roles: ['EQUIPMENT', 'EQUIPMENT']}), '23514:item_profile_request_invalid'],
            extra_key: [equipment(BZ1, mixer, {colour: 'red'}), '23514:item_profile_request_invalid'],
            missing_key: [(({can_buy, ...x}) => x)(equipment(BZ1, mixer)), '23514:item_profile_request_invalid'],
        };
        o.got = {};
        for (const [k, [req, want]] of Object.entries(cases)) { o.got[k] = await trySet('setter', A.T, req); ok(o.got[k].startsWith(want), `${k}: ${want}`); }
        o.written = (await admin`SELECT count(*)::int AS n FROM mdm.business_item_profile`)[0].n - c0;
        ok(o.written === 0, 'no forbidden pair or held branch wrote a row');
        o.expense = await trySet('setter', A.T, equipment(BZ1, mixer, {accounting_class: 'EXPENSE'}));
        ok(o.expense === 'OK', 'EQUIPMENT recorded as EXPENSE is allowed (no money threshold is invented; the choice is per business)');
    });

    let r2t = null;
    await test('IP-05', async (o, ok) => {
        const base = {expected_revision: 1, effective_from: iso(60_000)};
        o.to_asset = await trySet('setter', A.T, stock(BZ1, flour, {...base, roles: ['RAW_MATERIAL', 'EQUIPMENT'], can_stock: false, accounting_class: 'ASSET'}));
        o.to_expense = await trySet('setter', A.T, stock(BZ1, flour, {...base, can_stock: false, accounting_class: 'EXPENSE'}));
        o.stock_unit = await trySet('setter', A.T, stock(BZ1, flour, {...base, stock_uom_id: U.g}));
        ok([o.to_asset, o.to_expense].every(x => x.startsWith('55000:HELD: CLASS_CHANGE_HELD')), 'class or stock-keeping change is held');
        ok(o.stock_unit.startsWith('23514:item_profile_stock_unit_not_base_unit'), 'the stock unit stays the item base unit');
        r2t = base.effective_from;
        const r = await set('setter', A.T, stock(BZ1, flour, {...base, roles: ['RAW_MATERIAL', 'SELLABLE'], can_sell: true, negative_stock_allowed: true}));
        o.revision = Number(r.revision);
        ok(o.revision === 2, 'a same-class successor is revision 2');
        o.rows = (await rows(A.T, BZ1, flour)).map(x => `${x.revision}:${x.state}:${x.accounting_class}`);
        ok(JSON.stringify(o.rows) === JSON.stringify(['1:ACTIVE:INVENTORY', '2:ACTIVE:INVENTORY']), 'revision 1 is kept (history never rewritten)');
    });

    await test('IP-06', async (o, ok) => {
        const mid = new Date(Date.parse(r2t) - 30_000).toISOString(), after = new Date(Date.parse(r2t) + 1000).toISOString();
        o.mid = Number((await resolve(A.T, BZ1, flour, mid)).revision); o.after = Number((await resolve(A.T, BZ1, flour, after)).revision);
        ok(o.mid === 1 && o.after === 2, 'the revision in force at an instant');
    });

    await test('IP-07', async (o, ok) => {
        const k = key('idem'), req = equipment(BZ2, mixer);
        const a = await set('setter', A.T, req, k), b = await set('setter', A.T, req, k);
        o.same = a.profile_id === b.profile_id && a.command_receipt_id === b.command_receipt_id && b.replayed === true && a.replayed === false;
        ok(o.same, 'the same key and payload replay the same result');
        o.receipts = (await admin`SELECT count(*)::int AS n FROM ops.command_receipt WHERE tenant_id=${A.T} AND action_key=${ACT} AND idempotency_key=${k}`)[0].n;
        ok(o.receipts === 1, 'one receipt');
        o.changed = await trySet('setter', A.T, {...req, can_maintain: false}, k);
        ok(o.changed.startsWith('23505:idempotency_key_reused_with_different_payload'), 'changed payload with the same key: 23505');
        o.other_actor = await trySet('setter2', A.T, req, k);
        ok(o.other_actor.startsWith('23505:idempotency_key_reused_by_another_actor'), 'another actor with the same key: 23505');
        const k2 = key('roles'), r1 = await set('setter', A.T, equipment(BZ2, delivery, {roles: ['EQUIPMENT'], accounting_class: 'EXPENSE'}), k2);
        o.roles_set = r1.replayed === false;
        const k3 = key('order'), base3 = stock(BZ2, mixer, {expected_revision: 1, effective_from: iso(90_000), roles: ['SELLABLE', 'EQUIPMENT'],
            can_stock: false, accounting_class: 'ASSET', can_maintain: true, stock_uom_id: U.pc, purchase_uom_id: U.pc, sales_uom_id: U.pc});
        const a3 = await set('setter', A.T, base3, k3), b3 = await set('setter', A.T, {...base3, roles: ['EQUIPMENT', 'SELLABLE']}, k3);
        ok(o.roles_set && b3.replayed === true && b3.profile_id === a3.profile_id, 'roles in another order are the same request (hashed as a set)');
        o.stale = await trySet('setter', A.T, equipment(BZ2, mixer, {expected_revision: 0, effective_from: iso(120_000)}));
        ok(o.stale.startsWith('23514:item_profile_revision_conflict'), 'a stale expected revision is refused');
    });

    await test('IP-08', async (o, ok) => {
        o.foreign_business = await trySet('setter', A.T, stock(BZB, flour));
        ok(o.foreign_business.startsWith('42501:'), 'a business of another tenant is refused as authority');
        o.foreign_item = await trySet('setter', A.T, stock(BZ1, foreign, {expected_revision: 0}));
        ok(o.foreign_item.startsWith('23503:item_unknown'), 'an item of another tenant is unknown');
        o.b_on_a = await trySet('bsetter', A.T, stock(BZ1, mixer));
        ok(o.b_on_a.startsWith('42501:'), 'a member of tenant B is refused on tenant A');
        o.app_read = await refusal(() => w.begin(tx => tx`SELECT count(*) FROM mdm.business_item_profile`));
        ok(o.app_read.startsWith('42501:'), 'the app role has no read on the table');
        o.b_rows = (await admin.begin(async tx => { await tx`SELECT set_config('c10.aud_tenant', ${B.T}, true)`; await tx`SET LOCAL ROLE c10_definer`;
            return (await tx`SELECT count(*)::int AS n FROM mdm.business_item_profile`)[0].n; }));
        o.a_rows = (await admin.begin(async tx => { await tx`SELECT set_config('c10.aud_tenant', ${A.T}, true)`; await tx`SET LOCAL ROLE c10_definer`;
            return (await tx`SELECT count(*)::int AS n FROM mdm.business_item_profile`)[0].n; }));
        ok(o.b_rows === 0 && o.a_rows > 0, 'RLS: tenant B sees none of tenant A\'s rows (tenant A sees its own)');
    });

    await test('IP-09', async (o, ok) => {
        o.nogrant_invalid = await trySet('nogrant', A.T, equipment(BZ1, mixer, {roles: ['TOOL']}));
        ok(o.nogrant_invalid.startsWith('42501:'), 'authorization before field refusal');
        o.owner = await trySet('maker', A.T, equipment(BZ1, delivery, {roles: ['EQUIPMENT'], accounting_class: 'EXPENSE'}));
        ok(o.owner.startsWith('42501:'), 'the root Owner without the action grant is refused (reading never gives writing)');
        o.rootonly = await trySet('rootonly', A.T, equipment(BZ1, mixer));
        ok(o.rootonly.startsWith('42501:'), 'a grant at the root alone does not admit a business-scope write');
        // IR05-K133-01: setter2 holds the grant at BZ2 only; a well-formed request for the sibling BZ1 in the same tenant is refused, nothing written
        const sib = await rows(A.T, BZ1, mixer), before = await census();
        o.sibling = await trySet('setter2', A.T, stock(BZ1, mixer, {expected_revision: sib.length, effective_from: iso(200_000),
            stock_uom_id: U.pc, purchase_uom_id: U.pc, sales_uom_id: U.pc}));
        o.sibling_delta = delta(before, await census());
        o.sibling_rows = (await rows(A.T, BZ1, mixer)).length;
        ok(o.sibling.startsWith('42501:'), 'a grant in one business does not admit a write in a sibling business of the same tenant');
        ok(Object.keys(o.sibling_delta).length === 0 && o.sibling_rows === sib.length, 'no revision, receipt, occurrence or audit row from the refused sibling write');
        o.own = await set('setter2', A.T, {business_id: BZ2, item_id: mixer, expected_revision: (await rows(A.T, BZ2, mixer)).length,
            effective_from: iso(210_000), state: 'SUSPENDED'});
        ok(o.own && o.own.replayed === false, 'the same actor writes in its own business (the refusal is the scope, not the actor)');
    });

    await test('IP-10', async (o, ok) => {
        const [x] = await admin`SELECT * FROM mdm.business_item_profile LIMIT 1`;
        o.insert = await refusal(() => admin`INSERT INTO mdm.business_item_profile SELECT ${crypto.randomUUID()}::uuid, tenant_id, version, created_at, updated_at,
            business_id, item_id, variant_id, revision + 10, effective_from + interval '1 day', state, roles, can_buy, can_sell, can_stock, can_manufacture, can_rent,
            can_maintain, accounting_class, tracking_mode, expiry_required, valuation_method, negative_stock_allowed, stock_uom_id, purchase_uom_id, sales_uom_id,
            account_override_id, id, command_receipt_id, synthetic_marker_id FROM mdm.business_item_profile WHERE id=${x.id}`);
        o.update = await refusal(() => admin`UPDATE mdm.business_item_profile SET can_buy = NOT can_buy WHERE id=${x.id}`);
        o.delete = await refusal(() => admin`DELETE FROM mdm.business_item_profile WHERE id=${x.id}`);
        ok(o.insert.startsWith('55000:HELD: ITEM_PROFILE_PRODUCER_ONLY'), 'direct INSERT refused by the producer guard (superuser too)');
        ok(o.update === '23514:business_item_profile identity is immutable' && o.delete === '23514:business_item_profile identity is immutable',
           'UPDATE and DELETE refused by the history guard (iam.reject_identity_retarget)');
        o.audit = (await admin`SELECT (SELECT count(*) FROM mdm.business_item_profile)::int AS rows,
            (SELECT count(*) FROM aud.audit_record WHERE action_key=${ACT} AND subject_table='mdm.business_item_profile')::int AS audits`)[0];
        ok(o.audit.rows === o.audit.audits, 'one audit row per profile revision');
    });

    await test('IP-11', async (o, ok) => {
        o.past = await trySet('setter', A.T, equipment(BZ1, delivery, {accounting_class: 'EXPENSE', effective_from: iso(-60_000)}));
        o.far = await trySet('setter', A.T, equipment(BZ1, delivery, {accounting_class: 'EXPENSE', effective_from: iso(367 * 86_400_000)}));
        o.no_offset = await trySet('setter', A.T, stock(BZ1, mixer, {effective_from: iso(1000).replace('Z', ''), stock_uom_id: U.pc, purchase_uom_id: U.pc, sales_uom_id: U.pc}));
        o.not_after = await trySet('setter', A.T, stock(BZ1, flour, {expected_revision: 2, effective_from: iso(30_000), roles: ['RAW_MATERIAL', 'SELLABLE'], can_sell: true}));
        ok(o.past.startsWith('23514:effective_time_not_live') && o.far.startsWith('23514:effective_time_not_live'), 'not in the past, at most 366 days ahead');
        o.successor_now_minus = await trySet('setter', A.T, {business_id: BZ2, item_id: flour, expected_revision: 1, effective_from: iso(-2000), state: 'SUSPENDED'});
        ok(o.successor_now_minus.startsWith('23514:effective_time_not_live'), 'a later revision or suspension cannot start even seconds before the clock');
        ok(o.no_offset.startsWith('23514:item_profile_request_invalid'), 'strict ISO with an offset');
        ok(o.not_after.startsWith('23514:effective_time_not_after_previous_revision'), 'later than the previous revision');
    });

    await test('IP-13', async (o, ok) => {
        o.no_conversion = await trySet('setter', A.T, stock(BZ1, flour, {expected_revision: 2, effective_from: iso(200_000), roles: ['RAW_MATERIAL', 'SELLABLE'], can_sell: true,
            purchase_uom_id: U.box}));
        ok(o.no_conversion.startsWith('23514:item_profile_unit_without_conversion'), 'a purchase unit without a published conversion is refused');
        const r = await set('setter', A.T, stock(BZ1, flour, {expected_revision: 2, effective_from: iso(200_000), roles: ['RAW_MATERIAL', 'SELLABLE'], can_sell: true,
            sales_uom_id: U.g}));
        o.with_conversion = Number(r.revision);
        ok(o.with_conversion === 3, 'a sales unit with a published conversion is accepted');
    });

    await test('IP-14', async (o, ok) => {
        const at0 = iso(250_000), sus = iso(300_000);
        o.extra = await trySet('setter', A.T, {business_id: BZ1, item_id: flour, expected_revision: 3, effective_from: sus, state: 'SUSPENDED', can_buy: false});
        ok(o.extra.startsWith('23514:item_profile_request_invalid'), 'a suspension carries no settings');
        const r = await set('setter', A.T, {business_id: BZ1, item_id: flour, expected_revision: 3, effective_from: sus, state: 'SUSPENDED'});
        o.revision = Number(r.revision); o.state = r.state;
        const after = new Date(Date.parse(sus) + 1000).toISOString();
        o.resolve_after = await tryResolve(A.T, BZ1, flour, after);
        o.resolve_before = (await resolve(A.T, BZ1, flour, at0)).state;
        ok(o.revision === 4 && o.state === 'SUSPENDED' && o.resolve_after === '55000:ITEM_PROFILE_SUSPENDED' && o.resolve_before === 'ACTIVE',
           'suspended from its start; earlier instants keep the ACTIVE revision');
        const [s4] = await admin`SELECT can_sell, sales_uom_id FROM mdm.business_item_profile WHERE tenant_id=${A.T} AND business_id=${BZ1} AND item_id=${flour} AND revision=4`;
        ok(s4.can_sell === true && s4.sales_uom_id === U.g, 'the suspension carries the previous settings');
        o.twice = await trySet('setter', A.T, {business_id: BZ1, item_id: flour, expected_revision: 4, effective_from: iso(310_000), state: 'SUSPENDED'});
        ok(o.twice.startsWith('23514:item_profile_already_suspended'), 'suspending twice is refused');
        const resume = await set('setter', A.T, stock(BZ1, flour, {expected_revision: 4, effective_from: iso(320_000), roles: ['RAW_MATERIAL', 'SELLABLE'], can_sell: true}));
        o.resume = Number(resume.revision);
        o.resolve_resumed = (await resolve(A.T, BZ1, flour, iso(321_000))).state;
        ok(o.resume === 5 && o.resolve_resumed === 'ACTIVE', 'a new ACTIVE revision resumes');
        o.nothing = await trySet('setter', A.T, {business_id: BZ1, item_id: delivery, expected_revision: 0, effective_from: iso(1000), state: 'SUSPENDED'});
        ok(o.nothing.startsWith('23514:item_profile_nothing_to_suspend'), 'nothing to suspend without a revision');
    });

    await test('IP-16', async (o, ok) => {
        o.markers = (await admin`SELECT count(*)::int AS n, count(*) FILTER (WHERE synthetic_marker_id = foundation.live_synthetic_marker())::int AS live
            FROM mdm.business_item_profile`)[0];
        ok(o.markers.n > 0 && o.markers.n === o.markers.live, 'every row carries the live synthetic marker');
    });
    ok = true;
} catch (e) {
    H.OUT.setup = {status: 'FAIL', observed: {}, failed: ['exception: ' + (e?.code ? e.code + ':' + e.message : String(e?.message ?? e))]};
}
const passed = await finish('b03_itemprofile_postgres');
process.exit(ok && passed ? 0 : 1);
