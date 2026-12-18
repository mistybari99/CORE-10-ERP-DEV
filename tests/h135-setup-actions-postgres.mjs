// H-13.5 preview, issue #104: the four 050 setup actions in the grant registry (migration 108, K-3 slice B04-H135-SETUP-ACTIONS).
// Fail-first PostgreSQL suite. SYNTHETIC ONLY: a throwaway database, synthetic principals, tenant and signing key; nothing here is a
// deployment value or a secret.
//
// Finding (#104): 050 never registered ProvisionLegalEntity, ProvisionBusiness, ConfigureLocation and TransitionBusinessLifecycle in
// iam.grantable_action (048), while every later writer migration registers its actions. So the 051 resolver (iam.resolve_scope_fact, read
// by 067 api.ui_my_authority) answers ACTION_NOT_REGISTERED for them even when the member holds a current root ALLOW grant, the screen
// (web/workspace.js actionView) keeps their buttons disabled, and GrantAuthority (048 grant_authority -> iam.grantable_action_check) refuses
// to grant them. 108 appends the four rows (NONMONETARY, handler = the 050 api function, handler_migration '050', SUPPORTED,
// first_owner_default false) and nothing else: no grant, no function, no other row.
//
// The database is migrated through 107 by the caller. The suite seeds the preview shape first (the Owner's demo membership at the tenant
// root with the root ALLOW grants of deploy/supabase/preview/bootstrap-owner.sql on the bootstrap branch, the database armed as demo), proves
// the defect on 001..107, then applies migrations/108_*.sql exactly as tools/migrate.py does (its bytes, then its ledger row with the file's
// sha256, in one transaction) and proves the fix on the populated database:
//   SA-01 before 108 (precondition, no vacuous pass): the ledger ends at 107; the owner's facts for the three setup actions are
//         ACTION_NOT_REGISTERED (not allowed) although he holds root ALLOW grants; GrantAuthority for them is refused.
//   SA-02 108 applied to the populated database: exactly four iam.grantable_action rows are added (nothing else in any table, apart from the
//         ledger row), equal to the four rows above; each action's registration state is NONMONETARY; the 054 work class rows are unchanged.
//   SA-03 the owner (demo membership, root ALLOW grant): my_authority through the console route answers ROOT_ALLOW_FACT, allowed, for
//         ProvisionLegalEntity, ProvisionBusiness and ConfigureLocation; none answers ACTION_NOT_REGISTERED; TransitionBusinessLifecycle (no
//         grant: the bootstrap leaves it out) answers NO_CURRENT_GRANT; nothing is written.
//   SA-04 a member without a grant: each of the four answers NO_CURRENT_GRANT, not allowed; a DENY grant answers DENY_FACT; a non-member
//         is refused; the member's setup command is still refused (not_authorized) and writes no entity.
//   SA-05 GrantAuthority can now grant each of the four through the console route (COMMITTED with a receipt; the same key replays); the
//         grantee's fact becomes ROOT_ALLOW_FACT, allowed.
//   SA-06 no automatic grant: 108 wrote no iam.authority_grant row (SA-02 census) and the grants of the four actions are exactly the
//         fixture and SA-05 grants; first_owner_default is false for all four, so the fixed first-owner set does not include them; each
//         command keeps its own checks (the owner's ProvisionLegalEntity commits through the route; a malformed request is refused).
// CLI: node tests/h135-setup-actions-postgres.mjs <socket-dir> <database>   -> one receipt JSON {h135_setup_actions_postgres, failed, tests}
import {createHash} from 'node:crypto';
import {readFileSync, readdirSync} from 'node:fs';
import {uiHarness,refusal} from '../ui/tests/lib-ui.mjs';
import {createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';

const [socketDir,database]=process.argv.slice(2);
if(!socketDir||!database)throw new Error('usage: <socket-dir> <database>');
const MIGRATIONS=new URL('../migrations/',import.meta.url);
const M108=readdirSync(MIGRATIONS).find(f=>/^108_[a-z0-9_]+\.sql$/.test(f));
const SETUP=['ProvisionLegalEntity','ProvisionBusiness','ConfigureLocation'];
const FOUR=[...SETUP,'TransitionBusinessLifecycle'];
// the rows 108 must add, as (action_key, subject_kind, handler, handler_migration, state, first_owner_default)
const ROWS=[['ConfigureLocation','NONMONETARY','configure_location','050','SUPPORTED',false],
  ['ProvisionBusiness','NONMONETARY','provision_business','050','SUPPORTED',false],
  ['ProvisionLegalEntity','NONMONETARY','provision_legal_entity','050','SUPPORTED',false],
  ['TransitionBusinessLifecycle','NONMONETARY','transition_business_lifecycle','050','SUPPORTED',false]];
// the root ALLOW grants of the preview bootstrap (bootstrap-owner.sql c_actions): people and access, setup, parties, items, settings
const BOOTSTRAP=['GrantAuthority','RevokeAuthority','AddMember','RegisterRoleKey','AssignRoleKey','ProvisionLegalEntity','ProvisionBusiness',
  'CreateSite','ConfigureLocation','RegisterParty','RegisterItem','PublishConversion','RegisterBarcode','DefineAttribute',
  'ResolveEffectiveConfiguration','ComposeProfile','PreviewActivation'];
const ALLOWED=new Set(['ROOT_ALLOW_FACT','SCOPED_ALLOW_FACT','DELEGATED_ALLOW_FACT']);

const H=await uiHarness('h135',['owner','staff','denied','grantee','outsider'],{socketDir,database});
const {admin,w,P,S,as,census,delta,test,setup,finish,bearer,verify,key}=H;
const empty=d=>Object.keys(d).length===0;
const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify));
const call=async(who,op,body)=>route({method:'POST',path:'/api/v1/workspace/'+op,authorization:await bearer(who),body});
const now=(ms=0)=>new Date(Date.now()+ms).toISOString();
const facts=async(who,A,actions)=>{const r=await call(who,'my_authority',{tenant_id:A.T,scope_id:A.R,input:{actions}});
  return {status:r.status,body:r.body,rows:Object.fromEntries((r.body?.rows??[]).map(x=>[x.action_key,{fact:x.fact,allowed:x.allowed}]))};};
