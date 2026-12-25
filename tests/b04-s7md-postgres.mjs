// MC04-PUR-DEMAND-r1. Only disposable synthetic data, restricted LOGIN and real
// subject binding. Use the ordinary 050/038 hierarchy and 061/062 catalog.
import {harness,uuid,one,refusal,AUTH,UNBOUND,DAY,ROUTE_MEMBERS} from './lib-b04.mjs';

const members=['buyer','second','root','sibling','denied','revoked','short','delegator','delegate','treasury'];
const H=await harness('s7md',[...members,'other','foreignBuyer']);
const {admin,w,P,S,key,as,unbound,nw,test,setup,finish,seedEvidence}=H;
const {A,B,extra}=await setup({A:[...ROUTE_MEMBERS,...members],B:['other','foreignBuyer']},{
  beforePin:async({A})=>({budget:await H.routePolicy(A,'PublishBudget'),reserve:await H.routePolicy(A,'ReserveHeadroom')})
});
const action='RecordPurchaseRequestSynthetic',tables=['pur.manual_demand','pur.purchase_request','pur.purchase_request_line'];
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const live=()=>new Date(Date.now()-25),future=(ms=3600000)=>new Date(Date.now()+ms).toISOString();
const empty=d=>Object.keys(d).length===0;
const write=(who,q,k=key('purchase'),X=A)=>as(who,tx=>tx`SELECT * FROM api.record_purchase_request_synthetic(
  ${S(who)},${X.T},${tx.json(q)},${k})`.then(one));
