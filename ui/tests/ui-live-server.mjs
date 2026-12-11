// Live local server for the UI browser suites (ui/workspace): the REAL app (createApp) with the runtime's restricted session queries, the
// restricted workspace list and the REAL workspace console route + adapter over a throwaway PostgreSQL database, connected as an ACTUAL restricted LOGIN role. SYNTHETIC data only.
// Bootstrap (tenant, root scope, memberships, the owner's starting grants, the synthetic platform root and NORMAL resource mode) is FIXTURE setup
// exactly as the merged suites do it; the DEMO content the screens show after that is produced through the system's own commands (the console
// route, signed in as the synthetic owner). Only provider sign-in is replaced: the browser receives a locally signed SYNTHETIC session.
// Prints one JSON line {origin, users:{name:{token,subject}}, tenant, scope}, then serves until stdin closes.
// Usage: node ui/tests/ui-live-server.mjs <unix-socket-dir> <database>
import {uiHarness} from './lib-ui.mjs';
import {createApp} from '../../src/server.ts';
import {createRestrictedLifecycle,createRestrictedRootQueries} from '../../src/restricted-runtime-postgres.ts';
import {createWorkspaceConsoleRoute} from '../../src/workspace-console-route.ts';
import {createWorkspaceConsole} from '../../src/workspace-console-postgres.ts';

const [socketDir,database]=process.argv.slice(2);
const USERS=['owner','staff','viewer','outsider'];
const H=await uiHarness('uil',USERS,{socketDir,database});
const {admin,w,S,setup,bearer,verify,token,normalMode,trust,key}=H;
const {Demo}=await setup({Demo:['owner','staff','viewer'],Other:['outsider']});
for(const a of ['GrantAuthority','RevokeAuthority'])await Demo.grant('owner',a);
await normalMode();
const consoleDeps=createWorkspaceConsole(w,verify);
const route=createWorkspaceConsoleRoute(consoleDeps);
const call=async(who,op,input,withKey=true)=>{const r=await route({method:'POST',path:'/api/v1/workspace/'+op,authorization:await bearer(who),
  body:{tenant_id:Demo.T,scope_id:Demo.R,input,...(withKey?{idempotency_key:key(op)}:{})}});
  if(r.status!==200)throw new Error(`seed ${op}: ${r.status} ${JSON.stringify(r.body)}`);return r.body;};
// DEMO content through the system's own command route, as the signed-in synthetic owner.
const now=Date.now(),H1=3600_000,D=24*H1,iso=t=>new Date(t).toISOString();
const P=H.P;
await call('owner','grant_authority',{subject_id:P.staff,action_key:'RevokeAuthority',valid_from:iso(Date.now()+1000),valid_to:iso(now+30*D),effect:'ALLOW',delegable:false});
const g2=await call('owner','grant_authority',{subject_id:P.staff,action_key:'GrantAuthority',valid_from:iso(Date.now()+1000),valid_to:iso(now+7*D),effect:'ALLOW',delegable:false});
await call('owner','revoke_authority',{grant_id:g2.receipt.grant_id,reason:'Demo: given by mistake, taken back'});
await call('owner','grant_authority',{subject_id:P.viewer,action_key:'ReviewAction',valid_from:iso(Date.now()+1000),valid_to:iso(now+14*D),effect:'DENY',delegable:false});

// The ACTUAL runtime composition (src/runtime.ts composeRuntime) over the restricted role; only the provider session lookup is a stub.
// The runtime's own pieces (as src/runtime.ts composeRuntime wires them) over the restricted role, with ONE disclosed difference: every read
// binds the caller's token first (api.bind_subject, 040). The composed runtime does not bind its session and workspace-list reads, so once a
// subject trust key is pinned (needed for any writer) /api/v1/session answers 503 (finding UI-F1 in ui/reports/STATUS.md, for the Lead).
// RootQueries.registered receives only the subject, so the fixture binds it with a token it signs for that synthetic subject.
const auth={getUser:async jwt=>{const p=JSON.parse(Buffer.from(jwt.split('.')[1],'base64url'));return {data:{user:{id:p.sub,is_anonymous:false}},error:null};}};
const nameOf=Object.fromEntries(Object.keys(P).map(k=>[S(k),k]));
const boundQueries={...createRestrictedRootQueries(w),
  registered:subject=>nameOf[subject]?w.begin(async q=>{await q`SELECT * FROM api.bind_subject(${await token(nameOf[subject])})`;
    const [r]=await q`SELECT api.session_registered(${subject}::text) AS ok`;return r?.ok===true;}):Promise.resolve(false)};
const lifecycle=createRestrictedLifecycle(w,verify,undefined,{bindSubject:true});
const app=await new Promise(r=>{const a=createApp({sql:w,trust,auth,queries:boundQueries,browserAuth:{url:'/auth/v1'}},
  {workspaces:async authorization=>lifecycle.workspaces(authorization).catch(()=>null),workspaceConsole:consoleDeps});a.listen(0,'127.0.0.1',()=>r(a));});
const users={};for(const u of USERS)users[u]={token:await token(u),subject:S(u),principal:P[u]};
console.log(JSON.stringify({origin:'http://127.0.0.1:'+app.address().port,users,tenant:Demo.T,scope:Demo.R}));
process.stdin.resume();process.stdin.on('close',async()=>{app.close();await w.end();await admin.end();process.exit(0);});
