// Live local server for the UI browser suites (ui/workspace): the REAL app (createApp) with the runtime's restricted session queries, the
// restricted workspace list and the REAL workspace console route + adapter over a throwaway PostgreSQL database, connected as an ACTUAL restricted LOGIN role. SYNTHETIC data only.
// Bootstrap (tenant, root scope, memberships, the owner's starting grants, the synthetic platform root and NORMAL resource mode) is FIXTURE setup
// exactly as the merged suites do it; the DEMO content the screens show after that is produced through the system's own commands (the console
// route, signed in as the synthetic owner). Only provider sign-in is replaced: the browser receives a locally signed SYNTHETIC session.
// Prints one JSON line {origin, users:{name:{token,subject,principal}}, tenant, scope, consent}, then serves until stdin closes.
// Usage: node ui/tests/ui-live-server.mjs <unix-socket-dir> <database>
import {uiHarness} from './lib-ui.mjs';
import {createApp} from '../../src/server.ts';
import {createRestrictedLifecycle,createRestrictedRootQueries} from '../../src/restricted-runtime-postgres.ts';
import {createWorkspaceConsoleRoute} from '../../src/workspace-console-route.ts';
import {createWorkspaceConsole} from '../../src/workspace-console-postgres.ts';
import {createApprovalSettingsService} from '../../src/approval-settings.ts';
import {createRestrictedSettingsStore,createRestrictedSettingsAuthority} from '../../src/restricted-runtime-postgres.ts';
import {makeFixtures} from '../../tests/lib-pg-fixtures.mjs';
import {supportHarness} from '../../tests/b02-synthetic-harness.mjs';
import {moneyFixtures} from './lib-ui-money.mjs';
import {chartFixtures,chartDocument,SMALL_SHOP_ACCOUNTS} from './lib-ui-chart.mjs';

const [socketDir,database]=process.argv.slice(2);
const USERS=['owner','staff','viewer','outsider','req','sign','publisher','adopter','support','rev1','rev2','manager','newcomer'];
// B04 (PROVISIONAL) demo work is done by its own synthetic member, so the B02/B03 screens keep exactly the owner they show today.
const B04USERS=['treasurer','accountant'];
const ROUTE=['req','sign','publisher','adopter','rev1','rev2','support'];   // the review route and support lifecycle setup (tests/b02-synthetic-harness.mjs)
const H=await uiHarness('uil',[...USERS,...B04USERS],{socketDir,database});
const [{f:hasB04}]=await H.admin`SELECT to_regprocedure('api.ui_b04_treasury(text,uuid,uuid)') IS NOT NULL AS f`;
if(hasB04)USERS.push(...B04USERS);
const {admin,w,S,setup,bearer,verify,token,normalMode,trust,key}=H;
const {Demo}=await setup({Demo:['owner','staff','viewer','manager',...ROUTE,...(hasB04?B04USERS:[])],Other:['outsider','newcomer']});
for(const a of ['GrantAuthority','RevokeAuthority','GrantSupport','RevokeSupport','DefineAttribute','ResolveEffectiveConfiguration','ComposeProfile','PreviewActivation',
  'RegisterParty','RegisterItem','PublishConversion','RegisterBarcode','CaptureOccurrence','ResolveDuplicate'])await Demo.grant('owner',a);