const deny=async(o,ok,label,fn,expected)=>{
  const r=await nw(fn);o[label]=r;
  ok(r.out.startsWith(expected)&&empty(r.changed),label+' expected '+expected+' without writes, got '+r.out);
};
const mode=await H.normalMode();
if(mode.optional!=='ADMIT')throw Error('NORMAL mode not armed');
const profile=uuid(),pk=key('profile');
await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state)
  VALUES (${profile},1,now(),now(),${pk},${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),
    effective_from:'2026-01-01T00:00:00Z',parameters:{profile_key:pk,required_methods:['fixture'],conditional_methods:[],
    excluded_methods:[],pack_version_ids:[],proof_id:uuid()}})},'READY')`;
const createSite=(X,who,b)=>as(who,tx=>tx`SELECT * FROM api.create_site(${S(who)},${X.T},${X.R},${b},
  'Synthetic shop','SHOP',${live()},${key('shop')},${key('site')})`.then(one));
async function parents(X,who){
  for(const cmd of ['ProvisionLegalEntity','ProvisionBusiness','CreateSite','PauseSite','TransitionBusinessLifecycle','RegisterItem'])
    await X.grant(who,cmd);
  const e=await as(who,tx=>tx`SELECT * FROM api.provision_legal_entity(${S(who)},${X.T},${X.R},
    'Synthetic entity','XTS','XJ-SYNTH',NULL,${key('entity')},${live()},NULL)`.then(one));
  const b=await as(who,tx=>tx`SELECT * FROM api.provision_business(${S(who)},${X.T},${X.R},${e.entity_id},
    'Synthetic business',${profile},'EN','XTS','UTC',${key('business')},${live()})`.then(one));
  const site=await createSite(X,who,b.business_id);
  const unit=async(code,n)=>(await admin`SELECT api._publish_synthetic_unit(${X.T},${code},'COUNT',${n}) id`)[0].id;
  const item=(u,kind='GOODS')=>as(who,tx=>tx`SELECT * FROM api.register_item(${S(who)},${X.T},
    ${tx.json({item_name:key('catalog'),item_kind:kind,base_uom_id:u})},${key('item')})`.then(one));
  const u=await unit('pc',0),v=await unit('sub',3);
  return {e,b,site,u,v,i:await item(u),j:await item(v),service:await item(u,'SERVICE')};
}
const a=await parents(A,'owner'),b=await parents(B,'other'),sibling=await createSite(A,'owner',a.b.business_id);
await A.grant('owner','GrantAuthority');
await A.grant('owner','RevokeAuthority');
const grantFor=async(X,actor,who,sc,cmd,{effect='ALLOW',short=false,parent=null}={})=>{
  const q={subject_id:P[who],action_key:cmd,scope_id:sc,effect,valid_from:live().toISOString(),
    valid_to:future(short?1500:parent?600000:3600000),delegable:who==='delegator',record_selector_kind:'SCOPE_ALL',
    field_mode:'REGISTERED_ACTION_DEFAULT',...(parent?{parent_grant_id:parent}:{})};
  const g=await as(actor,tx=>tx`SELECT * FROM api.grant_authority(${S(actor)},${X.T},${tx.json(q)},${key('grant')})`.then(one));
  if(g.state!=='COMMITTED')throw Error('missing native grant for '+who);
  return g.grant_id;
};
const grant=(who,sc=a.site.site_scope_id,effect='ALLOW',short=false,parent=null)=>
  grantFor(A,parent?'delegator':'owner',who,sc,action,{effect,short,parent});
const revoke=id=>as('owner',tx=>tx`SELECT * FROM api.revoke_authority(${S('owner')},${A.T},${id},'Synthetic revocation',${key('revoke')})`);
const first=await grant('buyer');
await grant('second');await grant('denied');await grant('denied',a.b.business_scope_id,'DENY');
await grant('sibling',sibling.site_scope_id);await grant('root',A.R);
await revoke(await grant('revoked'));
const line={line_no:1,item_id:a.i.item_id,uom_id:a.u,description:'Synthetic pieces',qty:'12'};
const line2={line_no:2,item_id:a.j.item_id,uom_id:a.v,description:'Synthetic subunits',qty:'0.125'};
const payload={entity_id:a.e.entity_id,site_id:a.site.site_id,needed_at:future(),reason:'Synthetic demand',lines:[line,line2]};
const K=key('positive');
let saved;

await test('MC04-S7MD-01',async(o,ok)=>{
  const before=await H.census();
  saved=await write('buyer',payload,K);o.result=saved;o.delta=H.delta(before,await H.census());
  const expected={'pur.manual_demand':1,'pur.purchase_request':1,'pur.purchase_request_line':2,'iam.scope_decision':1,
    'ops.occurrence':1,'ops.command_receipt':1,'aud.audit_record':1};
  ok(Object.keys(o.delta).length===Object.keys(expected).length&&Object.entries(expected).every(([t,n])=>o.delta[t]===n),'exact writes and zero economic effects');
  ok(!saved.replayed&&saved.state==='REQUESTED','new REQUESTED v1');
  const [v]=await admin`SELECT (d.tenant_id,d.entity_id,d.site_id,d.requester_id,d.reason,d.needed_at,d.synthetic_marker_id)=
      (${A.T}::uuid,${payload.entity_id}::uuid,${payload.site_id}::uuid,${P.buyer}::uuid,${payload.reason}::text,${payload.needed_at}::timestamptz,${mode.marker}::uuid)
      AND d.mode='SYNTHETIC_MANUAL' AND d.id=${saved.manual_demand_id} AND r.demand_ref_kind='pur.manual_demand' AND r.demand_ref=d.id
      AND (r.tenant_id,r.entity_id,r.site_id,r.requester_id,r.reason,r.needed_at,r.synthetic_marker_id,r.occurrence_id)=
          (d.tenant_id,d.entity_id,d.site_id,d.requester_id,d.reason,d.needed_at,d.synthetic_marker_id,d.occurrence_id)
      AND r.state='REQUESTED' AND r.version=1 AND r.requested_at<=r.needed_at AS header,
      c.state='RECORDED' AND c.effect_refs='[]' AND c.committed_at IS NULL AND c.request_ref IS NULL AND c.actor_id=d.requester_id
      AND c.scope_id=${a.site.site_scope_id} AND c.result_hash=api._payload_hash(c.result_projection)
      AND c.result_projection=jsonb_build_object('purchase_request_id',r.id,'manual_demand_id',d.id,'state',r.state)
      AND c.payload_hash=api._payload_hash(jsonb_build_object('action',c.action_key,'tenant_id',c.tenant_id,'scope_id',c.scope_id,'request',${admin.json(payload)}::jsonb))
      AND c.payload_hash=d.digest AND occ.payload_hash=d.digest AND occ.state='RECORDED' AND au.payload_hash=d.digest
      AND au.seq=${saved.audit_seq} AND au.subject_id=r.id AS receipt
    FROM pur.purchase_request r JOIN pur.manual_demand d ON d.id=r.manual_demand_id
    JOIN ops.occurrence occ ON occ.id=d.occurrence_id JOIN ops.command_receipt c ON c.occurrence_id=occ.id
    JOIN aud.audit_record au ON au.occurrence_id=occ.id
    WHERE r.id=${saved.purchase_request_id} AND c.id=${saved.command_receipt_id} AND c.action_key=${action}`;
  o.proof=v;ok(v?.header&&v.receipt,'typed lineage and canonical receipt');
  o.lines=await admin`SELECT line_no,item_id,uom_id,description,trim_scale(qty)::text qty FROM pur.purchase_request_line
    WHERE tenant_id=${A.T} AND purchase_request_id=${saved.purchase_request_id} ORDER BY line_no`;
  ok(JSON.stringify(o.lines)===JSON.stringify(payload.lines),'exact supplied lines');
});

await test('MC04-S7MD-02',async(o,ok)=>{
  const bad=(label,patch,code='23514:')=>deny(o,ok,label,()=>write('buyer',{...payload,...patch}),code);
  for(const [name,patch] of Object.entries({foreign:{site_id:b.site.site_id},foreignEntity:{entity_id:b.e.entity_id},
    missing:{site_id:uuid()},wrongEntity:{entity_id:uuid()},sibling:{site_id:sibling.site_id}}))await bad(name,patch,AUTH);
  for(const [name,patch] of Object.entries({unknown:{item_id:uuid()},foreignItem:{item_id:b.i.item_id,uom_id:b.u},
    wrongUnit:{uom_id:a.v},foreignUnit:{uom_id:b.u}}))await bad(name,{lines:[{...line,...patch}]},'23503:');
  await bad('service',{lines:[{...line,item_id:a.service.item_id}]},'55000:HELD:');
  for(const [name,patch] of Object.entries({empty:{lines:[]},notArray:{lines:{}},nullLine:{lines:[null]},
    duplicate:{lines:[line,line]},gap:{lines:[line,{...line2,line_no:3}]},order:{lines:[line2,line]},
    tooMany:{lines:Array.from({length:1001},(_,i)=>({...line,line_no:i+1}))},mixed:{lines:[line,{...line2,qty:'0.0001'}]},
    noOffset:{needed_at:'2037-01-01T00:00:00'},past:{needed_at:live().toISOString()},badDate:{needed_at:'2037-02-29T01:02:00Z'},
    nonfinite:{needed_at:'infinity'},invalidTime:{needed_at:'2037-01-01T24:00:00Z'},noReason:{reason:null},
    padded:{reason:' padded'},long:{reason:'a'.repeat(4001)},blank:{reason:''},price:{price:12},scope:{scope_id:A.R},
    upper:{entity_id:'AAAAAAAA-AAAA-AAAA-AAAA-AAAAAAAAAAAA'},supplier:{supplier_id:uuid()}}))await bad(name,patch);
  for(const [name,patch] of Object.entries({priceLine:{price:'10'},noQty:{qty:null},fractionalCount:{qty:'1.5'},
    nonInteger:{line_no:1.1},stringIndex:{line_no:'1'},zero:{qty:'0'},negative:{qty:'-2'},number:{qty:1},leadingZero:{qty:'01'},
    trailingZero:{qty:'1.0'},exponent:{qty:'1e2'},big:{qty:'9'.repeat(27)},fine:{qty:'0.0000000000001'},
    badText:{description:'text '},excessText:{description:'x'.repeat(1001)},missingUnit:{uom_id:null}}))
    await bad(name,{lines:[{...line,...patch}]});
  for(const source of ['rpt.demand_proposal','com.customer_order','mfg.work_order','job.project'])
    await bad(source,{demand_ref_kind:source,demand_ref:uuid()});
  // Exercise the actual 062 receipt lookup by corrupting only the result of
  // a new registration inside this disposable suite. The item still exists.
  await admin.unsafe(`CREATE FUNCTION pur.probe() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN NEW.result_hash:=repeat('0',64); RETURN NEW; END $$;
    CREATE TRIGGER z_probe BEFORE INSERT ON ops.command_receipt FOR EACH ROW
      WHEN (NEW.action_key='RegisterItem') EXECUTE FUNCTION pur.probe()`);
  let corrupt;
  try{
    const q={item_name:key('fault'),item_kind:'GOODS',base_uom_id:a.u};
    corrupt=await as('owner',tx=>tx`SELECT * FROM api.register_item(${S('owner')},${A.T},${tx.json(q)},${key('bad')})`.then(one));
  }finally{await admin.unsafe('DROP TRIGGER z_probe ON ops.command_receipt; DROP FUNCTION pur.probe()');}
  await bad('badProvenance',{lines:[{...line,item_id:corrupt.item_id}]},'23503:');
  const paused=await createSite(A,'owner',a.b.business_id);
  await grant('buyer',paused.site_scope_id);
  const plan=await seedEvidence(A.T,A.R,A.vf,{key:key('plan'),body:'Synthetic pause'});
  await as('owner',tx=>tx`SELECT * FROM api.pause_site(${S('owner')},${A.T},${A.R},${paused.site_id},'Synthetic pause',
    ${live()},${plan.artifact},${key('pause')})`);
  await bad('pausedSite',{site_id:paused.site_id},AUTH);
});

await test('MC04-S7MD-03',async(o,ok)=>{
  for(const who of ['root','denied','sibling','revoked','other'])
    await deny(o,ok,who,()=>write(who,payload),AUTH);
  await deny(o,ok,'unbound',()=>unbound(tx=>tx`SELECT * FROM api.record_purchase_request_synthetic(
    ${S('buyer')},${A.T},${tx.json(payload)},${K})`),UNBOUND);
  await admin.unsafe('ALTER ROLE c10_synthetic_provisioner LOGIN');
  try{await deny(o,ok,'deadMarker',()=>write('buyer',payload,K),'55000:HELD:');}
  finally{await admin.unsafe('ALTER ROLE c10_synthetic_provisioner NOLOGIN');}
  const roll=new Error('rollback');
  try{await as('buyer',async tx=>{
    await tx`SET LOCAL session_replication_role=replica`;
    await tx`UPDATE foundation.synthetic_isolation_marker SET database_oid=0`;
    await tx`SET LOCAL session_replication_role=origin`;
    o.copy=(await tx`SELECT foundation.live_synthetic_marker() IS NULL inert`)[0].inert;
    await tx`SET LOCAL ROLE c10_definer`;
    await tx`SELECT api._aud_context(${A.T})`;
    for(const t of tables)ok((await tx.unsafe('SELECT count(*)::int n FROM '+t))[0].n===0,t+' copied rows invisible');
    await tx`SET LOCAL ROLE c10_app_writer`;
    o.copiedReplay=await refusal(()=>tx`SELECT * FROM api.record_purchase_request_synthetic(${S('buyer')},${A.T},${tx.json(payload)},${K})`);
    ok(o.copiedReplay.startsWith('55000:HELD: MANUAL_DEMAND_SYNTHETIC_ONLY'),'copied marker cannot replay');
    throw roll;
  },admin);}catch(e){if(e!==roll)throw e;}
  ok(o.copy,'copied marker inert');
  // A genuine database wait, witnessed twice on opposite sides of grant expiry.
  for(const kind of ['key','site','audit']){
    const k=key('blocked');
    const lock={key:`pur.purchase_request.key:${A.T}:${k}`,site:`org.site_lifecycle:${A.T}:${a.site.site_id}`,
      audit:`aud.audit_record:${A.T}`}[kind];
    const g=await grant('short',a.site.site_scope_id,'ALLOW',true);
    let liveWait=false,expiredWait=false;
    const result=await nw(async()=>{
      let pending;
      await admin.begin(async tx=>{
        await tx`SELECT pg_advisory_xact_lock(hashtextextended(${lock}::text,0))`;
        pending=refusal(()=>write('short',payload,k));
        for(let i=0;i<130;i++){
          const [r]=await tx`SELECT clock_timestamp()<valid_to live, EXISTS(SELECT FROM pg_locks l WHERE
            NOT l.granted AND l.locktype='advisory' AND pg_backend_pid()=ANY(pg_blocking_pids(l.pid))) blocked
            FROM iam.authority_grant WHERE id=${g}`;
          if(r.blocked&&r.live)liveWait=true;
          if(r.blocked&&!r.live){expiredWait=true;break;}
          await sleep(25);
        }
      });
      return pending;
    });
    o[kind]={liveWait,expiredWait,...result};
    ok(liveWait&&expiredWait&&result.out===AUTH&&empty(result.changed),kind+' expired across confirmed wait, no writes');
  }
  // Let the grant expire after the function returns but before real COMMIT.
  const exp=await grant('short',a.site.site_scope_id,'ALLOW',true);
  const left=await admin`SELECT valid_to FROM iam.authority_grant WHERE id=${exp}`;
  await deny(o,ok,'commitExpiry',()=>as('short',async tx=>{
    const [out]=await tx`SELECT * FROM api.record_purchase_request_synthetic(${S('short')},${A.T},${tx.json(payload)},${key('commit')})`;
    o.beforeCommit=out.state;
    await tx`SELECT pg_sleep(greatest(0,extract(epoch FROM (${left[0].valid_to}::timestamptz-clock_timestamp())))+0.05)`;
  }),AUTH);
  ok(o.beforeCommit==='REQUESTED','deferred proof ran after writer returned');
  const parent=await grant('delegator'),dk=key('delegated');
  await grant('delegate',a.site.site_scope_id,'ALLOW',false,parent);
  const delegated=await write('delegate',payload,dk);
  ok(delegated.state==='REQUESTED'&&!delegated.replayed,'current SITE delegation works');
  await revoke(parent);
  await deny(o,ok,'revokedParent',()=>write('delegate',payload,dk),AUTH);
  await revoke(first);
  await deny(o,ok,'revokedReplay',()=>write('buyer',payload,K),AUTH);
  await grant('buyer');
});

await test('MC04-S7MD-04',async(o,ok)=>{
  const again=await nw(async()=>{
    const r=await write('buyer',payload,K);
    ok(r.replayed&&r.purchase_request_id===saved.purchase_request_id&&r.manual_demand_id===saved.manual_demand_id
      &&r.command_receipt_id===saved.command_receipt_id&&r.audit_seq===saved.audit_seq,'same receipt and original IDs');
  });
  o.replay=again;ok(again.out==='OK'&&Object.keys(again.changed).every(t=>t==='iam.scope_decision'),'no replay effects');
  await deny(o,ok,'payloadConflict',()=>write('buyer',{...payload,reason:'Changed'},K),'23505:idempotency_key_reused_with_different_payload');
  await deny(o,ok,'actorConflict',()=>write('second',payload,K),'23505:idempotency_key_reused_by_another_actor');
  const k=key('concurrent'),q={...payload,needed_at:future(1800)};
  const results=await Promise.all([write('buyer',q,k),write('buyer',q,k)]);
  o.concurrent=results.map(r=>r.replayed).sort();
  ok(o.concurrent.join(',')==='false,true'&&results[0].purchase_request_id===results[1].purchase_request_id,'one apply, one replay');
  await sleep(Math.max(0,Date.parse(q.needed_at)-Date.now()+50));
  ok((await write('buyer',q,k)).replayed,'original need time retained on replay');
  const failKey=key('fault');
  // A throwaway BEFORE trigger under the real writer. No guard is disabled.
  for(const [name,table,body] of [
    ['failure','purchase_request_line',"IF NEW.line_no=2 THEN RAISE EXCEPTION 'injected'; END IF;"],
    ['missing','purchase_request_line','IF NEW.line_no=2 THEN RETURN NULL; END IF;'],
    ['mismatch','purchase_request_line',"NEW.description:='changed';"],
    ['wrong_header','purchase_request',"NEW.reason:='changed';"],
    ...['com.customer_order','mfg.work_order','rpt.demand_proposal','job.project'].map(source=>
      [source,'purchase_request',`NEW.demand_ref_kind:='${source}';`]),
    ['orphan','purchase_request','RETURN NULL;']]){
    await admin.unsafe(`CREATE FUNCTION pur.probe() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN ${body} RETURN NEW; END $$;
      CREATE TRIGGER z_probe BEFORE INSERT ON pur.${table} FOR EACH ROW EXECUTE FUNCTION pur.probe()`);
    try{await deny(o,ok,name,()=>write('buyer',payload,failKey),name==='failure'?'P0001:injected':'23514:');}
    finally{await admin.unsafe(`DROP TRIGGER z_probe ON pur.${table}; DROP FUNCTION pur.probe()`);}
  }
  ok(!(await write('buyer',payload,failKey)).replayed,'retry after rollback');
  await deny(o,ok,'lateLine',()=>admin.begin(async tx=>{
    await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT api._aud_context(${A.T})`;
    await tx`INSERT INTO pur.purchase_request_line(tenant_id,purchase_request_id,line_no,item_id,uom_id,qty,description,created_at)
      SELECT tenant_id,id,3,${a.i.item_id},${a.u},1,'late',requested_at FROM pur.purchase_request WHERE id=${saved.purchase_request_id}`;
  }),'23514:manual_demand_line_outside_request');
  // A second non-economic receipt must not share the first receipt's occurrence.
  await admin.unsafe(`CREATE FUNCTION pur.probe() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      INSERT INTO ops.command_receipt(id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,
        payload_hash,state,actor_id,scope_id,contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      SELECT gen_random_uuid(),tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key||'-copy',
        payload_hash,state,actor_id,scope_id,contract_version,gen_random_uuid(),result_hash,result_projection,effect_refs,aggregate_versions
        FROM ops.command_receipt WHERE id=NEW.command_receipt_id;
      RETURN NEW;
    END $$;
    CREATE TRIGGER z_probe AFTER INSERT ON pur.manual_demand FOR EACH ROW EXECUTE FUNCTION pur.probe()`);
  try{await deny(o,ok,'duplicateReceipt',()=>write('buyer',payload),'23505:duplicate key value violates unique constraint "manual_demand_receipt_once"');}
  finally{await admin.unsafe('DROP TRIGGER z_probe ON pur.manual_demand; DROP FUNCTION pur.probe()');}
  const bulk={...payload,lines:Array.from({length:1000},(_,i)=>({...line,line_no:i+1,qty:'9'.repeat(26)}))};
  const big=await write('buyer',bulk);
  ok((await admin`SELECT count(*)::int n FROM pur.purchase_request_line WHERE purchase_request_id=${big.purchase_request_id}`)[0].n===1000,'1000 lines with exact maximum integer width');
});

