// Only for the throwaway, socket-only database in support_browser.py.
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {createApp} from '../src/server.ts';
import {composeRuntime} from '../src/runtime.ts';
import {createRestrictedSettingsStore,createRestrictedSettingsAuthority} from '../src/restricted-runtime-postgres.ts';
import {createApprovalSettingsService} from '../src/approval-settings.ts';
import {makeFixtures} from './lib-pg-fixtures.mjs';
import {supportHarness} from './b02-synthetic-harness.mjs';

const roles=['owner','req','sign','publisher','adopter','rev1','rev2'];
const H=await uiHarness('supportui',roles,{socketDir:process.argv[2],database:'app_support'});
const {admin,w,verify,trust}=H;
let server;
try {
  const {A}=await H.setup({A:roles});
  await H.normalMode();
  await H.demoMarker();
  const tokens={};
  for(const role of roles) tokens[role]=await H.bearer(role);
  // Replace provider lookup only. The server and database verify locally signed subjects.
  const auth={getUser:async jwt=>({data:{user:{
    id:JSON.parse(Buffer.from(jwt.split('.')[1],'base64url')).sub,is_anonymous:false
  }},error:null})};
  const runtime=composeRuntime({authIssuer:trust.issuer,authAudience:trust.audience,authAlgorithm:trust.algorithm,
    authPublicKeys:JSON.stringify(trust.publicKeys),browserAuthUrl:'/auth/v1'},{createApp,sql:w,auth});
  const opts={bindSubject:true};
  const rt={store:createRestrictedSettingsStore(w,verify,opts),
    authority:createRestrictedSettingsAuthority(w,verify,opts),life:runtime.lifecycle};
  const sh=supportHarness({admin,rt,service:createApprovalSettingsService(rt.store,rt.authority),
    seedEvidence:makeFixtures(admin,H.P.maker).seedEvidence,tok:k=>tokens[k],P:H.P,A});
  await sh.routePolicy({quorum:2});
  await sh.grant('owner','ConfigureSupportLifecycle');
  server=runtime.app;
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const users={};
  for(const k of ['owner','rev1','rev2']) users[k]={token:await H.token(k),subject:H.S(k)};
  console.log(JSON.stringify({origin:'http://127.0.0.1:'+server.address().port,tenant:A.T,scope:A.R,users}));
  for await(const _ of process.stdin) break;
} finally {
  server?.close();
  await Promise.all([admin.end(),w.end()]);
}