await Demo.grant('staff','CaptureOccurrence');
await normalMode();
await H.demoMarker();   // DEMO-ENV-r1 (MC04 §8): the server-side synthetic marker; without it every command is HELD ENVIRONMENT_NOT_DEMO
// Support lifecycle mode D1 (042) through the tenant's own request -> independent review -> apply, exactly as the merged support suite does it;
// the consent records are SYNTHETIC evidence artifacts of this workspace.
const TOK={};for(const k of ['owner',...ROUTE])TOK[k]=await bearer(k);
const ropts={bindSubject:true};
const rt={store:createRestrictedSettingsStore(w,verify,ropts),authority:createRestrictedSettingsAuthority(w,verify,ropts),life:createRestrictedLifecycle(w,verify,undefined,ropts)};
const {seedEvidence}=makeFixtures(admin,H.P.maker);
const SH=supportHarness({admin,rt,service:createApprovalSettingsService(rt.store,rt.authority),seedEvidence,tok:k=>TOK[k],P:H.P,A:Demo});
await SH.routePolicy({quorum:2});await SH.configure('REVERSIBLE');
const catalog=await H.profileCatalog(Demo,'uil');
const consent=await seedEvidence(Demo.T,Demo.R,new Date(Date.now()-3600_000),{key:'demo-consent',body:'{"consent":"demo"}'});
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
await call('owner','grant_support',{support_principal_id:P.support,expires_at:iso(now+48*H1),consent_evidence_id:consent.artifact});
const s2=await call('owner','grant_support',{support_principal_id:P.support,expires_at:iso(now+24*H1),consent_evidence_id:consent.artifact});
await call('owner','revoke_support',{support_grant_id:s2.receipt.support_grant_id,reason:'Demo: support finished'});
// B02-C: one list field (in effect), a fitting profile plan (checked) and a non-fitting one (with the writer's reasons).
await call('owner','define_attribute',{entity_kind:'mdm.party',attribute_key:'customer_grade',value_type:'ENUM',sensitivity:'internal',allowed_values:['A','B','C'],effective_from:iso(Date.now()+1000)});
const plan=await call('owner','compose_profile',{business_id:catalog.business,profile_version_id:catalog.PROFILE.basic,pack_version_ids:[],method_version_ids:[]});
await call('owner','preview_activation',{activation_plan_id:plan.receipt.activation_plan_id});
await call('owner','compose_profile',{business_id:catalog.business,profile_version_id:catalog.PROFILE.pharmacy,pack_version_ids:[catalog.pack],method_version_ids:[]});
// B03-A: units have no workspace writer (061 private genesis under the live synthetic marker): four SYNTHETIC units are FIXTURE setup, as
// tests/b03-exit-postgres.mjs does it. Parties, items, conversions and barcodes then go through the console route.
const U={};
for(const [c,d,p] of [['kg','MASS',3],['g','MASS',0],['pc','COUNT',0],['box','COUNT',0]])
  U[c]=(await admin`SELECT api._publish_synthetic_unit(${Demo.T}::uuid,${c},${d},${p}::integer) AS id`)[0].id;
await call('owner','register_party',{party_name:'Synthetic Wholesale Ltd',role_key:'supplier'});
await call('owner','register_party',{party_name:'Synthetic Corner Shop',role_key:'customer',valid_to:iso(now+90*D)});
const rice=await call('owner','register_item',{item_name:'Synthetic Rice 5kg',item_kind:'GOODS',base_uom_id:U.pc});
const lentil=await call('owner','register_item',{item_name:'Synthetic Lentils',item_kind:'GOODS',base_uom_id:U.kg});
await call('owner','publish_conversion',{from_uom_id:U.box,to_uom_id:U.pc,numerator:'12',denominator:'1',rounding:'HALF_EVEN',effective_from:iso(Date.now()+1000)});
await call('owner','publish_conversion',{from_uom_id:U.kg,to_uom_id:U.g,numerator:'1000',denominator:'1',rounding:'HALF_EVEN',effective_from:iso(now+7*D)});
await call('owner','register_barcode',{item_id:rice.receipt.item_id,code:'2000000000017',scheme:'EAN13'});
const items={rice:rice.receipt.item_id,lentil:lentil.receipt.item_id};
// B03-B: a paper form version has no workspace writer (PublishFormVersion HELD; 063 private synthetic publisher under the live marker): one
// SYNTHETIC form is FIXTURE setup, as tests/b03-exit-postgres.mjs does it. Captures and the duplicate decision then go through the console route.
const ff=(k,kind,x={})=>({key:k,kind,label_key:'synthetic.form.'+k,required:false,sensitive:false,...x});
const FORM_SCHEMA={schema_version:'synthetic-goods-received-v1',fields:[ff('lot','KEY',{required:true}),ff('qty','DECIMAL',{required:true,precision:3,unit_key:'kg'}),
  ff('checked','BOOLEAN'),ff('note','TEXT',{sensitive:true})],print_template_version_id:crypto.randomUUID(),allowed_action_keys:['CaptureOccurrence'],identity_keys:['lot']};
