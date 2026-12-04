// CP07 end-to-end (LOCAL CANDIDATE, unreviewed). Runs ONLY inside the disposable PostgreSQL network namespace next to a real GoTrue (2.199.0).
// Everything application-side is the ACTUAL composition: real GoTrue sign-in (the browser's official client), `composeRuntime` (src/runtime.ts) over a
// RESTRICTED LOGIN role (member of c10_app_writer; no superuser, no BYPASSRLS, no table privilege), the real route, the real api.* functions and the real UI.
// No locally minted JWT and no superuser is used by the application. The administrator connection only seeds principals/grants and performs the
// native independent REVIEW (requests/stages/votes still run on the administrator side; that gap is disclosed in docs/B02_RUNTIME_ROLES.md).
// Control files in /session-browser coordinate the browser driver (tests/settings_e2e_browser.py): proposed -> reviewed(review.json) -> adopted -> adopted-ok -> done.
import assert from 'node:assert/strict';
import {chmod,stat,writeFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {randomUUID as uuid} from 'node:crypto';
import {createServer as socketServer,connect} from 'node:net';
import {AuthClient} from '@supabase/auth-js';
import postgres from 'postgres';
import {createApp} from '../src/server.ts';
import {readRuntimeConfig,composeRuntime} from '../src/runtime.ts';
import {createPolicyLifecycleWriter} from '../src/policy-lifecycle-postgres.ts';
import {SETTINGS_ACTION_KEYS as K} from '../src/approval-settings-postgres.ts';
import {makeFixtures} from './lib-pg-fixtures.mjs';
import {seedPlan,world,makeFlow} from './lib-settings-flow.mjs';

const origin='http://127.0.0.1:9999',DIR='/session-browser',DB='b02_settings_e2e',ACTION='fixture.e2e.purchase';
const SOCKET='/var/run/postgresql/.s.PGSQL.5432',USERS=['proposer','publisher','adopter','revoker','outsider'];
let stage='runtime';
const admin=postgres({path:SOCKET,database:DB,username:'postgres',ssl:false,max:4,connect_timeout:5,onnotice:()=>{}});
const ROLE='c10_e2e_'+uuid().slice(0,8);
let appSql=null,rt=null,app=null,bridge=null;
const wait=async(name,ms=120000)=>{const deadline=Date.now()+ms;
  while(!await stat(DIR+'/'+name).catch(()=>null)){if(Date.now()>=deadline)throw new Error('timeout waiting for '+name);await delay(50);}};
const listen=(server,where)=>new Promise((resolve,reject)=>server.once('error',reject).listen(where,resolve));
try{
  assert.equal(process.version,'v24.22.3');
  stage='credentials';
  let input='';for await(const chunk of process.stdin)input+=chunk;
  const credentials=JSON.parse(input);
  assert.deepEqual(Object.keys(credentials).sort(),[...USERS].sort());

  stage='signup';
  const subjects={},tokens={};
  for(const name of USERS){
    const client=new AuthClient({url:origin,autoRefreshToken:false,persistSession:false,detectSessionInUrl:false,storageKey:'e2e-'+name});
    const up=await client.signUp(credentials[name]);assert.equal(up.error,null);
    const session=await client.signInWithPassword(credentials[name]);assert.equal(session.error,null);
    subjects[name]=session.data.user.id;tokens[name]='Bearer '+session.data.session.access_token;
  }
  assert.equal(new Set(Object.values(subjects)).size,USERS.length);

  stage='seed';
  const P={maker:uuid(),req:uuid(),sign:uuid(),rev1:uuid(),rev2:uuid(),...Object.fromEntries(USERS.map(u=>[u,uuid()]))};
  const PLAN=uuid(),sub=Object.fromEntries(USERS.map(u=>[u,subjects[u]]));
  await seedPlan(admin,P,PLAN,sub);
  const A=await world(admin,P,PLAN,'e2e',['req','sign','rev1','rev2',...USERS]);
  for(const a of [K.READ,K.PROPOSE,K.WITHDRAW,K.REGISTER_ACTION])await A.grant('proposer',a);
  for(const a of [K.READ,K.PUBLISH])await A.grant('publisher',a);
  for(const a of [K.READ,K.ADOPT])await A.grant('adopter',a);
  for(const a of [K.READ,K.REVOKE,K.RESUME])await A.grant('revoker',a);
  await A.grant('sign','pol.genesis.intent');for(const k of ['sign','rev1','rev2','req'])await A.grant(k,'ReviewAction');
  await A.grant('req','RegisterRuleDefinition');await A.grant('req','PublishPolicy');
  const {seedEvidence}=makeFixtures(admin,P.maker);
  const flow=makeFlow({admin,writer:createPolicyLifecycleWriter(admin),rt:null,service:null,tok:null,P,A,ACTION,seedEvidence,K,params:null});

  stage='restricted-role';
  await admin.unsafe(`CREATE ROLE ${ROLE} LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE IN ROLE c10_app_writer`);
  appSql=postgres({path:SOCKET,database:DB,username:ROLE,ssl:false,max:6,connect_timeout:5,onnotice:()=>{}});
  const [who]=await appSql`SELECT current_user::text AS u,(SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname=current_user) AS privileged`;
  assert.deepEqual([who.u,who.privileged],[ROLE,false]);

  stage='compose';
  const keys=await (await fetch(origin+'/.well-known/jwks.json')).json();
  const config=readRuntimeConfig({C10_DATABASE_URL:'postgres://unused',C10_AUTH_ISSUER:origin,C10_AUTH_AUDIENCE:'authenticated',C10_AUTH_ALGORITHM:'ES256',
    C10_AUTH_PUBLIC_KEYS:JSON.stringify(keys),C10_AUTH_API_URL:origin,C10_BROWSER_AUTH_URL:'/auth/v1'});
  assert.ok(config);
  rt=composeRuntime(config,{createApp,sql:appSql}); // real provider session client (GoTrue /user), restricted role, no ceremony connection
  // The action must be registered MONETARY by an authorized principal through the application path (real GoTrue bearer).
  await rt.lifecycle.registerActionSubject({authorization:tokens.proposer,tenantId:A.T,scopeId:A.R,actionKey:ACTION,subjectKind:'MONETARY'});

  stage='serve';
  bridge=socketServer(downstream=>{const upstream=connect(9999,'127.0.0.1');
    downstream.on('error',()=>upstream.destroy());upstream.on('error',()=>downstream.destroy());
    downstream.pipe(upstream).pipe(downstream);downstream.on('close',()=>upstream.destroy());});
  await listen(bridge,DIR+'/provider.sock');await listen(rt.app,DIR+'/shell.sock');
  await chmod(DIR+'/provider.sock',0o666);await chmod(DIR+'/shell.sock',0o666); // the host directory itself is private (0700)
  const evidence={};

  stage='wait-proposal';
  await wait('proposed');
  const rows=await admin`SELECT * FROM api.settings_versions(${subjects.proposer},${A.T}::uuid,${A.R}::uuid,${ACTION}::text,false)`;
  const open=rows.filter(r=>r.state==='PROPOSED');
  assert.equal(open.length,1);
  assert.equal(open[0].parameters.threshold_amount,'2500');assert.equal(open[0].parameters.currency,'XTS');
  assert.equal(open[0].actor_id,P.proposer,'the proposal was recorded by the browser user, resolved from the real GoTrue subject');
  const effectiveBeforeReview=await rt.lifecycle.effective(tokens.proposer,A.T,A.R,ACTION,null);
  assert.equal(effectiveBeforeReview,null,'saved is never effective');
  stage='independent-review';
  const v={id:open[0].id,parameters:open[0].parameters,artifactHash:open[0].artifact_hash,proposalDigest:open[0].proposal_digest};
  const reviewed=await flow.reviewForPublication(v,{leadMs:8000});
  await writeFile(DIR+'/review.json',JSON.stringify({settings_version_id:v.id,approval_id:reviewed.approvalId,rule_definition_id:reviewed.definitionId,proof_id:reviewed.proofId,
    effective_from:reviewed.effFrom.toISOString().replace(/\.\d{3}Z$/,'Z'),schema_version:reviewed.schemaVersion}));
  await writeFile(DIR+'/reviewed','');

  stage='wait-adoption';
  await wait('adopted');
  stage='effective-verified';
  const effective=await rt.lifecycle.effective(tokens.proposer,A.T,A.R,ACTION,null);
  assert.ok(effective);assert.equal(effective.settingsVersionId,v.id);
  assert.deepEqual([effective.parameters.threshold_amount,effective.parameters.currency],['2500','XTS']);
  const denied=async text=>{try{await appSql.unsafe(text);return 'ALLOWED';}catch(e){return e.code;}};
  evidence.application_role={name_is_restricted:true,direct_select:await denied('SELECT 1 FROM pol.settings_adoption'),direct_insert:await denied(`INSERT INTO iam.principal DEFAULT VALUES`)};
  assert.deepEqual([evidence.application_role.direct_select,evidence.application_role.direct_insert],['42501','42501']);
  const [counts]=await admin`SELECT (SELECT count(*) FROM pol.settings_publication) AS pub,(SELECT count(*) FROM pol.settings_adoption) AS adopt`;
  assert.deepEqual([Number(counts.pub),Number(counts.adopt)],[1,1]);
  evidence.effective={version_id_matches_proposal:true,publication:1,adoption:1};
  await writeFile(DIR+'/adopted-ok','');

  stage='wait-done';
  await wait('done',300000);
  stage='history-kept';
  // After suspend / resume / revoke: nothing governs, nothing was deleted, and every event is recorded in order.
  assert.equal(await rt.lifecycle.effective(tokens.proposer,A.T,A.R,ACTION,null),null);
  const ends=await admin`SELECT kind FROM pol.settings_termination ORDER BY seq`;
  assert.deepEqual(ends.map(r=>r.kind),['SUSPEND','RESUME','REVOKE']);
  const [kept]=await admin`SELECT (SELECT count(*) FROM pol.settings_publication) AS pub,(SELECT count(*) FROM pol.settings_adoption) AS adopt`;
  assert.deepEqual([Number(kept.pub),Number(kept.adopt)],[1,1]);
  const [held]=await admin`SELECT count(*) AS n FROM pol.effect_enforcement`;
  evidence.lifecycle={terminations:ends.map(r=>r.kind),history_kept:true,effect_rows:Number(held.n)};
  evidence.users=USERS.length;evidence.real_provider_sessions=true;evidence.application_role_restricted=true;
  console.log(JSON.stringify({tested:'B02-CP07-E2E',node:process.version,...evidence}));
}catch(error){
  if(process.env.C10_DEBUG)console.error(error);
  console.error('B02-CP07-E2E failed at '+stage);process.exitCode=1;
}finally{
  await new Promise(resolve=>bridge?bridge.close(resolve):resolve());
  if(rt)await new Promise(resolve=>rt.app.close(resolve));
  if(appSql)await appSql.end({timeout:5}).catch(()=>{});
  await admin.unsafe(`DROP OWNED BY ${ROLE}`).then(()=>admin.unsafe(`DROP ROLE ${ROLE}`)).catch(()=>{});
  await admin.end({timeout:5});
}
