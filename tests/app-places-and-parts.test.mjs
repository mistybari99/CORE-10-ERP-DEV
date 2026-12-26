// Who is not the Owner reaches the home of his business, and the list of people says who each one is (H-21.38 (1), (5), migration ui_places_and_parts), through the
// public route on the demo workspace as Protected DEV has it. The clerk and the approver see the business and its shops and nothing more, every business they see opens,
// and one they do not see does not; the Owner sees what he saw. SYNTHETIC data only; what is set up by hand is named where it is done.
import assert from 'node:assert/strict';
import {createHash,randomUUID as uuid} from 'node:crypto';
import test from 'node:test';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';
import {DEMO_KEY,demoWorkspace,withPostgres} from '../ui/tests/lib-ui-money.mjs';

if (process.argv.length===2) test('the clerk and the approver find their business in the list, and only theirs',()=>{
  assert.deepEqual(withPostgres('tests/app-places-and-parts.test.mjs',[]),{ok:true});
});
else await exercise(process.argv[2]);

async function exercise(host) {
  const H=await uiHarness('flow',['registrar','checker','demo_approver','demo_clerk','visitor','stranger'],{socketDir:host,database:'flow'}),{admin,w,verify,bearer,key,P,S}=H;
  const D=await demoWorkspace(host,'flow',S('owner'));
  try {
    await H.setup({});await D.arm();await D.signIn();await D.bootstrap();
    await admin`INSERT INTO auth.users (id,email) VALUES (${S('demo_approver')},'demo-reviewer-a@core10-demo.test'),(${S('demo_clerk')},'demo-staff@core10-demo.test'),
      (${S('registrar')},'demo-supervisor@core10-demo.test'),(${S('checker')},'demo-reviewer-b@core10-demo.test')`;
    await D.apply(D.batch());
    const [{t:T,r:R,p:owner}]=await admin`SELECT t.id t,s.id r,t.bootstrap_principal_id p FROM sas.tenant t JOIN iam.scope_registry s ON s.tenant_id=t.id AND s.scope_kind='TENANT' WHERE t.setup_key=${DEMO_KEY}`;
    P.owner=owner;
    const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify)),now=(ms=0)=>new Date(Date.now()+ms).toISOString(),until=()=>now(3600000),wait=ms=>new Promise(r=>setTimeout(r,ms));
    const call=async(who,op,input={},scope=R,extra={})=>route({method:'POST',path:'/api/v1/workspace/'+op,authorization:await bearer(who),body:{tenant_id:T,scope_id:scope,input,...extra}});
    const send=(who,op,input,scope,k=key(op))=>call(who,op,input,scope,{idempotency_key:k});
    const done=async(who,op,input,scope)=>{const r=await send(who,op,input,scope);assert.equal(r.status,200,who+' '+op+' '+JSON.stringify(r.body));return r.body.receipt;};
    const read=async(who,op,input={},scope=R)=>{const r=await call(who,op,input,scope);assert.equal(r.status,200,who+' '+op+' '+JSON.stringify(r.body));return r.body;};
    const refused=async(r,status,code)=>{const x=await r;assert.equal(x.status,status,JSON.stringify(x.body));if(code)assert.equal(x.body.code,code);};
    const [{entity,leaf,business}]=await admin`SELECT e.id entity,s.id leaf,b.id business FROM org.legal_entity e JOIN iam.scope_registry s ON s.entity_id=e.id AND s.scope_kind='ENTITY'
      JOIN org.business b ON b.tenant_id=e.tenant_id AND b.setup_key=e.setup_key WHERE e.tenant_id=${T} AND e.setup_key='demo-seed/bakery'`;
    const sites=Object.fromEntries((await admin`SELECT s.site_code code,s.id,c.id scope,l.id place,l.location_code store,s.name FROM org.site s JOIN iam.scope_registry c ON c.site_id=s.id AND c.scope_kind='SITE'
      JOIN org.location l ON l.site_id=s.id WHERE s.tenant_id=${T}`).map(r=>[r.code,r])),one=sites['DEMO-1'],two=sites['DEMO-2'];
    const items=Object.fromEntries((await admin`SELECT i.name,i.id,i.item_code code,i.base_uom_id uom,u.unit_code unit FROM mdm.item i JOIN mdm.unit u ON u.id=i.base_uom_id WHERE i.tenant_id=${T}`).map(r=>[r.name,r]));
    const [{supplier}]=await admin`SELECT id supplier FROM mdm.party WHERE tenant_id=${T}`;
    const flour=items['ডেমো ময়দা'.normalize('NFC')],egg=items['ডেমো ডিম'.normalize('NFC')];

    const list=async who=>(await read(who,'hierarchy')).rows,kinds=rows=>[...new Set(rows.map(r=>r.kind))].sort(),ids=(rows,kind)=>rows.filter(r=>r.kind===kind).map(r=>r.id).sort();
    const opens=async who=>{for(const id of ids(await list(who),'BUSINESS'))await read(who,'business_home',{business_id:id});};
    const other=await admin.begin(async tx=>{   // FIXTURE: a second business, of another legal entity
      const e=uuid(),b=uuid();
      await tx`SET LOCAL session_replication_role=replica`;
      await tx`INSERT INTO org.legal_entity SELECT (jsonb_populate_record(x,jsonb_build_object('id',${e}::text,'legal_name','Synthetic other company','setup_key','synthetic-other'))).* FROM org.legal_entity x WHERE x.id=${entity}`;
      await tx`INSERT INTO org.business SELECT (jsonb_populate_record(x,jsonb_build_object('id',${b}::text,'name','Synthetic other business','setup_key','synthetic-other'))).* FROM org.business x WHERE x.id=${business}`;
      const [be]=await tx`SELECT string_agg(quote_ident(column_name),',') c FROM information_schema.columns WHERE table_schema='org' AND table_name='business_entity' AND is_generated='NEVER'`;
      await tx.unsafe(`INSERT INTO org.business_entity (${be.c}) SELECT ${be.c} FROM jsonb_populate_record(NULL::org.business_entity,(SELECT to_jsonb(x)-'association_period'||$1::text::jsonb FROM org.business_entity x WHERE x.business_id=$2))`,
        [JSON.stringify({id:uuid(),business_id:b,entity_id:e}),business]);
      return {e,b};});
    const give=async(who,action_key,place_id)=>done('owner',place_id?'grant_authority_below_root':'grant_authority',{subject_id:P[who],action_key,...(place_id?{place_id}:{}),valid_from:now(-25),valid_to:now(7200000),effect:'ALLOW',delegable:false});

    // a paper of the workspace, so that the list of the Owner has every kind of row
    const body=JSON.stringify({schema:'c21.opening-source.synthetic.r1',label:'SYNTHETIC',header:[{column:'a',kind:'TEXT'}],rows:[['x']]}),hash=createHash('sha256').update(body).digest('hex'),second=t=>t.replace(/\.\d+Z$/,'Z');
    const {intent_id}=await done('demo_clerk','open_evidence_intent',{intent_kind:'OPENING_IMPORT',intent_key:key('sheet'),target_key:'opening_batch',version_key:'c21-r1',target_digest:hash,expires_at:second(now(3600000))},leaf);
    await done('demo_clerk','register_opening_source_evidence',{intent_id,quarantine_id:uuid(),expected_content_hash:hash,captured_at:second(now(-1000)),source_description:'SYNTHETIC',content_base64:Buffer.from(body).toString('base64')},leaf);
    // ---- who works here sees the business, its company and its shops, as the Owner's own rows say them
    const all=await list('owner');
    assert.deepEqual([ids(all,'BUSINESS'),kinds(all).filter(k=>['LOCATION','PROFILE','EVIDENCE'].includes(k))],[[business,other.b].sort(),['EVIDENCE','LOCATION','PROFILE']]);
    for(const who of ['demo_clerk','demo_approver']){
      const mine=await list(who),part=(await admin`SELECT DISTINCT s.scope_kind k FROM iam.authority_grant g JOIN iam.membership m ON m.id=g.membership_id JOIN iam.scope_registry s ON s.id=g.scope_id
        WHERE m.tenant_id=${T} AND m.principal_id=${P[who]} AND g.revoked_at IS NULL`).map(r=>r.k);
      assert.deepEqual(kinds(mine),['BUSINESS','ENTITY','SITE'],who+' '+part);
      for(const r of mine)assert.deepEqual(r,all.find(a=>a.kind===r.kind&&a.id===r.id),who+' gets the row of the Owner');
      // a right at the root of the workspace is a right in each of its businesses
      assert.deepEqual(ids(mine,'BUSINESS'),part.includes('TENANT')?[business,other.b].sort():[business],who);
      assert.deepEqual(ids(mine,'SITE'),[one.id,two.id].sort(),who);
      await opens(who);
    }
    // ---- a member without a right here and somebody who is no member get nothing
    await done('owner','add_member',{principal_id:P.visitor});
    for(const who of ['registrar','stranger','visitor'])await refused(call(who,'hierarchy'),403);
    await refused(call('demo_clerk','hierarchy',{},leaf),403);
    await give('visitor','RegisterRoleKey');                          // a right in the workspace, but none of the work in a business
    await refused(call('visitor','hierarchy'),403);
    // ---- a right at one shop shows that shop, a right at a business or a company shows what is under it, and no other
    const seen=async(home=true)=>{const r=await list('visitor');if(home)await opens('visitor');return [ids(r,'ENTITY'),ids(r,'BUSINESS'),ids(r,'SITE'),kinds(r).filter(k=>!['ENTITY','BUSINESS','SITE'].includes(k))];};
    const drop=()=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;       // FIXTURE: the right ended by hand
      await tx`UPDATE iam.authority_grant g SET revoked_at=now() FROM iam.membership m WHERE m.id=g.membership_id AND m.tenant_id=${T} AND m.principal_id=${P.visitor} AND g.action_key<>'RegisterRoleKey'`;});
    await give('visitor','RecordReceiptEvidence',one.scope);
    assert.deepEqual(await seen(),[[entity],[business],[one.id],[]]);
    await drop();await refused(call('visitor','hierarchy'),403);
    const [{place}]=await admin`SELECT id place FROM iam.scope_registry WHERE scope_kind='BUSINESS' AND business_id=${business}`;
    await give('visitor','RecordReceiptEvidence',place);
    assert.deepEqual(await seen(),[[entity],[business],[one.id,two.id].sort(),[]]);
    await drop();
    await give('visitor','MatchSupplierInvoice',leaf);
    assert.deepEqual(await seen(),[[entity],[business],[one.id,two.id].sort(),[]]);
    await drop();await refused(call('visitor','hierarchy'),403);
    await give('visitor','ReviewAction');
    assert.deepEqual((await seen())[1],[business,other.b].sort());
    await drop();await refused(call('visitor','hierarchy'),403);
    // ---- who sells or keeps the drawer finds his shop too, and on its home the way of the day without one figure; so does who has his right at a place inside the shop
    await give('visitor','CommitOrder',one.scope);
    assert.deepEqual(await seen(false),[[entity],[business],[one.id],[]]);
    const way=(await call('visitor','business_home',{business_id:business})).body;assert.deepEqual([way.figures,way.steps.length>0],[null,true]);
    await drop();
    const shelf=uuid();await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,site_id,location_id,valid_from)
      SELECT ${shelf},tenant_id,'LOCATION',entity_id,business_id,site_id,${two.place},${now(-86400000)} FROM iam.scope_registry WHERE id=${two.scope} AND NOT EXISTS (SELECT FROM iam.scope_registry WHERE scope_kind='LOCATION' AND location_id=${two.place})`;
    const [{inside}]=await admin`SELECT id inside FROM iam.scope_registry WHERE scope_kind='LOCATION' AND location_id=${two.place}`;
    await give('visitor','RecordDisposition',inside);
    assert.deepEqual(await seen(false),[[entity],[business],[two.id],[]]);
    await drop();
    await give('visitor','ManageCashShift');
    assert.deepEqual((await seen(false))[1],[business,other.b].sort());
    await drop();await refused(call('visitor','hierarchy'),403);
    // ---- every right there is, given at the root: one about the workspace itself opens nothing, every other one the businesses, also one that comes later
    const people=['AddMember','GrantAuthority','RevokeAuthority','RegisterRoleKey','AssignRoleKey','EnrollDevice','RevokeDevice','GrantSupport','RevokeSupport','ConfigureSupportLifecycle','SwitchContext','SetDemoMembers',
      'SuspendTenant','ComposeProfile','PreviewActivation','ActivateProfile','RetirePack','ConfigureBusinessReactivation','TransitionCapabilityAssignment','RegisterCapability','ReviewCapabilityRegistration'];
    const common=['RegisterPartyContact','DefineAttribute','EnableTracking','PublishMasterAttribute','RegisterIdentityCrosswalk',
      'RetireMasterIdentity','PublishPolicy','PublishMetricDefinition','PublishReport','RefreshProjection','ReadScopedProjection','ResolveEffectiveConfiguration','CreateImpactPreview','RunScenario'];
    const known=await admin`SELECT action_key k, state FROM iam.grantable_action ORDER BY 1`,rights=known.filter(r=>r.state==='SUPPORTED').map(r=>r.k),opened=[];      // a HELD one gives nobody anything
    assert.deepEqual([...people,...common].filter(k=>!known.some(r=>r.k===k)),[]);
    for(const right of rights){
      const [{id}]=await admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,valid_from,valid_to,effect)
        SELECT gen_random_uuid(),${T},1,now(),now(),m.id,${right},${R},now()-interval '1 minute',NULL,'ALLOW' FROM iam.membership m WHERE m.tenant_id=${T} AND m.principal_id=${P.visitor} RETURNING id`;
      const r=await call('visitor','hierarchy');if(r.status===200)opened.push(right);else assert.equal(r.status,403,right+JSON.stringify(r.body));
      await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE iam.authority_grant SET revoked_at=now() WHERE id=${id}`;});
    }
    assert.deepEqual(opened,rights.filter(k=>!k.startsWith('approval_settings.')&&![...people,...common].includes(k)));
    for(const k of ['IssueStock','RecordDirectPurchase','RecordCashTender','PublishRecipeBOM','SetBusinessOption','RegisterItem','RegisterParty','RegisterBarcode','PublishConversion','ResolveDuplicate','CaptureOccurrence'])assert.ok(opened.includes(k),k);
    // ---- who writes down goods has the list of goods, and now a business to open it from; there he sees no more than any other worker
    await give('visitor','RegisterItem');assert.equal((await call('visitor','items')).status,200);
    assert.deepEqual([(await seen(false))[1],(await seen(false))[3]],[[business,other.b].sort(),[]]);await refused(call('visitor','business_home',{business_id:business}),403);
    await drop();await refused(call('visitor','hierarchy'),403);
    // ---- who changes shops still sees everything, as before
    await give('visitor','CreateSite');
    assert.deepEqual(await list('visitor'),await list('owner'));

    // ---- the list of people says who each one is; every other row says nothing in that column
    const staff=(await read('owner','staff')).rows,part=Object.fromEntries(staff.filter(r=>r.kind==='MEMBER').map(r=>[r.principal_id,r.part]));
    const seeds=await admin`SELECT id FROM iam.principal WHERE auth_subject IN ('synthetic-seed/demo-bakery','synthetic-seed/demo-sale-accounts','synthetic-seed/demo-making-account','synthetic-seed/demo-transit-account')`;assert.equal(seeds.length,4);      // members for the one minute of their seed (153, 200, 221, 227)
    assert.deepEqual(part,{[P.owner]:'OWNER',[P.demo_approver]:'APPROVER',[P.demo_clerk]:'CLERK',[P.registrar]:'REGISTRAR',[P.checker]:'CHECKER',[P.visitor]:'MEMBER',...Object.fromEntries(seeds.map(x=>[x.id,'MEMBER']))});
    assert.ok(staff.some(r=>r.kind!=='MEMBER')&&staff.every(r=>r.kind==='MEMBER'||r.part===null));
    await refused(call('demo_clerk','staff'),403);
    process.stdout.write(JSON.stringify({ok:true}));
  } finally {await D.end();await w.end();await admin.end();}
}