const formFrom=Date.now()-1000;
const [form]=await admin`SELECT * FROM api._publish_synthetic_form_version(${Demo.T}::uuid,${admin.json({form_id:crypto.randomUUID(),schema_version:FORM_SCHEMA.schema_version,
  field_schema:FORM_SCHEMA,scope_id:Demo.R,effective_from:iso(formFrom)})}::jsonb)`;
const [{h:formHash}]=await admin`SELECT api._payload_hash(${admin.json(FORM_SCHEMA)}::jsonb) h`;
const capture=(who,origin,lot,qty,extra=[])=>call(who,'capture_occurrence',{form_version_id:form.form_version_id,form_hash:formHash,origin_id:origin,occurred_at:iso(Date.now()),
  values:[{key:'lot',kind:'KEY',value:lot},{key:'qty',kind:'DECIMAL',value:qty},...extra]});
await capture('owner','paper-0001','LOT-A','25.5',[{key:'checked',kind:'BOOLEAN',value:true}]);
await capture('owner','paper-0002','LOT-B','10');
await capture('staff','online-0007','LOT-A','25.5');
const dupB=await capture('staff','paper-0003','LOT-B','10');
await call('owner','resolve_duplicate',{dedup_case_id:dupB.receipt.dedup_case_id,decision:'SAME_OCCURRENCE',reason:'Demo: the same delivery note was entered twice'});
// B04 (PROVISIONAL, only where the B04 writers and the UI-07 reads exist: b04/workspace merged into a local test branch). Money approval
// routes for the three S11 actions through the B02 pipeline (ordinary route: the genesis route above is this world's first), one legal entity
// and two fiscal periods are FIXTURE setup (no workspace writer yet), as tests/b04-s11-postgres.mjs does it. Budgets, approvals, reviews,
// a reservation and a credit limit then go through the console route, as the signed-in synthetic owner and the two reviewers.
let b04=null,b04books=null;
if(hasB04){
  const F=moneyFixtures(H,Demo,{SH});
  await F.routeMoney(['PublishBudget','ReserveHeadroom','PublishCreditPolicy'],{genesis:false});
  for(const a of ['PublishBudget','ReserveHeadroom','ReleaseCommitment','PublishCreditPolicy','RegisterParty'])await Demo.grant('treasurer',a);
  const E=await F.entity('Synthetic Trading Ltd'),PD=await F.period(E,'2026-12-01','2026-12-31'),PJ=await F.period(E,'2027-01-01','2027-01-31');
  const rowsOf=async who=>(await route({method:'POST',path:'/api/v1/workspace/treasury',authorization:await bearer(who),body:{tenant_id:Demo.T,scope_id:Demo.R}})).body.rows;
  const queueOf=async who=>(await route({method:'POST',path:'/api/v1/workspace/reviews',authorization:await bearer(who),body:{tenant_id:Demo.T,scope_id:Demo.R}})).body.rows;
  const both=async id=>{for(const rv of ['rev1','rev2']){const r=(await queueOf(rv)).find(x=>x.id===id);
    await call(rv,'review_approve',{request_id:r.id,expected_request_version:Number(r.request_version),review_stage_key:r.stage_key,request_payload_hash:r.request_payload_hash,
      route_version_id:r.route_version_id,stage_assignment_id:r.stage_assignment_id,reason:'Demo: checked and agreed'});}};
  const reviewOf=async id=>(await rowsOf('treasurer')).find(r=>r.kind==='APPROVAL'&&r.id===id).review_id;
  const until=iso(now+7*D);
  const b1=await call('treasurer','request_budget_approval',{entity_id:E,period_id:PD,purpose_key:'ops.purchasing',approved_amount:'800',valid_until:until});
  await both(b1.receipt.approval_request_id);
  const budget=await call('treasurer','publish_budget',{entity_id:E,period_id:PD,purpose_key:'ops.purchasing',approved_amount:'800',review_id:await reviewOf(b1.receipt.approval_request_id)});
  const BID=budget.receipt.budget_envelope_id;
  const b2=await call('treasurer','request_budget_approval',{entity_id:E,period_id:PD,purpose_key:'ops.repairs',approved_amount:'300',valid_until:until});
  await both(b2.receipt.approval_request_id);
  await call('treasurer','publish_budget',{entity_id:E,period_id:PD,purpose_key:'ops.repairs',approved_amount:'300',review_id:await reviewOf(b2.receipt.approval_request_id)});
  const repairs=(await rowsOf('treasurer')).find(r=>r.kind==='BUDGET'&&r.purpose_key==='ops.repairs').id;
  const commitUntil=iso(Math.ceil((now+30*D)/60_000)*60_000);
  const rq={budget_envelope_id:BID,amount:'250',purpose_ref:repairs,commitment_until:commitUntil};
  const r1=await call('treasurer','request_reserve_approval',{...rq,valid_until:until});await both(r1.receipt.approval_request_id);
  await call('treasurer','reserve_headroom',rq);
  const party=(await route({method:'POST',path:'/api/v1/workspace/parties',authorization:await bearer('treasurer'),body:{tenant_id:Demo.T,scope_id:Demo.R}})).body.rows
    .find(r=>r.name==='Synthetic Wholesale Ltd');
  const cq={party_id:party.id,credit_limit:'1500',currency:'XTS',valid_from:iso(Math.ceil((now+D)/60_000)*60_000)};
  const c1=await call('treasurer','request_credit_approval',{...cq,valid_until:until});await both(c1.receipt.approval_request_id);
  await call('treasurer','publish_credit_policy',{...cq,review_id:await reviewOf(c1.receipt.approval_request_id)});
  // an approved budget approval not used yet (its "use" form on the screen) and one waiting for the reviewers (the Reviews screen)
  const b3=await call('treasurer','request_budget_approval',{entity_id:E,period_id:PJ,purpose_key:'ops.purchasing',approved_amount:'900',valid_until:until});
  await both(b3.receipt.approval_request_id);
  const b4p=await call('treasurer','request_budget_approval',{entity_id:E,period_id:PJ,purpose_key:'ops.marketing',approved_amount:'400',valid_until:until});
  // UI-B04-S1 books (067 native S1 writers, PROVISIONAL), by its own synthetic member (accountant). FIXTURE setup: the two actions registered
  // as NONMONETARY requests and one registered synthetic chart of accounts (lib-ui-chart.mjs; C/299 is HELD, so the console cannot register
  // one). Through the console route: a February period asked for, approved by both reviewers and opened; a chart approval approved and not
  // used yet (the screen's "use" step); a March period waiting for the reviewers.
  for(const a of ['DefineFiscalPeriod','PublishChartOfAccounts','OpenEvidenceIntent','RegisterRuleDefinition'])await Demo.grant('accountant',a);
  // FIXTURE setup following 097 (FIN-079 MC04 correction): DefineFiscalPeriod at the entity's ENTITY leaf too (lib-ui-money.mjs periodLeaf).
  await F.periodLeaf(E,['accountant']);
  const CH=chartFixtures(H,Demo,{who:'accountant'});await CH.registerActions();
  const chart=await CH.register(chartDocument(Demo.R,'synthetic-shop-chart',SMALL_SHOP_ACCOUNTS));
  const booksOf=async()=>(await route({method:'POST',path:'/api/v1/workspace/b04_books',authorization:await bearer('accountant'),body:{tenant_id:Demo.T,scope_id:Demo.R}})).body.rows;
  const bookApproval=async id=>(await booksOf()).find(r=>r.kind==='APPROVAL'&&r.id===id);
  const feb=await call('accountant','b04_request_period_approval',{entity_id:E,starts_on:'2027-02-01',ends_on:'2027-02-28',reason:'Demo: February books',valid_until:until});
  await both(feb.receipt.request_id);const fa=await bookApproval(feb.receipt.request_id);
  await call('accountant','b04_define_fiscal_period',{entity_id:E,starts_on:fa.starts_on,ends_on:fa.ends_on,review_id:fa.review_id});
  const ch=await call('accountant','b04_request_chart_approval',{entity_id:E,revision:0,account_definition_ref:chart,effective_from:'2027-01-01',reason:'Demo: first list of accounts',valid_until:until});
  await both(ch.receipt.request_id);
  const mar=await call('accountant','b04_request_period_approval',{entity_id:E,starts_on:'2027-03-01',ends_on:'2027-03-31',reason:'Demo: March books',valid_until:until});
  b04books={chart,chart_approval:ch.receipt.request_id,waiting:mar.receipt.request_id};
  b04={entity:E,periods:{dec:PD,jan:PJ},budget:BID,repairs,unused:b3.receipt.approval_request_id,pending:b4p.receipt.approval_request_id,party:party.id};
}
// B02-E: business and sites, done by its own synthetic member (manager) so the other screens keep exactly the owner they show today. The
// three evidence records the site writers take by id are FIXTURE setup (seedEvidence, as tests/b02-site-writer-postgres.mjs); the company,
// business, sites, place and the paused site go through the console route.
for(const a of ['ProvisionLegalEntity','ProvisionBusiness','TransitionBusinessLifecycle','ConfigureLocation','CreateSite','PauseSite','ResumeSite','CloseSite'])
  await Demo.grant('manager',a);
