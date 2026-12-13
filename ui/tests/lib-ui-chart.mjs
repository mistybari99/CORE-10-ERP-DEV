// FIXTURE setup for the UI-B04-S1 Books screen (PROVISIONAL: the S1 writers are on b04/workspace, not canonical): the B04 slice's own way of
// registering a SYNTHETIC chart of accounts (tests/b04-s1-postgres.mjs, D-36 §2), reused so the screen has a registered chart to publish.
// The chain is the real one except C/299: OpenEvidenceIntent (058) by the requester, the evidence pair written by the database owner (C/299
// RegisterEvidenceArtifact is K-1 HELD, recovery owned by B03 S1-E1C/TR-A, E-3), RegisterRuleDefinition request (065 C/278), two independent
// reviews (052 cast_review), registration by the requester. The console has no screen for this chain (C/299 is HELD), so the Books screen
// shows "register a chart" disabled with EVIDENCE_PRODUCER_HELD. SYNTHETIC documents only (currency XTS).
import {randomUUID as uuid,createHash} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {one} from './lib-ui.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
const iso=t=>new Date(t).toISOString();

// A synthetic chart document of schema b04.chart_of_accounts.r1 (D-36 §1): exact keys; an account has code, kind, currency, parent_code.
export const chartDocument=(scope,chart_key,accounts)=>({schema_version:'b04.chart_of_accounts.r1',chart_key,scope_id:scope,accounts});
export const SMALL_SHOP_ACCOUNTS=[
  {account_code:'1000',account_kind:'ASSET',currency:null,parent_code:null},{account_code:'1100',account_kind:'ASSET',currency:'XTS',parent_code:'1000'},
  {account_code:'2000',account_kind:'LIABILITY',currency:null,parent_code:null},{account_code:'4000',account_kind:'INCOME',currency:null,parent_code:null}];

// who: a member holding OpenEvidenceIntent and RegisterRuleDefinition; reviewers: two other members holding ReviewAction (independent).
export function chartFixtures(H,A,{who,reviewers=['rev1','rev2']}){
  const {admin,as,S,key,P}=H;
  async function seedPair(intent,body){
    const b=Buffer.from(body),h=sha(b),at=new Date(Math.ceil((Date.now()+1)/1000)*1000);
    await sleep(Math.max(0,at.getTime()-Date.now()+20));
    const artifact=uuid(),prov=uuid(),ref=`${A.T}/${artifact}`;
    await admin.begin(async tx=>{
      const occ=uuid(),rcp=uuid();
      const p={scope_id:A.R,kind:'RULE_DEFINITION_DOCUMENT',subject_kind:'RULE_DEFINITION_INTENT',subject_id:intent,quarantined_object_ref:ref,expected_content_hash:h,captured_at:iso(at),source_description:'Synthetic B04 chart of accounts'};
      const [{ph}]=await tx`SELECT ops.flat_evidence_hash(${tx.json(p)}::jsonb) AS ph`;
      await tx`INSERT INTO ops.occurrence(id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
        VALUES(${occ},${A.T},1,${at},${at},'evidence-test',${rcp},${ph},${P.maker},${new Date(at.getTime()-7200000)},${new Date(at.getTime()-3600000)},'CAPTURED')`;
      await tx`INSERT INTO ops.command_receipt(id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,contract_version,correlation_id,result_projection,effect_refs,aggregate_versions)
        VALUES(${rcp},${A.T},1,${at},${at},${occ},'RegisterEvidenceArtifact',${rcp},${ph},'RECORDED',${P.maker},${A.R},'0.24r-evidence-pair-design',${uuid()},${tx.json({artifact_id:artifact,content_hash:h,status:'QUARANTINED'})},'[]','{}')`;
      await tx`INSERT INTO ops.evidence_artifact(id,tenant_id,version,created_at,updated_at,object_ref,content_hash,media_type,captured_at,state,object_bytes)
        VALUES(${artifact},${A.T},1,${at},${at},${ref},${h},'application/json',${at},'QUARANTINED',${b})`;
      await tx`INSERT INTO ops.artifact_provenance(id,tenant_id,artifact_id,scope_id,producer_receipt_id,kind,subject_kind,subject_ref,content_hash,verification_state,source_payload)
        VALUES(${prov},${A.T},${artifact},${A.R},${rcp},'RULE_DEFINITION_DOCUMENT','RULE_DEFINITION_INTENT',${intent},${h},'QUARANTINED',${tx.json(p)})`;
      await tx`INSERT INTO ops.artifact_typed_subject(id,tenant_id,provenance_id,rule_definition_intent_id) VALUES(${uuid()},${A.T},${prov},${intent})`;
    });
    return {artifact,hash:h};
  }
  // Registers one chart document; returns its registered definition id.
  const register=async doc=>{
    const body=JSON.stringify(doc),h=sha(Buffer.from(body)),vk=doc.chart_key+'/1';
    const it=await as(who,tx=>tx`SELECT * FROM api.open_evidence_intent(${S(who)},${A.T}::uuid,${tx.json({scope_id:A.R,intent_kind:'RULE_DEFINITION',
      intent_key:'chart-'+uuid().slice(0,8),target_key:'account_definition_ref',version_key:vk,target_digest:h,expires_at:iso(Math.ceil((Date.now()+3_600_000)/1000)*1000)})}::jsonb,${key('intent')})`.then(one));
    const ev=await seedPair(it.intent_id,body);
    const rq=await as(who,tx=>tx`SELECT * FROM api.request_method_definition(${S(who)}::text,${A.T}::uuid,${A.R}::uuid,'account_definition_ref'::text,
      ${doc.chart_key}::text,${vk}::text,'b04.chart_of_accounts.r1'::text,${ev.artifact}::uuid,${h}::text,${it.intent_id}::uuid,${new Date(Date.now()+86_400_000)}::timestamptz,${key('cdr')}::text)`.then(one));
    let d;for(const rv of reviewers)d=await as(rv,tx=>tx`SELECT * FROM api.cast_review(${S(rv)},${A.T}::uuid,${rq.request_id}::uuid,'APPROVE','synthetic chart review')`.then(one));
    return (await as(who,tx=>tx`SELECT * FROM api.register_method_definition(${S(who)}::text,${A.T}::uuid,${A.R}::uuid,
      'account_definition_ref'::text,${d.decision_id}::uuid,${new Date()}::timestamptz,NULL::timestamptz,${key('cdg')}::text)`.then(one))).definition_id;
  };
  // The two S1 actions are NONMONETARY requests (052): registered at the tenant root by the owner (approval_settings.register_action).
  const registerActions=async()=>{for(const a of ['DefineFiscalPeriod','PublishChartOfAccounts'])
    await as('owner',tx=>tx`SELECT api.register_action(${S('owner')},${A.T}::uuid,${A.R}::uuid,${a}::text,'NONMONETARY'::text)`);};
  return {register,registerActions};
}