// MC04-FIN02-R01. Exercise 077 against a real 082 purpose, under the same
// independently adopted policies and two-reviewer path used by S11 W-01/W-08.
await test('MC04-FIN02-R01',async(o,ok)=>{
  const treasury='treasury',reserveAction='ReserveHeadroom';
  await grantFor(A,'owner',treasury,A.R,'PublishBudget');
  const treasuryGrant=await grantFor(A,'owner',treasury,A.R,reserveAction);
  const requestReview=async(cmd,amount,digest)=>as(treasury,tx=>tx`SELECT * FROM api.request_effect_approval(
    ${S(treasury)},${A.T},${A.R},${cmd},${amount},'XTS',${digest},${new Date(Date.now()+DAY)},NULL)`.then(one));
  const vote=(who,id)=>as(who,tx=>tx`SELECT * FROM api.cast_review(
    ${S(who)},${A.T},${id},'APPROVE','Synthetic independent review')`.then(one));
  const budgetFor=async entity_id=>{
    const [{period_id}]=await admin`SELECT api._publish_synthetic_fiscal_period(
      ${A.T},${entity_id},'2026-12-01','2026-12-31') period_id`;
    const budget={entity_id,period_id,purpose_key:'ops.manual',approved_amount:'500',currency:'XTS'};
    const [{digest}]=await admin`SELECT tre.publish_budget_digest(${A.T},${admin.json(budget)},1) digest`;
    const {request_id}=await requestReview('PublishBudget',budget.approved_amount,digest);
    await vote('rev1',request_id);
    const {decision_id}=await vote('rev2',request_id);
    const env=await as(treasury,tx=>tx`SELECT * FROM api.publish_budget(${S(treasury)},${A.T},
      ${tx.json({...budget,review_id:decision_id})},${key('budget')})`.then(one));
    ok(env.state==='ACTIVE'&&env.policy_version_id===extra.budget.policyVersionId,'current reviewed budget');
    return {entity_id,budget_envelope_id:env.budget_envelope_id};
  };
  const budget=await budgetFor(payload.entity_id);
  const otherEntity=await as('owner',tx=>tx`SELECT * FROM api.provision_legal_entity(${S('owner')},${A.T},${A.R},
    'Second synthetic entity','XTS','XJ-SYNTH',NULL,${key('entity')},${live()},NULL)`.then(one));
  const otherBudget=await budgetFor(otherEntity.entity_id);
  await B.grant('other','GrantAuthority');
  await grantFor(B,'other','foreignBuyer',b.site.site_scope_id,action);
  const foreign=await write('foreignBuyer',{...payload,entity_id:b.e.entity_id,site_id:b.site.site_id,
    lines:[{...line,item_id:b.i.item_id,uom_id:b.u}]},key('foreign'),B);

  // The exact request and its non-economic creation census are checked in -01.
  const q={...budget,amount:'125.25',currency:'XTS',purpose_ref:saved.purchase_request_id,expires_at:future()};
  const ik=key('reserve');
  const reserve=(req=q,who=treasury,k=ik)=>as(who,tx=>tx`SELECT * FROM api.reserve_headroom(
    ${S(who)},${A.T},${tx.json(req)},${k})`.then(one));
  const open=()=>admin`SELECT tre.open_commitments(tenant_id,entity_id,period_id,purpose_key)::text n
    FROM tre.budget_envelope WHERE id=${budget.budget_envelope_id}`.then(r=>Number(r[0].n));
  const replayOnly=async(label,fn,original,fields)=>{
    const replay=await nw(async()=>{
      const r=await fn();
      ok(r.replayed&&fields.every(k=>r[k]===original[k]),label+' returned the original result');
    });
    o[label]=replay;
    ok(replay.out==='OK'&&Object.keys(replay.changed).every(k=>k==='iam.scope_decision'),label+' no effects');
  };
  const replayPurchase=label=>replayOnly(label,()=>write('buyer',payload,K),saved,
    ['purchase_request_id','manual_demand_id','state','command_receipt_id','audit_seq']);
  await replayPurchase('beforeReserve');
  const unresolved='55000:HELD: PURPOSE_REF_UNRESOLVED:';
  const invalid='C1E01:enforcement_held:APPROVAL_INVALID';
  await deny(o,ok,'foreignRequest',()=>reserve({...q,purpose_ref:foreign.purchase_request_id}),unresolved);
  await deny(o,ok,'otherEntity',()=>reserve({...q,...otherBudget}),unresolved);
  await deny(o,ok,'demandIsNotRequest',()=>reserve({...q,purpose_ref:saved.manual_demand_id}),unresolved);
  await deny(o,ok,'noApproval',()=>reserve(),invalid);
  const [{digest}]=await admin`SELECT tre.reserve_headroom_digest(${A.T},${admin.json(q)}) digest`;
  const {request_id}=await requestReview(reserveAction,q.amount,digest);
  await vote('rev1',request_id);
  await deny(o,ok,'oneReview',()=>reserve(),invalid);
  const approval=await vote('rev2',request_id);
  ok(approval.request_state==='APPROVED','second independent reviewer approved the exact basis');
  await deny(o,ok,'buyerOnly',()=>reserve(q,'buyer'),AUTH);
  await deny(o,ok,'differentAmount',()=>reserve({...q,amount:'125'}),invalid);
  await deny(o,ok,'differentPurpose',()=>reserve({...q,purpose_ref:budget.budget_envelope_id}),invalid);
  await deny(o,ok,'wrongCurrency',()=>reserve({...q,currency:'XTU'}),'23514:currency_not_budget');
  await deny(o,ok,'overBudget',()=>reserve({...q,amount:'501'}),'23514:headroom_insufficient');
  // Exact approved request and authorized actor, but no live marker. Canonical 100 (FIN-M1B-TRE-01, Lead correction integrated with
  // G-FIN-02 as 103) refuses ReserveHeadroom before its idempotency lookup and purpose resolution, so the refusal is that guard's exact
  // text rather than the lane's PURPOSE_REF_UNRESOLVED (082 RLS hiding the purpose); still 55000 HELD and no write of any kind.
  const contextRequired='55000:HELD: SYNTHETIC_CONTEXT_REQUIRED: ReserveHeadroom acts only inside a live synthetic isolation context (FIN-M1B-TRE-01)';
  await admin.unsafe('ALTER ROLE c10_synthetic_provisioner LOGIN');
  try{
    ok((await admin`SELECT foundation.live_synthetic_marker() IS NULL inert`)[0].inert,'marker inactive');
    await deny(o,ok,'deadMarker',()=>reserve(),contextRequired);
  }finally{await admin.unsafe('ALTER ROLE c10_synthetic_provisioner NOLOGIN');}
  o.openBefore=await open();
  ok(o.openBefore===0,'creation, replay, approval and refusals leave the budget untouched');

  const before=await H.census(),r=await reserve();
  o.issued=H.delta(before,await H.census());
  const expected={'iam.scope_decision':2,'pol.effect_enforcement':1,'tre.spend_commitment':1,'tre.commitment_event':1,
    'ops.committed_effect_slot':1,'ops.effect_binding':1,'ops.command_receipt':1,'ops.occurrence':1,'aud.audit_record':1};
  ok(!r.replayed&&r.state==='RESERVED'&&Number(r.remaining)===125.25&&r.budget_envelope_id===q.budget_envelope_id
    &&Object.keys(o.issued).length===Object.keys(expected).length&&Object.entries(expected).every(([k,n])=>o.issued[k]===n),
    'exactly one separately enforced Treasury ISSUE and no purchasing writes');

  const [proof]=await admin`SELECT
    p.entity_id=c.entity_id AND p.synthetic_marker_id=${mode.marker} AND c.purpose_ref_kind='pur.purchase_request'
      AND p.state='REQUESTED' AND p.requester_id=${P.buyer} AND m.action_key=${action} AND m.state='RECORDED'
      AND m.id=${saved.command_receipt_id} AND m.effect_refs='[]' AND m.committed_at IS NULL
      AND NOT EXISTS(SELECT FROM ops.committed_effect_slot x WHERE (x.tenant_id,x.occurrence_id)=(p.tenant_id,p.occurrence_id)) AS manual,
    f.actor_id=${P[treasury]} AND f.scope_id=${A.R} AND f.action_key=${reserveAction} AND f.policy_version_id=${extra.reserve.policyVersionId}
      AND f.outcome='PERMITTED_WITH_APPROVAL' AND f.mandatory_review AND f.approval_request_id=${request_id}
      AND f.amount=${q.amount} AND f.currency=${q.currency} AND f.effect_digest=${digest}
      AND (SELECT count(DISTINCT reviewer_id) FROM pol.review_decision WHERE tenant_id=f.tenant_id AND request_id=f.approval_request_id
        AND decision='APPROVE' AND reviewer_id IN (${P.rev1},${P.rev2}))=2 AS approved,
    t.actor_id=f.actor_id AND t.scope_id=f.scope_id AND t.action_key=f.action_key AND t.contract_version='CR-B04-NATIVE-EFFECT/v1'
      AND t.state='COMMITTED' AND t.committed_at IS NOT NULL AND t.request_ref IS NULL AND t.occurrence_id<>p.occurrence_id
      AND t.result_projection->>'enforcement_id'=f.id::text AND t.result_projection->>'commitment_id'=c.id::text
      AND t.result_hash=api._payload_hash(t.result_projection)
      AND t.effect_refs=jsonb_build_array(jsonb_build_object('kind','ops.committed_effect_slot','id',s.id)) AS receipt,
    c.state='RESERVED' AND c.amount=${q.amount} AND c.currency=${q.currency} AND e.budget_envelope_id=${q.budget_envelope_id}
      AND e.event_kind='ISSUE' AND e.before_remaining=0 AND e.after_remaining=c.amount AND e.event_ordinal=1
      AND s.effect_kind='TRE_COMMITMENT' AND s.writer_domain='TRE' AND s.ordinal=1 AND s.effect_ref=e.id
      AND s.commit_hash=b.target_digest AND b.target_digest=tre._commitment_event_digest(e) AS effect
    FROM pur.purchase_request p JOIN ops.command_receipt m ON (m.tenant_id,m.occurrence_id)=(p.tenant_id,p.occurrence_id)
    JOIN tre.spend_commitment c ON (c.tenant_id,c.purpose_ref)=(p.tenant_id,p.id)
    JOIN tre.commitment_event e ON (e.tenant_id,e.commitment_id)=(c.tenant_id,c.id)
    JOIN ops.command_receipt t ON (t.tenant_id,t.occurrence_id)=(e.tenant_id,e.occurrence_id)
    JOIN ops.committed_effect_slot s ON (s.tenant_id,s.occurrence_id)=(t.tenant_id,t.occurrence_id)
    JOIN ops.effect_binding b ON (b.tenant_id,b.id,b.slot_id,b.commitment_event_id)=(s.tenant_id,s.typed_binding_id,s.id,e.id)
    JOIN pol.effect_enforcement f ON f.tenant_id=t.tenant_id AND f.id=${r.enforcement_id}
    WHERE p.tenant_id=${A.T} AND p.id=${q.purpose_ref} AND c.id=${r.commitment_id}
      AND t.id=${r.command_receipt_id} AND s.id=${r.effect_slot_id}`;
  o.proof=proof;
  ok(proof?.manual&&proof.approved&&proof.receipt&&proof.effect,'separate receipt, exact approval and typed ISSUE digest');
  await replayPurchase('afterReserve');
  await replayOnly('treasuryReplay',()=>reserve(),r,['commitment_id','enforcement_id','effect_slot_id','command_receipt_id','audit_seq']);
  await deny(o,ok,'secondKey',()=>reserve(q,treasury,key('again')),'23505:commitment_exists_for_purpose');
  await deny(o,ok,'changedKeyPayload',()=>reserve({...q,amount:'126'}),'23505:idempotency_key_reused_with_different_payload');
  await revoke(treasuryGrant);
  await deny(o,ok,'revokedReplay',()=>reserve(),AUTH);
  const ref={purchase_request_id:q.purpose_ref};
  await deny(o,ok,'rfq',()=>as('buyer',tx=>tx`SELECT * FROM api.publish_rfq(
    ${S('buyer')},${A.T},${tx.json(ref)},${key('rfq')})`),'55000:HELD: PURCHASE_REQUEST_SOURCE_HELD:');
  // the order is written since 131, from its own members only: a purchase request is no source of an order
  await deny(o,ok,'purchaseOrder',()=>as('buyer',tx=>tx`SELECT * FROM api.authorize_purchase(
    ${S('buyer')},${A.T},${tx.json(ref)},${key('po')})`),'23514:authorize_purchase_request_invalid');
  o.openAfter=await open();
  ok(o.openAfter===125.25,'only the single Treasury reservation affected headroom');
});