const ev={};for(const t of ['plan','review','recon'])ev[t]=(await seedEvidence(Demo.T,Demo.R,new Date(Date.now()-3600_000),{key:'demo-site-'+t,body:JSON.stringify({site:t})})).artifact;
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const ent=await call('manager','provision_legal_entity',{legal_name:'Synthetic Traders Ltd',base_currency:'BDT',jurisdiction_key:'BD',effective_from:iso(Date.now()-1000)});
await pause(300);
const biz=await call('manager','provision_business',{entity_id:ent.receipt.entity_id,business_name:'Synthetic Corner Shop',profile_version_id:catalog.PROFILE.basic,
  locale:'BN',base_currency:'BDT',timezone:'Asia/Dhaka',effective_from:iso(Date.now()-100)});
await pause(300);
const site=async(name,code)=>(await call('manager','create_site',{business_id:biz.receipt.business_id,site_name:name,site_kind:'SHOP',site_code:code,effective_from:iso(Date.now()-50)})).receipt.site_id;
const main=await site('Synthetic Main Branch','MAIN'),second=await site('Synthetic Lake Road Branch','LAKE');
await pause(300);
await call('manager','configure_location',{site_id:main,location_code:'SHELF-A',location_kind:'SHELF',effective_from:iso(Date.now()-50)});
await call('manager','pause_site',{site_id:second,reason:'Demo: stock count',effective_from:iso(Date.now()),disposition_plan_id:ev.plan});
const hierarchy={entity:ent.receipt.entity_id,business:biz.receipt.business_id,main,paused:second,evidence:ev};
// B02-F: reviewer roles (051) by the same manager, who may also add members (048) and read the staff screen (RevokeAuthority is its read
// gate). One role is given to staff; a second role is held by nobody yet. The newcomer is an active person who is not a member here.
for(const a of ['RegisterRoleKey','AssignRoleKey','AddMember','RevokeAuthority'])await Demo.grant('manager',a);
await call('manager','register_role_key',{reviewer_role:'stock_checker',role_kind:'REVIEWER'});
await call('manager','register_role_key',{reviewer_role:'cash_checker',role_kind:'REVIEWER'});
await call('manager','assign_role',{reviewer_role:'stock_checker',principal_id:P.staff,expected_version:0});
const roles={given:'stock_checker',free:'cash_checker'};
// B02-G: devices (054). The same manager enrolls two SYNTHETIC devices of their own (synthetic names and fingerprints; no real device or
// key) and ends the old one with a reason, all through the console route.
for(const a of ['EnrollDevice','RevokeDevice'])await Demo.grant('manager',a);
const dev=async(device_key,fp)=>(await call('manager','enroll_device',{principal_id:P.manager,device_key,public_key_fingerprint:fp.repeat(32),
  valid_from:iso(Date.now()-1000),valid_to:iso(now+180*D)})).receipt?.device_id;