const registry=async()=>(await admin`SELECT action_key,subject_kind,handler,handler_migration,state,first_owner_default FROM iam.grantable_action
  WHERE action_key IN ${admin(FOUR)} ORDER BY action_key COLLATE "C"`).map(r=>[r.action_key,r.subject_kind,r.handler,r.handler_migration,r.state,r.first_owner_default]);
const workClass=async()=>(await admin`SELECT action_key||':'||work_class||':'||array_to_string(handlers,',')||':'||handler_migration AS r
  FROM sas.action_work_class WHERE action_key IN ${admin(FOUR)} ORDER BY action_key COLLATE "C"`).map(r=>r.r);
// valid_from one second in the past (051 grant_authority admits up to 5 s back), so the grant is current at once: no sleep
const grantInput=(principal,action)=>({subject_id:principal,action_key:action,valid_from:now(-1000),valid_to:now(7*86_400_000),effect:'ALLOW',delegable:false});
let ok=false;
try{
  const {A}=await setup({A:['owner','staff','denied','grantee'],B:['outsider']});
  await H.demoMarker();   // the preview database is armed as demo (UI-06: every command needs the live marker)
  for(const a of BOOTSTRAP)await A.grant('owner',a);
  await A.grant('denied','ConfigureLocation',{effect:'DENY'});
  const base={tenant_id:A.T,scope_id:A.R};
  const fixtureGrants=async()=>(await admin`SELECT action_key||':'||effect AS r FROM iam.authority_grant WHERE action_key IN ${admin(FOUR)}
    ORDER BY 1`).map(r=>r.r);

  await test('SA-01',async(o,ok)=>{
    o.ledger=(await admin`SELECT max(sequence)::int n FROM foundation.migration`)[0].n;ok(o.ledger===107,'the database ends at 107 (108 not yet applied)');
    o.registry=await registry();ok(o.registry.length===0,'the four 050 actions are not in the grant registry before 108');
    const f=await facts('owner',A,SETUP);o.facts=f.rows;
    ok(f.status===200&&SETUP.every(k=>f.rows[k]?.fact==='ACTION_NOT_REGISTERED'&&f.rows[k].allowed===false),
      'with a root ALLOW grant the owner still reads ACTION_NOT_REGISTERED (the disabled buttons of #104)');
    o.rootFact=(await admin`SELECT iam.root_grant_fact(${S('owner')},${A.T}::uuid,${A.R}::uuid,'ProvisionLegalEntity') f`)[0].f;
    ok(o.rootFact==='ROOT_ALLOW_FACT','the root grant itself is current (the writer admits it)');
    const c0=await census();
    const g=await call('owner','grant_authority',{...base,input:grantInput(P.grantee,'ConfigureLocation'),idempotency_key:key('pre')});
    o.grant={status:g.status,code:g.body?.code,reason:g.body?.reason};ok(g.body?.status!=='COMMITTED','GrantAuthority cannot grant an unregistered action');
    o.grantDirect=await refusal(()=>as('owner',tx=>tx`SELECT * FROM api.grant_authority(${S('owner')},${A.T}::uuid,
      ${tx.json({...grantInput(P.grantee,'ConfigureLocation'),scope_id:A.R,record_selector_kind:'SCOPE_ALL',field_mode:'REGISTERED_ACTION_DEFAULT'})}::jsonb,${key('pre-direct')})`));
    ok(o.grantDirect.startsWith('23514:action_not_grantable: unknown'),'the 048 writer refuses it: action_not_grantable unknown');
    o.changed=Object.keys(delta(c0,await census())).filter(t=>t!=='iam.scope_decision');ok(o.changed.length===0,'the refusal writes no grant');
  });

  let applied=false;
  await test('SA-02',async(o,ok)=>{
    o.file=M108??'absent';ok(!!M108,'migrations/108_*.sql exists');
    if(!M108)return;
    const raw=readFileSync(new URL(M108,MIGRATIONS));o.sha256=createHash('sha256').update(raw).digest('hex');
    const c0=await census();
    // exactly as tools/migrate.py applies one migration: its bytes, then its ledger row, inside the chain's transaction and lock
    await admin.begin(async tx=>{await tx`SELECT pg_advisory_xact_lock(63010, 1)`;await tx.unsafe(raw.toString('utf8'));
      await tx`INSERT INTO foundation.migration(sequence,name,sha256) VALUES (108,${M108},${o.sha256})`;});
    applied=true;
    o.changed=delta(c0,await census());
    ok(JSON.stringify(o.changed)===JSON.stringify({'foundation.migration':1,'iam.grantable_action':4}),'108 adds exactly four registry rows and its ledger row');
    o.registry=await registry();ok(JSON.stringify(o.registry)===JSON.stringify(ROWS),'the four rows as proposed in #104');
    o.states=Object.fromEntries((await admin`SELECT k,iam.action_registration_state(${A.T}::uuid,k) s FROM unnest(${FOUR}::text[]) k`).map(r=>[r.k,r.s]));
    ok(FOUR.every(k=>o.states[k]==='NONMONETARY'),'each is a registered NONMONETARY action (handler present, no drift)');
    o.workClass=await workClass();
    ok(JSON.stringify(o.workClass)===JSON.stringify(['ConfigureLocation:MANDATORY:configure_location:050','ProvisionBusiness:MANDATORY:provision_business:050',
      'ProvisionLegalEntity:MANDATORY:provision_legal_entity:050','TransitionBusinessLifecycle:MANDATORY:transition_business_lifecycle:050']),'054 work class rows unchanged');
    o.preserved=await refusal(()=>admin`UPDATE iam.grantable_action SET first_owner_default=true WHERE action_key='ProvisionBusiness'`);
    ok(o.preserved!=='OK','the registry stays insert-only');
  });

  await test('SA-03',async(o,ok)=>{
    ok(applied,'108 applied');
    const c0=await census();
    const f=await facts('owner',A,FOUR);o.facts=f.rows;
    ok(f.status===200&&SETUP.every(k=>f.rows[k]?.fact==='ROOT_ALLOW_FACT'&&f.rows[k].allowed===true),'the owner reads the three setup actions allowed');
    ok(FOUR.every(k=>f.rows[k]&&f.rows[k].fact!=='ACTION_NOT_REGISTERED'),'none answers ACTION_NOT_REGISTERED');
    ok(f.rows.TransitionBusinessLifecycle?.fact==='NO_CURRENT_GRANT'&&f.rows.TransitionBusinessLifecycle.allowed===false,'no grant, not allowed');
    o.changed=delta(c0,await census());ok(empty(o.changed),'nothing written');
  });

  await test('SA-04',async(o,ok)=>{
    ok(applied,'108 applied');
    const c0=await census();
    const f=await facts('staff',A,FOUR);o.facts=f.rows;
    ok(f.status===200&&FOUR.every(k=>f.rows[k]?.fact==='NO_CURRENT_GRANT'&&f.rows[k].allowed===false),'a member without a grant is not allowed');
    const d=await facts('denied',A,['ConfigureLocation']);o.deny=d.rows.ConfigureLocation;
    ok(o.deny?.fact==='DENY_FACT'&&o.deny.allowed===false,'a DENY grant answers DENY_FACT');
    o.outsider=(await facts('outsider',A,SETUP)).body;ok(o.outsider?.code==='not_authorized','a non-member is refused');
    o.changed=delta(c0,await census());ok(empty(o.changed),'reads write nothing');
    const c1=await census();
    const r=await call('staff','provision_legal_entity',{...base,input:{legal_name:'Synthetic Staff Ltd',base_currency:'BDT',jurisdiction_key:'BD',effective_from:now(-1000)},idempotency_key:key('staff-le')});
    o.command={status:r.status,code:r.body?.code};ok(r.body?.code==='not_authorized','the member\'s setup command is still refused');
    o.commandChanged=Object.keys(delta(c1,await census())).filter(t=>t!=='iam.scope_decision');ok(o.commandChanged.length===0,'no entity, receipt or audit written');
  });

  await test('SA-05',async(o,ok)=>{
    ok(applied,'108 applied');
    o.grants={};
    for(const a of FOUR){const k=key('grant-'+a),input=grantInput(P.grantee,a);
      const g=await call('owner','grant_authority',{...base,input,idempotency_key:k});
      const again=await call('owner','grant_authority',{...base,input,idempotency_key:k});
      o.grants[a]={status:g.body?.status,code:g.body?.code,replay:again.body?.status};
      ok(g.status===200&&g.body?.status==='COMMITTED'&&typeof g.body?.receipt?.grant_id==='string','GrantAuthority commits '+a);
      ok(again.body?.status==='REPLAYED'&&again.body?.receipt?.grant_id===g.body?.receipt?.grant_id,'the same key replays '+a);}
    const f=await facts('grantee',A,FOUR);o.facts=f.rows;
    ok(FOUR.every(k=>f.rows[k]?.fact==='ROOT_ALLOW_FACT'&&f.rows[k].allowed===true),'the grantee now holds each of the four');
  });

  await test('SA-06',async(o,ok)=>{
    ok(applied,'108 applied');
    o.grants=await fixtureGrants();
    const want=[...SETUP.map(a=>a+':ALLOW'),'ConfigureLocation:DENY',...FOUR.map(a=>a+':ALLOW')].sort();
    ok(JSON.stringify(o.grants)===JSON.stringify(want),'the grants of the four actions are exactly the fixture and SA-05 grants');
    o.firstOwner=(await admin`SELECT action_key FROM iam.grantable_action WHERE first_owner_default ORDER BY 1`).map(r=>r.action_key);
    ok(FOUR.every(k=>!o.firstOwner.includes(k)),'the fixed first-owner set does not include them');
    const k=key('owner-le'),input={legal_name:'Synthetic Preview Ltd',base_currency:'BDT',jurisdiction_key:'BD',effective_from:now(-1000)};
    const e=await call('owner','provision_legal_entity',{...base,input,idempotency_key:k});
    o.entity={status:e.status,state:e.body?.status};ok(e.status===200&&e.body?.status==='COMMITTED','the owner\'s ProvisionLegalEntity commits through the route');
    const bad=await call('owner','provision_legal_entity',{...base,input:{...input,base_currency:'not a currency'},idempotency_key:key('owner-le-bad')});
    o.invalid={status:bad.status,code:bad.body?.code};ok(bad.body?.status!=='COMMITTED','a malformed request is still refused by the command');
  });
}catch(e){H.OUT.setup={status:'FAIL',failed:['setup: '+(e?.code?e.code+':':'')+(e?.message??e)]};}
finally{ok=await finish('h135_setup_actions_postgres');}
process.exit(ok?0:1);
