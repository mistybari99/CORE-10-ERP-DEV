// M046 (migration 046, DRAFT; CR-B02-LEAD-01-SYNTHETIC-FIRST-APPROVAL-REQUEST-01 section C; CR-OWNER-CONFIGURABLE-END-TO-END-20261206-01) on real
// PostgreSQL through an ACTUAL restricted LOGIN role (member of c10_app_writer). One fixture per branch and per switch:
//   unarmed       a fresh database without the M039 isolation marker (Protected DEV / production shape): operational root trust and an
//                 operational platform grant confer nothing; measurement evidence is HELD (B11); every writer refuses uniformly
//   authority     platform-owner branch only: tenant administrator (N/A with authority), wrong capability, TENANT-scoped platform grant,
//                 expired grant, root/witness as actor, unknown subject -> the same 42501
//   not_configured R1 RESOURCE_DEGRADATION has no default: no evaluation, no mode; enforcement reads optional HELD
//   configure     request -> independent platform review (quorum GREATEST(proposed, in force)) -> apply by the requester; reject; stale;
//                 the review window is capped at 30 days and no apply after it (writer and direct insert); an expired request reads EXPIRED
//   evaluate      unknown/stale never zero, hard quota, thresholds on the ACTUAL quota, strict metric shape, evidence bound to its project and
//                 time, no MEASURED metric = UNAVAILABLE, freshness, idempotency
//   mode          SetResourceMode: mandatory expected version, floors (never below the evidence, never on older evidence), unchanged, idempotency
//   newest        the floor is the NEWEST receipt (no cherry-pick of an older one); newer evidence takes effect at once; refresh on a newer
//                 receipt; a mode above the evidence constrains optional work only
//   switch        a policy change re-decides nothing recorded; the same metrics recommend per the version in force at evaluation
//   freshness     receipt freshness at set time and at enforcement time (optional work HELD on stale evidence)
//   evidence_age  evidence recorded earlier than the measurement's freshness window is refused
//   effect        the effect table and the enforcement read (fail closed)
//   db_guard      every writer: forged rows refused, a consistent row accepted; append-only
//   dead_marker   the marker dies (restore / changed provisioner): every writer and reader refuses, enforcement reads no mode
//   roles         application roles execute the public functions only; no table privilege; SECURITY DEFINER census
// SYNTHETIC principals, measurements and evidence in a throwaway DB that this suite arms itself (requires a FRESH, UNARMED database).
// Usage: node tests/b02-resource-mode-postgres.mjs local <unix-socket-dir> <database>
import {createHash, randomUUID as uuid} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import postgres from 'postgres';
import {seedPlan,world} from './lib-settings-flow.mjs';
import {provisionIsolation,syntheticRoot,ceremonyRoot,platformGrant,classification,PROVISIONER} from './lib-synthetic-root.mjs';

const [mode,socketDir,database]=process.argv.slice(2);
if(mode!=='local'||!socketDir||!database)throw new Error('usage: local <socket-dir> <database>');
const admin=postgres({host:socketDir,user:'postgres',database,max:4,onnotice:()=>{}});
const NAMES=['maker','owner','cfg','cfg2','rev1','rev2','rev3','evaluator','setter','steward','late','tscoped','nobody'];
const P=Object.fromEntries(NAMES.map(n=>[n,uuid()]));
const PLAN=uuid();
const run=uuid().slice(0,8),W='c10_rm_w_'+run;
await admin.unsafe(`CREATE ROLE ${W} LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE IN ROLE c10_app_writer`);
const w=postgres({host:socketDir,user:W,database,max:4,onnotice:()=>{}});
const S=k=>'synthetic-'+k;
const refusal=async f=>{try{const r=await f();return typeof r==='string'?r:'OK';}catch(e){return e?.code?`${e.code}:${e.message}`:String(e?.message);}};
const code=async f=>(await refusal(f)).split(':')[0];
const results={};
const MIN=60_000,HOUR=3_600_000;

