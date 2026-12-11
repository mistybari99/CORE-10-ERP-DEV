// UI thread test harness (ui/workspace): a SYNTHETIC world in a throwaway local database, the same shape as tests/lib-b03.mjs.
// Bootstrap (tenant, root scope, memberships, starting grants, the synthetic platform root and NORMAL resource mode) is FIXTURE setup, exactly
// as every merged suite does it; everything the screens show after that is produced through the system's own api.* commands.
// Tokens are signed with a SYNTHETIC ES256 key pinned in iam.subject_trust_key; every call is bound with api.bind_subject.
import {createHash,generateKeyPairSync,randomUUID as uuid} from 'node:crypto';
import postgres from 'postgres';
import {SignJWT,importJWK} from 'jose';
import {seedPlan,world} from '../../tests/lib-settings-flow.mjs';
import {provisionIsolation,syntheticRoot,platformGrant} from '../../tests/lib-synthetic-root.mjs';

export {uuid};
export const fmt=e=>e?.code?`${e.code}:${e.message}`:String(e?.message??e);
export const refusal=async f=>{try{await f();return 'OK';}catch(e){return fmt(e);}};
export const one=r=>r[0];

export async function uiHarness(tag,names,{socketDir,database}){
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
  const finish=async(receiptKey)=>{await w.end();await admin.end();
    const failed=Object.entries(OUT).filter(([,v])=>v.status!=='PASS').map(([k])=>k);
    console.log(JSON.stringify({[receiptKey]:failed.length?'fail':'pass',failed,tests:OUT},null,1));
    return failed.length===0;};
  // The same synthetic key as server trust (for a live local server: /api/v1/session verifies it before listing workspaces).
  const trust={issuer:ISS,audience:AUD,algorithm:'ES256',publicKeys:{keys:[{...j,kid:KID,alg:'ES256',use:'sig'}]}};
  return {admin,w,P,PLAN,S,key,token,bearer,verify,as,census,delta,test,setup,finish,normalMode,OUT,run,trust};
}
