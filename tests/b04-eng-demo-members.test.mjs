// The demo members option (migrations/NNN_b04_demo_members.sql, NNN_b04_demo_costs.sql and NNN_b04_demo_rights.sql; Center E-131, E-133, E-135, E-136, H-21.33 (8) A, H-21.34, K-158 (3), K-166 (7), K-178, K-192 (2)(a), K-197 (2)) in the protected batch, on
// the hosted shape of ui/tests/lib-ui-money.mjs. SYNTHETIC data only, throwaway local databases. Checked here:
//   * no marker, no demo workspace, a sign-in that is not there: no grant, only the two registry rows (and the seed's rows, where it runs);
//   * ON by the batch: exactly the listed grants for the Owner, the approver and the store clerk at the root, the entity, the business and both
//     sites, judged by the resolver that every command asks (051 iam.resolve_scope_fact); an action that is still HELD stays closed;
//   * the Owner's signed switch: OFF revokes exactly those grants and what was delegated from them, deletes nothing, keeps a grant that a person
//     gave and the switch itself; ON gives them back; the batch never switches it ON again; a replay writes nothing;
//   * the platform part: one synthetic root, one release record, two platform grants for two other people, each for one capability only; OFF ends the
//     grants, ON on screen does not give them back, a release does; no application role can write or widen one;
//   * registrar and checker are members without any right while the option is ON; OFF ends exactly the memberships the option made;
//   * nobody else can switch it, and no other workspace can have it, also with the same people and the same right;
//   * a site made later gets its grants from the next ON; the r1 bootstrap still verifies;
//   * every refusal, each with nothing written;
//   * the four later rights of the Owner and the four accounts for costs (K-187, K-189): given once, OFF where a person switched it OFF, and what a shop
//     may then name on a voucher;
//   * the Owner's rights to take a running cost back (K-197), correct a lot's date, withdraw a slip and publish a recipe, and the fifteen selling rights that the clerk may hold without stopping the option (K-192);
//   * the Owner's right to make a unit (K-214); the two that go with it are the Owner's own since the workspace was made, and OFF leaves them;
//   * the Owner's rights of making goods and of sending them to another place (K-191, K-202, K-209), and the two of receiving, which the clerk may hold without stopping the option.
import assert from 'node:assert/strict';
import {randomUUID as uuid} from 'node:crypto';
import {readFileSync,readdirSync} from 'node:fs';
import test from 'node:test';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {demoWorkspace,withPostgres,DEMO_KEY} from '../ui/tests/lib-ui-money.mjs';

const FILE=readdirSync(new URL('../migrations/',import.meta.url)).find(f=>/^\d{3}_b04_demo_members\.sql$/.test(f));
const SQL=readFileSync(new URL('../migrations/'+FILE,import.meta.url),'utf8'),
  // the first ON once more, outside the ledger, with the grant that the batch gives for its unit only
  FIRST_ON=`GRANT c10_definer TO CURRENT_USER WITH INHERIT TRUE, SET TRUE;\n${SQL.slice(SQL.indexOf('DO $on$'))}\nREVOKE c10_definer FROM CURRENT_USER;`;
const LATER=readFileSync(new URL('../migrations/'+readdirSync(new URL('../migrations/',import.meta.url)).find(f=>/^\d{3}_b04_demo_costs\.sql$/.test(f)),import.meta.url),'utf8'),
  COSTS=`GRANT c10_definer TO CURRENT_USER WITH INHERIT TRUE, SET TRUE;\n${LATER.slice(LATER.indexOf('DO $on$'))}\nREVOKE c10_definer FROM CURRENT_USER;`;
const MORE=readFileSync(new URL('../migrations/'+readdirSync(new URL('../migrations/',import.meta.url)).find(f=>/^\d{3}_b04_demo_rights\.sql$/.test(f)),import.meta.url),'utf8'),
  RIGHTS=`GRANT c10_definer TO CURRENT_USER WITH INHERIT TRUE, SET TRUE;\n${MORE.slice(MORE.indexOf('DO $on$'))}\nREVOKE c10_definer FROM CURRENT_USER;`;
const GOODS=readFileSync(new URL('../migrations/'+readdirSync(new URL('../migrations/',import.meta.url)).find(f=>/^\d{3}_b04_demo_making_rights\.sql$/.test(f)),import.meta.url),'utf8'),
  MAKING=`GRANT c10_definer TO CURRENT_USER WITH INHERIT TRUE, SET TRUE;\n${GOODS.slice(GOODS.indexOf('DO $on$'))}\nREVOKE c10_definer FROM CURRENT_USER;`;
const SENDS=readFileSync(new URL('../migrations/'+readdirSync(new URL('../migrations/',import.meta.url)).find(f=>/^\d{3}_b04_demo_transfer_rights\.sql$/.test(f)),import.meta.url),'utf8'),
  SENDING=`GRANT c10_definer TO CURRENT_USER WITH INHERIT TRUE, SET TRUE;\n${SENDS.slice(SENDS.indexOf('DO $on$'))}\nREVOKE c10_definer FROM CURRENT_USER;`;
const UNITS=readFileSync(new URL('../migrations/'+readdirSync(new URL('../migrations/',import.meta.url)).find(f=>/^\d{3}_b04_demo_unit_right\.sql$/.test(f)),import.meta.url),'utf8'),
  CASH=readFileSync(new URL('../migrations/'+readdirSync(new URL('../migrations/',import.meta.url)).find(f=>/^\d{3}_b04_demo_cash_payment_right\.sql$/.test(f)),import.meta.url),'utf8'),
  BACK=readFileSync(new URL('../migrations/'+readdirSync(new URL('../migrations/',import.meta.url)).find(f=>/^\d{3}_b04_demo_payment_back_right\.sql$/.test(f)),import.meta.url),'utf8'),
  TAKES_BACK=`GRANT c10_definer TO CURRENT_USER WITH INHERIT TRUE, SET TRUE;\n${BACK.slice(BACK.indexOf('DO $on$'))}\nREVOKE c10_definer FROM CURRENT_USER;`,
  PAYS_CASH=`GRANT c10_definer TO CURRENT_USER WITH INHERIT TRUE, SET TRUE;\n${CASH.slice(CASH.indexOf('DO $on$'))}\nREVOKE c10_definer FROM CURRENT_USER;`,
  MAKES_UNITS=`GRANT c10_definer TO CURRENT_USER WITH INHERIT TRUE, SET TRUE;\n${UNITS.slice(UNITS.indexOf('DO $on$'))}\nREVOKE c10_definer FROM CURRENT_USER;`;