try {
const [{m:pre}]=await admin`SELECT foundation.live_synthetic_marker() AS m`;
if(pre)throw new Error('this suite needs a fresh, unarmed database');
await seedPlan(admin,P,PLAN);
const A=await world(admin,P,PLAN,'rm',['owner']);
for(const a of ['SetResourceMode','EvaluateResourceBudget','ConfigureResourcePolicy','ReviewAction'])await A.grant('owner',a);   // tenant root grants

// ---- API wrappers (restricted LOGIN role)
let nk=0;const key=t=>`k-${t}-${++nk}`;
const request=(who,o={})=>w`SELECT * FROM api.request_resource_policy(${S(who)},${o.warn??60},${o.restrict??80},${o.critical??90},${o.age??60},${o.reviewers??2},
  ${o.until??new Date(Date.now()+HOUR)},${'key' in o?o.key:key('req')})`.then(r=>r[0]);
const review=(who,req,d='APPROVE',reason='reviewed')=>w`SELECT * FROM api.review_resource_policy(${S(who)},${req},${d},${reason})`.then(r=>r[0]);
const apply=(who,req)=>w`SELECT * FROM api.apply_resource_policy(${S(who)},${req})`.then(r=>r[0]);
const policyRead=who=>w`SELECT * FROM api.resource_policy(${S(who)})`;
// Evidence placeholders E1/E2/E3 resolve to a synthetic evidence object of the evaluated project (made on first use there: evidence is bound
// to its project and time, migration 046 S3).
const evaluate=async(who,metrics,o={})=>{const project=o.project??'proj-1';
  const mx=Array.isArray(metrics)?await Promise.all(metrics.map(async m=>m&&TOKENS.includes(m.evidence_ref)?{...m,evidence_ref:await evidenceFor(project,m.evidence_ref)}:m)):metrics;
  const db=o.db??w;
  return db`SELECT * FROM api.evaluate_resource_budget(${S(who)},${o.env??'synthetic-dev'},${o.provider??'synthetic-provider'},${project},
  ${o.at??o.measuredAt},${db.json(mx)},${'key' in o?o.key:key('eval')})`.then(r=>r[0]);};
const setMode=(who,receipt,m,o={})=>w`SELECT * FROM api.set_resource_mode(${S(who)},${receipt},${m},${'reason' in o?o.reason:'operator decision'},${'v' in o?o.v:0},${'key' in o?o.key:key('mode')})`.then(r=>r[0]);
const status=(who,project='proj-1')=>w`SELECT * FROM api.resource_mode_status(${S(who)},'synthetic-dev','synthetic-provider',${project})`.then(r=>r[0]);
const version=async(project='proj-1')=>Number((await admin`SELECT coalesce(max(version),0) v FROM sas.resource_mode_history WHERE project_ref=${project}`)[0].v);

// ---- measurement fixtures (database owner only; synthetic)
const evidence=async(body,project='proj-1')=>{const id=uuid(),b=Buffer.from(body);
  await admin`INSERT INTO sas.resource_measurement_evidence (id,environment,provider,project_ref,content_hash,media_type,object_bytes,isolation_marker_id,recorded_at)
    VALUES (${id},'synthetic-dev','synthetic-provider',${project},${createHash('sha256').update(b).digest('hex')},'application/json',${b},NULL,now())`;return id;};
const TOKENS=['E1','E2','E3'],EVC={};
const evidenceFor=async(project,tok)=>EVC[project+'/'+tok]??=await evidence(JSON.stringify({project,metric:tok,fixture:uuid()}),project);
const E1='E1',E2='E2',E3='E3';
const metric=(k,status,ref,measuredAt,o={})=>({metric_key:k,measurement_status:status,unit:o.unit??'bytes',
  window_start:new Date(measuredAt.getTime()-30*MIN).toISOString(),window_end:new Date(measuredAt.getTime()-(o.endBefore??1000)).toISOString(),evidence_ref:ref,
  ...(o.usage!==undefined?{usage:String(o.usage)}:{}),...(o.quota!==undefined?{quota:String(o.quota)}:{})});
const ago=ms=>new Date(Date.now()-ms);

// ================= unarmed: no live marker (operational-shaped database) =================
const un={};
un.marker=(await admin`SELECT foundation.live_synthetic_marker() AS m`)[0].m;
un.evidence_fixture=await refusal(()=>evidence('{"probe":true}'));
const opRoot=await ceremonyRoot(admin,{effectiveAt:new Date(Date.now()-2*86_400_000)});   // operational: classified with no marker
un.operational_root_class=opRoot.marker===null?'OPERATIONAL':String(opRoot.marker);
un.operational_grant=await refusal(()=>admin`INSERT INTO sas.platform_authority_grant (id,principal_id,capability_key,scope_kind,tenant_id,valid_from,valid_to,state,authority_evidence_digest,root_trust_record_id)
  VALUES (${uuid()},${P.cfg},'ConfigureResourcePolicy','PLATFORM',NULL,${ago(HOUR)},${new Date(Date.now()+86_400_000)},'ACTIVE',${'c'.repeat(64)},${opRoot.id})`);
un.request=await refusal(()=>request('cfg'));
un.evaluate=await refusal(()=>evaluate('cfg',[],{measuredAt:ago(MIN)}));
un.set_mode=await refusal(()=>setMode('cfg',uuid(),'NORMAL'));
un.status=await refusal(()=>status('cfg'));
un.direct_request_row=await code(()=>admin`INSERT INTO sas.resource_policy_request (id,payload,payload_hash,prior_policy_id,required_reviewer_count,requested_by,platform_grant_id,isolation_marker_id,created_at,valid_until,idempotency_key)
  VALUES (${uuid()},'{}',${'0'.repeat(64)},NULL,1,${P.cfg},${uuid()},${uuid()},now(),now()+interval '1 hour','direct')`);
results.unarmed=un;

// ================= arm (synthetic only) and issue synthetic platform authority =================
const marker=await provisionIsolation(admin,database);
const root=await syntheticRoot(admin);   // effective now-1 day: the head ceremony (newer than the operational one)
const G={};
for(const [who,cap] of [['cfg','ConfigureResourcePolicy'],['cfg2','ConfigureResourcePolicy'],['rev1','ReviewAction'],['rev2','ReviewAction'],['rev3','ReviewAction'],
  ['cfg2','ReviewAction'],['evaluator','EvaluateResourceBudget'],['setter','SetResourceMode'],['steward','SetResourceMode'],['steward','EvaluateResourceBudget']])
  G[who+':'+cap]=await platformGrant(admin,root,{principal:P[who],capability:cap});
await platformGrant(admin,root,{principal:P.late,capability:'SetResourceMode',validFrom:ago(2*HOUR),validTo:ago(HOUR)});              // expired
await admin`INSERT INTO sas.platform_authority_grant (id,principal_id,capability_key,scope_kind,tenant_id,valid_from,valid_to,state,authority_evidence_digest,root_trust_record_id)
  VALUES (${uuid()},${P.tscoped},'SetResourceMode','TENANT',${A.T},${ago(HOUR)},${new Date(Date.now()+86_400_000)},'ACTIVE',${'c'.repeat(64)},${root.id})`;     // tenant-scoped
await platformGrant(admin,root,{principal:root.rootPrincipal,capability:'SetResourceMode'});                                                    // the root itself
await platformGrant(admin,root,{principal:root.witnessPrincipal,capability:'EvaluateResourceBudget'});                                          // the witness
const rootSub=(await admin`SELECT auth_subject s FROM iam.principal WHERE id=${root.rootPrincipal}`)[0].s.slice('synthetic-'.length);
const witSub=(await admin`SELECT auth_subject s FROM iam.principal WHERE id=${root.witnessPrincipal}`)[0].s.slice('synthetic-'.length);
results.armed={marker_live:(await admin`SELECT foundation.live_synthetic_marker()=${marker} AS ok`)[0].ok,root_class:root.marker===marker?'SYNTHETIC':String(root.marker),
  grant_class:(await classification(admin,G['setter:SetResourceMode']))===marker?'SYNTHETIC':'OTHER'};

// ================= not_configured: R1 has no default =================
const EOLD=await evidence('{"metric":"storage","old":true}','proj-old');   // recorded now: older than the 1-minute window of version 4 later on
const nc={};
nc.evaluate=await refusal(()=>evaluate('evaluator',[metric('storage','MEASURED',E1,ago(MIN),{usage:10,quota:100})],{measuredAt:ago(MIN)}));
nc.set_unknown_receipt=await refusal(()=>setMode('setter',uuid(),'NORMAL'));
const st0=await status('setter');
nc.status={mode:st0.resource_mode,stale:st0.stale,optional:st0.optional_work,mandatory:st0.mandatory_work,export:st0.export_work};
nc.policy_read=(await policyRead('rev1')).length;
results.not_configured=nc;

// ================= authority: platform-owner branch only =================
const au={};
const m0=[metric('storage','MEASURED',E1,ago(MIN),{usage:10,quota:100})];
au.tenant_admin_evaluate=await refusal(()=>evaluate('owner',m0,{measuredAt:ago(MIN)}));
au.tenant_admin_request=await refusal(()=>request('owner'));
au.tenant_admin_set=await refusal(()=>setMode('owner',uuid(),'NORMAL'));
au.tenant_admin_status=await refusal(()=>status('owner'));
au.wrong_capability=await refusal(()=>evaluate('setter',m0,{measuredAt:ago(MIN)}));
au.tenant_scoped_platform_grant=await refusal(()=>setMode('tscoped',uuid(),'NORMAL'));
au.expired_grant=await refusal(()=>setMode('late',uuid(),'NORMAL'));
au.root_as_actor=await refusal(()=>setMode(rootSub,uuid(),'NORMAL'));
au.witness_as_actor=await refusal(()=>evaluate(witSub,m0,{measuredAt:ago(MIN)}));
au.no_grant=await refusal(()=>request('nobody'));
au.unknown_subject=await refusal(()=>request('ghost'));
au.writer_calls_internal=await code(()=>w`SELECT * FROM api._synthetic_platform_actor(${S('setter')},'SetResourceMode',NULL)`);
au.serializable=await refusal(()=>w.begin('isolation level serializable',tx=>tx`SELECT * FROM api.resource_mode_status(${S('setter')},'synthetic-dev','synthetic-provider','proj-1')`));
results.authority=au;

// ================= configure: request -> independent review -> apply =================
const cf={};
cf.invalid_order=await refusal(()=>request('cfg',{warn:80,restrict:80}));
cf.invalid_critical=await refusal(()=>request('cfg',{critical:100}));
cf.invalid_age=await refusal(()=>request('cfg',{age:0}));
cf.invalid_reviewers=await refusal(()=>request('cfg',{reviewers:0}));
cf.window_past=await refusal(()=>request('cfg',{until:ago(MIN)}));
cf.no_key=await refusal(()=>request('cfg',{key:null}));
const U1=new Date(Date.now()+HOUR);
const rq=await request('cfg',{key:'rq-1',until:U1});
cf.required=rq.required_reviewer_count;
cf.replay=(await request('cfg',{key:'rq-1',until:U1})).replayed;
cf.replay_other_payload=await refusal(()=>request('cfg',{key:'rq-1',until:U1,warn:55}));
cf.replay_other_actor=await refusal(()=>request('cfg2',{key:'rq-1',until:U1}));
cf.payload_keys=Object.keys((await admin`SELECT payload FROM sas.resource_policy_request WHERE id=${rq.request_id}`)[0].payload).sort();
cf.requester_without_review_grant=await refusal(()=>review('cfg',rq.request_id));
cf.reviewer_without_grant=await refusal(()=>review('evaluator',rq.request_id));
cf.root_reviews=await refusal(()=>review(rootSub,rq.request_id));
cf.apply_before_approval=await refusal(()=>apply('cfg',rq.request_id));
cf.one_vote=(await review('rev1',rq.request_id)).request_state;
cf.same_reviewer_twice=await refusal(()=>review('rev1',rq.request_id));
cf.invalid_decision=await refusal(()=>review('rev2',rq.request_id,'MAYBE'));
cf.two_votes=(await review('rev2',rq.request_id)).request_state;
cf.apply_by_other_configurer=await refusal(()=>apply('cfg2',rq.request_id));
cf.apply_by_reviewer=await refusal(()=>apply('rev1',rq.request_id));
const v1=await apply('cfg',rq.request_id);
cf.applied={version_no:v1.version_no};
cf.apply_again=await refusal(()=>apply('cfg',rq.request_id));
cf.review_after_apply=await refusal(()=>review('rev3',rq.request_id));
cf.request_unchanged=await refusal(()=>request('cfg'));
// a lower proposed quorum still needs the quorum in force
const rLow=await request('cfg',{reviewers:1,warn:65});
cf.lower_quorum_required=rLow.required_reviewer_count;
await review('rev1',rLow.request_id);
cf.lower_quorum_one_vote=await refusal(()=>apply('cfg',rLow.request_id));
// a rejection closes the request
cf.reject_state=(await review('rev3',rLow.request_id,'REJECT','thresholds too lax')).request_state;
cf.review_after_reject=await refusal(()=>review('rev2',rLow.request_id));
cf.apply_after_reject=await refusal(()=>apply('cfg',rLow.request_id));
// stale: two approved requests on the same prior version; only the first applied
const rA=await request('cfg',{warn:61}),rB=await request('cfg2',{warn:62});
cf.requester_with_review_grant=await refusal(()=>review('cfg2',rB.request_id));   // cfg2 holds ReviewAction too: never on its own request
for(const r of [rA,rB]){await review('rev1',r.request_id);await review('rev2',r.request_id);}
cf.state_after_quorum=(await policyRead('rev1')).filter(r=>r.kind==='REQUEST').map(r=>[r.warn_at_pct,r.state]);
const vA=await apply('cfg',rA.request_id);
cf.second_applied=vA.version_no;
cf.stale_apply=await refusal(()=>apply('cfg2',rB.request_id));
// return to the first thresholds (60/80/90) as version 3
const rC=await request('cfg',{warn:60});await review('rev1',rC.request_id);await review('rev3',rC.request_id);
cf.third_applied=(await apply('cfg',rC.request_id)).version_no;
// M1: the review window is capped (30 days) and an approval is not a standing licence: no apply after the window, by the writer or any
// direct insert; an expired request reads EXPIRED.
cf.window_over_30_days=await refusal(()=>request('cfg',{warn:63,until:new Date(Date.now()+31*86_400_000)}));
const UW=new Date(Date.now()+5000);
const rW=await request('cfg',{warn:64,until:UW});
// the same request row copied by the database owner: accepted for 29 days (rolled back), refused for 31 by the table itself
const copyReq=(db,days)=>db`INSERT INTO sas.resource_policy_request SELECT ${uuid()},payload,payload_hash,prior_policy_id,required_reviewer_count,requested_by,
  platform_grant_id,NULL,clock_timestamp(),clock_timestamp()+make_interval(days=>${days}),${'k-direct-'+uuid().slice(0,8)} FROM sas.resource_policy_request WHERE id=${rW.request_id}`;
const ROLLBACK='rolled back';
const inRollback=f=>refusal(()=>admin.begin(async tx=>{await f(tx);throw new Error(ROLLBACK);}));
cf.window_29_days_direct_control=await inRollback(tx=>copyReq(tx,29));
cf.window_over_30_days_direct=await refusal(()=>copyReq(admin,31));
await review('rev1',rW.request_id);await review('rev2',rW.request_id);
cf.window_open_state=(await policyRead('rev1')).find(r=>r.id===rW.request_id)?.state;
// effective at clock_timestamp(), or (atWindowEnd) exactly at the request's valid_until: the window is [created_at, valid_until)
const directPolicy=(db,atWindowEnd=false)=>db`INSERT INTO sas.resource_degradation_policy (id,version_no,warn_at_pct,restrict_at_pct,critical_at_pct,max_measurement_age_minutes,
  required_reviewer_count,supersedes_id,request_id,actor_id,platform_grant_id,isolation_marker_id,effective_from)
  SELECT ${uuid()},4,64,80,90,60,2,p.id,${rW.request_id},${P.cfg},${G['cfg:ConfigureResourcePolicy']},NULL,
    CASE WHEN ${atWindowEnd} THEN (SELECT valid_until FROM sas.resource_policy_request r WHERE r.id=${rW.request_id}) ELSE clock_timestamp() END
    FROM sas.resource_degradation_policy p WHERE p.version_no=3`;
cf.direct_insert_in_window_control=await inRollback(directPolicy);
await sleep(Math.max(0,UW.getTime()-Date.now()+400));
cf.apply_after_window=await refusal(()=>apply('cfg',rW.request_id));
cf.direct_insert_after_window=await refusal(()=>directPolicy(admin));
cf.direct_insert_at_window_end=await refusal(()=>directPolicy(admin,true));   // the boundary instant is outside the window (as for reviews)
cf.window_expired_state=(await policyRead('rev1')).find(r=>r.id===rW.request_id)?.state;
cf.read_versions=(await policyRead('evaluator')).filter(r=>r.kind==='POLICY').map(r=>[r.version_no,r.warn_at_pct,r.restrict_at_pct,r.critical_at_pct,r.max_measurement_age_minutes,r.required_reviewer_count]);
cf.read_without_authority=await refusal(()=>policyRead('nobody'));
results.configure=cf;

// ================= evaluate: EvaluateResourceBudget =================
const ev={};
const t1=ago(5*MIN);
const ok=await evaluate('evaluator',[metric('storage','MEASURED',E1,t1,{usage:50,quota:100}),metric('egress','NOT_APPLICABLE',E2,t1)],{measuredAt:t1,key:'ev-1'});
ev.normal={mode:ok.resource_mode,replayed:ok.replayed};
ev.replay=(await evaluate('evaluator',[metric('egress','NOT_APPLICABLE',E2,t1),metric('storage','MEASURED',E1,t1,{usage:50,quota:100})],{measuredAt:t1,key:'ev-1'})).replayed;  // order-independent
ev.replay_other_payload=await refusal(()=>evaluate('evaluator',[metric('storage','MEASURED',E1,t1,{usage:51,quota:100})],{measuredAt:t1,key:'ev-1'}));
ev.same_instant_other_key=await refusal(()=>evaluate('evaluator',[metric('storage','MEASURED',E1,t1,{usage:50,quota:100}),metric('egress','NOT_APPLICABLE',E2,t1)],{measuredAt:t1}));
ev.replay_other_actor=await refusal(()=>evaluate('steward',[metric('storage','MEASURED',E1,t1,{usage:50,quota:100}),metric('egress','NOT_APPLICABLE',E2,t1)],{measuredAt:t1,key:'ev-1'}));
const at=d=>ago(d);
const rec=async(metrics,t,o={})=>(await evaluate('evaluator',metrics,{measuredAt:t,project:'proj-ev',...o})).resource_mode;
ev.pct_59=await rec([metric('storage','MEASURED',E1,at(290_000),{usage:59,quota:100})],at(290_000));
ev.pct_60=await rec([metric('storage','MEASURED',E1,at(280_000),{usage:60,quota:100})],at(280_000));
ev.pct_80=await rec([metric('storage','MEASURED',E1,at(270_000),{usage:80,quota:100})],at(270_000));
ev.pct_90=await rec([metric('storage','MEASURED',E1,at(260_000),{usage:90,quota:100})],at(260_000));
ev.at_quota=await rec([metric('storage','MEASURED',E1,at(250_000),{usage:100,quota:100})],at(250_000));
ev.zero_quota=await rec([metric('storage','MEASURED',E1,at(245_000),{usage:0,quota:0})],at(245_000));
ev.actual_quota_not_absolute=await rec([metric('rows','MEASURED',E3,at(240_000),{usage:85000,quota:1000000})],at(240_000));
ev.unknown=await rec([metric('storage','MEASURED',E1,at(230_000),{usage:1,quota:100}),metric('egress','UNKNOWN',E2,at(230_000))],at(230_000));
ev.stale_metric=await rec([metric('storage','STALE',E1,at(220_000))],at(220_000));
// S2: a set with no MEASURED metric is never a clean bill: UNAVAILABLE
ev.nothing_measured=await rec([metric('storage','NOT_APPLICABLE',E1,at(215_000)),metric('egress','NOT_APPLICABLE',E2,at(215_000))],at(215_000));
ev.most_severe=await rec([metric('storage','MEASURED',E1,at(210_000),{usage:10,quota:100}),metric('rows','MEASURED',E3,at(210_000),{usage:85,quota:100})],at(210_000));
const bad=async(metrics,t=at(200_000))=>refusal(()=>evaluate('evaluator',metrics,{measuredAt:t,project:'proj-ev'}));
ev.unknown_with_zero=await bad([metric('egress','UNKNOWN',E2,at(200_000),{usage:0,quota:100})]);
ev.measured_without_quota=await bad([metric('storage','MEASURED',E1,at(200_000),{usage:5})]);
ev.negative_usage=await bad([metric('storage','MEASURED',E1,at(200_000),{usage:-1,quota:100})]);
ev.numeric_not_string=await bad([{...metric('storage','MEASURED',E1,at(200_000)),usage:5,quota:100}]);
ev.extra_key=await bad([{...metric('storage','MEASURED',E1,at(200_000),{usage:5,quota:100}),tenant_id:A.T}]);
ev.duplicate_metric=await bad([metric('storage','MEASURED',E1,at(200_000),{usage:5,quota:100}),metric('storage','MEASURED',E1,at(200_000),{usage:6,quota:100})]);
ev.window_after_measurement=await bad([metric('storage','MEASURED',E1,at(200_000),{usage:5,quota:100,endBefore:-5000})]);
ev.unknown_evidence=await bad([metric('storage','MEASURED',uuid(),at(200_000),{usage:5,quota:100})]);
ev.empty=await bad([]);
// S3: evidence is bound to its project and its time: another project's evidence, or evidence recorded before the window it reports ended
ev.evidence_of_other_project=await bad([metric('storage','MEASURED',await evidenceFor('proj-1','E1'),at(200_000),{usage:5,quota:100})]);
const EPRE=await evidence('{"metric":"storage","recorded_before_window_end":true}','proj-et');
await sleep(2000);
const tpre=ago(200);
ev.evidence_before_window_end=await refusal(()=>evaluate('evaluator',[metric('storage','MEASURED',EPRE,tpre,{usage:5,quota:100})],{measuredAt:tpre,project:'proj-et'}));
ev.not_array=await refusal(()=>evaluate('evaluator',{storage:1},{measuredAt:at(200_000)}));
ev.future_measurement=await refusal(()=>evaluate('evaluator',[metric('storage','MEASURED',E1,new Date(Date.now()+MIN),{usage:5,quota:100})],{measuredAt:new Date(Date.now()+MIN)}));
ev.stale_measurement=await refusal(()=>evaluate('evaluator',[metric('storage','MEASURED',E1,ago(61*MIN),{usage:5,quota:100})],{measuredAt:ago(61*MIN)}));
ev.invalid_project=await refusal(async()=>evaluate('evaluator',[metric('storage','MEASURED',await evidenceFor('proj-1','E1'),ago(MIN),{usage:10,quota:100})],{measuredAt:ago(MIN),project:'bad project'}));
const okRow=(await admin`SELECT policy_id, evidence_hash, usage_metrics->0->>'metric_key' AS first, version FROM sas.resource_budget WHERE id=${ok.budget_receipt_id}`)[0];
ev.receipt={policy_version:(await admin`SELECT version_no FROM sas.resource_degradation_policy WHERE id=${okRow.policy_id}`)[0].version_no,first_metric:okRow.first,version:Number(okRow.version),
  evidence_hash_matches:(await admin`SELECT evidence_hash=sas.resource_evidence_hash(environment,provider,project_ref,measured_at,usage_metrics) AS ok FROM sas.resource_budget WHERE id=${ok.budget_receipt_id}`)[0].ok};
ev.evaluation_changes_no_mode=await version();
results.evaluate=ev;

// ================= mode: SetResourceMode =================
const md={};
md.expected_version_missing=await refusal(()=>setMode('setter',ok.budget_receipt_id,'NORMAL',{v:null}));
md.expected_version_wrong=await refusal(()=>setMode('setter',ok.budget_receipt_id,'NORMAL',{v:1}));
md.invalid_mode=await refusal(()=>setMode('setter',ok.budget_receipt_id,'TURBO'));
md.reason_missing=await refusal(()=>setMode('setter',ok.budget_receipt_id,'NORMAL',{reason:''}));
md.no_key=await refusal(()=>setMode('setter',ok.budget_receipt_id,'NORMAL',{key:null}));
const s1=await setMode('setter',ok.budget_receipt_id,'NORMAL',{key:'md-1'});
md.first={mode:s1.resource_mode,version:s1.version,replayed:s1.replayed};
md.replay=(await setMode('setter',ok.budget_receipt_id,'NORMAL',{key:'md-1'})).replayed;
md.replay_other_payload=await refusal(()=>setMode('setter',ok.budget_receipt_id,'WARN',{key:'md-1'}));
md.replay_other_actor=await refusal(()=>setMode('steward',ok.budget_receipt_id,'NORMAL',{key:'md-1'}));
md.unchanged=await refusal(()=>setMode('setter',ok.budget_receipt_id,'NORMAL',{v:1}));
md.above_evidence=(await setMode('setter',ok.budget_receipt_id,'WARN',{v:1})).version;      // an operator may be more conservative than the evidence
const t2=ago(4*MIN);
const r85=await evaluate('evaluator',[metric('storage','MEASURED',E1,t2,{usage:85,quota:100})],{measuredAt:t2});
md.recommended=r85.resource_mode;
md.below_evidence=await refusal(()=>setMode('setter',r85.budget_receipt_id,'NORMAL',{v:2}));
md.restricted=(await setMode('setter',r85.budget_receipt_id,'RESTRICTED',{v:2})).version;
md.older_evidence=await refusal(()=>setMode('setter',ok.budget_receipt_id,'CRITICAL',{v:3}));
md.other_actor=(await setMode('steward',r85.budget_receipt_id,'CRITICAL',{v:3})).version;
const t3=ago(3*MIN);
const r40=await evaluate('evaluator',[metric('storage','MEASURED',E1,t3,{usage:40,quota:100})],{measuredAt:t3});
md.no_auto_downgrade=(await status('setter')).resource_mode;        // a newer, better receipt changes nothing by itself
md.recover=(await setMode('setter',r40.budget_receipt_id,'NORMAL',{v:4})).version;
const tu=ago(2*MIN);
const ru=await evaluate('evaluator',[metric('egress','UNKNOWN',E2,tu)],{measuredAt:tu});
md.unknown_floor=await refusal(()=>setMode('setter',ru.budget_receipt_id,'CRITICAL',{v:5}));
md.unavailable=(await setMode('setter',ru.budget_receipt_id,'UNAVAILABLE',{v:5})).version;
const st=await status('steward');
md.status={mode:st.resource_mode,version:st.version,recommended:st.recommended_mode,stale:st.stale,optional:st.optional_work,mandatory:st.mandatory_work,export:st.export_work};
md.status_other_project=(await status('setter','proj-none')).resource_mode;
md.history=(await admin`SELECT array_agg(resource_mode ORDER BY version) m FROM sas.resource_mode_history WHERE project_ref='proj-1'`)[0].m;
md.chain_contiguous=(await admin`SELECT bool_and(previous_id IS NOT DISTINCT FROM (SELECT p.id FROM sas.resource_mode_history p WHERE p.project_ref=h.project_ref AND p.version=h.version-1)) ok
  FROM sas.resource_mode_history h WHERE project_ref='proj-1'`)[0].ok;
md.receipt_binds_its_project=await refusal(async()=>{const tx=ago(MIN);const o=await evaluate('evaluator',[metric('storage','MEASURED',E1,tx,{usage:1,quota:100})],{measuredAt:tx,project:'proj-x'});
  return setMode('setter',o.budget_receipt_id,'WARN',{v:5});});   // the receipt binds ITS project: version 5 is proj-1's, proj-x has none
results.mode=md;

// ================= newest: the floor and the enforcement read follow the NEWEST receipt (M3, S1, S4) =================
const nw={};
const evalP=async(project,usage,t)=>evaluate('evaluator',[metric('storage','MEASURED',E1,t,{usage,quota:100})],{measuredAt:t,project});
const admission=project=>admin`SELECT sas.resource_admission('synthetic-dev','synthetic-provider',${project},c,now()) x FROM unnest(ARRAY['OPTIONAL','MANDATORY','EXPORT']) c`.then(r=>r.map(x=>x.x));
// M3 cherry-pick: an older, better receipt cannot set the mode once a newer one exists
const cp1=await evalP('proj-cp',10,ago(3*MIN)),cp2=await evalP('proj-cp',100,ago(2*MIN));
nw.cherry_pick=[cp1.resource_mode,cp2.resource_mode,await refusal(()=>setMode('setter',cp1.budget_receipt_id,'NORMAL',{v:0}))];
nw.cherry_pick_newest_ok=(await setMode('setter',cp2.budget_receipt_id,'UNAVAILABLE',{v:0})).version;
// M3 newer evidence takes effect at once: a NORMAL mode followed by newer RESTRICTED then UNAVAILABLE receipts
const nw1=await evalP('proj-nw',10,ago(3*MIN));
await setMode('setter',nw1.budget_receipt_id,'NORMAL',{v:0});
nw.newer_none=await admission('proj-nw');
await evalP('proj-nw',85,ago(150_000));
nw.newer_restricted=await admission('proj-nw');
await evalP('proj-nw',100,ago(2*MIN));
nw.newer_unavailable=await admission('proj-nw');
nw.newer_mode_unchanged=(await status('setter','proj-nw')).resource_mode;
const sn=await status('setter','proj-nw');
nw.status_newest={mode:sn.resource_mode,recommended:sn.recommended_mode,newest:sn.newest_recommended_mode,newest_is_mode_receipt:sn.newest_receipt_id===sn.budget_receipt_id,
  optional:sn.optional_work,mandatory:sn.mandatory_work};
// S1 refresh: the same mode on a newer receipt is a new version; on the same receipt it is unchanged
const rf1=await evalP('proj-rf',10,ago(3*MIN));
nw.refresh_first=(await setMode('setter',rf1.budget_receipt_id,'NORMAL',{v:0})).version;
const rf2=await evalP('proj-rf',20,ago(2*MIN));
nw.refresh_newer=(await setMode('setter',rf2.budget_receipt_id,'NORMAL',{v:1})).version;
nw.refresh_same_receipt=await refusal(()=>setMode('setter',rf2.budget_receipt_id,'NORMAL',{v:2}));
// S4 a mode set above the evidence constrains optional work only; mandatory work follows the evidence
const ab1=await evalP('proj-ab',10,ago(3*MIN));
await setMode('setter',ab1.budget_receipt_id,'UNAVAILABLE',{v:0});
nw.above_evidence_admission=await admission('proj-ab');
await setMode('setter',ab1.budget_receipt_id,'CRITICAL',{v:1});
nw.critical_above_evidence_admission=await admission('proj-ab');
// M3 race (two sessions): an evaluation of the project in flight (uncommitted, newer, UNAVAILABLE) makes a mode change on the older receipt
// WAIT for it (the same project evaluation lock), and once it commits the older receipt is no longer the newest
const rc1=await evalP('proj-race',10,ago(3*MIN));
const evidenceRace=await evidenceFor('proj-race','E2');
const tx2=await w.reserve();
try {
  await tx2`BEGIN`;
  const tr=ago(2*MIN);
  nw.race_in_flight=(await evaluate('evaluator',[metric('storage','MEASURED',evidenceRace,tr,{usage:100,quota:100})],{measuredAt:tr,project:'proj-race',db:tx2})).resource_mode;
  const setP=refusal(()=>setMode('setter',rc1.budget_receipt_id,'NORMAL',{v:0}));
  nw.race_set_before_commit=await Promise.race([setP,sleep(1500).then(()=>'BLOCKED')]);
  await tx2`COMMIT`;
  nw.race_set_after_commit=await setP;
} finally { tx2.release(); }
nw.race_modes_recorded=await version('proj-race');
nw.race_admission=await admission('proj-race');
results.newest=nw;

// ================= switch: R1 version 3 -> 4 (50/70/85, age 1 minute) =================
const sw={};
const t4=ago(30_000);
const before=await evaluate('evaluator',[metric('storage','MEASURED',E1,t4,{usage:75,quota:100})],{measuredAt:t4,project:'proj-2'});
sw.before_recommended=before.resource_mode;
const r4=await request('cfg',{warn:50,restrict:70,critical:85,age:1});
await review('rev2',r4.request_id);await review('rev3',r4.request_id);
sw.applied=(await apply('cfg',r4.request_id)).version_no;
// the floor is the recommendation RECORDED on the receipt (WARN under version 3), never re-derived with version 4
sw.old_receipt_recorded_floor=(await setMode('setter',before.budget_receipt_id,'WARN',{v:0})).version;
const t5=ago(20_000);
const after=await evaluate('evaluator',[metric('storage','MEASURED',E1,t5,{usage:75,quota:100})],{measuredAt:t5,project:'proj-2'});
sw.after_recommended=after.resource_mode;
sw.old_receipt_kept=(await admin`SELECT resource_mode, (SELECT version_no FROM sas.resource_degradation_policy p WHERE p.id=b.policy_id) v FROM sas.resource_budget b WHERE id=${before.budget_receipt_id}`)[0];
sw.new_receipt_policy=(await admin`SELECT (SELECT version_no FROM sas.resource_degradation_policy p WHERE p.id=b.policy_id) v FROM sas.resource_budget b WHERE id=${after.budget_receipt_id}`)[0].v;
sw.existing_mode_kept=(await status('setter')).resource_mode;
sw.new_receipt_floor=await refusal(()=>setMode('setter',after.budget_receipt_id,'NORMAL',{v:1}));
results.switch=sw;

// ================= freshness (max age 1 minute under version 4) =================
const fr={};
const tf=ago(55_000);
const rf=await evaluate('evaluator',[metric('storage','MEASURED',E1,tf,{usage:10,quota:100})],{measuredAt:tf,project:'proj-3'});
fr.set_fresh=(await setMode('setter',rf.budget_receipt_id,'NORMAL',{v:0})).version;
const tg=ago(57_000);
const rg=await evaluate('evaluator',[metric('storage','MEASURED',E1,tg,{usage:10,quota:100})],{measuredAt:tg,project:'proj-4'});
fr.evaluate_too_old=await refusal(()=>evaluate('evaluator',[metric('storage','MEASURED',E1,ago(70_000),{usage:10,quota:100})],{measuredAt:ago(70_000),project:'proj-3'}));
await sleep(8000);
fr.set_on_stale_receipt=await refusal(()=>setMode('setter',rg.budget_receipt_id,'NORMAL',{v:0}));
const sf=await status('setter','proj-3');
fr.status_stale={mode:sf.resource_mode,stale:sf.stale,optional:sf.optional_work,mandatory:sf.mandatory_work,export:sf.export_work};
results.freshness=fr;

// ================= evidence_age: evidence older than the freshness window of the measurement (S3; version 4: 1 minute) =================
const ea={};
const [{r:eoldAt}]=await admin`SELECT recorded_at r FROM sas.resource_measurement_evidence WHERE id=${EOLD}`;
await sleep(Math.max(0,eoldAt.getTime()+62_000-Date.now()));
const tea=ago(1000);
// the window ends before the evidence was recorded (so only the age bound can refuse it)
ea.evidence_older_than_max_age=await refusal(()=>evaluate('evaluator',[metric('storage','MEASURED',EOLD,tea,{usage:5,quota:100,endBefore:tea.getTime()-eoldAt.getTime()+1000})],{measuredAt:tea,project:'proj-old'}));
ea.control_fresh_evidence=(await evaluate('evaluator',[metric('storage','MEASURED',E1,tea,{usage:5,quota:100})],{measuredAt:tea,project:'proj-old'})).resource_mode;
results.evidence_age=ea;

// ================= effect table and enforcement read =================
const ef={};
for(const m of ['NORMAL','WARN','RESTRICTED','CRITICAL','UNAVAILABLE'])
  ef[m]=(await admin`SELECT sas.resource_mode_effect(${m},'OPTIONAL') o, sas.resource_mode_effect(${m},'MANDATORY') m, sas.resource_mode_effect(${m},'EXPORT') e`).map(r=>[r.o,r.m,r.e])[0];
ef.unknown_class=(await admin`SELECT sas.resource_mode_effect('NORMAL','BACKGROUND') x`)[0].x;
ef.null_mode=(await admin`SELECT sas.resource_mode_effect(NULL,'OPTIONAL') o, sas.resource_mode_effect(NULL,'MANDATORY') m`).map(r=>[r.o,r.m])[0];
ef.admission_no_mode=(await admin`SELECT sas.resource_admission('synthetic-dev','synthetic-provider','proj-none',c,now()) x FROM unnest(ARRAY['OPTIONAL','MANDATORY','EXPORT','BOGUS']) c`).map(r=>r.x);
ef.admission_null_instant=(await admin`SELECT sas.resource_admission('synthetic-dev','synthetic-provider','proj-1','EXPORT',NULL) x`)[0].x;
ef.admission_unavailable=(await admin`SELECT sas.resource_admission('synthetic-dev','synthetic-provider','proj-1',c,now()) x FROM unnest(ARRAY['OPTIONAL','MANDATORY','EXPORT']) c`).map(r=>r.x);
results.effect=ef;

// ================= db_guard: every writer =================
const dg={};
const tb=ago(5_000);
const fresh=await evaluate('evaluator',[metric('storage','MEASURED',E1,tb,{usage:75,quota:100})],{measuredAt:tb,project:'proj-5'});
dg.fresh_recommended=fresh.resource_mode;
const base=(await admin`SELECT * FROM sas.resource_budget WHERE id=${fresh.budget_receipt_id}`)[0];
const forgeBudget=(mode,shiftMs)=>admin`INSERT INTO sas.resource_budget (id,version,created_at,environment,provider,project_ref,measured_at,usage_metrics,resource_mode,evidence_hash,policy_id,actor_id,platform_grant_id,isolation_marker_id,idempotency_key,payload_hash)
  SELECT ${uuid()},1,clock_timestamp(),environment,provider,project_ref,measured_at+make_interval(secs=>${shiftMs}/1000.0),usage_metrics,${mode},
         sas.resource_evidence_hash(environment,provider,project_ref,measured_at+make_interval(secs=>${shiftMs}/1000.0),usage_metrics),policy_id,actor_id,platform_grant_id,NULL,${'forge-'+uuid()},payload_hash
    FROM sas.resource_budget WHERE id=${base.id}`;
dg.budget_wrong_recommendation=await code(()=>forgeBudget('NORMAL',1));
dg.budget_consistent_row=await code(()=>forgeBudget(base.resource_mode,2));      // control: the same row with the derived recommendation is accepted
dg.budget_other_actor_grant=await code(()=>admin`INSERT INTO sas.resource_budget SELECT ${uuid()},1,clock_timestamp(),environment,provider,project_ref,measured_at+interval '3 milliseconds',usage_metrics,resource_mode,
  sas.resource_evidence_hash(environment,provider,project_ref,measured_at+interval '3 milliseconds',usage_metrics),policy_id,${P.setter},${G['setter:SetResourceMode']},NULL,${'forge-'+uuid()},payload_hash FROM sas.resource_budget WHERE id=${base.id}`);
dg.policy_without_request=await code(()=>admin`INSERT INTO sas.resource_degradation_policy (id,version_no,warn_at_pct,restrict_at_pct,critical_at_pct,max_measurement_age_minutes,required_reviewer_count,supersedes_id,request_id,actor_id,platform_grant_id,isolation_marker_id,effective_from)
  SELECT ${uuid()},version_no+1,10,20,30,60,1,id,request_id,actor_id,platform_grant_id,NULL,clock_timestamp() FROM sas.resource_degradation_policy ORDER BY version_no DESC LIMIT 1`);
dg.review_by_requester=await code(()=>admin`INSERT INTO sas.resource_policy_review SELECT ${uuid()},id,requested_by,platform_grant_id,'APPROVE','self',NULL,clock_timestamp() FROM sas.resource_policy_request WHERE id=${rB.request_id}`);
dg.mode_below_evidence=await code(()=>admin`INSERT INTO sas.resource_mode_history (id,version,created_at,budget_receipt_id,resource_mode,actor_id,reason,environment,provider,project_ref,previous_id,policy_id,platform_grant_id,isolation_marker_id,idempotency_key,payload_hash)
  SELECT ${uuid()},1,clock_timestamp(),b.id,'NORMAL',${P.setter},'forged',b.environment,b.provider,b.project_ref,NULL,b.policy_id,${G['setter:SetResourceMode']},NULL,${'forge-'+uuid()},${'0'.repeat(64)}
    FROM sas.resource_budget b WHERE b.id=${fresh.budget_receipt_id}`);
dg.mode_skip_version=await code(()=>admin`INSERT INTO sas.resource_mode_history (id,version,created_at,budget_receipt_id,resource_mode,actor_id,reason,environment,provider,project_ref,previous_id,policy_id,platform_grant_id,isolation_marker_id,idempotency_key,payload_hash)
  SELECT ${uuid()},1,clock_timestamp(),b.id,'CRITICAL',${P.setter},'forged',b.environment,b.provider,b.project_ref,NULL,b.policy_id,${G['setter:SetResourceMode']},NULL,${'forge-'+uuid()},${'0'.repeat(64)}
    FROM sas.resource_budget b WHERE b.id=${r85.budget_receipt_id}`);
dg.update_mode=await code(()=>admin`UPDATE sas.resource_mode_history SET reason='rewritten' WHERE project_ref='proj-1'`);
dg.delete_budget=await code(()=>admin`DELETE FROM sas.resource_budget WHERE id=${ok.budget_receipt_id}`);
dg.truncate_policy=await code(()=>admin`TRUNCATE sas.resource_degradation_policy CASCADE`);
dg.update_evidence=await code(()=>admin`UPDATE sas.resource_measurement_evidence SET media_type='text/plain'`);
dg.definer_cannot_write_evidence=await code(()=>admin.begin(async tx=>{await tx`SET LOCAL ROLE c10_definer`;
  await tx`INSERT INTO sas.resource_measurement_evidence (id,content_hash,media_type,object_bytes,isolation_marker_id,recorded_at) VALUES (${uuid()},${createHash('sha256').update('x').digest('hex')},'text/plain','\\x78',NULL,now())`;}));
results.db_guard=dg;

// ================= dead_marker: the provisioning role changes shape (restore / copy analogue) =================
const dm={};
await evidenceFor('proj-9','E1');   // the evidence fixture exists before the marker dies (the evaluation is what is refused)
await admin.unsafe(`ALTER ROLE ${PROVISIONER} LOGIN`);
try {
  dm.marker=(await admin`SELECT foundation.live_synthetic_marker() m`)[0].m;
  dm.evaluate=await refusal(()=>evaluate('evaluator',[metric('storage','MEASURED',E1,ago(10_000),{usage:1,quota:100})],{measuredAt:ago(10_000),project:'proj-9'}));
  dm.set_mode=await refusal(()=>setMode('setter',r40.budget_receipt_id,'WARN',{v:6}));
  dm.request=await refusal(()=>request('cfg',{warn:51}));
  dm.status=await refusal(()=>status('setter'));
  dm.admission=(await admin`SELECT sas.resource_admission('synthetic-dev','synthetic-provider','proj-1',c,now()) x FROM unnest(ARRAY['OPTIONAL','MANDATORY','EXPORT']) c`).map(r=>r.x);
  dm.policy_in_force=(await admin`SELECT (sas.resource_policy_at(now())).id IS NULL AS none`)[0].none;
  dm.definer_sees=(await admin.begin(async tx=>{await tx`SET LOCAL ROLE c10_definer`;return tx`SELECT (SELECT count(*) FROM sas.resource_budget)::int b,(SELECT count(*) FROM sas.resource_mode_history)::int h`;}))[0];
  dm.evidence_fixture=await code(()=>evidence('{"dead":true}'));
} finally { await admin.unsafe(`ALTER ROLE ${PROVISIONER} NOLOGIN`); }
dm.restored=(await admin`SELECT foundation.live_synthetic_marker()=${marker} ok`)[0].ok;
results.dead_marker=dm;

// ================= roles =================
const FNS=['api.request_resource_policy(text,integer,integer,integer,integer,integer,timestamptz,text)','api.review_resource_policy(text,uuid,text,text)',
  'api.apply_resource_policy(text,uuid)','api.resource_policy(text)','api.evaluate_resource_budget(text,text,text,text,timestamptz,jsonb,text)',
  'api.set_resource_mode(text,uuid,text,text,integer,text)','api.resource_mode_status(text,text,text,text)'];
const INTERNAL=['api._synthetic_platform_actor(text,text,uuid)','sas.synthetic_platform_grant_current(uuid,uuid,text,uuid,timestamptz)','sas.resource_admission(text,text,text,text,timestamptz)',
  'sas.resource_mode_effect(text,text)','sas.live_isolation_marker()'];
const TABLES=['sas.resource_measurement_evidence','sas.resource_policy_request','sas.resource_policy_review','sas.resource_degradation_policy','sas.resource_budget','sas.resource_mode_history'];
const ro={};
for(const r of ['c10_app_writer','c10_app_reader']){
  ro[r]={public_functions:(await admin`SELECT count(*)::int n FROM unnest(${FNS}::text[]) f WHERE has_function_privilege(${r},f::regprocedure,'EXECUTE')`)[0].n,
    internal:(await admin`SELECT count(*)::int n FROM unnest(${INTERNAL}::text[]) f WHERE has_function_privilege(${r},f::regprocedure,'EXECUTE')`)[0].n,
    tables:(await admin`SELECT count(*)::int n FROM unnest(${TABLES}::text[]) t, unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE']) p WHERE has_table_privilege(${r},t,p)`)[0].n};
}
ro.writer_reads_table=await code(()=>w`SELECT count(*) FROM sas.resource_mode_history`);
ro.definer_owned=(await admin`SELECT count(*)::int n FROM unnest(${[...FNS,INTERNAL[0]]}::text[]) f JOIN pg_proc p ON p.oid=f::regprocedure
  WHERE pg_get_userbyid(p.proowner)='c10_definer' AND p.prosecdef AND p.proconfig @> ARRAY['search_path=pg_catalog, pg_temp']`)[0].n;
ro.security_definer_outside_api=(await admin`SELECT array_agg(n.nspname||'.'||p.proname ORDER BY n.nspname||'.'||p.proname) f FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE p.prosecdef AND n.nspname<>'api'`)[0].f;
ro.forced_rls=(await admin`SELECT count(*)::int n FROM unnest(${TABLES}::text[]) t JOIN pg_class c ON c.oid=t::regclass WHERE c.relrowsecurity AND c.relforcerowsecurity`)[0].n;
results.roles=ro;
} finally {
  await w.end();await admin.unsafe(`DROP OWNED BY ${W}`).catch(()=>{});await admin.unsafe(`DROP ROLE IF EXISTS ${W}`).catch(()=>{});await admin.end();
}
console.log(JSON.stringify(results));
// Fail loudly on the load-bearing outcomes (the full JSON above is the receipt; this only guards a silent regression).
const H42='42501:authority held',get=p=>p.split('.').reduce((o,k)=>o?.[k],results);
const EXPECT=[...['request','evaluate','set_mode','status'].map(k=>['unarmed.'+k,H42]),['unarmed.evidence_fixture',s=>s.startsWith('55000:HELD')],
  ...Object.keys(results.authority??{}).filter(k=>!['writer_calls_internal','serializable'].includes(k)).map(k=>['authority.'+k,H42]),
  ['not_configured.evaluate','23514:resource_policy_not_configured'],['not_configured.status',{mode:null,stale:true,optional:'HELD',mandatory:'ADMIT',export:'ADMIT'}],
  ['configure.required',2],['configure.window_over_30_days','23514:resource_policy_request_window_invalid'],
  ['configure.window_29_days_direct_control','rolled back'],['configure.window_over_30_days_direct',s=>s.startsWith('23514:') && s.includes('resource_policy_request')],
  ['configure.direct_insert_in_window_control','rolled back'],['configure.window_open_state','APPROVED'],
  ['configure.apply_after_window','23514:resource_policy_review_window_closed'],['configure.direct_insert_after_window','23514:resource_policy_review_window_closed'],
  ['configure.window_expired_state','EXPIRED'],['configure.lower_quorum_required',2],['configure.stale_apply','23514:resource_policy_stale'],['configure.requester_with_review_grant','23514:review_by_requester'],
  ['evaluate.pct_59','NORMAL'],['evaluate.pct_60','WARN'],['evaluate.pct_80','RESTRICTED'],['evaluate.pct_90','CRITICAL'],['evaluate.at_quota','UNAVAILABLE'],
  ['evaluate.unknown','UNAVAILABLE'],['evaluate.stale_metric','UNAVAILABLE'],['evaluate.unknown_with_zero','23514:resource_metrics_invalid: unknown_is_not_zero'],
  ['evaluate.nothing_measured','UNAVAILABLE'],['evaluate.evidence_of_other_project','23514:resource_metrics_invalid: evidence'],
  ['evaluate.evidence_before_window_end','23514:resource_metrics_invalid: evidence_time'],['evidence_age.evidence_older_than_max_age','23514:resource_metrics_invalid: evidence_time'],
  ['evidence_age.control_fresh_evidence','NORMAL'],
  ['newest.cherry_pick',['NORMAL','UNAVAILABLE','23514:resource_receipt_not_newest']],['newest.cherry_pick_newest_ok',1],
  ['newest.newer_none',['ADMIT','ADMIT','ADMIT']],['newest.newer_restricted',['HELD','ADMIT','ADMIT']],['newest.newer_unavailable',['HELD','HELD','ADMIT']],
  ['newest.newer_mode_unchanged','NORMAL'],['newest.refresh_first',1],['newest.refresh_newer',2],['newest.refresh_same_receipt','23514:resource_mode_unchanged'],
  ['newest.above_evidence_admission',['HELD','ADMIT','ADMIT']],['newest.critical_above_evidence_admission',['HELD','ADMIT','ADMIT']],
  ['newest.race_in_flight','UNAVAILABLE'],['newest.race_set_before_commit','BLOCKED'],['newest.race_set_after_commit','23514:resource_receipt_not_newest'],
  ['newest.race_modes_recorded',0],['newest.race_admission',['HELD','HELD','ADMIT']],
  ['evaluate.same_instant_other_key','23505:resource_measurement_already_evaluated'],['configure.direct_insert_at_window_end','23514:resource_policy_review_window_closed'],
  ['evaluate.evaluation_changes_no_mode',0],['mode.below_evidence','23514:resource_mode_below_evidence'],['mode.older_evidence','23514:resource_receipt_older_than_mode'],
  ['mode.history',['NORMAL','WARN','RESTRICTED','CRITICAL','NORMAL','UNAVAILABLE']],['mode.no_auto_downgrade','CRITICAL'],
  ['switch.before_recommended','WARN'],['switch.old_receipt_recorded_floor',1],['switch.after_recommended','RESTRICTED'],['switch.new_receipt_floor','23514:resource_mode_below_evidence'],
  ['freshness.set_on_stale_receipt','23514:resource_receipt_not_fresh'],['freshness.status_stale.optional','HELD'],
  ['effect.UNAVAILABLE',['HELD','HELD','ADMIT']],['effect.admission_no_mode',['HELD','ADMIT','ADMIT','HELD']],
  ['db_guard.budget_consistent_row','OK'],['db_guard.budget_wrong_recommendation','23514'],['db_guard.mode_below_evidence','23514'],['db_guard.definer_cannot_write_evidence','42501'],
  ...['evaluate','set_mode','request','status'].map(k=>['dead_marker.'+k,H42]),['dead_marker.definer_sees',{b:0,h:0}],['dead_marker.restored',true],
  ['roles.c10_app_writer',{public_functions:7,internal:0,tables:0}],['roles.c10_app_reader',{public_functions:0,internal:0,tables:0}],['roles.definer_owned',8],['roles.forced_rls',6],
  ['roles.security_definer_outside_api',['pol.require_enforcement_current','pol.require_settings_audit','pol.require_settings_audit_matches']]];
const bad=EXPECT.filter(([p,v])=>typeof v==='function'?!v(String(get(p))):JSON.stringify(get(p))!==JSON.stringify(v));
if(bad.length){console.error('UNEXPECTED: '+JSON.stringify(bad.map(([p,v])=>({path:p,expected:typeof v==='function'?'predicate':v,got:get(p)}))));process.exitCode=1;}