await test('MC04-S7MD-05',async(o,ok)=>{
  const [reg]=await admin`SELECT g.subject_kind,g.state,g.first_owner_default,g.handler,g.handler_migration,k.work_class,k.handlers,
    has_function_privilege('c10_app_writer',p.oid,'EXECUTE') writer,has_function_privilege('c10_app_reader',p.oid,'EXECUTE') reader,
    p.prosecdef AND pg_get_userbyid(p.proowner)='c10_definer' definer
    FROM iam.grantable_action g JOIN sas.action_work_class k USING(action_key)
    JOIN pg_proc p ON p.proname=g.handler AND p.pronamespace='api'::regnamespace WHERE g.action_key=${action}`;
  o.registry=reg;ok(reg?.subject_kind==='NONMONETARY'&&reg.state==='SUPPORTED'&&!reg.first_owner_default&&reg.handler_migration==='082'
    &&reg.handler==='record_purchase_request_synthetic'&&reg.work_class==='MANDATORY'&&reg.handlers.join()===reg.handler&&reg.definer&&reg.writer&&!reg.reader,'K1 K5 ACL');
  for(const t of tables){
    const [row]=await admin`SELECT relrowsecurity AND relforcerowsecurity forced,
      has_table_privilege('c10_app_writer',oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') client,
      has_table_privilege('c10_definer',oid,'UPDATE,DELETE,TRUNCATE') mutable FROM pg_class WHERE oid=to_regclass(${t})`;
    o[t]=row;ok(row.forced&&!row.client&&!row.mutable,t+' forced and restricted');
    for(const sql of ['INSERT INTO '+t+' DEFAULT VALUES','SELECT * FROM '+t])
      ok((await refusal(()=>w.unsafe(sql))).startsWith('42501:'),t+' denied to app');
    for(const sql of ['UPDATE '+t+' SET tenant_id=tenant_id','DELETE FROM '+t,'TRUNCATE '+t])
      ok(/^(23514|0A000):/.test(await refusal(()=>admin.unsafe(sql))),t+' immutable');
    ok((await refusal(()=>admin.unsafe('INSERT INTO '+t+' DEFAULT VALUES'))).startsWith('55000:HELD:'),t+' guard');
  }
  o.unindexed=await admin`SELECT conname FROM pg_constraint c WHERE conrelid=ANY(${tables}::regclass[])
    AND contype='f' AND (NOT convalidated OR NOT EXISTS (SELECT FROM pg_index i WHERE i.indrelid=c.conrelid
      AND (i.indkey::int2[])[0:array_length(c.conkey,1)-1]=c.conkey))`;
  ok(!o.unindexed.length,'all FKs validated and indexed');
  const plan=await seedEvidence(A.T,A.R,A.vf,{key:key('review'),body:'Synthetic business pause'});
  const recon=await seedEvidence(A.T,A.R,A.vf,{key:key('recon'),body:'Synthetic reconciliation'});
  await as('owner',tx=>tx`SELECT * FROM api.transition_business_lifecycle(${S('owner')},${A.T},${A.R},${a.b.business_id},
    'PAUSE',${live()},'Synthetic business pause',${plan.artifact},${[recon.artifact]}::uuid[],1,${key('pause')})`);
  await deny(o,ok,'pausedBusinessReplay',()=>write('buyer',payload,K),AUTH);
  await deny(o,ok,'C203',()=>as('buyer',tx=>tx`SELECT * FROM api.record_purchase_request(${S('buyer')},${A.T},${tx.json(payload)},${K})`),'55000:HELD: DEMAND_SOURCE_HELD');
});
await finish('b04_s7md_postgres');