const devices={working:await dev('synthetic-shop-phone','7c'),old:await dev('synthetic-old-tablet','3d')};
await call('manager','revoke_device',{device_id:devices.old,reason:'Screen broken',effective_at:iso(Date.now()-500)});
// B02-H: where I work (051). The owner gives the manager a passable "work here" authority through the console; the one grant at the main
// site's own scope is FIXTURE setup (the console gives grants at the workspace root only, as in ui/tests/ui-b02h-postgres.mjs). The manager
// then chooses the whole workspace as the place they work, through the console route.
await call('owner','grant_authority',{subject_id:P.manager,action_key:'SwitchContext',valid_from:iso(Date.now()-1000),valid_to:iso(now+60*D),effect:'ALLOW',delegable:true});
const [mainScope]=await admin`SELECT id FROM iam.scope_registry WHERE tenant_id=${Demo.T} AND scope_kind='SITE' AND site_id=${main}`;
await admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
  VALUES (${crypto.randomUUID()},${Demo.T},1,now(),now(),${Demo.m.manager},'SwitchContext',${mainScope.id},NULL,NULL,now()-interval '1 minute',NULL,NULL,'ALLOW')`;
if(process.argv[4]==='ui_002_browser'){
  // Same exact-scope fixture as SwitchContext above. The server selects the site via the real writer.
  await admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
    VALUES (${crypto.randomUUID()},${Demo.T},1,now(),now(),${Demo.m.manager},'ResolveEffectiveConfiguration',${mainScope.id},NULL,NULL,now()-interval '1 minute',NULL,NULL,'ALLOW')`;
  await call('manager','switch_context',{entity_id:hierarchy.entity,business_id:hierarchy.business,site_id:main});
}else await call('manager','switch_context',{});
const workplace={site_scope:mainScope.id};
// B02-D: one SYNTHETIC money approval request waiting for the two reviewers (the Reviews screen). No console op opens a generic request
// (each money screen opens its own), so req opens it with the merged api.request_effect_approval (041) under the route set up above.
await Demo.grant('req','fixture.route.policy');
const [waiting]=await w.begin(async q=>{await q`SELECT * FROM api.bind_subject(${await token('req')})`;
  return q`SELECT * FROM api.request_effect_approval(${S('req')},${Demo.T}::uuid,${Demo.R}::uuid,'fixture.route.policy','400','XTS',${'ab'.repeat(32)},${new Date(now+7*D)},NULL)`;});
