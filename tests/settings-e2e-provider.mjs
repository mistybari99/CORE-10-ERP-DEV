// CP07 end-to-end (LOCAL CANDIDATE, unreviewed). Runs ONLY inside the disposable PostgreSQL network namespace next to a real GoTrue (2.199.0).
// Everything application-side is the ACTUAL composition: real GoTrue sign-in (the browser's official client), `composeRuntime` (src/runtime.ts) over a
// RESTRICTED LOGIN role (member of c10_app_writer; no superuser, no BYPASSRLS, no table privilege), the real route, the real api.* functions and the real UI.
// No locally minted JWT and no superuser is used by the application. The administrator connection seeds ONLY principals, memberships, grants and the two
// disclosed Owner-ceremony / audit PRECONDITIONS (the genesis route of the first policy and the evidence receipt of the reviewed artifact). Every request,
// stage, review vote, definition registration and publication request is performed through the restricted application by SIGNED-IN, QUALIFIED USERS
// (CR-B02-MC-CP07-B1B3-REMEDIATION-01 B3): no approval record is created by the administrator, and this half VERIFIES that from the stored chain.
// Control files in /session-browser coordinate the browser driver (tests/settings_e2e_browser.py): proposed -> seeded(seed.json) -> requested(request.json) -> adopted -> adopted-ok -> done.
import assert from 'node:assert/strict';
import {chmod,readFile,stat,writeFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {randomUUID as uuid} from 'node:crypto';
import {createServer as socketServer,connect} from 'node:net';
import {AuthClient} from '@supabase/auth-js';
import postgres from 'postgres';
import {createApp} from '../src/server.ts';
import {readRuntimeConfig,composeRuntime} from '../src/runtime.ts';
import {SETTINGS_ACTION_KEYS as K} from '../src/approval-settings-postgres.ts';
import {makeFixtures} from './lib-pg-fixtures.mjs';
import {seedPlan,world,decideFor,seedGenesisRoute} from './lib-settings-flow.mjs';
import {settingsArtifactBytes} from '../src/approval-settings.ts';

const origin='http://127.0.0.1:9999',DIR='/session-browser',DB='b02_settings_e2e',ACTION='fixture.e2e.purchase';
const SOCKET='/var/run/postgresql/.s.PGSQL.5432',USERS=['proposer','requester','rev1','rev2','publisher','adopter','revoker','outsider'];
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
  const P={maker:uuid(),sign:uuid(),...Object.fromEntries(USERS.map(u=>[u,uuid()]))};
  const PLAN=uuid(),sub=Object.fromEntries(USERS.map(u=>[u,subjects[u]]));
  await seedPlan(admin,P,PLAN,sub);
  const A=await world(admin,P,PLAN,'e2e',['sign',...USERS]);
  for(const a of [K.READ,K.PROPOSE,K.WITHDRAW,K.REGISTER_ACTION])await A.grant('proposer',a);
  for(const a of [K.READ,'RegisterRuleDefinition','PublishPolicy'])await A.grant('requester',a);     // the requester holds request authority, NOT review authority
  for(const k of ['rev1','rev2'])for(const a of [K.READ,'ReviewAction'])await A.grant(k,a);          // independent same-tenant reviewers
  for(const a of [K.READ,K.PUBLISH])await A.grant('publisher',a);
  for(const a of [K.READ,K.ADOPT])await A.grant('adopter',a);
  for(const a of [K.READ,K.REVOKE,K.RESUME])await A.grant('revoker',a);
  await A.grant('sign','pol.genesis.intent');                                                         // the Owner-ceremony principal of the seeded genesis route
  const {seedEvidence}=makeFixtures(admin,P.maker),decide=decideFor(admin,A,P);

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
  rt=composeRuntime(config,{createApp,sql:appSql});
// real provider session client (GoTrue /user), restricted role, no ceremony connection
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
  stage='seed-preconditions';
  const v={id:open[0].id,parameters:open[0].parameters,artifactHash:open[0].artifact_hash,proposalDigest:open[0].proposal_digest};
  // Disclosed preconditions (NOT approvals): the evidence receipt of the reviewed artifact and the Owner-ceremony genesis route that routes the first policy.
  const ev=await seedEvidence(A.T,A.R,A.vf,{key:'e2e-'+uuid().slice(0,6),body:settingsArtifactBytes(v.parameters).toString('utf8')});
  assert.equal(ev.hash,v.artifactHash,'the evidence artifact is exactly the proposed settings artifact');
  await seedGenesisRoute({admin,A,P,decide,ev});
  await writeFile(DIR+'/seed.json',JSON.stringify({proof_id:ev.receipt,artifact_id:ev.artifact,schema_version:'fixture.v1',version_key:'e2e-v1'}));
  await writeFile(DIR+'/seeded','');

  stage='wait-request';
  await wait('requested');
  const reqInfo=JSON.parse(await readFile(DIR+'/request.json','utf8'));
  const refused=async(fn)=>{try{await fn();return 'ALLOWED';}catch(e){return e?.code??e?.message??'ERR';}};
  evidence.vote_negatives={
    outsider:await refused(()=>rt.lifecycle.castReview({authorization:tokens.outsider,tenantId:A.T,requestId:reqInfo.request_id,decision:'APPROVE',reason:'e2e outsider'})),
    requester_own_request:await refused(()=>rt.lifecycle.castReview({authorization:tokens.requester,tenantId:A.T,requestId:reqInfo.request_id,decision:'APPROVE',reason:'e2e self review'})),
    forged_bearer:await refused(()=>rt.lifecycle.castReview({authorization:'Bearer forged',tenantId:A.T,requestId:reqInfo.request_id,decision:'APPROVE',reason:'e2e forged'})),
    proposer_without_review_authority:await refused(()=>rt.lifecycle.castReview({authorization:tokens.proposer,tenantId:A.T,requestId:reqInfo.request_id,decision:'APPROVE',reason:'e2e no authority'}))};
  assert.ok(Object.values(evidence.vote_negatives).every(c=>c!=='ALLOWED'),JSON.stringify(evidence.vote_negatives));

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
  stage='workflow-chain';
  // Independent verification from the STORED chain: two requests (registration, publication), each opened by the signed-in requester and approved by the two
  // signed-in reviewers; every actor decision was minted by the restricted API (NATIVE_PRODUCER); nobody outside the reviewers left a vote; no admin approval.
  const reqs=await admin`SELECT id,action_key,state,requested_by,payload_hash FROM pol.action_request WHERE tenant_id=${A.T} ORDER BY action_key`;
  assert.deepEqual(reqs.map(r=>[r.action_key,r.state]),[['PublishPolicy','APPROVED'],['RegisterRuleDefinition','APPROVED']]);
  assert.ok(reqs.every(r=>r.requested_by===P.requester),'both requests were opened by the signed-in requester');
  const votes=await admin`SELECT d.request_id,d.reviewer_id,d.decision,s.reason_code FROM pol.review_decision d JOIN iam.scope_decision s ON s.tenant_id=d.tenant_id AND s.id=d.review_authority_decision_id WHERE d.tenant_id=${A.T}`;
  assert.equal(votes.length,4);assert.ok(votes.every(x=>x.decision==='APPROVE'&&x.reason_code==='NATIVE_PRODUCER'));
  for(const r of reqs)assert.deepEqual(votes.filter(x=>x.request_id===r.id).map(x=>x.reviewer_id).sort(),[P.rev1,P.rev2].sort(),'each request is approved by exactly the two independent reviewers');
  const rd=await admin`SELECT action_key,reason_code,count(*)::int AS n FROM iam.scope_decision WHERE tenant_id=${A.T} AND principal_id=${P.requester} AND action_key IN ('RegisterRuleDefinition','PublishPolicy') GROUP BY 1,2 ORDER BY 1`;
  assert.deepEqual(rd.map(r=>[r.action_key,r.reason_code]),[['PublishPolicy','NATIVE_PRODUCER'],['RegisterRuleDefinition','NATIVE_PRODUCER']],'the requester authority decisions were all minted by the restricted API');
  assert.ok(rd.every(r=>r.n>=1));
  const [outside]=await admin`SELECT count(*)::int AS n FROM pol.review_decision WHERE tenant_id=${A.T} AND reviewer_id IN (${P.outsider},${P.requester},${P.proposer},${P.publisher})`;
  assert.equal(outside.n,0,'no vote was left by the requester, proposer, publisher or an outsider');
  evidence.workflow={requests:2,approvals:4,reviewers:2,requester_is_not_reviewer:true,admin_created_approvals:0,genesis_route_seeded_precondition:true,evidence_receipt_seeded_precondition:true};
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