const APPROVER='demo-reviewer-a@core10-demo.test',CLERK='demo-staff@core10-demo.test',REGISTRAR='demo-supervisor@core10-demo.test',CHECKER='demo-reviewer-b@core10-demo.test',ROOT='demo-members.synthetic.r1';
const ACTIONS={
  owner:['OpenEvidenceIntent','RegisterOpeningSourceEvidence','StageOpeningR1','ApproveOpening','SetBusinessItemProfile','SetAccountRole','DefineFiscalPeriod',
    'PublishChartOfAccounts','RecordPurchaseRequestSynthetic','AuthorizePurchase','RegisterGoodsReceiptEvidence','RecordReceiptEvidence','ReverseStockMovement',
    'MatchSupplierInvoice','RecordManualBankTender','AllocateOpenItem','ReverseTenderAllocation',
    'RegisterBankAccount','RegisterBankPaymentEvidence','RegisterExpenseEvidence','RecordOperatingExpense',
    'ReverseOperatingExpense','CorrectLotExpiry','WithdrawPurchaseSlip','PublishRecipeBOM',
    'ReclassifyOperatingExpense','SetAccountName','ReleaseWorkOrder','ConsumeInputs','ReturnInputs','RecordYield','TransformLot','ReverseYield','CancelWorkOrder',
    'SetBusinessOption','RegisterStockSheetEvidence','DispatchStock','ConfirmReceipt','SettleTransfer','PublishUnit','PaySupplierInCash','ReverseSupplierPayment'],
  approver:['ReviewAction','TransitionRequest'],clerk:['OpenEvidenceIntent','RegisterOpeningSourceEvidence','StageOpeningR1']};
const PEOPLE=Object.keys(ACTIONS),SCOPES=5,EACH=47,NEW=4,LAST=4,MADE=11,SENT=3,UNIT=1,PAYS=1,BACK_AGAIN=1;      // the root, the entity, the business and two sites; 42 + 2 + 3 actions, four of them later, four later still, eleven after that, three more, one more twice, one last

if (process.argv.length===2) {
  test('Demo members: ON gives three people exactly their own actions, OFF revokes them, only in the demo workspace',()=>{
    assert.deepEqual(withPostgres('tests/b04-eng-demo-members.test.mjs',[],['members','bare','armed','alone','noclerk','nochecker']),{members:'pass'});
  });
} else await exercise(process.argv[2]);