const review={request_id:waiting.request_id,title:'fixture.route.policy'};
// B02-I uses the same restricted login and independent reviewers. Keep the earlier one-row review fixture intact.
if(process.argv[4]==='ui_b02i_browser'){
  for(const who of ['req','rev1'])await Demo.grant(who,'TransitionRequest');
  for(const action of ['fixture.note.publish','fixture.note.lapsed']){
    await rt.life.registerActionSubject({authorization:await bearer('owner'),tenantId:Demo.T,scopeId:Demo.R,actionKey:action,subjectKind:'NONMONETARY'});
    await Demo.grant('req',action);
    await H.as('req',q=>q`SELECT * FROM api.request_action(${S('req')},${Demo.T}::uuid,${Demo.R}::uuid,${action},
      '{}'::jsonb,'Synthetic note','{}'::uuid[],NULL,clock_timestamp()+${action.endsWith('lapsed')?'1 second':'1 day'}::interval,${key('note')})`);
  }
  await new Promise(resolve=>setTimeout(resolve,1100));
}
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
console.log(JSON.stringify({origin:'http://127.0.0.1:'+app.address().port,users,tenant:Demo.T,scope:Demo.R,consent:consent.artifact,catalog,units:U,items,form:form.form_version_id,form_from:formFrom,b04,review,hierarchy,roles,devices,workplace,b04books}));
process.stdin.resume();process.stdin.on('close',async()=>{app.close();await w.end();await admin.end();process.exit(0);});