async function exercise(host) {
  for (const [db,arm,boot,mails,said] of [['bare',false,false,[],'no live synthetic marker'],['armed',true,false,[],'no demo workspace'],
    ['alone',true,true,[],'no synthetic approver sign-in'],['noclerk',true,true,[APPROVER],'no synthetic store clerk sign-in'],
    ['nochecker',true,true,[APPROVER,CLERK,REGISTRAR],'no synthetic checker sign-in']]) {
    const D=await demoWorkspace(host,db);
    try {
      if(arm)await D.arm();
      if(boot){await D.signIn();await D.bootstrap();}
      for(const mail of mails){const s=uuid();await D.admin`INSERT INTO auth.users (id,email) VALUES (${s},${mail})`;
        await D.admin`INSERT INTO iam.principal (id,version,created_at,updated_at,auth_subject,state) VALUES (${uuid()},1,now(),now(),${s},'ACTIVE')`;}
      const notices=await D.apply(D.batch());
      assert.ok(notices.some(n=>n.startsWith('demo members: '+said)),db+': '+notices.join(' | '));
      const before=await D.census();await D.apply(FIRST_ON);assert.deepEqual(D.delta(before,await D.census()),{},db);
      assert.equal((await D.admin`SELECT count(*)::int n FROM iam.authority_grant WHERE action_key IN ('ReviewAction','SetDemoMembers')`)[0].n,0,db);
      assert.deepEqual({...(await D.admin`SELECT (SELECT count(*)::int FROM sas.platform_root_trust_record) roots,(SELECT count(*)::int FROM sas.platform_authority_grant) grants,(SELECT count(*)::int FROM aud.release_identity) releases`)[0]},{roots:0,grants:0,releases:0},db);
    } finally {await D.end();}
  }

  const H=await uiHarness('members',['approver','clerk','registrar','checker','stranger','otherboss'],{socketDir:host,database:'members'}),{admin,P,S,key}=H;
  const D=await demoWorkspace(host,'members',S('owner'));
  try {
    await H.setup({});await D.arm();await D.signIn();await D.bootstrap();
    const [{id:T,p:OWNER}]=await admin`SELECT id,bootstrap_principal_id p FROM sas.tenant WHERE setup_key=${DEMO_KEY}`;P.owner=OWNER;
    const [{id:R}]=await admin`SELECT id FROM iam.scope_registry WHERE tenant_id=${T} AND scope_kind='TENANT'`;
    // approver and clerk as Protected DEV has them: sign-ins on a reserved domain, active principals, the approver a member of another workspace too
    await admin`INSERT INTO auth.users (id,email) VALUES (${S('approver')},${APPROVER}),(${S('clerk')},${CLERK}),(${S('registrar')},${REGISTRAR}),(${S('checker')},${CHECKER}),(${uuid()},'demo-manager@core10-demo.test')`;
    const other=uuid(),otherRoot=uuid();
    await admin`INSERT INTO sas.tenant (id,version,created_at,updated_at,name,plan_version_id,state,setup_key,bootstrap_principal_id,bootstrap_fingerprint)
      SELECT ${other},1,now(),now(),'Synthetic other workspace',plan_version_id,'RESERVED','another-workspace',${P.otherboss},bootstrap_fingerprint FROM sas.tenant WHERE id=${T}`;
    await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,valid_from) VALUES (${otherRoot},${other},'TENANT',now())`;
    await admin`UPDATE sas.tenant SET state='ACTIVE' WHERE id=${other}`;
    const join=async(tenant,scope,who)=>{const id=uuid();await admin`INSERT INTO iam.membership (id,tenant_id,version,created_at,updated_at,principal_id,scope_id,valid_from,valid_to,state)
      VALUES (${id},${tenant},1,now(),now(),${P[who]},${scope},now(),NULL,'ACTIVE')`;return id;};
    const give=async(tenant,member,action,scope,parent=null)=>{const id=uuid();await admin.begin('isolation level serializable',tx=>tx`INSERT INTO iam.authority_grant
      (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
      VALUES (${id},${tenant},1,now(),now(),${member},${action},${scope},${parent},NULL,now(),NULL,NULL,'ALLOW')`);return id;};
    for(const who of ['approver','clerk','registrar','checker'])await join(other,otherRoot,who);
    await give(other,await join(other,otherRoot,'otherboss'),'SetDemoMembers',otherRoot);

    // ------------------------------------------------------------------ ON by the batch: the seed and this file together, as a release sends them
    const notices=await D.apply(D.batch());
    assert.ok(notices.includes(`demo members: ON, ${(EACH-NEW-LAST-MADE-SENT-UNIT-PAYS-BACK_AGAIN)*SCOPES} grants written, platform access ON`),notices.join(' | '));
    for(const said of [`demo rights: ON, ${NEW*SCOPES} grants written`,`demo rights: ON, ${LAST*SCOPES} grants written`,`demo making rights: ON, ${MADE*SCOPES} grants written`,`demo transfer rights: ON, ${SENT*SCOPES} grants written`,`demo unit right: ON, ${UNIT*SCOPES} grants written`,`demo cash payment right: ON, ${PAYS*SCOPES} grants written`,`demo payment back right: ON, ${BACK_AGAIN*SCOPES} grants written`,'demo accounts: four accounts and 2 roles written'])assert.ok(notices.includes(said),notices.join(' | '));
    const member=Object.fromEntries((await admin`SELECT principal_id,id FROM iam.membership WHERE tenant_id=${T}`).map(r=>[r.principal_id,r.id]));
    const live=async()=>(await admin`SELECT p.id,g.action_key,s.scope_kind,count(*)::int n,bool_and(g.effect='ALLOW' AND g.amount_cap IS NULL AND g.parent_grant_id IS NULL AND g.valid_to IS NULL) plain
      FROM iam.authority_grant g JOIN iam.membership m ON m.id=g.membership_id JOIN iam.principal p ON p.id=m.principal_id JOIN iam.scope_registry s ON s.id=g.scope_id
      WHERE g.tenant_id=${T} AND g.revoked_at IS NULL AND p.id IN (${OWNER},${P.approver},${P.clerk}) GROUP BY 1,2,3`)
      .map(r=>[PEOPLE.find(k=>P[k]===r.id),r.action_key,r.scope_kind,r.n,r.plain].join('|')).sort();
    const want=PEOPLE.flatMap(p=>ACTIONS[p].flatMap(a=>[['TENANT',1],['ENTITY',1],['BUSINESS',1],['SITE',2]].map(([k,n])=>`${p}|${a}|${k}|${n}|true`)));
    // the 17 root grants of the r1 bootstrap and the switch itself are the Owner's own and no part of the option
    const all=await live(),own=all.filter(r=>r.startsWith('owner|')&&!ACTIONS.owner.includes(r.split('|')[1]));
    assert.equal(own.length,18);assert.ok(own.includes('owner|SetDemoMembers|TENANT|1|true')&&own.every(r=>r.endsWith('|TENANT|1|true')));
    for(const a of ['RegisterItem','PublishConversion'])assert.ok(own.includes(`owner|${a}|TENANT|1|true`),a+': the Owner has it without the option (K-214 (6))');
    assert.deepEqual(all,[...want,...own].sort());
    assert.equal((await admin`SELECT count(*)::int n FROM iam.authority_grant WHERE tenant_id=${other}`)[0].n,1);

    // what a command is told
    const state=new Map((await admin`SELECT action_key,state FROM iam.grantable_action`).map(r=>[r.action_key,r.state]));
    const scopes=await admin`SELECT id,scope_kind FROM iam.scope_registry WHERE tenant_id=${T} AND scope_kind IN ('TENANT','ENTITY','BUSINESS','SITE')`;
    assert.equal(scopes.length,SCOPES);
    const fact=async(who,tenant,scope,action)=>(await admin`SELECT fact FROM iam.resolve_scope_fact(${S(who)},${tenant}::uuid,${scope}::uuid,${action})`)[0].fact;
    const judge=async(on,label)=>{const seen={open:0,closed:0};
      for(const s of scopes)for(const a of new Set([...PEOPLE.flatMap(p=>ACTIONS[p]),'RecognizeReceivable']))for(const p of PEOPLE){   // the last is HELD and nobody holds it: since 248 every action of the lists is open
        const known=state.get(a)==='SUPPORTED',mine=on&&ACTIONS[p].includes(a);seen[known?'open':'closed']++;
        assert.equal(await fact(p,T,s.id,a),!known?'ACTION_NOT_REGISTERED':mine?(s.scope_kind==='TENANT'?'ROOT_ALLOW_FACT':'SCOPED_ALLOW_FACT'):'NO_CURRENT_GRANT',`${label} ${p} ${a} ${s.scope_kind}`);}
      assert.ok(seen.open>0&&seen.closed>0,'both kinds of action were seen');};
    await judge(true,'on');
    assert.equal(await fact('approver',other,otherRoot,'ReviewAction'),'NO_CURRENT_GRANT');

    // the platform part (E-135): who may do what on the platform, asked the way 053 asks
    const platform=async()=>(await admin`SELECT p.id,g.capability_key,g.state,g.scope_kind,g.tenant_id IS NULL AS free,g.valid_to-g.valid_from=interval '90 days' AS days,r.policy_version_key root,
        c.isolation_marker_id=foundation.live_synthetic_marker() AS synthetic FROM sas.platform_authority_grant g JOIN iam.principal p ON p.id=g.principal_id
        JOIN sas.platform_root_trust_record r ON r.id=g.root_trust_record_id JOIN sas.trust_isolation_class c ON c.record_id=g.id AND c.record_kind='GRANT'`)
      .map(g=>[g.id===P.registrar?'registrar':g.id===P.checker?'checker':'?',g.capability_key,g.state,g.scope_kind,g.free,g.days,g.root,g.synthetic].join('|')).sort();
    const GRANT=(who,action,state)=>`${who}|${action}|${state}|PLATFORM|true|true|${ROOT}|true`;
    const SET=state=>[GRANT('checker','ReviewCapabilityRegistration',state),GRANT('registrar','RegisterCapability',state)];
    const reach=async on=>{for(const who of ['owner','approver','clerk','registrar','checker','stranger','otherboss'])
      for(const {k} of await admin`SELECT DISTINCT capability_key k FROM sas.platform_authority_grant UNION SELECT unnest(ARRAY['ProvisionTenant','PublishPlatformPlan','IssueSupportGrant'])`)
        assert.equal((await admin`SELECT count(*)::int n FROM api._platform_authority(${S(who)},${k})`)[0].n,on&&((who==='registrar'&&k==='RegisterCapability')||(who==='checker'&&k==='ReviewCapabilityRegistration'))?1:0,`${who} ${k} ${on}`);};
    assert.deepEqual(await platform(),SET('ACTIVE'));await reach(true);
    assert.deepEqual((await admin`SELECT r.event_kind,r.previous_root_record_id,(SELECT array_agg(p.auth_subject ORDER BY p.auth_subject) FROM iam.principal p WHERE p.id IN (r.root_principal_id,r.independent_witness_principal_id)) who
      FROM sas.platform_root_trust_record r`).map(r=>({...r})),[{event_kind:'ESTABLISH',previous_root_record_id:null,who:['synthetic-seed/demo-platform-root','synthetic-seed/demo-platform-witness']}]);
    const [rel,...more]=await admin`SELECT r.tenant_id,r.release_key,r.environment,r.commit_ref,aud.activation_release(${T}::uuid)=r.id AS current,
      r.repository_artifact_hash=(SELECT encode(sha256(convert_to(string_agg(m.sequence||':'||m.sha256,E'\\n' ORDER BY m.sequence),'UTF8')),'hex') FROM foundation.migration m WHERE m.sequence<(SELECT o.sequence FROM foundation.migration o WHERE o.name=${FILE})) AS ledger FROM aud.release_identity r`;
    assert.deepEqual([more.length,{...rel,commit_ref:rel.commit_ref.length}],[0,{tenant_id:T,release_key:ROOT,environment:'PROTECTED-DEV-DEMO',commit_ref:40,current:true,ledger:true}]);
    // registrar and checker: members without any right (K-178)
    const seats=async()=>(await admin`SELECT m.principal_id p,m.id,m.valid_to IS NULL AS open,m.state,m.scope_id=${R} AS root FROM iam.membership m WHERE m.tenant_id=${T} AND m.principal_id IN (${P.registrar},${P.checker}) ORDER BY m.valid_from`)
      .map(m=>({who:m.p===P.registrar?'registrar':'checker',id:m.id,open:m.open,plain:m.state==='ACTIVE'&&m.root}));
    const seated=async()=>(await seats()).filter(m=>m.open).map(m=>m.who).sort(),BOTH=['checker','registrar'];
    const rightless=async label=>{assert.equal((await admin`SELECT count(*)::int n FROM iam.authority_grant g JOIN iam.membership m ON m.id=g.membership_id WHERE m.tenant_id=${T} AND m.principal_id IN (${P.registrar},${P.checker})`)[0].n,0,label);
      for(const who of BOTH)for(const a of [...new Set(PEOPLE.flatMap(p=>ACTIONS[p])),'SetDemoMembers'])if(state.get(a)!=='HELD')assert.equal(await fact(who,T,R,a),'NO_CURRENT_GRANT',`${label} ${who} ${a}`);};
    assert.deepEqual((await seats()).map(m=>[m.who,m.open,m.plain]).sort(),BOTH.map(w=>[w,true,true]));await rightless('on');
    // the definer may put an end date on these two memberships and on no other, and may change nothing else in one; rolled back
    const asDefinerBack=text=>admin.begin(async tx=>{await tx`SET LOCAL ROLE c10_definer`;const x=await tx.unsafe(text);throw Object.assign(new Error('back'),{x});}).catch(e=>e.message==='back'?e.x.map(r=>r.principal_id).sort():e.code);
    assert.deepEqual(await asDefinerBack('UPDATE iam.membership SET valid_to=clock_timestamp() RETURNING principal_id'),[P.registrar,P.checker].sort(),'only these two, only in the demo workspace');
    assert.deepEqual((await admin`SELECT attname::text a FROM pg_attribute WHERE attrelid='iam.membership'::regclass AND attnum>0 AND NOT attisdropped AND has_column_privilege('c10_definer',attrelid,attnum,'UPDATE') ORDER BY 1`).map(r=>r.a),['updated_at','valid_to','version'],'these columns and no other');
    assert.deepEqual([await asDefinerBack(`UPDATE iam.membership SET valid_to=now()+interval '1 day' RETURNING principal_id`),await asDefinerBack(`UPDATE iam.membership SET state='ENDED' RETURNING principal_id`),
      await asDefinerBack(`UPDATE iam.membership SET principal_id='${P.stranger}' RETURNING principal_id`),await asDefinerBack(`DELETE FROM iam.membership`)],['42501','42501','42501','42501']);
    // no application role, and not the definer either, can write, widen or revive a platform grant
    const asDefiner=text=>admin.begin(async tx=>{await tx`SET LOCAL ROLE c10_definer`;const x=await tx.unsafe(text);return x.count;}).then(n=>n,e=>e.code);
    const INSERT=`INSERT INTO sas.platform_authority_grant SELECT gen_random_uuid(),principal_id,'ProvisionTenant',scope_kind,tenant_id,now(),valid_to,'ACTIVE',authority_evidence_digest,root_trust_record_id FROM sas.platform_authority_grant LIMIT 1`;
    assert.deepEqual([await asDefiner(INSERT),await asDefiner(`UPDATE sas.platform_authority_grant SET capability_key='ProvisionTenant'`),await asDefiner(`UPDATE sas.platform_authority_grant SET valid_to=valid_to+interval '1 year'`),
      await asDefiner(`UPDATE sas.platform_authority_grant SET state='EXPIRED'`),await asDefiner(`DELETE FROM sas.platform_authority_grant`)],['42501','42501','42501','42501','42501']);
    assert.equal((await admin`SELECT has_any_column_privilege('c10_definer','sas.platform_authority_grant','INSERT')||'' x`)[0].x,'false','the definer has no INSERT at all');
    // a platform grant under another root is out of its reach; everything of this is rolled back
    const reached=await admin.begin(async tx=>{
      const [{id:o}]=await tx`INSERT INTO sas.platform_root_trust_record SELECT gen_random_uuid(),root_principal_id,owner_authorization_digest,independent_witness_principal_id,ceremony_evidence_digest,'another-root',event_kind,NULL,effective_at+interval '1 second',valid_until
        FROM sas.platform_root_trust_record RETURNING id`;
      const [{id:g}]=await tx`INSERT INTO sas.platform_authority_grant SELECT gen_random_uuid(),${P.stranger},capability_key,scope_kind,tenant_id,valid_from,valid_to,state,authority_evidence_digest,${o} FROM sas.platform_authority_grant LIMIT 1 RETURNING id`;
      await tx`SET LOCAL ROLE c10_definer`;const seen=(await tx`SELECT count(*)::int n FROM sas.platform_authority_grant WHERE id=${g}`)[0].n;
      throw Object.assign(new Error('back'),{seen,ended:(await tx`UPDATE sas.platform_authority_grant SET state='REVOKED' WHERE id=${g}`).count});
    }).catch(e=>{if(e.message!=='back')throw e;return [e.seen,e.ended];});
    assert.deepEqual(reached,[1,0],'seen, not ended');
    for(const role of ['c10_app_writer','c10_app_reader'])assert.equal((await admin`SELECT has_any_column_privilege(${role},'sas.platform_authority_grant','INSERT,UPDATE')||'' x`)[0].x,'false',role);

    // again: nothing; the r1 bootstrap still verifies and writes nothing
    const batchAgain=async(said,label)=>{const c=await D.census(),n=await D.apply(FIRST_ON);assert.ok(n.includes(said),label+': '+n.join(' | '));assert.deepEqual(D.delta(c,await D.census()),{},label);};
    await batchAgain('demo members: ON, 0 grants written, platform access ON','second run');
    const costsAgain=async(rights,label)=>{const c=await D.census(),n=await D.apply(COSTS);for(const said of ['demo rights: '+rights,'demo accounts: already there; nothing written'])assert.ok(n.includes(said),label+': '+n.join(' | '));
      assert.deepEqual(D.delta(c,await D.census()),{},label);};
    await costsAgain('ON, 0 grants written','costs, second run');
    const rightsAgain=async(said,label)=>{const c=await D.census(),n=[...await D.apply(RIGHTS),...await D.apply(MAKING),...await D.apply(SENDING),...await D.apply(MAKES_UNITS),...await D.apply(PAYS_CASH),...await D.apply(TAKES_BACK)];for(const w of ['demo rights: ','demo making rights: ','demo transfer rights: ','demo unit right: ','demo cash payment right: ','demo payment back right: '])assert.ok(n.includes(w+said),label+': '+n.join(' | '));assert.deepEqual(D.delta(c,await D.census()),{},label);};
    await rightsAgain('ON, 0 grants written','rights, second run');
    // what a shop may name on a voucher now: the three cost accounts, never one of the engines' or the one for the Owner's pocket
    const [{e:bakery}]=await admin`SELECT id e FROM org.legal_entity WHERE tenant_id=${T}`,chart=(await admin`SELECT account_code c,account_kind k,state s FROM fin.account WHERE entity_id=${bakery} AND account_code IN ('2300','5500','5600','5700') ORDER BY 1`).map(a=>[a.c,a.k,a.s]);
    assert.deepEqual(chart,[['2300','LIABILITY','ACTIVE'],['5500','EXPENSE','ACTIVE'],['5600','EXPENSE','ACTIVE'],['5700','EXPENSE','ACTIVE']]);
    for(const s of scopes.filter(x=>x.scope_kind==='SITE')){const [{x}]=await H.as('owner',tx=>tx`SELECT to_jsonb(r) x FROM api.ui_operating_expenses(${S('owner')},${T}::uuid,${s.id}::uuid,NULL) r`);
      const text=JSON.stringify(x);assert.deepEqual(x.missing_roles??[],[],'no role is missing');assert.deepEqual([...text.matchAll(/"account_code":\s*"(\d+)"/g)].map(m=>m[1]).filter(c=>c>'5000'),['5500','5600','5700'],text.slice(0,400));}
    const papers=await admin`SELECT c.action_key a,c.result_projection->>'review' review,p.auth_subject who FROM ops.command_receipt c JOIN iam.principal p ON p.id=c.actor_id WHERE c.tenant_id=${T} AND c.contract_version='demo-accounts.synthetic.r1' ORDER BY 1`;
    assert.deepEqual(papers.map(p=>[p.a,p.review,p.who]),['PublishChartOfAccounts','SetAccountRole','SetAccountRole'].map(a=>[a,'NOT_REVIEWED_DEMO','synthetic-seed/demo-bakery']));
    // cash and the Owner's pocket have an account; the engines' own nine are as 153 left them
    assert.deepEqual((await admin`SELECT r.role_key k,a.account_code c,r.revision::int n FROM fin.account_role_assignment r JOIN fin.account a ON a.id=r.account_id WHERE r.tenant_id=${T} AND r.role_key IN ('CASH_ON_HAND','OWNER_SUSPENSE') ORDER BY 1`)
      .map(x=>[x.k,x.c,x.n]),[['CASH_ON_HAND','1100',1],['OWNER_SUSPENSE','2300',1]]);
    // eleven roles by the seed and the costs, four more by the accounts of a sale (200_b05_demo_sale_accounts.sql, K-192 (1)), one by the account of
    // goods in making (221_b05_demo_making_account.sql), one by that of goods on the way (227_b05_demo_transit_account.sql), no other
    assert.deepEqual((await admin`SELECT c.contract_version v,count(*)::int n FROM fin.account_role_assignment r JOIN ops.command_receipt c ON c.id=r.command_receipt_id WHERE r.tenant_id=${T} GROUP BY 1 ORDER BY 1`).map(r=>[r.v==='demo-sale-accounts.synthetic.r1'?'sale':r.v==='demo-making-account.synthetic.r1'?'making':r.v==='demo-transit-account.synthetic.r1'?'way':'before',r.n])
      .reduce((o,[by,n])=>{o[by]+=n;return o;},{before:0,sale:0,making:0,way:0}),{before:11,sale:4,making:1,way:1});
    assert.equal((await admin`SELECT count(*)::int n FROM fin.account_role_assignment WHERE tenant_id=${T}`)[0].n,17);
    // a role that a person set stays theirs, and an account with another role is not taken: on the accounts taken out again, everything rolled back
    const without=async(change,want)=>{const tag='demo-accounts.synthetic.r1',took=["DELETE FROM fin.account_role_assignment WHERE command_receipt_id IN (SELECT id FROM ops.command_receipt WHERE contract_version='"+tag+"')",
        "DELETE FROM fin.account WHERE entity_id='"+bakery+"' AND account_code IN ('2300','5500','5600','5700')","DELETE FROM ops.command_receipt WHERE contract_version='"+tag+"'"].join(';');
      const got=await admin.begin(async tx=>{await tx.unsafe('SET LOCAL session_replication_role=replica;'+took+';'+change+';SET LOCAL session_replication_role=origin');
        try{await tx.savepoint(s=>s.unsafe(LATER.slice(LATER.indexOf('CREATE FUNCTION api._demo_cost_accounts'))));}catch(e){throw Object.assign(new Error('back'),{x:e.message});}
        throw Object.assign(new Error('back'),{x:(await tx`SELECT r.role_key k,a.account_code c FROM fin.account_role_assignment r JOIN fin.account a ON a.id=r.account_id WHERE r.tenant_id=${T} AND r.role_key IN ('CASH_ON_HAND','OWNER_SUSPENSE') ORDER BY 1,2`).map(x=>x.k+'='+x.c)});
      }).catch(e=>{if(e.message!=='back')throw e;return e.x;});
      if(typeof want==='string')assert.ok(String(got).startsWith(want),String(got));else assert.deepEqual(got,want);};
    const role=(key,code)=>"INSERT INTO fin.account_role_assignment SELECT (jsonb_populate_record(r,jsonb_build_object('id',gen_random_uuid(),'command_receipt_id',gen_random_uuid(),'role_key','"+key+"','account_id',(SELECT id FROM fin.account WHERE entity_id='"+bakery+"' AND account_code='"+code+"')))).* FROM fin.account_role_assignment r WHERE r.tenant_id='"+T+"' LIMIT 1";
    assert.equal((await admin`SELECT to_regprocedure('api._demo_cost_accounts(uuid,uuid,uuid)') f`)[0].f,null,'nothing callable remains');
    await without('SELECT 1',['CASH_ON_HAND=1100','OWNER_SUSPENSE=2300']);
    await without(role('CASH_ON_HAND','1200'),['CASH_ON_HAND=1200','OWNER_SUSPENSE=2300']);
    await without("UPDATE fin.account_role_assignment SET account_id=(SELECT id FROM fin.account WHERE entity_id='"+bakery+"' AND account_code='1100') WHERE tenant_id='"+T+"' AND role_key='SUPPLIER_ADVANCE'",'HELD: DEMO_ACCOUNT_ROLE_TAKEN: account 1100');
    const c1=await D.census();assert.ok((await D.bootstrap()).some(n=>n.includes('already bootstrapped and verified')));assert.deepEqual(D.delta(c1,await D.census()),{},'r1 again');

    // ------------------------------------------------------------------ the Owner's switch
    const call=(who,req,{tenant=T,k=key('sw'),subject=S(who)}={})=>H.as(who,async tx=>(await tx`SELECT * FROM api.set_demo_members(${subject},${tenant}::uuid,${tx.json(req)},${k})`)[0]);
    const refuse=async(label,code,text,fn)=>{const c=await H.census();await assert.rejects(fn(),e=>{assert.equal(e.code,code,label+': '+e.message);assert.ok(e.message.startsWith(text),label+': '+e.message);return true;},label);
      assert.deepEqual(H.delta(c,await H.census()),{},label);};
    const OFF={state:'OFF',reason:'Synthetic: show the demo without its members'},ON={state:'ON',reason:'Synthetic: show the demo with its members'};
    for(const [label,req] of Object.entries({text:'ON',nothing:{},'no reason':{state:'ON'},'empty reason':{state:'ON',reason:'  '},'long reason':{state:'ON',reason:'x'.repeat(401)},
      'other state':{state:'on',reason:'x'},'another person':{...ON,approver_id:P.stranger},'more actions':{...ON,actions:['ReviewAction']}}))
      await refuse(label,'23514','demo_members_request_invalid',()=>call('owner',req));
    await refuse('no key','23514','demo_members_request_invalid',()=>call('owner',OFF,{k:'a b'}));
    for(const who of ['approver','clerk','stranger'])for(const req of [ON,OFF])await refuse(who,'42501','authority held',()=>call(who,req));
    await refuse('signed in as another','42501','',()=>call('stranger',OFF,{subject:S('owner')}));
    await refuse('unknown workspace','42501','authority held',()=>call('owner',OFF,{tenant:uuid()}));
    for(const req of [ON,OFF])await refuse('another workspace, with the right to switch','55000','HELD: DEMO_MEMBERS_NOT_A_DEMO_WORKSPACE:',()=>call('otherboss',req,{tenant:other}));
    for(const f of ['api.set_demo_members(text,uuid,jsonb,text)','api._switch_demo_members(uuid,boolean,uuid,boolean,text,character,text,uuid[])']) {
      const [x]=await admin`SELECT has_function_privilege('c10_app_writer',${f},'EXECUTE') writer,has_function_privilege('c10_app_reader',${f},'EXECUTE') reader,pg_get_userbyid(proowner) o FROM pg_proc WHERE oid=${f}::regprocedure`;
      assert.deepEqual({...x},{writer:f.startsWith('api.set'),reader:false,o:'c10_definer'},f);}

    // a grant a person gave to the clerk, a grant delegated from one of the option's (raw rows: no public command delegates these)
    const [{id:shop}]=scopes.filter(s=>s.scope_kind==='ENTITY'),helper=await join(T,R,'stranger');
    const [{id:parent}]=await admin`SELECT id FROM iam.authority_grant WHERE tenant_id=${T} AND membership_id=${member[OWNER]} AND action_key='AuthorizePurchase' AND scope_id=${shop}`;
    const child=await give(T,helper,'AuthorizePurchase',shop,parent),own2=await give(T,helper,'RegisterItem',R);
    const before=await H.census(),k=key('off'),off=await call('owner',OFF,{k});
    assert.deepEqual({...off,command_receipt_id:null,audit_seq:null},{state:'OFF',revision:'9',changed:true,grants:EACH*SCOPES+1,platform_access:'OFF',command_receipt_id:null,audit_seq:null,replayed:false});
    const wrote=H.delta(before,await H.census());
    assert.deepEqual(wrote,{'aud.audit_record':1,'iam.authority_revision':EACH*SCOPES+1,'iam.scope_decision':1,'ops.command_receipt':1,'ops.occurrence':EACH*SCOPES+1},'revoked, not deleted');
    assert.deepEqual(await live(),own);await judge(false,'off');assert.deepEqual(await platform(),SET('REVOKED'));await reach(false);
    assert.deepEqual([await asDefiner(`UPDATE sas.platform_authority_grant SET state='ACTIVE'`),(await platform()).join()],[0,SET('REVOKED').join()],'ended for good');
    assert.deepEqual((await admin`SELECT id,revoked_at IS NULL AS live FROM iam.authority_grant WHERE id IN (${child},${own2})`).map(r=>[r.id===child?'child':'own',r.live]).sort(),[['child',false],['own',true]]);
    assert.equal((await admin`SELECT count(*)::int n FROM iam.membership WHERE tenant_id=${T} AND principal_id IN (${P.approver},${P.clerk}) AND state='ACTIVE' AND valid_to IS NULL`)[0].n,2);
    const first=await seats();assert.deepEqual(first.map(m=>[m.who,m.open,m.plain]).sort(),BOTH.map(w=>[w,false,true]),'ended, not deleted');
    // the same request again, another request under the same key, OFF twice, the batch
    const c2=await H.census();assert.deepEqual({...await call('owner',OFF,{k})},{...off,replayed:true});assert.deepEqual(H.delta(c2,await H.census()),{'iam.scope_decision':1},'replay');
    await refuse('key reused','23505','idempotency_key_reused_with_different_payload',()=>call('owner',ON,{k}));
    const twice=await call('owner',OFF);assert.deepEqual([twice.state,twice.revision,twice.changed,twice.grants],['OFF','10',false,0]);
    await batchAgain('demo members: a person switched the option OFF; left OFF','batch after OFF');await costsAgain('a person switched the option OFF; left OFF','costs after OFF');await rightsAgain('a person switched the option OFF; left OFF','rights after OFF');
    // ON again
    const on=await call('owner',ON);assert.deepEqual([on.state,on.revision,on.changed,on.grants,on.platform_access],['ON','11',true,EACH*SCOPES,'OFF']);
    assert.deepEqual(await platform(),SET('REVOKED'),'a switch on screen makes no platform grant');await reach(false);
    assert.deepEqual(await live(),all);await judge(true,'on again');
    assert.deepEqual(await seated(),BOTH);assert.equal((await seats()).length,4);assert.ok((await seats()).filter(m=>m.open).every(m=>!first.some(f=>f.id===m.id)),'new memberships');await rightless('on again');
    // a release gives the platform part back while the option is ON, once
    const c4=await D.census();assert.ok((await D.apply(FIRST_ON)).includes('demo members: ON, 0 grants written, platform access ON'));
    assert.deepEqual(D.delta(c4,await D.census()),{'aud.audit_record':1,'ops.command_receipt':1,'ops.occurrence':1,'sas.platform_authority_grant':2,'sas.trust_isolation_class':2});
    assert.deepEqual(await platform(),[...SET('ACTIVE'),...SET('REVOKED')].sort());await reach(true);await batchAgain('demo members: ON, 0 grants written, platform access ON','batch after ON');
    assert.deepEqual((await admin`SELECT c.result_projection->>'state' s,(c.result_projection->>'by_batch')::boolean b,c.actor_id=${OWNER} o,jsonb_array_length(c.result_projection->'grant_ids') n FROM ops.command_receipt c
      WHERE c.tenant_id=${T} AND c.action_key='SetDemoMembers' ORDER BY c.created_at`).map(r=>[r.s,r.b,r.o,r.n]),[['ON',true,false,110],['ON',true,false,20],['ON',true,false,20],['ON',true,false,55],['ON',true,false,15],['ON',true,false,5],['ON',true,false,5],['ON',true,false,5],['OFF',false,true,236],['OFF',false,true,0],['ON',false,true,235],['ON',true,false,0]]);

    // the Owner may give the clerk the three rights of the valuation method (K-160 (3)), the fifteen of the counter sale (K-192 (2)(a)), SwitchContext among
    // them (a page finds the shop of a person through it), and the two of receiving goods sent by another person (K-202 (2), K-209 (5)) on screen:
    // the switch and every later release still work, and leave them alone
    const METHOD=['RegisterRuleDefinitionEvidence','RegisterRuleDefinition','RecordEvidence'],RECEIVE=['ConfirmReceipt','RegisterStockSheetEvidence'],given=[],
      SELL=['CommitOrder','RecordCashTender','ManageCashShift','RecordCashHandover','RegisterCashCountEvidence','SetSalesSettings','PreparePriceList','ApprovePrice','RegisterParty','AllocateOpenItem','CancelOrder',
        'AcceptReturn','RecordVerifiedRefund','RegisterSaleReturnEvidence','SwitchContext'],MAY=[...METHOD,...SELL,...RECEIVE];
    for(const a of MAY)given.push(await give(T,member[P.clerk],a,R));
    for(const [req,n] of [[OFF,EACH*SCOPES],[ON,EACH*SCOPES]]){const r=await call('owner',req);assert.deepEqual([r.state,r.changed,r.grants],[req.state,true,n],'with the method, selling and receiving rights');
      assert.equal((await admin`SELECT count(*)::int n FROM iam.authority_grant WHERE id=ANY(${given}::uuid[]) AND revoked_at IS NULL`)[0].n,MAY.length,'a person gave them');}
    await rightsAgain('ON, 0 grants written','rights, with a clerk who sells');
    for(const a of ['CommitOrder',...RECEIVE])assert.equal(await fact('clerk',T,R,a),'ROOT_ALLOW_FACT');for(const a of ACTIONS.approver)assert.equal(await fact('clerk',T,R,a),'NO_CURRENT_GRANT','a clerk who sells does not approve');
    assert.ok((await D.apply(FIRST_ON)).includes('demo members: ON, 0 grants written, platform access ON'));
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`DELETE FROM iam.authority_grant WHERE id=ANY(${given}::uuid[])`;});
    // the fifteen of the counter sale may be given to registrar and checker too (the Owner gave the checker AcceptReturn on screen, Protected DEV, 26 December)
    given.length=0;for(const who of BOTH)for(const a of SELL)given.push(await give(T,(await seats()).find(x=>x.open&&x.who===who).id,a,R));
    await rightsAgain('ON, 0 grants written','rights, with a registrar and a checker who sell');
    assert.ok((await D.apply(FIRST_ON)).includes('demo members: ON, 0 grants written, platform access ON'));
    for(const who of BOTH){assert.equal(await fact(who,T,R,'AcceptReturn'),'ROOT_ALLOW_FACT');assert.equal(await fact(who,T,R,'ReviewAction'),'NO_CURRENT_GRANT');}
    // OFF ends their memberships, so what was given on them has no effect; ON gives a new membership without any right
    await call('owner',OFF);assert.deepEqual(await seated(),[]);for(const who of BOTH)assert.notEqual(await fact(who,T,R,'AcceptReturn'),'ROOT_ALLOW_FACT');
    await call('owner',ON);assert.deepEqual(await seated(),BOTH);for(const who of BOTH)assert.equal(await fact(who,T,R,'AcceptReturn'),'NO_CURRENT_GRANT');
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`DELETE FROM iam.authority_grant WHERE id=ANY(${given}::uuid[])`;});
    // a membership that a person gave registrar and checker while the option was OFF is not the option's: ON uses it, OFF leaves it
    await call('owner',OFF);assert.deepEqual(await seated(),[]);const theirs=[];for(const who of BOTH)theirs.push(await join(T,R,who));
    const mineOnly=async()=>(await seats()).filter(m=>m.open).map(m=>m.id).sort();
    for(const req of [ON,OFF,ON]){assert.equal((await call('owner',req)).state,req.state);assert.deepEqual(await mineOnly(),[...theirs].sort(),req.state);}
    assert.ok((await D.apply(FIRST_ON)).includes('demo members: ON, 0 grants written, platform access ON'));await call('owner',OFF);
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`DELETE FROM iam.membership WHERE id=ANY(${theirs}::uuid[])`;});
    await call('owner',ON);assert.deepEqual(await seated(),BOTH);assert.ok((await D.apply(FIRST_ON)).includes('demo members: ON, 0 grants written, platform access ON'));await reach(true);await rightless('at the end');

    for(const m of (await admin`SELECT principal_id,id FROM iam.membership WHERE tenant_id=${T} AND valid_to IS NULL`))member[m.principal_id]=m.id;

    // ------------------------------------------------------------------ refusals: each on damaged data, each with nothing written, the damage taken back
    const whole=await H.census();
    const raw=async text=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx.unsafe(text);});
    const damage=async(label,code,sql,undo,ways=['batch','switch'])=>{await raw(sql);
      for(const way of ways)await refuse(label+' '+way,'55000','HELD: '+code+':',()=>way==='batch'?D.apply(FIRST_ON):call('owner',ON));
      await raw(undo);assert.deepEqual(H.delta(whole,await H.census()),{},label);};
    const extra=uuid(),twin=uuid(),access=uuid(),people={owner:OWNER,approver:P.approver,clerk:P.clerk,registrar:P.registrar,checker:P.checker},MAIL={approver:APPROVER,clerk:CLERK,registrar:REGISTRAR,checker:CHECKER};
    const add=(who,action)=>[`INSERT INTO iam.authority_grant VALUES ('${extra}','${T}',1,now(),now(),'${member[people[who]]}','${action}','${R}',NULL,NULL,now(),NULL,NULL,'ALLOW')`,`DELETE FROM iam.authority_grant WHERE id='${extra}'`];
    for(const who of ['approver','clerk','registrar','checker']) {
      const s=S(who),mail=MAIL[who],mine=`tenant_id='${T}' AND principal_id='${P[who]}'`;
      for(const [set,back] of [["banned_until=now()+interval '1 day'",'banned_until=NULL'],['deleted_at=now()','deleted_at=NULL'],['is_anonymous=true','is_anonymous=false']])
        await damage(who+' sign-in '+set,'DEMO_MEMBERS_SIGN_IN',`UPDATE auth.users SET ${set} WHERE id='${s}'`,`UPDATE auth.users SET ${back} WHERE id='${s}'`,['batch']);
      await damage(who+' two sign-ins','DEMO_MEMBERS_SIGN_IN',`INSERT INTO auth.users (id,email) VALUES ('${twin}',upper('${mail}'))`,`DELETE FROM auth.users WHERE id='${twin}'`,['batch']);
      await damage(who+' has no principal','DEMO_MEMBERS_PRINCIPAL',`UPDATE iam.principal SET auth_subject='gone' WHERE id='${P[who]}'`,`UPDATE iam.principal SET auth_subject='${s}' WHERE id='${P[who]}'`,['batch']);
      await damage(who+' blocked','DEMO_MEMBERS_PRINCIPAL',`UPDATE iam.principal SET state='SUSPENDED' WHERE id='${P[who]}'`,`UPDATE iam.principal SET state='ACTIVE' WHERE id='${P[who]}'`);
      await damage(who+' holds platform access','DEMO_MEMBERS_PRINCIPAL',`INSERT INTO sas.platform_authority_grant (id,principal_id,capability_key,scope_kind,tenant_id,valid_from,valid_to,state,
          authority_evidence_digest,root_trust_record_id) VALUES ('${access}','${P[who]}','synthetic-capability','PLATFORM',NULL,now(),NULL,'PROPOSED',repeat('c',64),NULL);
          INSERT INTO sas.trust_isolation_class SELECT '${access}','GRANT',foundation.live_synthetic_marker(),now()`,   // 039 writes this row by a trigger, which is off here
        `DELETE FROM sas.trust_isolation_class WHERE record_id='${access}';DELETE FROM sas.platform_authority_grant WHERE id='${access}'`);
      await damage(who+' holds support access','DEMO_MEMBERS_PRINCIPAL',`INSERT INTO sas.support_grant (id,tenant_id,version,created_at,updated_at,support_principal_id,scope_id,consent_evidence_ref,
          expires_at,state,granted_by,granter_authority_grant_id,authority_decision_id,idempotency_key,payload_hash) VALUES ('${access}','${other}',1,now(),now(),'${P[who]}','${otherRoot}',gen_random_uuid(),
          now()+interval '1 hour','ACTIVE','${OWNER}',gen_random_uuid(),gen_random_uuid(),'synthetic',repeat('d',64))`,`DELETE FROM sas.support_grant WHERE id='${access}'`);
      await damage(who+' is the Owner','DEMO_MEMBERS_ONE_PERSON',`UPDATE sas.tenant SET bootstrap_principal_id='${P[who]}' WHERE id='${T}'`,`UPDATE sas.tenant SET bootstrap_principal_id='${OWNER}' WHERE id='${T}'`,['batch']);
      await damage(who+' was removed','DEMO_MEMBERS_MEMBERSHIP_ENDED',`UPDATE iam.membership SET state='ENDED' WHERE ${mine}`,`UPDATE iam.membership SET state='ACTIVE' WHERE ${mine}`);
      await damage(who+' holds more','DEMO_MEMBERS_BOTH_SIDES',...add(who,'ApproveOpening'));
    }
    // for these two nothing but the counter sale: none of what the approver, the Owner or the option's clerk holds, nor the rights of the valuation method
    for(const who of BOTH)for(const a of ['ReviewAction','TransitionRequest','RegisterItem','PublishUnit','PaySupplierInCash','ReverseSupplierPayment','OpenEvidenceIntent',...METHOD,...RECEIVE,'DispatchStock','SettleTransfer'])await damage(`${who} holds ${a}`,'DEMO_MEMBERS_BOTH_SIDES',...add(who,a));
    await damage('registrar and checker are one person','DEMO_MEMBERS_ONE_PERSON',`UPDATE ops.command_receipt SET result_projection=result_projection||'{"checker_id":"${P.registrar}"}' WHERE tenant_id='${T}' AND action_key='SetDemoMembers'`,
      `UPDATE ops.command_receipt SET result_projection=result_projection||'{"checker_id":"${P.checker}"}' WHERE tenant_id='${T}' AND action_key='SetDemoMembers'`);
    const [{id:rootId,m:marker}]=await admin`SELECT record_id id,isolation_marker_id m FROM sas.trust_isolation_class WHERE record_kind='ROOT'`;
    await damage('the root stands under an older marker','DEMO_MEMBERS_OTHER_ROOT',`UPDATE sas.trust_isolation_class SET isolation_marker_id='${uuid()}' WHERE record_id='${rootId}'`,
      `UPDATE sas.trust_isolation_class SET isolation_marker_id='${marker}' WHERE record_id='${rootId}'`,['batch']);
    await damage('another platform root','DEMO_MEMBERS_OTHER_ROOT',`INSERT INTO sas.platform_root_trust_record SELECT '${access}',root_principal_id,owner_authorization_digest,independent_witness_principal_id,ceremony_evidence_digest,'another-root',event_kind,NULL,effective_at,valid_until FROM sas.platform_root_trust_record`,
      `DELETE FROM sas.platform_root_trust_record WHERE id='${access}'`,['batch']);
    await damage('clerk reviews','DEMO_MEMBERS_BOTH_SIDES',...add('clerk','ReviewAction'));
    await damage('clerk takes a cost back','DEMO_MEMBERS_BOTH_SIDES',...add('clerk','ReverseOperatingExpense'));
    for(const a of ['DispatchStock','SettleTransfer','PublishUnit','PaySupplierInCash','ReverseSupplierPayment'])await damage('clerk holds '+a,'DEMO_MEMBERS_BOTH_SIDES',...add('clerk',a));   // the clerk receives only
    await damage('approver stages','DEMO_MEMBERS_BOTH_SIDES',...add('approver','StageOpeningR1'));
    for(const a of MAY)await damage('approver holds '+a,'DEMO_MEMBERS_BOTH_SIDES',...add('approver',a));
    for(const a of ACTIONS.approver)await damage('Owner holds '+a,'DEMO_MEMBERS_BOTH_SIDES',...add('owner',a));
    await damage('approver and clerk are one person','DEMO_MEMBERS_ONE_PERSON',`UPDATE ops.command_receipt SET result_projection=result_projection||'{"clerk_id":"${P.approver}"}' WHERE tenant_id='${T}' AND action_key='SetDemoMembers'`,
      `UPDATE ops.command_receipt SET result_projection=result_projection||'{"clerk_id":"${P.clerk}"}' WHERE tenant_id='${T}' AND action_key='SetDemoMembers'`);
    await damage('Owner was removed','DEMO_MEMBERS_MEMBERSHIP_ENDED',`UPDATE iam.membership SET state='ENDED' WHERE id='${member[OWNER]}'`,`UPDATE iam.membership SET state='ACTIVE' WHERE id='${member[OWNER]}'`,['batch']);
    await damage('workspace not active','DEMO_MEMBERS_WORKSPACE_NOT_CURRENT',`UPDATE sas.tenant SET state='SUSPENDED' WHERE id='${T}'`,`UPDATE sas.tenant SET state='ACTIVE' WHERE id='${T}'`,['batch']);
    for(const [who,a] of [['owner','AuthorizePurchase'],['approver','ReviewAction'],['clerk','StageOpeningR1']]) {
      const [{id}]=await admin`SELECT id FROM iam.authority_grant WHERE tenant_id=${T} AND membership_id=${member[people[who]]} AND action_key=${a} AND revoked_at IS NULL ORDER BY id LIMIT 1`;
      await damage(a+' denied','DEMO_MEMBERS_DENIED',`UPDATE iam.authority_grant SET effect='DENY' WHERE id='${id}'`,`UPDATE iam.authority_grant SET effect='ALLOW' WHERE id='${id}'`);
      await damage(a+' revoked','DEMO_MEMBERS_DENIED',`UPDATE iam.authority_grant SET revoked_at=now() WHERE id='${id}'`,`UPDATE iam.authority_grant SET revoked_at=NULL WHERE id='${id}'`);
    }
    await damage('unknown action','DEMO_MEMBERS_UNKNOWN_ACTION',`UPDATE iam.grantable_action SET action_key='AuthorizePurchaseX' WHERE action_key='AuthorizePurchase'`,
      `UPDATE iam.grantable_action SET action_key='AuthorizePurchase' WHERE action_key='AuthorizePurchaseX'`);
    await damage('two demo workspaces','DEMO_MEMBERS_WORKSPACE_AMBIGUOUS',`UPDATE sas.tenant SET setup_key='${DEMO_KEY}' WHERE id='${other}'`,`UPDATE sas.tenant SET setup_key='another-workspace' WHERE id='${other}'`,['batch']);
    // a workspace that took the demo's name but was never set up by the batch
    await raw(`UPDATE sas.tenant SET setup_key='${DEMO_KEY}' WHERE id='${other}'`);
    for(const req of [ON,OFF])await refuse('never set up','55000','HELD: DEMO_MEMBERS_NOT_SET_UP:',()=>call('otherboss',req,{tenant:other}));
    await raw(`UPDATE sas.tenant SET setup_key='another-workspace' WHERE id='${other}'`);

    // a site made later gets its grants from the next ON, and only that site
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
      await tx`INSERT INTO iam.scope_registry SELECT (jsonb_populate_record(s,jsonb_build_object('id',gen_random_uuid(),'site_id',gen_random_uuid()))).* FROM iam.scope_registry s
        WHERE s.tenant_id=${T} AND s.scope_kind='SITE' LIMIT 1`;});
    const later=await call('owner',ON);assert.deepEqual([later.state,later.changed,later.grants],['ON',true,EACH]);
    // without the synthetic marker the option cannot be switched ON, and can still be switched OFF
    const mark=await admin`SELECT * FROM foundation.synthetic_isolation_marker`;await raw(`DELETE FROM foundation.synthetic_isolation_marker`);
    await refuse('no marker','55000','HELD: SYNTHETIC_MARKER_REQUIRED:',()=>call('owner',ON));
    const last=await call('owner',OFF);assert.deepEqual([last.state,last.changed,last.grants],['OFF',true,EACH*(SCOPES+1)]);
    assert.equal(mark.length,1);assert.deepEqual(await live(),own);
    process.stdout.write(JSON.stringify({members:'pass'}));
  } finally {await D.end();await H.w.end();await admin.end();}
}
