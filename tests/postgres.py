"""Start and dispose of one private synthetic PostgreSQL cluster on the local socket."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory
import hashlib, json, os, re, shutil, subprocess, sys, time

root = Path(__file__).resolve().parents[1]
sys.path.insert(0,str(root/'tools'))
from migrate import migration_sql
from authority_chain import verify_authority_chain
from provider_session import verify_provider
from grant_facts import concurrent_membership_identity, concurrent_reparent
from storage_contracts import probe, upgrade, contention, migration_through

image = 'postgres@sha256:1eff563f6c868b9b433566e9f3cf6e5c79fbd3b95bf70ec7277d376cdbfc50d7'
docker=['docker','--host=unix:///var/run/docker.sock']
env = {k:v for k,v in os.environ.items() if k not in ('DOCKER_HOST','DOCKER_CONTEXT','DOCKER_TLS','DOCKER_TLS_VERIFY','DOCKER_CERT_PATH')}
def invoke(args, **kwargs):
    return subprocess.run(args,check=True,capture_output=True,text=True,env=env,**kwargs)
FUNCTION_SNAPSHOT = """SELECT coalesce(json_object_agg(k, v), '{}') FROM (
  SELECT n.nspname||'.'||p.proname||'('||pg_get_function_identity_arguments(p.oid)||')' AS k,
         json_build_array(p.oid, md5(p.prosrc), p.probin, pg_get_userbyid(p.proowner), p.proacl::text, p.proconfig, p.prosecdef, p.provolatile,
                          obj_description(p.oid, 'pg_proc'), p.prokind, p.proisstrict, p.proleakproof, p.proparallel, p.prorettype::regtype::text,
                          p.proargnames, md5(coalesce(p.prosqlbody::text, '')),
                          CASE WHEN p.prokind IN ('f','p') THEN md5(pg_get_functiondef(p.oid)) END,
                          (SELECT string_agg(d.deptype::text||':'||d.refobjid::text, ',' ORDER BY d.deptype, d.refobjid) FROM pg_depend d
                            WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.deptype IN ('e','x'))) AS v
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
   WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname !~ '^pg_(toast|temp_)'
  UNION ALL
  SELECT '#event_triggers', coalesce((SELECT json_agg(json_build_array(e.evtname, e.evtevent, e.evtfoid::regprocedure::text, e.evtenabled, e.evttags)
                                               ORDER BY e.evtname) FROM pg_event_trigger e), '[]'::json)) q;"""
def function_ownership(psql, directory, db='b02_function_owner'):
    """K-3 runtime backstop (C10-DEC-0016): on a clean database apply the chain up to 048 at once, then each migration from 049 on by
    itself; around each, snapshot every non-system function (schema.name(identity args): OID, md5(prosrc), probin, owner, ACL, config,
    SECURITY DEFINER, volatility, comment, kind, strictness, return type, argument names, SQL body, full definition). Every function that
    existed before and changed, was dropped or was renamed must be listed for that migration's slice (tools/b02_gates.py)."""
    import b02_gates
    files = sorted(Path(directory).glob('*.sql'))
    governed = [i for i, f in enumerate(files) if int(f.name[:3]) >= b02_gates.K3_FIRST]
    def through(count):
        with TemporaryDirectory() as folder:
            for f in files[:count]: shutil.copy(f, folder)
            return migration_sql(Path(folder))
    gov = b02_gates._governance()
    psql(f'CREATE DATABASE {db}')
    psql(through(governed[0] if governed else len(files)), db=db)
    result = {'checked_migrations': [], 'violations': [], 'changed': {}}
    for i in governed:
        before = json.loads(psql(FUNCTION_SNAPSHOT, db=db))
        psql(through(i + 1), db=db)
        changed, violations = b02_gates.function_ownership_changes(gov, files[i].name, before, json.loads(psql(FUNCTION_SNAPSHOT, db=db)))
        result['checked_migrations'].append(files[i].name)
        result['changed'][files[i].name] = changed
        result['violations'] += violations
    return result
def suite():
    # A private parent restricts access to the bind-mounted Unix sockets.
    with TemporaryDirectory(prefix='core10-pg-') as tmp:
        socket_dir = Path(tmp) / 'socket'
        socket_dir.mkdir()
        return run_suite(socket_dir)

def run_suite(socket_dir):
    cid=invoke([*docker,'run','--pull=never','--rm','-d','--network','none','--mount',f'type=bind,src={socket_dir},dst=/var/run/postgresql','--tmpfs','/var/lib/postgresql/data','-e','POSTGRES_HOST_AUTH_METHOD=trust',image,'-c',"listen_addresses="]).stdout.strip()
    def psql_args(db):
        return [*docker,'exec','-i',cid,'psql','-XAtq','-v','ON_ERROR_STOP=1','-U','postgres','-d',db]
    def psql(sql,db='postgres',failure=None):
        result=subprocess.run(psql_args(db),input=sql,capture_output=True,text=True,env=env)
        if failure:
            assert result.returncode and failure in result.stderr,(failure,result.stderr)
        elif result.returncode:
            raise RuntimeError(result.stderr.strip())
        return result.stdout.strip()
    try:
        for _ in range(120):
            ready=subprocess.run([*docker,'exec',cid,'pg_isready','-U','postgres'],capture_output=True,env=env)
            if ready.returncode==0 and invoke([*docker,'exec',cid,'cat','/proc/1/comm']).stdout.strip()=='postgres':break
            time.sleep(.25)
        else: raise RuntimeError('isolated PostgreSQL did not start')
        assert psql("SHOW listen_addresses;")==''
        psql("SELECT 'ops.command_receipt'::regclass;",failure="does not exist")
        migration=migration_sql(root/'migrations')
        psql(migration)
        ledger="SELECT sequence||':'||name||':'||sha256 FROM foundation.migration ORDER BY sequence;"
        expected='\n'.join(f'{i}:{p.name}:{hashlib.sha256(p.read_bytes()).hexdigest()}' for i,p in enumerate(sorted((root/'migrations').glob('*.sql')),1))
        with ThreadPoolExecutor(2) as pool: list(pool.map(psql,[migration,migration]))
        assert psql(ledger)==expected
        with TemporaryDirectory() as tmp:
            d=Path(tmp)
            for f in (root/'migrations').glob('*.sql'):shutil.copy(f,d/f.name)
            f=sorted(d.glob('*.sql'))[0];f.write_text(f.read_text()+'\n-- drift\n')
            psql(migration_sql(d),failure='migration changed')
        assert psql(ledger)==expected
        psql("CREATE DATABASE b01_clean;")
        psql(migration,db='b01_clean')
        assert psql(ledger,db='b01_clean')==expected
        fixtures=(root/'tests/fixtures.sql').read_text()
        psql(fixtures+(root/'tests/database.sql').read_text()+(root/'tests/retry.sql').read_text()+(root/'tests/outbox.sql').read_text())
        assert psql("SELECT count(*) FROM ops.command_receipt;",db='b01_clean')=='0'
        membership = (root/'tests/membership.sql').read_text()
        psql(r'\set seed_membership true' + '\n' + membership)
        fixture_env = {'PATH': os.environ['PATH'], 'PGPASSFILE': os.devnull}
        # M039 G1: arm a disposable database for synthetic platform trust (S1 harness, least-privileged provisioning role).
        def arm(db):
            out = subprocess.run(['node', str(root/'tests/lib-synthetic-root.mjs'), str(socket_dir), db], capture_output=True, text=True, env=fixture_env)
            return json.loads(out.stdout)['marker'] if out.returncode == 0 else ('refused:' + ('23505' if '23505' in out.stderr or 'duplicate key' in out.stderr else out.stderr.strip()[-200:]))
        def synthetic_inert(target):
            """A restored copy of an armed database: its marker is dead (other database OID), so synthetic trust is inert to the runtime."""
            definer = lambda t: psql(f"SET ROLE c10_definer; SELECT count(*) FROM sas.{t};", db=target)
            facts = {'live_marker': psql("SELECT coalesce(foundation.live_synthetic_marker()::text,'none');", db=target),
                     'synthetic_rows_restored': int(psql("SELECT count(*) FROM sas.trust_isolation_class WHERE isolation_marker_id IS NOT NULL;", db=target)) > 0,
                     'definer_visible': {t: int(definer(t)) for t in ('platform_root_trust_record', 'platform_trust_key', 'platform_authority_grant', 'platform_trust_key_event')},
                     'rearm': arm(target)}
            psql("INSERT INTO sas.platform_root_trust_record (id,root_principal_id,owner_authorization_digest,independent_witness_principal_id,ceremony_evidence_digest,policy_version_key,event_kind,previous_root_record_id,effective_at) "
                 "SELECT gen_random_uuid(),root_principal_id,owner_authorization_digest,independent_witness_principal_id,ceremony_evidence_digest,policy_version_key||'-x','ROTATE',id,now() FROM sas.platform_root_trust_record r WHERE EXISTS (SELECT 1 FROM sas.trust_isolation_class c WHERE c.record_id=r.id AND c.isolation_marker_id IS NOT NULL) LIMIT 1;",
                 db=target, failure='ceremony lineage cannot cross')
            facts['lineage_into_operational'] = 'refused'
            assert facts['live_marker'] == 'none' and facts['synthetic_rows_restored'] and not any(facts['definer_visible'].values()) and facts['rearm'] == 'refused:23505', facts
            return facts
        subprocess.run(['node', str(root/'tests/root-scope-backend.mjs'), str(socket_dir)], check=True, env=fixture_env)
        grants = (root/'tests/grant_facts.sql').read_text()
        psql(r'\set seed_grants true' + '\n' + grants)
        entities = (root/'tests/legal_entity.sql').read_text()
        psql(r'\set seed_legal_entity true' + '\n' + entities)
        provider_session = verify_provider(root, docker, cid, socket_dir, psql)
        identity_checks = (root/'tests/principal_identity.sql').read_text()
        psql(identity_checks)
        fresh_contracts = probe(psql, "postgres")
        upgraded_contracts, leap_holds = upgrade(psql, migration, fixtures)
        psql(r'\set seed_membership true' + '\n' + membership, db='b01_from_six')
        psql('CREATE DATABASE b02_grant_upgrade')
        grant_db = 'b02_grant_upgrade'
        psql(migration_through(8), db=grant_db)
        psql(fixtures, db=grant_db)
        psql(r'\set seed_membership true' + '\n' + membership, db=grant_db)
        previous_ledger = psql(ledger, db=grant_db)
        original_membership = psql('SELECT to_jsonb(m) FROM iam.membership m', db=grant_db)
        psql(migration_through(9), db=grant_db)
        psql(r'\set seed_grants true' + '\n' + grants, db=grant_db)
        grant_history = 'SELECT to_jsonb(g) FROM iam.authority_grant g ORDER BY id'
        original_grants = psql(grant_history, db=grant_db)
        psql(migration, db=grant_db)
        psql(migration, db=grant_db)
        assert psql(ledger, db=grant_db).splitlines()[:8] == previous_ledger.splitlines()
        assert psql('SELECT to_jsonb(m) FROM iam.membership m', db=grant_db) == original_membership
        assert psql(grant_history, db=grant_db) == original_grants
        psql(r'\set seed_legal_entity true' + '\n' + entities, db=grant_db)
        graph_race = concurrent_reparent(psql, psql_args, env, grant_db)
        identity_race = concurrent_membership_identity(psql, psql_args, env, grant_db)
        root_contention = contention(psql, psql_args, env, "b01_legacy")
        ack="""INSERT INTO int.inbox(id,tenant_id,version,created_at,updated_at,consumer_key,event_id,processed_at)
          SELECT gen_random_uuid(),tenant_id,1,now(),now(),'fixture-reader',event_id,now() FROM int.outbox
          ON CONFLICT (tenant_id,consumer_key,event_id) DO NOTHING RETURNING id;"""
        with ThreadPoolExecutor(3) as pool: receipts=list(pool.map(psql,[ack]*3))
        assert sum(bool(r) for r in receipts)==1 and psql(ack)==''
        assert psql("SELECT count(*) FROM int.inbox;")=='1'
        def dump_database(db):
            return invoke([*docker,'exec',cid,'pg_dump','-U','postgres','--no-owner',db]).stdout
        # Concrete native review store against real constraints. Throwaway databases;
        # the synthetic fixture lifts the writer holds ONLY there (and the test proves the
        # untouched production hold fails closed and rolls back).
        for db in ('b02_native_review','b02_native_review_held'):
            psql('CREATE DATABASE '+db); psql(migration, db=db)
        native_review = json.loads(subprocess.run(['node', str(root/'tests/native-review-postgres.mjs'), str(socket_dir),
            'b02_native_review', 'b02_native_review_held'], check=True, capture_output=True, text=True, env=fixture_env).stdout)
        # Migration 025 + concrete provisioning store (synthetic qualified fixtures, throwaway DB), then dump/restore.
        psql('CREATE DATABASE b02_owned_provisioning'); psql(migration, db='b02_owned_provisioning')
        owned_provisioning = json.loads(subprocess.run(['node', str(root/'tests/owned-provisioning-postgres.mjs'), str(socket_dir),
            'b02_owned_provisioning'], check=True, capture_output=True, text=True, env=fixture_env).stdout)
        # FULL, NORMAL dump/restore (CR-B02-MC-CLAUDE-ORIGIN-026-01 item 3): the fixture rows are internally consistent
        # (real policy/proof/definition/custody/grant rows written through the legitimate evidence path), so the restore
        # needs no NOT VALID fallback, no session_replication_role=replica and no disabled guard. Any FK that fails here is a
        # fixture defect to fix, never something to relax.
        psql('CREATE DATABASE b02_owned_restore')
        owned_dump = invoke([*docker,'exec',cid,'pg_dump','-U','postgres','--no-owner','b02_owned_provisioning']).stdout
        assert 'NOT VALID' not in owned_dump and 'session_replication_role' not in owned_dump
        psql(owned_dump, db='b02_owned_restore')
        fk_state="SELECT count(*) FILTER (WHERE NOT convalidated)||'/'||count(*) FROM pg_constraint WHERE contype='f';"
        restored_fks = psql(fk_state, db='b02_owned_restore')
        assert restored_fks.startswith('0/') and restored_fks==psql(fk_state, db='b02_owned_provisioning') and int(restored_fks.split('/')[1])>100, restored_fks
        census="SELECT (SELECT count(*) FROM sas.tenant_class_history)||'/'||(SELECT count(*) FROM sas.entitlement)||'/'||(SELECT count(*) FROM ops.command_receipt WHERE state='COMPLETED')||'/'||(SELECT count(*) FROM pol.review_decision)||'/'||(SELECT count(*) FROM pol.registered_definition)||'/'||(SELECT count(*) FROM pol.policy_version)||'/'||(SELECT count(*) FROM aud.evidence_receipt)||'/'||(SELECT count(*) FROM sas.platform_authority_grant);"
        assert psql(census, db='b02_owned_restore')==psql(census, db='b02_owned_provisioning') and psql(census, db='b02_owned_restore').split('/')[0]!='0'
        # Content equality (not just counts) of the transactions, authority and effects, restored vs source.
        content="SELECT md5(string_agg(x,'|' ORDER BY x)) FROM (SELECT concat_ws(',',id,tenant_id,action_key,state,idempotency_key,payload_hash,result_hash,effect_refs::text) x FROM ops.command_receipt WHERE state='COMPLETED' UNION ALL SELECT concat_ws(',',id,tenant_id,tenant_class,review_id,owned_membership_id,certified_portfolio_id) FROM sas.tenant_class_history UNION ALL SELECT concat_ws(',',id,tenant_id,capability_key,entitlement_source,owned_membership_id,state) FROM sas.entitlement UNION ALL SELECT concat_ws(',',id,tenant_id,decision,reviewer_id,request_id,policy_version_id,request_payload_digest) FROM pol.review_decision) q;"
        assert psql(content, db='b02_owned_restore')==psql(content, db='b02_owned_provisioning')
        guards="SELECT count(*) FROM pg_trigger WHERE tgname IN ('native_owned_classification','class_requires_completion','native_owned_full_entitlement','entitlement_requires_effect_ref','held_entitlement_update','provision_tenant_completion','immutable_native_receipt_update','immutable_native_receipt_delete','preserve_command_receipt_history','preserve_occurrence_history') AND NOT tgisinternal;"
        assert psql(guards, db='b02_owned_restore')=='10', psql(guards, db='b02_owned_restore')
        # No guard is disabled after restore (tgenabled must be 'O' for every 025/026 guard).
        assert psql("SELECT count(*) FROM pg_trigger WHERE tgname IN ('native_owned_classification','native_owned_full_entitlement','provision_tenant_completion','immutable_native_receipt_update','immutable_native_receipt_delete') AND tgenabled<>'O';", db='b02_owned_restore')=='0'
        # Negatives against the RESTORED database: completed receipts and class/entitlement evidence stay immutable.
        psql("UPDATE ops.command_receipt SET result_hash=repeat('0',64) WHERE state='COMPLETED';", db='b02_owned_restore', failure='iam')
        psql("DELETE FROM ops.command_receipt WHERE state='COMPLETED';", db='b02_owned_restore', failure='iam')
        psql("TRUNCATE ops.command_receipt CASCADE;", db='b02_owned_restore', failure='iam')
        psql("UPDATE sas.entitlement SET capability_key=capability_key||'x';", db='b02_owned_restore', failure='entitlement writer unavailable')
        psql("DELETE FROM sas.tenant_class_history;", db='b02_owned_restore', failure='iam')
        owned_provisioning['restore']={'result':'normal dump restored without NOT VALID, replica role or disabled guards; counts and content equal; 026 guards present, enabled and enforcing',
            'fk_unvalidated_over_total':restored_fks}
        # Migration 027 (settings proposals + origination state) on real PostgreSQL, then a normal validated dump/restore.
        psql('CREATE DATABASE b02_approval_state'); psql(migration, db='b02_approval_state')
        approval_state = json.loads(subprocess.run(['node', str(root/'tests/approval-state-postgres.mjs'), str(socket_dir),
            'b02_approval_state'], check=True, capture_output=True, text=True, env=fixture_env).stdout)
        psql('CREATE DATABASE b02_approval_restore')
        state_dump = invoke([*docker,'exec',cid,'pg_dump','-U','postgres','--no-owner','b02_approval_state']).stdout
        assert 'NOT VALID' not in state_dump and 'session_replication_role' not in state_dump
        psql(state_dump, db='b02_approval_restore')
        state_census="SELECT md5(string_agg(x,'|' ORDER BY x)) FROM (SELECT concat_ws(',',id,tenant_id,scope_id,action_key,version_no,state,chain,observed_at) x FROM pol.approval_settings_version UNION ALL SELECT concat_ws(',',id,version_id,event,chain) FROM pol.approval_settings_audit UNION ALL SELECT concat_ws(',',id,release_id,stage,version,actors::text,evidence::text) FROM pol.approval_origination_record UNION ALL SELECT concat_ws(',',id,record_id,step,idempotency_key,command_digest,result_version) FROM pol.approval_origination_receipt) q;"
        assert psql(state_census, db='b02_approval_restore')==psql(state_census, db='b02_approval_state')
        restored_approval_fks = psql(fk_state, db='b02_approval_restore')
        assert restored_approval_fks.startswith('0/') and restored_approval_fks==psql(fk_state, db='b02_approval_state'), restored_approval_fks
        psql("UPDATE pol.approval_settings_version SET state='PROPOSED';", db='b02_approval_restore', failure='identity is immutable')
        psql("DELETE FROM pol.approval_origination_receipt;", db='b02_approval_restore', failure='identity is immutable')
        approval_state['restore']={'result':'normal dump restored, all FKs validated, content equal, immutability enforced after restore','fk_unvalidated_over_total':restored_approval_fks}
        # Migrations 028 (G2 genesis route) + 029 (scope-decision producer) on real PostgreSQL, then a normal validated dump/restore.
        psql('CREATE DATABASE b02_genesis'); psql(migration, db='b02_genesis')
        genesis = json.loads(subprocess.run(['node', str(root/'tests/genesis-route-postgres.mjs'), str(socket_dir),
            'b02_genesis'], check=True, capture_output=True, text=True, env=fixture_env).stdout)
        psql('CREATE DATABASE b02_genesis_restore')
        genesis_dump = invoke([*docker,'exec',cid,'pg_dump','-U','postgres','--no-owner','b02_genesis']).stdout
        assert 'NOT VALID' not in genesis_dump and 'session_replication_role' not in genesis_dump
        psql(genesis_dump, db='b02_genesis_restore')
        genesis_census="SELECT md5(string_agg(x,'|' ORDER BY x)) FROM (SELECT concat_ws(',',id,tenant_id,scope_id,definition_hash,intent_digest,expires_at) x FROM pol.genesis_route UNION ALL SELECT concat_ws(',',id,route_id,revoked_at) FROM pol.genesis_route_revocation UNION ALL SELECT concat_ws(',',id,genesis_route_id,state) FROM pol.approval_stage_assignment UNION ALL SELECT concat_ws(',',id,genesis_route_id,reviewer_id,decision) FROM pol.review_decision UNION ALL SELECT concat_ws(',',id,scope_id,family_key,approval_id) FROM pol.registered_definition UNION ALL SELECT concat_ws(',',id,principal_id,action_key,allowed) FROM iam.scope_decision) q;"
        assert psql(genesis_census, db='b02_genesis_restore')==psql(genesis_census, db='b02_genesis')
        restored_genesis_fks = psql(fk_state, db='b02_genesis_restore')
        assert restored_genesis_fks.startswith('0/') and restored_genesis_fks==psql(fk_state, db='b02_genesis'), restored_genesis_fks
        # Restored database still refuses a second genesis, an unauthorized scope decision and genesis mutation.
        psql("UPDATE pol.genesis_route SET intent_digest=repeat('0',64);", db='b02_genesis_restore', failure='identity is immutable')
        assert psql("SELECT pol.genesis_route_state(tenant_id,id,now()) FROM pol.genesis_route WHERE tenant_id=(SELECT tenant_id FROM pol.registered_definition LIMIT 1);", db='b02_genesis_restore')=='OPEN'  # 031: consumed only once the first POLICY exists (proved in the lifecycle restore below)
        genesis['restore']={'result':'normal dump restored; route stays OPEN until the first policy exists; genesis immutability enforced after restore','fk_unvalidated_over_total':restored_genesis_fks}
        # Migration 031: native request/review/definition/publication writers (no trigger disabled, no constraint dropped), then a normal
        # validated dump/restore whose census must match and whose guards must still refuse unqualified writes.
        psql('CREATE DATABASE b02_lifecycle'); psql(migration, db='b02_lifecycle')
        lifecycle = json.loads(subprocess.run(['node', str(root/'tests/policy-lifecycle-postgres.mjs'), str(socket_dir),
            'b02_lifecycle'], check=True, capture_output=True, text=True, env=fixture_env).stdout)
        psql('CREATE DATABASE b02_lifecycle_restore')
        lifecycle_dump = invoke([*docker,'exec',cid,'pg_dump','-U','postgres','--no-owner','b02_lifecycle']).stdout
        assert 'NOT VALID' not in lifecycle_dump and 'session_replication_role' not in lifecycle_dump
        psql(lifecycle_dump, db='b02_lifecycle_restore')
        lifecycle_census="SELECT md5(string_agg(x,'|' ORDER BY x)) FROM (SELECT concat_ws(',',id,tenant_id,scope_id,family_key,version_key,definition_hash,approval_id) x FROM pol.registered_definition UNION ALL SELECT concat_ws(',',id,tenant_id,scope_id,policy_kind,rule_definition_id,definition_hash,publication_approval_id,proof_ref) FROM pol.policy_version UNION ALL SELECT concat_ws(',',id,request_id,reviewer_id,decision,stage_assignment_id,coalesce(policy_version_id::text,''),coalesce(genesis_route_id::text,'')) FROM pol.review_decision UNION ALL SELECT concat_ws(',',id,action_key,state,payload_hash) FROM pol.action_request UNION ALL SELECT concat_ws(',',id,request_id,stage_key,state) FROM pol.approval_stage_assignment) q;"
        assert psql(lifecycle_census, db='b02_lifecycle_restore')==psql(lifecycle_census, db='b02_lifecycle') and psql(lifecycle_census, db='b02_lifecycle_restore')!=''
        restored_lifecycle_fks = psql(fk_state, db='b02_lifecycle_restore')
        assert restored_lifecycle_fks.startswith('0/') and restored_lifecycle_fks==psql(fk_state, db='b02_lifecycle'), restored_lifecycle_fks
        for table, count in (('pol.registered_definition', lifecycle['census']['definitions']), ('pol.policy_version', lifecycle['census']['policies']), ('pol.review_decision', lifecycle['census']['decisions'])):
            assert psql(f"SELECT count(*) FROM {table};", db='b02_lifecycle_restore')==str(count), table
        route_states="SELECT string_agg(s,',' ORDER BY s) FROM (SELECT pol.genesis_route_state(tenant_id,id,now()) s FROM pol.genesis_route) q;"
        assert psql(route_states, db='b02_lifecycle_restore')==psql(route_states, db='b02_lifecycle') and 'CONSUMED' in psql(route_states, db='b02_lifecycle_restore')
        # The restored database still refuses an unqualified request kind, a definition without an approval and policy mutation.
        psql("INSERT INTO pol.action_request (id,tenant_id,version,created_at,updated_at,scope_id,action_key,payload_hash,payload,requested_by,state) SELECT gen_random_uuid(),tenant_id,1,now(),now(),scope_id,'SomethingUnqualified',repeat('7',64),'{}',requested_by,'SUBMITTED' FROM pol.action_request LIMIT 1;", db='b02_lifecycle_restore', failure='qualified native POL writer unavailable')
        psql("UPDATE pol.policy_version SET policy_kind='x';", db='b02_lifecycle_restore', failure='identity is immutable')
        psql("UPDATE pol.registered_definition SET family_key='x';", db='b02_lifecycle_restore', failure='identity is immutable')
        lifecycle['restore']={'result':'normal dump restored; census, counts and fail-closed guards equal after restore','fk_unvalidated_over_total':restored_lifecycle_fks}
        # Native genesis coordinator (signed intent -> verified -> native authority decision -> genesis route), then normal validated dump/restore.
        psql('CREATE DATABASE b02_gcoord'); psql(migration, db='b02_gcoord'); arm('b02_gcoord')
        gcoord = json.loads(subprocess.run(['node', str(root/'tests/genesis-coordinator-postgres.mjs'), str(socket_dir),
            'b02_gcoord'], check=True, capture_output=True, text=True, env=fixture_env).stdout)
        psql('CREATE DATABASE b02_gcoord_restore')
        gcoord_dump = invoke([*docker,'exec',cid,'pg_dump','-U','postgres','--no-owner','b02_gcoord']).stdout
        assert 'NOT VALID' not in gcoord_dump and 'session_replication_role' not in gcoord_dump
        psql(gcoord_dump, db='b02_gcoord_restore')
        gcoord_census="SELECT md5(string_agg(x,'|' ORDER BY x)) FROM (SELECT concat_ws(',',g.id,g.tenant_id,g.scope_id,g.definition_hash,g.intent_digest,g.intent_actor_id,d.action_key,d.principal_id) x FROM pol.genesis_route g JOIN iam.scope_decision d ON d.id=g.authority_decision_id) q;"
        assert psql(gcoord_census, db='b02_gcoord_restore')==psql(gcoord_census, db='b02_gcoord') and psql(gcoord_census, db='b02_gcoord_restore')!=''
        restored_gcoord_fks = psql(fk_state, db='b02_gcoord_restore')
        assert restored_gcoord_fks.startswith('0/') and restored_gcoord_fks==psql(fk_state, db='b02_gcoord'), restored_gcoord_fks
        psql("UPDATE pol.genesis_route SET intent_digest=repeat('0',64);", db='b02_gcoord_restore', failure='identity is immutable')
        synthetic_inert('b02_gcoord_restore')
        gcoord['restore']={'result':'normal dump restored; route and authority decision census equal; immutability enforced after restore; restored synthetic trust inert (dead marker)','fk_unvalidated_over_total':restored_gcoord_fks}
        # Server-resolved workspaces (session listing) and the native settings authority + route + store, then a normal validated dump/restore.
        psql('CREATE DATABASE b02_workspace'); psql(migration, db='b02_workspace')
        workspace = json.loads(subprocess.run(['node', str(root/'tests/workspace-postgres.mjs'), str(socket_dir),
            'b02_workspace'], check=True, capture_output=True, text=True, env=fixture_env).stdout)
        psql('CREATE DATABASE b02_settings'); psql(migration, db='b02_settings')
        settings_authority = json.loads(subprocess.run(['node', str(root/'tests/settings-authority-postgres.mjs'), str(socket_dir),
            'b02_settings'], check=True, capture_output=True, text=True, env=fixture_env).stdout)
        psql('CREATE DATABASE b02_settings_restore')
        settings_dump = invoke([*docker,'exec',cid,'pg_dump','-U','postgres','--no-owner','b02_settings']).stdout
        assert 'NOT VALID' not in settings_dump and 'session_replication_role' not in settings_dump
        psql(settings_dump, db='b02_settings_restore')
        settings_census="SELECT md5(string_agg(x,'|' ORDER BY x)) FROM (SELECT concat_ws(',',v.id,v.tenant_id,v.action_key,v.version_no,v.state,v.chain,v.actor_id,v.authority_decision_id,d.principal_id,d.action_key,d.reason_code,a.chain) AS x FROM pol.approval_settings_version v JOIN pol.approval_settings_audit a ON a.version_id=v.id JOIN iam.scope_decision d ON d.id=v.authority_decision_id) q;"
        assert psql(settings_census, db='b02_settings_restore')==psql(settings_census, db='b02_settings') and psql(settings_census, db='b02_settings_restore')!=''
        restored_settings_fks = psql(fk_state, db='b02_settings_restore')
        assert restored_settings_fks.startswith('0/') and restored_settings_fks==psql(fk_state, db='b02_settings'), restored_settings_fks
        psql("UPDATE pol.approval_settings_version SET state='PROPOSED';", db='b02_settings_restore', failure='identity is immutable')
        settings_authority['restore']={'result':'normal dump restored; proposal, audit and native decision census equal; history immutable after restore','fk_unvalidated_over_total':restored_settings_fks}
        # CP06: end-to-end settings workflow (proposal -> review -> publication -> adoption -> effective -> enforcement), then a normal validated dump/restore.
        psql('CREATE DATABASE b02_workflow'); psql(migration, db='b02_workflow')
        settings_workflow = json.loads(subprocess.run(['node', str(root/'tests/settings-workflow-postgres.mjs'), str(socket_dir),
            'b02_workflow'], check=True, capture_output=True, text=True, env=fixture_env).stdout)
        psql('CREATE DATABASE b02_workflow_restore')
        workflow_dump = invoke([*docker,'exec',cid,'pg_dump','-U','postgres','--no-owner','b02_workflow']).stdout
        assert 'NOT VALID' not in workflow_dump and 'session_replication_role' not in workflow_dump
        psql(workflow_dump, db='b02_workflow_restore')
        workflow_census="SELECT md5(string_agg(x,'|' ORDER BY x)) FROM (SELECT concat_ws(',',p.id,p.settings_version_id,p.policy_version_id,p.proposal_digest,p.artifact_hash,p.actor_id,a.id,a.assignment_digest,a.adopted_by) AS x FROM pol.settings_publication p LEFT JOIN pol.settings_adoption a ON a.publication_id=p.id) q;"
        assert psql(workflow_census, db='b02_workflow_restore')==psql(workflow_census, db='b02_workflow') and psql(workflow_census, db='b02_workflow_restore')!=''
        restored_workflow_fks = psql(fk_state, db='b02_workflow_restore')
        assert restored_workflow_fks.startswith('0/') and restored_workflow_fks==psql(fk_state, db='b02_workflow'), restored_workflow_fks
        psql("UPDATE pol.settings_adoption SET observed_at='1';", db='b02_workflow_restore', failure='identity is immutable')
        settings_workflow['restore']={'result':'normal dump restored; publication and adoption census equal; history immutable after restore','fk_unvalidated_over_total':restored_workflow_fks}
        # CP06: real Chromium (390px and desktop, en/bn/mixed) against the real server, route, PG store and native authority on this database.
        psql('CREATE DATABASE b02_live'); psql(migration, db='b02_live')
        live = subprocess.run([sys.executable, str(root/'tests/settings_live.py'), str(socket_dir), 'b02_live'], check=True, capture_output=True, text=True, env={**os.environ, 'PGPASSFILE': os.devnull}, cwd=root)
        settings_live_browser = json.loads(live.stdout.strip().splitlines()[-1])
        # CP06 R1: the actual runtime composition over real PostgreSQL and real HTTP.
        psql('CREATE DATABASE b02_runtime'); psql(migration, db='b02_runtime')
        runtime_compose = json.loads(subprocess.run(['node', str(root/'tests/runtime-compose.mjs'), str(socket_dir),
            'b02_runtime'], check=True, capture_output=True, text=True, env=fixture_env).stdout)
        # CP07: restricted runtime. Both PostgreSQL tests connect ONLY as actual least-privilege LOGIN roles; each database is then dumped WITH owners
        # (the c10_* roles pre-exist in the cluster) and restored: ownership, ACLs, RLS policies, SECURITY DEFINER flags and search paths must be identical,
        # constraints validated, and the restricted behaviour must hold on the restored copy.
        # MC04 B02 exit ruling (sim): schema sim (055) is in the restore census; tests/database.sql (B01 foundation schemas) and
        # tests/restricted-runtime-postgres.mjs (B01 CP07 schemas) keep their intentionally scoped lists; sim's equivalent coverage is
        # sim_inventory below (ownership, ACL, RLS, policies, FKs, direct SQL negatives) on the 055 suite's database and its restored copy.
        owner_census = """SELECT md5(string_agg(x,'|' ORDER BY x)) FROM (
          SELECT 'fn:'||p.oid::regprocedure::text||':'||pg_get_userbyid(p.proowner)||':'||p.prosecdef||':'||coalesce(array_to_string(p.proconfig,','),'')||':'||coalesce(p.proacl::text,'') AS x
            FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('api','pol','iam','ops','int','aud','sas','foundation','org','pro','sim','rpt','mdm','fin','inv','pur','pay','tre','com','mfg')
            AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.deptype='i') -- implicit range/multirange members: pg_dump never carries their ACLs; schema USAGE (not granted to PUBLIC) is what bounds them
          UNION ALL SELECT 'policy:'||schemaname||'.'||tablename||':'||policyname||':'||roles::text||':'||cmd||':'||coalesce(qual,'')||':'||coalesce(with_check,'') FROM pg_policies
          UNION ALL SELECT 'tbl:'||c.oid::regclass::text||':'||pg_get_userbyid(c.relowner)||':'||c.relrowsecurity||':'||c.relforcerowsecurity||':'||coalesce(c.relacl::text,'')
            FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE c.relkind='r' AND n.nspname IN ('api','pol','iam','ops','int','aud','sas','foundation','org','pro','sim','rpt','mdm','fin','inv','pur','pay','tre','com','mfg')) q;"""
        def restricted_restore(source, target, census, subject_pinned=False):
            psql(f'CREATE DATABASE {target}')
            dump = invoke([*docker,'exec',cid,'pg_dump','-U','postgres',source]).stdout  # WITH owners
            assert 'NOT VALID' not in dump and 'session_replication_role' not in dump and 'OWNER TO c10_definer' in dump
            psql(dump, db=target)
            assert psql(owner_census, db=target)==psql(owner_census, db=source) and psql(owner_census, db=target)!=''
            census_value = psql(census, db=target)
            assert census_value==psql(census, db=source) and census_value!='', census
            fks = psql(fk_state, db=target)
            assert fks.startswith('0/') and fks==psql(fk_state, db=source), fks
            assert psql("SELECT count(*) FROM pg_roles WHERE rolname LIKE 'c10_%' AND (rolsuper OR rolbypassrls);", db=target)=='0'
            assert psql("SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='api' AND p.prosecdef AND "
                        "(has_function_privilege('public',p.oid,'EXECUTE') OR NOT (coalesce(p.proconfig,'{}')::text[] @> ARRAY['search_path=pg_catalog, pg_temp']));", db=target)=='0'
            # behaviour on the restored copy, as the actual restricted roles
            psql("SET ROLE c10_app_writer; SELECT count(*) FROM iam.principal;", db=target, failure='permission denied')
            psql("SET ROLE c10_app_writer; INSERT INTO pol.settings_adoption DEFAULT VALUES;", db=target, failure='permission denied')
            if subject_pinned:   # a pinned subject trust key makes every subject call need a bound subject: the unbound call fails closed
                psql("SET ROLE c10_app_reader; SELECT * FROM api.workspaces('no-such-subject');", db=target, failure='subject is not verified in this transaction')
            else:
                psql("SET ROLE c10_app_reader; SELECT * FROM api.workspaces('no-such-subject');", db=target)
            psql("SET ROLE c10_app_reader; SELECT api.settings_append('x','{}'::jsonb,'{}'::jsonb);", db=target, failure='permission denied')
            return {'owner_acl_policy_census_equal': True, 'row_census_equal': True, 'fk_unvalidated_over_total': fks, 'restricted_behaviour_after_restore': True}
        psql('CREATE DATABASE b02_restricted'); psql(migration, db='b02_restricted')
        restricted_runtime = json.loads(subprocess.run(['node', str(root/'tests/restricted-runtime-postgres.mjs'), str(socket_dir),
            'b02_restricted'], check=True, capture_output=True, text=True, env=fixture_env).stdout)
        restricted_runtime['restore'] = restricted_restore('b02_restricted', 'b02_restricted_restore',
            "SELECT md5(string_agg(x,'|' ORDER BY x)) FROM (SELECT concat_ws(',',v.id,v.tenant_id,v.action_key,v.version_no,v.state,v.chain,v.actor_id) AS x FROM pol.approval_settings_version v UNION ALL SELECT concat_ws(',','pub',p.id,p.settings_version_id,p.policy_version_id) FROM pol.settings_publication p UNION ALL SELECT concat_ws(',','ad',a.id,a.publication_id) FROM pol.settings_adoption a UNION ALL SELECT concat_ws(',','end',t.id,t.settings_version_id,t.seq,t.kind) FROM pol.settings_termination t) q;")
        # B01 CP07 contract baseline, superseded by 056: migration 056 (MC04 Q-E2) holds api.enforce_effect (55000 HELD, caller amount is not an
        # effect basis), so this suite runs on a database migrated through 055 only (same chain, built like `migration`, as a prefix); its
        # scenarios are re-proved HELD on the full ledger by tests/b02-effect-basis-postgres.mjs (receipt key effect_basis_postgres).
        psql('CREATE DATABASE b02_enforcement'); psql(migration_through(55), db='b02_enforcement')
        enforcement = json.loads(subprocess.run(['node', str(root/'tests/enforcement-postgres.mjs'), str(socket_dir),
            'b02_enforcement'], check=True, capture_output=True, text=True, env=fixture_env).stdout)
        enforcement['restore'] = restricted_restore('b02_enforcement', 'b02_enforcement_restore',
            "SELECT md5(string_agg(x,'|' ORDER BY x)) FROM (SELECT concat_ws(',',e.id,e.tenant_id,e.effect_digest,e.outcome) AS x FROM pol.effect_enforcement e UNION ALL SELECT concat_ws(',','end',t.id,t.seq,t.kind) FROM pol.settings_termination t UNION ALL SELECT concat_ws(',','ad',a.id,a.publication_id) FROM pol.settings_adoption a) q;")
        # CR-B02-MC-CP07-B1B3-REMEDIATION-01: authority isolation, withdrawal protection and the restricted approval workflow on real PostgreSQL.
        psql('CREATE DATABASE b02_remediation'); psql(migration, db='b02_remediation')
        remediation = json.loads(subprocess.run(['node', str(root/'tests/remediation-postgres.mjs'), str(socket_dir),
            'b02_remediation'], check=True, capture_output=True, text=True, env=fixture_env).stdout)
        # CR-B02-LEAD-01-EXIT-BATCH-01 (migration 038): site lifecycle, consented expiring support access, held lanes, no implicit IMG inheritance.
        psql('CREATE DATABASE b02_exit'); psql(migration, db='b02_exit')
        b02_exit = json.loads(subprocess.run(['node', str(root/'tests/b02-exit-postgres.mjs'), str(socket_dir),
            'b02_exit'], check=True, capture_output=True, text=True, env=fixture_env).stdout)
        b02_exit['restore'] = restricted_restore('b02_exit', 'b02_exit_restore',
            "SELECT md5(string_agg(x,'|' ORDER BY x)) FROM (SELECT concat_ws(',',s.id,s.tenant_id,s.site_code,s.payload_hash) AS x FROM org.site s UNION ALL SELECT concat_ws(',','l',l.id,l.site_id,l.seq,l.kind) FROM org.site_lifecycle l UNION ALL SELECT concat_ws(',','g',g.id,g.expires_at) FROM sas.support_grant g UNION ALL SELECT concat_ws(',','a',a.id,a.reason_code) FROM sas.support_access_audit a) q;")
        # Authenticated trust-setup route over real HTTP and the real trust store (public keys only, DB ceremony roles).
        psql('CREATE DATABASE b02_trust_setup'); psql(migration, db='b02_trust_setup')
        trust_setup = json.loads(subprocess.run(['node', str(root/'tests/trust-setup-postgres.mjs'), str(socket_dir),
            'b02_trust_setup'], check=True, capture_output=True, text=True, env=fixture_env).stdout)
        # Migration 030 (trust keys under the 016 ceremony contract) on real PostgreSQL, then a normal validated dump/restore.
        psql('CREATE DATABASE b02_trust'); psql(migration, db='b02_trust'); arm('b02_trust')
        trust = json.loads(subprocess.run(['node', str(root/'tests/trust-anchor-postgres.mjs'), str(socket_dir),
            'b02_trust'], check=True, capture_output=True, text=True, env=fixture_env).stdout)
        psql('CREATE DATABASE b02_trust_restore')
        trust_dump = invoke([*docker,'exec',cid,'pg_dump','-U','postgres','--no-owner','b02_trust']).stdout
        assert 'NOT VALID' not in trust_dump and 'session_replication_role' not in trust_dump
        psql(trust_dump, db='b02_trust_restore')
        trust_census="SELECT md5(string_agg(x,'|' ORDER BY x)) FROM (SELECT concat_ws(',',id,principal_id,key_id,provenance,root_trust_record_id,encode(public_key_spki,'hex')) x FROM sas.platform_trust_key UNION ALL SELECT concat_ws(',',id,key_ref,seq,event_kind,actor_id,coalesce(witness_id::text,''),chain) FROM sas.platform_trust_key_event) q;"
        assert psql(trust_census, db='b02_trust_restore')==psql(trust_census, db='b02_trust') and psql(trust_census, db='b02_trust_restore')!=''
        restored_trust_fks = psql(fk_state, db='b02_trust_restore')
        assert restored_trust_fks.startswith('0/') and restored_trust_fks==psql(fk_state, db='b02_trust'), restored_trust_fks
        # M039: active keys of an armed database resolve in their own context and in no restored copy (dead marker), for any caller.
        assert int(psql("SELECT count(*) FROM sas.platform_trust_key k WHERE sas.platform_trust_key_active(k.key_id, now());", db='b02_trust'))>0
        assert psql("SELECT count(*) FROM sas.platform_trust_key k WHERE sas.platform_trust_key_active(k.key_id, now());", db='b02_trust_restore')=='0'
        psql("UPDATE sas.platform_trust_key SET provenance='OPERATIONAL';", db='b02_trust_restore', failure='identity is immutable')
        psql("INSERT INTO sas.platform_trust_key (id,principal_id,key_id,algorithm,public_key_spki,provenance,root_trust_record_id,enrolled_by,possession_proof_digest,created_at) SELECT gen_random_uuid(),principal_id,repeat('1',64),'ed25519',public_key_spki,'SYNTHETIC_TEST',root_trust_record_id,enrolled_by,possession_proof_digest,now() FROM sas.platform_trust_key LIMIT 1;", db='b02_trust_restore', failure='synthetic trust is usable only inside its own live isolation context')
        synthetic_inert('b02_trust_restore')
        trust['restore']={'result':'normal dump restored; key census equal; restored keys resolve inactive (dead marker); immutability and synthetic guard enforced after restore','fk_unvalidated_over_total':restored_trust_fks}
        # M039 G1 synthetic isolation guard: two armed databases, one unarmed, the negative probes, then a restore of an armed database.
        for d in ('b02_iso_a', 'b02_iso_b', 'b02_iso_plain'): psql(f'CREATE DATABASE {d}'); psql(migration, db=d)
        arm('b02_iso_a'); arm('b02_iso_b')
        isolation = json.loads(subprocess.run(['node', str(root/'tests/b02-isolation-guard-postgres.mjs'), 'local', str(socket_dir),
            'b02_iso_a', 'b02_iso_b', 'b02_iso_plain'], check=True, capture_output=True, text=True, env=fixture_env).stdout)
        psql('CREATE DATABASE b02_iso_restore')
        iso_dump = invoke([*docker,'exec',cid,'pg_dump','-U','postgres','--no-owner','b02_iso_a']).stdout
        assert 'NOT VALID' not in iso_dump and 'session_replication_role' not in iso_dump
        psql(iso_dump, db='b02_iso_restore')
        isolation['restore'] = synthetic_inert('b02_iso_restore')
        isolation['restore']['fk_unvalidated_over_total'] = psql(fk_state, db='b02_iso_restore')
        # M040 verified-subject binding: compatibility stage, then a pinned SYNTHETIC key; then a restore of the verified-only database.
        psql('CREATE DATABASE b02_subject'); psql(migration, db='b02_subject')
        subject_binding = json.loads(subprocess.run(['node', str(root/'tests/b02-subject-binding-postgres.mjs'), 'local', str(socket_dir), 'b02_subject'],
            check=True, capture_output=True, text=True, env=fixture_env).stdout)
        psql('CREATE DATABASE b02_subject_restore')
        psql(invoke([*docker,'exec',cid,'pg_dump','-U','postgres','--no-owner','b02_subject']).stdout, db='b02_subject_restore')
        sb = lambda q: psql(q, db='b02_subject_restore')
        subject_binding['restore'] = {
            'required': sb("SELECT iam.subject_verification_required();"),
            'bindings_restored': int(sb("SELECT count(*) FROM iam.subject_binding;")) > 0,
            'restored_binding_usable': sb("SET ROLE c10_definer; SELECT count(*) FROM iam.subject_binding b WHERE b.xact_id=pg_current_xact_id() OR b.bound_at>=transaction_timestamp();"),
            # psql(..., failure=) asserts the refusal and its message; 'refused' is recorded only after that assertion holds.
            'unbound_call': (psql("SET ROLE c10_app_writer; SELECT count(*) FROM api.workspaces('synthetic-owner');", db='b02_subject_restore', failure='subject is not verified in this transaction'), 'refused')[1],
            'key_delete': (psql("DELETE FROM iam.subject_trust_key;", db='b02_subject_restore', failure='immutable except ACTIVE -> RETIRED'), 'refused')[1],
            'fk_unvalidated_over_total': sb(fk_state)}
        # M041 policy-derived quorum (Owner Option 1): every branch and switch of approval.required_reviewer_count through the restricted role.
        psql('CREATE DATABASE b02_quorum'); psql(migration, db='b02_quorum')
        quorum_policy = json.loads(subprocess.run(['node', str(root/'tests/b02-quorum-policy-postgres.mjs'), 'local', str(socket_dir), 'b02_quorum'],
            check=True, capture_output=True, text=True, env=fixture_env).stdout)
        # M042 RevokeSupport, CloseSite and D1 SUPPORT_LIFECYCLE (REVERSIBLE / TERMINAL, no default): every branch and switch through the restricted role.
        psql('CREATE DATABASE b02_support'); psql(migration, db='b02_support')
        support_site_close = json.loads(subprocess.run(['node', str(root/'tests/b02-support-site-close-postgres.mjs'), 'local', str(socket_dir), 'b02_support'],
            check=True, capture_output=True, text=True, env=fixture_env).stdout)
        # M043 profile activation (Owner B-5, B-16, D-06, D-09; B-15 exact release since 049): a faithful database (B-2 standing) and a hold_lifted_preview
        # database (acceptance:false; the suite drops ONLY those two CHECKs and seeds the rows no writer can produce) through the restricted role.
        for db in ('b02_profile', 'b02_profile_lifted'): psql('CREATE DATABASE ' + db); psql(migration, db=db)
        profile_activation = json.loads(subprocess.run(['node', str(root/'tests/b02-profile-activation-postgres.mjs'), 'local', str(socket_dir), 'b02_profile', 'b02_profile_lifted'],
            check=True, capture_output=True, text=True, env=fixture_env).stdout)
        # M044 platform commercial lifecycle (Owner B-1, B-8/B-9, D-04): an ARMED database (synthetic-only lane producer under its live marker)
        # and an unarmed one (the producer fails closed, every lane stays OFF).
        for db in ('b02_commercial', 'b02_commercial_plain'): psql('CREATE DATABASE ' + db); psql(migration, db=db)
        assert len(arm('b02_commercial')) == 36
        commercial_lifecycle = json.loads(subprocess.run(['node', str(root/'tests/b02-commercial-lifecycle-postgres.mjs'), 'local', str(socket_dir), 'b02_commercial', 'b02_commercial_plain'],
            check=True, capture_output=True, text=True, env=fixture_env).stdout)
        # M045 tenant suspension (SuspendTenant /102, ResumeTenant /282; D1 SUPPORT_LIFECYCLE reused): an ARMED database (the platform branch
        # under its live synthetic marker) and an unarmed one (no root, then an operational root: fails closed); 045 refuses to apply without
        # 044; a restore with owners keeps the projection guard and the append-only history, and leaves the synthetic platform branch inert.
        for db in ('b02_suspension', 'b02_suspension_plain'): psql('CREATE DATABASE ' + db); psql(migration, db=db)
        assert len(arm('b02_suspension')) == 36
        tenant_suspension = json.loads(subprocess.run(['node', str(root/'tests/b02-tenant-suspension-postgres.mjs'), 'local', str(socket_dir), 'b02_suspension', 'b02_suspension_plain'],
            check=True, capture_output=True, text=True, env=fixture_env).stdout)
        psql('CREATE DATABASE b02_suspension_042'); psql(migration_through(42), db='b02_suspension_042')
        psql(r'\set ON_ERROR_STOP on' + '\nBEGIN;\n' + (root/'migrations/045_tenant_suspension.sql').read_text() + '\nCOMMIT;\n', db='b02_suspension_042', failure='045 requires 044')
        tenant_suspension['precondition'] = {'without_044': 'refused: 045 requires 044',
            'nothing_applied': psql("SELECT to_regclass('sas.tenant_lifecycle') IS NULL;", db='b02_suspension_042')}
        tenant_suspension['restore'] = restricted_restore('b02_suspension', 'b02_suspension_restore',
            "SELECT md5(string_agg(x,'|' ORDER BY x)) FROM (SELECT concat_ws(',',l.id,l.tenant_id,l.seq,l.kind,l.basis,l.branch,l.tenant_version,l.payload_hash) AS x FROM sas.tenant_lifecycle l UNION ALL SELECT concat_ws(',','r',v.id,v.support_grant_id,v.cause,v.cause_event_id) FROM sas.support_revocation v UNION ALL SELECT concat_ws(',','t',t.id,t.state,t.version) FROM sas.tenant t) q;")
        suspended = psql("SELECT id FROM sas.tenant WHERE name='Synthetic ts-b' AND state='SUSPENDED';", db='b02_suspension_restore')
        assert suspended != ''
        psql(f"UPDATE sas.tenant SET state='ACTIVE', version=version+1 WHERE id='{suspended}';", db='b02_suspension_restore', failure='tenant_suspension_changes_only_through_its_lifecycle')
        # review fix M1 on the restored copy: rewinding the version (to re-match an old RESUME event) is refused before any state change
        psql(f"BEGIN; UPDATE sas.tenant SET version=version-2 WHERE id='{suspended}'; UPDATE sas.tenant SET state='ACTIVE', version=version+1 WHERE id='{suspended}'; COMMIT;",
             db='b02_suspension_restore', failure='tenant_version_must_advance_by_one')
        psql("UPDATE sas.tenant_lifecycle SET reason='x';", db='b02_suspension_restore', failure='identity is immutable')
        psql(f"SET ROLE c10_app_writer; SELECT state FROM api.resume_tenant('synthetic-presB','{suspended}',now(),gen_random_uuid(),ARRAY[gen_random_uuid()],2,'restore-1');",
             db='b02_suspension_restore', failure='platform_authority_not_current')
        tenant_suspension['restore'].update({'projection_guard_after_restore': 'refused', 'version_rewind_after_restore': 'refused', 'history_immutable_after_restore': 'refused',
            'platform_resume_after_restore': '42501:platform_authority_not_current', 'synthetic': synthetic_inert('b02_suspension_restore')})
        # M046 resource budget and mode (D2 RESOURCE_MODE / RESOURCE_BUDGET, no default): every branch and switch through the restricted role,
        # the two-session evaluate/switch race, the window end and the synthetic platform actor (draft; receipt key resource_mode_postgres).
        psql('CREATE DATABASE b02_resource'); psql(migration, db='b02_resource')
        resource_mode = json.loads(subprocess.run(['node', str(root/'tests/b02-resource-mode-postgres.mjs'), 'local', str(socket_dir), 'b02_resource'],
            check=True, capture_output=True, text=True, env=fixture_env).stdout)
        # M047 platform-owner support branch (consent, withdrawal, platform grant and revoke; PLATFORM_REVOKED composed with 045's
        # TENANT_SUSPENDED): the support suite's platform mode on its own database (draft; receipt key support_platform_branch_postgres).
        psql('CREATE DATABASE b02_support_platform'); psql(migration, db='b02_support_platform')
        support_platform_branch = json.loads(subprocess.run(['node', str(root/'tests/b02-support-site-close-postgres.mjs'), 'platform', str(socket_dir), 'b02_support_platform'],
            check=True, capture_output=True, text=True, env=fixture_env).stdout)
        # Slice A (048) staff authority core (Owner decision C10-DEC-0013; MC04 R-02..R-05; C024 H1 part): first-owner bootstrap inside
        # ProvisionTenant, GrantAuthority, RevokeAuthority, AddMember, the epoch producer and the R-04 graph lock (receipt key staff_authority_postgres).
        psql('CREATE DATABASE b02_staff_authority'); psql(migration, db='b02_staff_authority')
        assert len(arm('b02_staff_authority')) == 36
        staff_authority = json.loads(subprocess.run(['node', str(root/'tests/b02-staff-authority-postgres.mjs'), 'local', str(socket_dir), 'b02_staff_authority'],
            check=True, capture_output=True, text=True, env=fixture_env).stdout)
        # Slice D (049) evidence registry, independent verification and the per-tenant audit chain (Owner decision C10-DEC-0013; MC04 R-10;
        # F1/NE-21, F2, F3/X7, H2) through the restricted role (receipt key evidence_verification_postgres). B-15 exact release (Owner
        # 2026-12-07) is proven in profile_activation_postgres above.
        psql('CREATE DATABASE b02_evidence'); psql(migration, db='b02_evidence')
        evidence_verification = json.loads(subprocess.run(['node', str(root/'tests/b02-evidence-verification-postgres.mjs'), 'local', str(socket_dir), 'b02_evidence'],
            check=True, capture_output=True, text=True, env=fixture_env).stdout)
        # Slice B (050) business hierarchy (MC04 R-05..R-07; FG-05, FG-06, FG-08..FG-11): legal entity (R-06 HELD), business, location and the LOCATION
        # scope kind, lifecycle with history, hierarchy preflight/provision with setup receipt, locale policy (receipt key business_hierarchy_postgres).
        psql('CREATE DATABASE b02_business'); psql(migration, db='b02_business')
        business_hierarchy = json.loads(subprocess.run(['node', str(root/'tests/b02-business-hierarchy-postgres.mjs'), 'local', str(socket_dir), 'b02_business'],
            check=True, capture_output=True, text=True, env=fixture_env).stdout)
        # Slice C (051) scoped authority (C10-DEC-0016 FND-B02-11..13; MC04 R-02, R-04, R-08 OFF, R-09; C/2 SwitchContext, C/3 ResolveScope): scoped
        # resolver below the tenant root, context selection, role-key registry and versioned role assignment with the slice E lookup, and the
        # command routes of the 038/042 site writers (receipt key scoped_authority_postgres).
        psql('CREATE DATABASE b02_scoped'); psql(migration, db='b02_scoped')
        scoped_authority = json.loads(subprocess.run(['node', str(root/'tests/b02-scoped-authority-postgres.mjs'), 'local', str(socket_dir), 'b02_scoped'],
            check=True, capture_output=True, text=True, env=fixture_env).stdout)
        # Slice E (052) request lifecycle (C10-DEC-0013 FND-B02-17/18; MC04 H3 E part): RequestAction, ReviewAction ACKNOWLEDGE with expected version,
        # TransitionRequest WITHDRAW/EXPIRE, AdoptRequest and the first review-intent consumption writer, through the restricted role (receipt key request_lifecycle_postgres).
        psql('CREATE DATABASE b02_request_lifecycle'); psql(migration, db='b02_request_lifecycle')
        request_lifecycle = json.loads(subprocess.run(['node', str(root/'tests/b02-request-lifecycle-postgres.mjs'), 'local', str(socket_dir), 'b02_request_lifecycle'],
            check=True, capture_output=True, text=True, env=fixture_env).stdout)
        # Slice F (053) capability registration (C10-DEC-0016 FND-B02-19/20/21, FND-19 / R-03; MC04 R-11): synthetic-only C/9 RegisterCapability in an
        # ARMED database and fail-closed in a plain (operational-shaped) one, registry reconciliation, the method_version_ref family producer (C/278,
        # FND-B02-20, synthetic-only), C/105 diff (receipt key capability_method_postgres).
        for db in ('b02_capability', 'b02_capability_plain'): psql('CREATE DATABASE ' + db); psql(migration, db=db)
        assert len(arm('b02_capability')) == 36
        capability_method = json.loads(subprocess.run(['node', str(root/'tests/b02-capability-method-postgres.mjs'), 'local', str(socket_dir), 'b02_capability', 'b02_capability_plain'],
            check=True, capture_output=True, text=True, env=fixture_env).stdout)
        # Slice H (054) guards: resource admission registry and its call in every K-3 writer, the enrolled-device producer
        # (EnrollDevice / RevokeDevice / online revalidation) and the held Q-1/Q-2/Q-3/F5 branches (receipt key guards_postgres).
        psql('CREATE DATABASE b02_guards'); psql(migration, db='b02_guards')
        guards = json.loads(subprocess.run(['node', str(root/'tests/b02-guards-postgres.mjs'), 'local', str(socket_dir), 'b02_guards'],
            check=True, capture_output=True, text=True, env=fixture_env).stdout)
        # Slice G (055) configuration engine: DefineAttribute (six value types at TENANT/BUSINESS), ResolveEffectiveConfiguration (read, writes
        # nothing), the nine tables, and the Owner-HELD parts refused at validation (EnableTracking commit, four DefineAttribute branches, stubs)
        # (receipt key configuration_engine_postgres; Owner decision 2026-12-08, owner_decision_g_partial_start_2026_12_08).
        psql('CREATE DATABASE b02_configuration_engine'); psql(migration, db='b02_configuration_engine')
        configuration_engine = json.loads(subprocess.run(['node', str(root/'tests/b02-configuration-engine-postgres.mjs'), 'local', str(socket_dir), 'b02_configuration_engine'],
            check=True, capture_output=True, text=True, env=fixture_env).stdout)['configuration_engine_postgres']
        # MC04 B02 exit ruling (sim): schema sim's security / restore census. Ownership, schema and table ACL, forced RLS, policies, functions,
        # FKs from and to sim (all validated), and direct SQL as the actual restricted roles and PUBLIC; identical on the restored copy.
        sim_census = """SELECT json_build_object(
          'schema_owner', (SELECT pg_get_userbyid(nspowner) FROM pg_namespace WHERE nspname='sim'),
          'schema_acl', (SELECT string_agg(x,',' ORDER BY x) FROM (SELECT coalesce(nullif(pg_get_userbyid(a.grantee),''),'PUBLIC')||':'||a.privilege_type AS x
              FROM pg_namespace n, aclexplode(n.nspacl) a WHERE n.nspname='sim' AND a.grantee<>n.nspowner) q),
          'tables', (SELECT json_agg(c.relname||':'||pg_get_userbyid(c.relowner)||':rls='||c.relrowsecurity||':force='||c.relforcerowsecurity ORDER BY c.relname)
              FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='sim' AND c.relkind IN ('r','p','v','m','f')),
          'table_acl', (SELECT json_agg(x ORDER BY x) FROM (SELECT c.relname||':'||coalesce(nullif(pg_get_userbyid(a.grantee),''),'PUBLIC')||':'||a.privilege_type AS x
              FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace, aclexplode(c.relacl) a WHERE n.nspname='sim' AND a.grantee<>c.relowner) q),
          'policies', (SELECT json_agg(tablename||':'||policyname||':'||permissive||':'||roles::text||':'||cmd ORDER BY tablename,policyname) FROM pg_policies WHERE schemaname='sim'),
          'functions', (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='sim'),
          'sequences', (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='sim' AND c.relkind='S'),
          'app_privileges', (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace, unnest(ARRAY['c10_app_writer','c10_app_reader','public']) g,
              unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) k WHERE n.nspname='sim' AND c.relkind='r' AND has_table_privilege(g,c.oid,k)),
          'app_schema_usage', (SELECT count(*) FROM unnest(ARRAY['c10_app_writer','c10_app_reader','public']) g WHERE has_schema_privilege(g,'sim','USAGE')),
          'app_column_privileges', (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace, unnest(ARRAY['c10_app_writer','c10_app_reader','public']) g,
              unnest(ARRAY['SELECT','INSERT','UPDATE','REFERENCES']) k WHERE n.nspname='sim' AND c.relkind='r' AND has_any_column_privilege(g,c.oid,k)),
          'column_acls', (SELECT count(*) FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid WHERE c.relnamespace='sim'::regnamespace AND a.attacl IS NOT NULL),
          'triggers', (SELECT json_agg(c.relname||':'||t.tgname ORDER BY c.relname,t.tgname) FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid WHERE c.relnamespace='sim'::regnamespace AND NOT t.tgisinternal),
          'types', (SELECT count(*) FROM pg_type t WHERE t.typnamespace='sim'::regnamespace AND t.typtype IN ('d','e','c','r','m') AND (t.typtype<>'c' OR (SELECT relkind FROM pg_class WHERE oid=t.typrelid)='c')),
          'indexes', (SELECT json_agg(c.relname ORDER BY c.relname) FROM pg_class c WHERE c.relnamespace='sim'::regnamespace AND c.relkind='i'),
          'fks', (SELECT json_agg(x ORDER BY x) FROM (SELECT conrelid::regclass::text||'->'||confrelid::regclass::text||':'||conname||':validated='||convalidated AS x FROM pg_constraint
              WHERE contype='f' AND (connamespace='sim'::regnamespace OR confrelid IN (SELECT c.oid FROM pg_class c WHERE c.relnamespace='sim'::regnamespace))) q),
          'rows', (SELECT (SELECT count(*) FROM sim.scenario)+(SELECT count(*) FROM sim.assumption_set)+(SELECT count(*) FROM sim.simulation_run)+(SELECT count(*) FROM sim.impact_preview)))::text;"""
        def sim_inventory(db):
            inv = json.loads(psql(sim_census, db=db))
            inv['direct_sql'] = {}
            for role in ('c10_app_writer', 'c10_app_reader'):
                for stmt in ('SELECT count(*) FROM sim.scenario', 'SELECT count(*) FROM sim.impact_preview',
                             'INSERT INTO sim.scenario (id) VALUES (gen_random_uuid())', 'DELETE FROM sim.assumption_set', 'TRUNCATE sim.simulation_run'):
                    psql(f'SET ROLE {role}; {stmt};', db=db, failure='permission denied for schema sim')
                inv['direct_sql'][role] = 'permission denied for schema sim (5 statements)'
            return inv
        sim_source = sim_inventory('b02_configuration_engine')
        psql('CREATE DATABASE b02_configuration_engine_restore')
        sim_dump = invoke([*docker,'exec',cid,'pg_dump','-U','postgres','b02_configuration_engine']).stdout
        assert 'NOT VALID' not in sim_dump and 'session_replication_role' not in sim_dump
        psql(sim_dump, db='b02_configuration_engine_restore')
        assert psql(owner_census, db='b02_configuration_engine_restore')==psql(owner_census, db='b02_configuration_engine')
        sim_restored = sim_inventory('b02_configuration_engine_restore')
        assert sim_restored == sim_source, (sim_source, sim_restored)
        assert sim_source['app_privileges'] == 0 and sim_source['app_schema_usage'] == 0 and sim_source['functions'] == 0
        assert sim_source['app_column_privileges'] == 0 and sim_source['column_acls'] == 0 and sim_source['types'] == 0
        assert all(t.endswith(':rls=true:force=true') for t in sim_source['tables']) and all(f.endswith(':validated=true') for f in sim_source['fks'])
        configuration_engine['sim_inventory'] = {**sim_source, 'restore_equal': True}
        # Slice Q (056) effect-basis hold (MC04 Q-E2 Part A; Owner decision 2026-12-08 owner_decision_b02_exit_path_2026_12_08 ka): the public
        # enforcement stub, the request-payload consumer and the private engine, the ruling's negatives, the B01 CP07 baseline re-proved HELD,
        # TransitionPlatformSubscription and (hold_lifted_preview) ActivateProfile SUPERSEDE / TransitionCapabilityAssignment HELD with nothing
        # written (receipt key effect_basis_postgres). ARMED: its subscription section needs the synthetic platform lane.
        psql('CREATE DATABASE b02_effect_basis'); psql(migration, db='b02_effect_basis')
        assert len(arm('b02_effect_basis')) == 36
        effect_basis = json.loads(subprocess.run(['node', str(root/'tests/b02-effect-basis-postgres.mjs'), 'local', str(socket_dir), 'b02_effect_basis'],
            check=True, capture_output=True, text=True, env=fixture_env).stdout)
        assert effect_basis.pop('effect_basis_postgres') == 'pass', effect_basis
        # C017 (057) single native site writer (MC04 B02 exit readback 2026-12-08 section 3.1; standing Decision ID
        # C10-OWNER-STANDING-2026-12-08-70361b8e188f): census of every org.site / SITE scope insert, both public writers through the one
        # private writer, replay, cross-route collision, concurrency, forged helper context, rollback and audit (receipt key
        # site_writer_postgres), then restore equivalence of the site/scope rows and of the writer census on a pg_dump copy WITH owners.
        psql('CREATE DATABASE b02_site_writer'); psql(migration, db='b02_site_writer')
        site_writer = json.loads(subprocess.run(['node', str(root/'tests/b02-site-writer-postgres.mjs'), 'local', str(socket_dir), 'b02_site_writer'],
            check=True, capture_output=True, text=True, env=fixture_env).stdout)
        assert site_writer.pop('site_writer_postgres') == 'pass', site_writer
        site_writer_census = ("SELECT md5(string_agg(x,'|' ORDER BY x)) FROM (SELECT concat_ws(',',s.id,s.tenant_id,s.business_id,s.site_code,s.name,s.site_kind,"
            "s.state,s.effective_from,s.actor_id,s.authority_decision_id,s.idempotency_key,s.payload_hash,r.id,r.entity_id,r.valid_from,r.valid_to) AS x "
            "FROM org.site s JOIN iam.scope_registry r ON r.tenant_id=s.tenant_id AND r.scope_kind='SITE' AND r.site_id=s.id "
            # C017-COV-1/2 restoration: the site lifecycle events, the site and hierarchy command receipts and the hierarchy receipts
            "UNION ALL SELECT concat_ws(',','lifecycle',l.id,l.tenant_id,l.site_id,l.seq,l.kind,l.effective_at,l.actor_id,l.idempotency_key,l.payload_hash) FROM org.site_lifecycle l "
            "UNION ALL SELECT concat_ws(',','receipt',c.id,c.tenant_id,c.occurrence_id,c.action_key,c.idempotency_key,c.payload_hash,c.state,c.result_hash) FROM ops.command_receipt c "
            "WHERE c.action_key IN ('CreateSite','CloseSite','ProvisionBusinessHierarchy') "
            "UNION ALL SELECT concat_ws(',','hierarchy',h.id,h.tenant_id,h.setup_key,h.intent_digest,h.result_manifest_digest,h.command_receipt_id) FROM org.hierarchy_setup_receipt h "
            "UNION ALL SELECT 'writer:'||n.nspname||'.'||p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace "
            "WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND (p.prosrc ~* 'insert\\s+into\\s+org\\.site\\s*\\(' "
            "OR p.prosrc ~* 'insert\\s+into\\s+iam\\.scope_registry\\s*\\([^)]*\\)\\s*values\\s*\\(\\s*[^,]+,\\s*[^,]+,\\s*''SITE''')) q")
        # the site writer suite's last section pins a synthetic ES256 subject trust key (C017-COV-1 through the command routes)
        restricted_restore('b02_site_writer', 'b02_site_writer_restore', site_writer_census, subject_pinned=True)
        site_writer['restore'] = {'restore_equal': True,
            'writers': psql("SELECT string_agg(n.nspname||'.'||p.proname, ',' ORDER BY p.proname) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace "
                            "WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND p.prosrc ~* 'insert\\s+into\\s+org\\.site\\s*\\(';", db='b02_site_writer_restore'),
            'pairs_without_scope': int(psql("SELECT count(*) FROM org.site s WHERE NOT EXISTS (SELECT FROM iam.scope_registry r WHERE r.tenant_id=s.tenant_id "
                                            "AND r.scope_kind='SITE' AND r.site_id=s.id);", db='b02_site_writer_restore'))}
        # B03 exit suite (MC04 ruling CORE10_MC04_COMBINED_RULING_B03EXIT_B04_2026-12-11 section 1: the missing EG cases, receipt key b03_exit_postgres).
        # B03 slices (MC04 ruling 1yIAjyfw section 8: 058-064, one PR each, in order). Each merged slice suite runs on its own throwaway database
        # migrated through the whole chain and must pass (receipt key b03_<slice>_postgres). A slice's suite is listed here in the PR that adds its migration.
        b03_slices = {}
        for b03_slice, b03_suite in (('s1', 'tests/b03-s1-postgres.mjs'), ('s1r', 'tests/b03-s1r-postgres.mjs'), ('s2', 'tests/b03-s2-postgres.mjs'), ('s3a', 'tests/b03-s3a-postgres.mjs'), ('s3b', 'tests/b03-s3b-postgres.mjs'), ('s4', 'tests/b03-s4-postgres.mjs'), ('s5', 'tests/b03-s5-postgres.mjs'), ('exit', 'tests/b03-exit-postgres.mjs'), ('hw1', 'tests/b03-hw1-postgres.mjs'), ('hw2', 'tests/b03-hw2-postgres.mjs'), ('hw3', 'tests/b03-hw3-postgres.mjs'), ('hw4', 'tests/b03-hw4-postgres.mjs'), ('hw5', 'tests/b03-hw5-postgres.mjs'), ('hw6', 'tests/b03-hw6-postgres.mjs'), ('tr001', 'tests/b03-tr001-postgres.mjs'), ('s4w', 'tests/b03-s4w-postgres.mjs'), ('c21ne', 'tests/b03-c21ne-postgres.mjs'), ('c21ff', 'tests/b03-c21ff-postgres.mjs'), ('d37', 'tests/b03-d37-postgres.mjs'), ('c168', 'tests/b03-c168-postgres.mjs'), ('itemprofile', 'tests/b03-itemprofile-postgres.mjs')):
            b03_db = 'b03_' + b03_slice
            psql(f'CREATE DATABASE {b03_db}'); psql(migration, db=b03_db)
            b03_run = subprocess.run(['node', str(root/b03_suite), 'local', str(socket_dir), b03_db], capture_output=True, text=True, env=fixture_env)
            b03_out = json.loads(b03_run.stdout) if b03_run.stdout.strip().startswith('{') else {}
            assert b03_run.returncode == 0 and b03_out.pop(f'b03_{b03_slice}_postgres', None) == 'pass', (b03_slice, b03_out.get('failed'), b03_run.stderr[-2000:])
            b03_slices[f'b03_{b03_slice}_postgres'] = 'pass'
            # NOT_RUN items are recorded with their re-entry, never dropped and never counted as a pass (review 060 round 1, S5).
            b03_slices[f'b03_{b03_slice}_not_run'] = {k: v.get('observed', {}).get('not_run_reentry') for k, v in sorted(b03_out.get('tests', {}).items()) if v.get('status') == 'NOT_RUN'}
            assert all(isinstance(v, list) and v for v in b03_slices[f'b03_{b03_slice}_not_run'].values()), (b03_slice, 'NOT_RUN without a named re-entry')
            # Per-case outcome (MC04 combined ruling 2026-12-11 section 1: PASS / FAIL / NOT_RUN per case in the evidence manifest; review round 2 S8).
            b03_slices[f'b03_{b03_slice}_cases'] = {k: v.get('status') for k, v in sorted(b03_out.get('tests', {}).items())}
            assert b03_slices[f'b03_{b03_slice}_cases'] and all(v in ('PASS', 'NOT_RUN') for v in b03_slices[f'b03_{b03_slice}_cases'].values()), (b03_slice, b03_slices[f'b03_{b03_slice}_cases'])
        # TR-001. Compare actual tracking evidence and receipts WITH owners, then
        # prove the copied marker cannot authorize synthetic writes on the restore.
        tr_tables = ('pol.tracking_version', 'pol.policy_version', 'sim.impact_preview', 'sim.simulation_run',
                     'ops.evidence_artifact', 'ops.artifact_provenance', 'ops.artifact_typed_subject',
                     'ops.occurrence', 'ops.command_receipt', 'iam.authority_grant', 'iam.authority_revision', 'aud.audit_record')
        tr_census = ("SELECT md5(string_agg(x,'|' ORDER BY x)) FROM (" + ' UNION ALL '.join(
            f"SELECT '{t}:'||row_to_json(r)::text AS x FROM {t} r" for t in tr_tables) + ") q;")
        restricted_restore('b03_tr001', 'b03_tr001_restore', tr_census, subject_pinned=True)
        copied = json.loads(subprocess.run(['node', str(root/'tests/b03-tr001-postgres.mjs'), 'local', str(socket_dir),
            'b03_tr001_restore', '--restored'], check=True, capture_output=True, text=True, env=fixture_env).stdout)
        assert copied['b03_tr001_postgres'] == 'pass' and copied['tests']['MC04-TR001-05-copy']['status'] == 'PASS'
        b03_slices['b03_tr001_cases']['MC04-TR001-05-copy'] = 'PASS'
        # UI-F1 (Owner instruction 2026-12-11; CORE10_LEAD_INTEGRATION_PLAN_2026-12-12 Q02a): the actual composed runtime (src/runtime.ts) over an
        # actual restricted LOGIN role after a subject trust key is pinned (040): session, workspaces and settings must bind the caller's own token.
        psql('CREATE DATABASE b02_runtime_bound'); psql(migration, db='b02_runtime_bound')
        runtime_bound_run = subprocess.run(['node', str(root/'tests/runtime-bound-session.mjs'), str(socket_dir), 'b02_runtime_bound'], capture_output=True, text=True, env=fixture_env)
        runtime_bound_out = json.loads(runtime_bound_run.stdout) if runtime_bound_run.stdout.strip().startswith('{') else {}
        assert runtime_bound_run.returncode == 0 and runtime_bound_out.get('ui_f1_runtime_bound_session') == 'pass', (runtime_bound_out.get('failed'), runtime_bound_out.get('tests'), runtime_bound_run.stderr[-2000:])
        runtime_bound_session = {'ui_f1_runtime_bound_session': 'pass', 'cases': {k: v.get('status') for k, v in sorted(runtime_bound_out.get('tests', {}).items())}}
        # UI screens (ui/workspace handoffs UI-00, B02-A..B03-B, B02-D..B02-I, UI-002; Lead integration Q02b): the workspace console reads
        # 067-078 (UI-01..UI-12 and UI-14) and the phone-width browser suites over the restricted role. Each suite runs on its own throwaway
        # database migrated through the whole chain (receipt key ui_<slice>). Browser suites need CHROMIUM_PATH (and LD_LIBRARY_PATH where
        # set), so they get the full environment like settings_live. Since Q08 the 4 B04 suites (ui-b04*, ui_b04*) run in this loop too, over the
        # B04 chain and their UI-07/UI-13 reads 101/102 (30 suites in all).
        ui_slices = {}
        for ui_slice, ui_runner, ui_suite in (('00_postgres', 'node', 'ui/tests/ui-00-postgres.mjs'), ('00_browser', sys.executable, 'ui/tests/ui_00_browser.py'),
                                              ('b02a_postgres', 'node', 'ui/tests/ui-b02a-postgres.mjs'), ('b02a_browser', sys.executable, 'ui/tests/ui_b02a_browser.py'),
                                              ('b02b_postgres', 'node', 'ui/tests/ui-b02b-postgres.mjs'), ('b02b_browser', sys.executable, 'ui/tests/ui_b02b_browser.py'),
                                              ('b02c_postgres', 'node', 'ui/tests/ui-b02c-postgres.mjs'), ('b02c_browser', sys.executable, 'ui/tests/ui_b02c_browser.py'),
                                              ('b03a_postgres', 'node', 'ui/tests/ui-b03a-postgres.mjs'), ('b03a_browser', sys.executable, 'ui/tests/ui_b03a_browser.py'),
                                              ('b03b_postgres', 'node', 'ui/tests/ui-b03b-postgres.mjs'), ('b03b_browser', sys.executable, 'ui/tests/ui_b03b_browser.py'),
                                              ('b02d_postgres', 'node', 'ui/tests/ui-b02d-postgres.mjs'), ('b02d_browser', sys.executable, 'ui/tests/ui_b02d_browser.py'),
                                              ('b02e_postgres', 'node', 'ui/tests/ui-b02e-postgres.mjs'), ('b02e_browser', sys.executable, 'ui/tests/ui_b02e_browser.py'),
                                              ('b02f_postgres', 'node', 'ui/tests/ui-b02f-postgres.mjs'), ('b02f_browser', sys.executable, 'ui/tests/ui_b02f_browser.py'),
                                              ('b02g_postgres', 'node', 'ui/tests/ui-b02g-postgres.mjs'), ('b02g_browser', sys.executable, 'ui/tests/ui_b02g_browser.py'),
                                              ('b02h_postgres', 'node', 'ui/tests/ui-b02h-postgres.mjs'), ('b02h_browser', sys.executable, 'ui/tests/ui_b02h_browser.py'),
                                              ('b02i_postgres', 'node', 'ui/tests/ui-b02i-postgres.mjs'), ('b02i_browser', sys.executable, 'ui/tests/ui_b02i_browser.py'),
                                              ('002_postgres', 'node', 'ui/tests/ui-002-postgres.mjs'), ('002_browser', sys.executable, 'ui/tests/ui_002_browser.py'),
                                              # Q08: the B04 screens over 101 (UI-07 treasury reads) and 102 (UI-13 books reads), handoff UI-B04
                                              ('b04_postgres', 'node', 'ui/tests/ui-b04-postgres.mjs'), ('b04_browser', sys.executable, 'ui/tests/ui_b04_browser.py'),
                                              ('b04s1_postgres', 'node', 'ui/tests/ui-b04s1-postgres.mjs'), ('b04s1_browser', sys.executable, 'ui/tests/ui_b04s1_browser.py')):
            ui_db = 'ui_' + ui_slice
            psql(f'CREATE DATABASE {ui_db}'); psql(migration, db=ui_db)
            ui_run = subprocess.run([ui_runner, str(root/ui_suite), str(socket_dir), ui_db], capture_output=True, text=True, env={**os.environ, 'PGPASSFILE': os.devnull}, cwd=root)
            ui_out = json.loads(ui_run.stdout) if ui_run.stdout.strip().startswith('{') else {}
            # a failing case names its own failure message in the assertion (PR #70: CI showed only 'UW-06'), never just its id
            assert ui_run.returncode == 0 and ui_out.get(f'ui_{ui_slice}') == 'pass', (ui_slice, ui_out.get('failed'), {
                k: v.get('failed') for k, v in sorted(ui_out.get('tests', {}).items()) if v.get('status') != 'PASS'}, ui_run.stderr[-2000:])
            ui_slices[f'ui_{ui_slice}'] = {k: v.get('status') for k, v in sorted(ui_out.get('tests', {}).items())}
            # each UI database is dropped once its outcome is recorded (30 suites since Q08): 26 more fully migrated databases in the one tmpfs
            # data directory ran the CI runner out of space (PR #70 run 49054694695: 'could not extend file ... No space left on device')
            psql(f'DROP DATABASE {ui_db} WITH (FORCE)')
        # B04 slices (Q06 of CORE10_LEAD_INTEGRATION_PLAN_2026-12-12: the reviewed FIN lane delivery as 084, 086 and 087 with the Lead K-3 union
        # 085; Q07: S4-S12 as 088-099, the storage slices checked against b04/design/<slice>.json). Same contract as the B03 loop: each slice suite runs on its own throwaway database migrated through the whole chain and must pass
        # (receipt key b04_<slice>_postgres); NOT_RUN items carry a named re-entry; the per-case outcome is recorded and pinned by
        # tools/b02_gates.py. A slice's suite is listed here in the change that adds its migration. Each database is dropped once recorded.
        b04_slices = {}
        for b04_slice, b04_suite in tuple((f's{n}', f'tests/b04-s{n}-postgres.mjs') for n in range(1, 13)) + (('s7md', 'tests/b04-s7md-postgres.mjs'), ('ej', 'tests/b04-eng-journal-postgres.mjs'), ('es', 'tests/b04-eng-stock-postgres.mjs'), ('ec', 'tests/b04-eng-commit-postgres.mjs'), ('ep', 'tests/b04-eng-pool-postgres.mjs'), ('eo', 'tests/b04-eng-opening-postgres.mjs'), ('em', 'tests/b04-eng-marker-postgres.mjs'), ('er', 'tests/b04-eng-reversal-postgres.mjs'), ('ar', 'tests/b04-eng-roles-postgres.mjs'), ('eh', 'tests/b04-eng-default-approval-postgres.mjs'), ('vm', 'tests/b04-eng-valuation-method-postgres.mjs'), ('ef', 'tests/b04-eng-effect-subject-postgres.mjs'), ('eq', 'tests/b04-eng-purchase-postgres.mjs'), ('eg', 'tests/b04-eng-receipt-postgres.mjs'), ('ed', 'tests/b04-eng-direct-postgres.mjs'), ('pim', 'tests/b04-pur-invoice-match-postgres.mjs'), ('pip', 'tests/b04-pur-invoice-post-postgres.mjs'), ('psp', 'tests/b04-pay-supplier-payment-postgres.mjs'), ('pmc', 'tests/b04-pur-match-command-postgres.mjs'), ('pbc', 'tests/b04-pay-bank-command-postgres.mjs'), ('pcs', 'tests/b04-pay-cash-shift-postgres.mjs'), ('pcp', 'tests/b04-pay-cash-payment-postgres.mjs'), ('pcc', 'tests/b04-pay-cash-command-postgres.mjs'), ('ei', 'tests/b04-eng-issue-postgres.mjs'), ('ek', 'tests/b04-eng-count-postgres.mjs'), ('ew', 'tests/b04-eng-evidence-class-postgres.mjs'), ('en', 'tests/b04-eng-default-request-postgres.mjs'), ('op', 'tests/b04-eng-option-postgres.mjs'), ('el', 'tests/b04-eng-lots-postgres.mjs'), ('pex', 'tests/b04-pay-expense-postgres.mjs'), ('poa', 'tests/b04-pay-on-account-postgres.mjs'), ('pdr', 'tests/b04-pay-drawer-rules-postgres.mjs'), ('peb', 'tests/b04-pay-expense-back-postgres.mjs'), ('ld', 'tests/b04-eng-lot-date-postgres.mjs'), ('sw', 'tests/b04-eng-slip-withdraw-postgres.mjs'), ('pop', 'tests/b04-pay-options-postgres.mjs'), ('tnl', 'tests/b04-eng-tenant-links-postgres.mjs'), ('pcl', 'tests/b04-pay-closed-shop-postgres.mjs'), ('pea', 'tests/b04-pay-expense-account-postgres.mjs'), ('pbr', 'tests/b04-pay-bank-return-postgres.mjs'), ('pcd', 'tests/b04-pay-closed-shop-cash-postgres.mjs'), ('an', 'tests/b04-eng-account-name-postgres.mjs'), ('ac', 'tests/b04-eng-approver-current-postgres.mjs'), ('bc', 'tests/b04-eng-before-count-postgres.mjs'), ('cp', 'tests/b04-eng-chart-paper-postgres.mjs'), ('tf', 'tests/b04-eng-transfer-postgres.mjs'), ('cd', 'tests/b04-eng-counted-delivery-postgres.mjs'), ('pra', 'tests/b04-pay-reverse-allocation-postgres.mjs'), ('rd', 'tests/b04-eng-recipe-default-postgres.mjs'), ('un', 'tests/b04-eng-unit-postgres.mjs'), ('cr', 'tests/b04-eng-counted-rest-postgres.mjs'), ('psc', 'tests/b04-pay-supplier-in-cash-postgres.mjs'), ('prp', 'tests/b04-pay-reverse-payment-postgres.mjs'), ('sr', 'tests/b04-eng-supplier-return-postgres.mjs'), ('cn', 'tests/b04-eng-supplier-credit-postgres.mjs'), ('cb', 'tests/b04-eng-supplier-credit-back-postgres.mjs')):
            b04_db = 'b04_' + b04_slice
            psql(f'CREATE DATABASE {b04_db}'); psql(migration, db=b04_db)
            b04_run = subprocess.run(['node', str(root/b04_suite), 'local', str(socket_dir), b04_db], capture_output=True, text=True, env=fixture_env)
            b04_out = json.loads(b04_run.stdout) if b04_run.stdout.strip().startswith('{') else {}
            assert b04_run.returncode == 0 and b04_out.pop(f'b04_{b04_slice}_postgres', None) == 'pass', (b04_slice, b04_out.get('failed'), {
                k: v.get('failed') for k, v in sorted(b04_out.get('tests', {}).items()) if v.get('status') not in ('PASS', 'NOT_RUN')}, b04_run.stderr[-2000:])
            if b04_slice == 's7md':   # G-FIN-02 (migration 103, B04-S7-MD1): MC04-S7MD-01..05 and MC04-FIN02-R01 must each PASS
                for n in range(1, 6):
                    case = f'MC04-S7MD-{n:02}'
                    assert b04_out.get('tests', {}).get(case, {}).get('status') == 'PASS', (b04_slice, case)
                assert b04_out.get('tests', {}).get('MC04-FIN02-R01', {}).get('status') == 'PASS', b04_slice
            b04_slices[f'b04_{b04_slice}_postgres'] = 'pass'
            b04_slices[f'b04_{b04_slice}_not_run'] = {k: v.get('observed', {}).get('not_run_reentry') for k, v in sorted(b04_out.get('tests', {}).items()) if v.get('status') == 'NOT_RUN'}
            assert all(isinstance(v, list) and v for v in b04_slices[f'b04_{b04_slice}_not_run'].values()), (b04_slice, 'NOT_RUN without a named re-entry')
            b04_slices[f'b04_{b04_slice}_cases'] = {k: v.get('status') for k, v in sorted(b04_out.get('tests', {}).items())}
            assert b04_slices[f'b04_{b04_slice}_cases'] and all(v in ('PASS', 'NOT_RUN') for v in b04_slices[f'b04_{b04_slice}_cases'].values()), (b04_slice, b04_slices[f'b04_{b04_slice}_cases'])
            psql(f'DROP DATABASE {b04_db} WITH (FORCE)')
        # B05 cards (lane L2-sale, K-163; b05/design/contracts.json names each suite and its receipt key literally): the contract of the B04 loop.
        # Every suite runs on its own throwaway database migrated through the whole chain and every case must PASS; a card with a case that does
        # not run stays DESIGN. The case maps are pinned by tools/b02_gates.py. Each database is dropped once recorded.
        # The fixtures of a sale (businesses, prices, drawers, sales) are shared; no suite of their own runs them, so a suite that runs here must.
        assert "from './b05-sales-fixtures.mjs'" in (root/'tests/b05-counter-sale-postgres.mjs').read_text(), 'no suite runs tests/b05-sales-fixtures.mjs'
        b05_slices = {}
        for b05_key, b05_suite in (('b05_sales_settings_postgres', 'tests/b05-sales-settings-postgres.mjs'),
                                     ('b05_price_list_postgres', 'tests/b05-price-list-postgres.mjs'),
                                     ('b05_counter_sale_postgres', 'tests/b05-counter-sale-postgres.mjs'),
                                     ('b05_cash_tender_postgres', 'tests/b05-cash-tender-postgres.mjs'),
                                     ('b05_sales_reads_postgres', 'tests/b05-sales-reads-postgres.mjs'),
                                     ('b05_sale_return_postgres', 'tests/b05-sale-return-postgres.mjs'),
                                     ('b05_cash_refund_postgres', 'tests/b05-cash-refund-postgres.mjs'),
                                     ('b05_return_reads_postgres', 'tests/b05-return-reads-postgres.mjs'),
                                     ('b05_below_cost_postgres', 'tests/b05-below-cost-postgres.mjs'),
                                     ('b05_part_return_postgres', 'tests/b05-part-return-postgres.mjs'),
                                     ('b05_part_return_reads_postgres', 'tests/b05-part-return-reads-postgres.mjs'),
                                     ('b05_return_choices_postgres', 'tests/b05-return-choices-postgres.mjs'),
                                     ('b05_customer_advance_postgres', 'tests/b05-customer-advance-postgres.mjs'),
                                     ('b05_customer_advance_reads_postgres', 'tests/b05-customer-advance-reads-postgres.mjs'),
                                   ('b05_recipe_postgres', 'tests/b05-recipe-postgres.mjs'),
                                   ('b05_transform_postgres', 'tests/b05-transform-postgres.mjs'),
                                   ('b05_undo_postgres', 'tests/b05-undo-postgres.mjs'),
                                   ('b05_shop_day_postgres', 'tests/b05-shop-day-postgres.mjs')):
            b05_db = b05_key[:-len('_postgres')]
            psql(f'CREATE DATABASE {b05_db}'); psql(migration, db=b05_db)
            b05_run = subprocess.run(['node', str(root/b05_suite), 'local', str(socket_dir), b05_db], capture_output=True, text=True, env=fixture_env)
            b05_out = json.loads(b05_run.stdout) if b05_run.stdout.strip().startswith('{') else {}
            assert b05_run.returncode == 0 and b05_out.pop(b05_key, None) == 'pass', (b05_key, b05_out.get('failed'), {
                k: v.get('failed') for k, v in sorted(b05_out.get('tests', {}).items()) if v.get('status') != 'PASS'}, b05_run.stderr[-2000:])
            b05_slices[b05_key] = 'pass'
            b05_slices[f'{b05_db}_cases'] = {k: v.get('status') for k, v in sorted(b05_out.get('tests', {}).items())}
            assert b05_slices[f'{b05_db}_cases'] and all(v == 'PASS' for v in b05_slices[f'{b05_db}_cases'].values()), (b05_key, b05_slices[f'{b05_db}_cases'])
            psql(f'DROP DATABASE {b05_db} WITH (FORCE)')
        # H-2.1 hosted demo marker (migration 107; CORE10 control H-13.1..H-13.3 as cut by the Owner's H-13.5; design docs/H-2.1_DEMO_MARKER_DESIGN.md
        # section 6). The suite runs its T15 local case on its own throwaway database here, migrated through the whole chain, and starts its own
        # two hosted-shape throwaway clusters (A, B) on this same pinned image. Receipt key h21_demo_marker_postgres: every case PASS or NOT_RUN,
        # each NOT_RUN with a named re-entry; the case map is pinned by tools/b02_gates.py. The database is dropped once recorded.
        psql('CREATE DATABASE h21_demo_marker'); psql(migration, db='h21_demo_marker')
        h21_run = subprocess.run(['node', str(root/'tests/h21-demo-marker-postgres.mjs'), 'local', str(socket_dir), 'h21_demo_marker', str(image)], capture_output=True, text=True, env=fixture_env)
        h21_out = json.loads(h21_run.stdout) if h21_run.stdout.strip().startswith('{') else {}
        assert h21_run.returncode == 0 and h21_out.get('h21_demo_marker_postgres') == 'pass', (h21_out.get('failed'), {
            k: v.get('failed') for k, v in sorted(h21_out.get('tests', {}).items()) if v.get('status') not in ('PASS', 'NOT_RUN')}, h21_run.stderr[-2000:])
        h21_demo_marker = {'h21_demo_marker_postgres': 'pass', 'h21_demo_marker_cases': {k: v.get('status') for k, v in sorted(h21_out.get('tests', {}).items())},
                           'h21_demo_marker_not_run': {k: v.get('observed', {}).get('not_run_reentry') for k, v in sorted(h21_out.get('tests', {}).items()) if v.get('status') == 'NOT_RUN'}}
        assert h21_demo_marker['h21_demo_marker_cases'] and all(v in ('PASS', 'NOT_RUN') for v in h21_demo_marker['h21_demo_marker_cases'].values()), h21_demo_marker
        assert all(isinstance(v, list) and v for v in h21_demo_marker['h21_demo_marker_not_run'].values()), ('NOT_RUN without a named re-entry', h21_demo_marker)
        psql('DROP DATABASE h21_demo_marker WITH (FORCE)')
        # H-13.5 preview setup actions (migration 108, issue #104; K-3 slice B04-H135-SETUP-ACTIONS). The suite's database is migrated through
        # 107 (the same chain as `migration`, as a prefix); the suite seeds the preview shape, proves the defect, applies migrations/108 exactly as
        # tools/migrate.py does (its bytes, then its ledger row) and proves the fix on the populated database. Receipt key
        # h135_setup_actions_postgres: every case PASS; the case map is pinned by tools/b02_gates.py. The database is dropped once recorded.
        psql('CREATE DATABASE h135_setup_actions'); psql(migration_through(107), db='h135_setup_actions')
        h135_run = subprocess.run(['node', str(root/'tests/h135-setup-actions-postgres.mjs'), str(socket_dir), 'h135_setup_actions'], capture_output=True, text=True, env=fixture_env)
        h135_out = json.loads(h135_run.stdout) if h135_run.stdout.strip().startswith('{') else {}
        assert h135_run.returncode == 0 and h135_out.get('h135_setup_actions_postgres') == 'pass', (h135_out.get('failed'), {
            k: v.get('failed') for k, v in sorted(h135_out.get('tests', {}).items()) if v.get('status') != 'PASS'}, h135_run.stderr[-2000:])
        h135_setup_actions = {'h135_setup_actions_postgres': 'pass', 'h135_setup_actions_cases': {k: v.get('status') for k, v in sorted(h135_out.get('tests', {}).items())}}
        psql('DROP DATABASE h135_setup_actions WITH (FORCE)')
        # H-13.5 preview Owner bootstrap (deploy/supabase/preview/bootstrap-owner.sql rendered by render_preview.py, its read-only readback through
        # deploy/supabase/readonly-query.mjs; CORE10 control H-13.5 as cut by the Owner 2026-12-18 19:22, Lead decisions G-15.1). The suite runs on
        # its own throwaway database here, migrated through the whole chain, as a hosted-shaped non-superuser migration owner it creates and drops,
        # with a copy of that database for the new-principal path that it drops itself; its case group A (the arming unit arm-demo.sql, the batch
        # 105-108 and the bootstrap on the armed database) starts its own hosted-shape throwaway cluster on this same pinned image. Receipt key
        # preview_bootstrap_postgres: every case PASS (A2..A5 included: 107 and 108 are in the tree); the case map is pinned by
        # tools/b02_gates.py. The database is dropped once recorded.
        psql('CREATE DATABASE preview_bootstrap'); psql(migration, db='preview_bootstrap')
        pv_run = subprocess.run(['node', str(root/'tests/preview-bootstrap-postgres.mjs'), 'local', str(socket_dir), 'preview_bootstrap', str(image)], capture_output=True, text=True, env=fixture_env)
        pv_out = json.loads(pv_run.stdout) if pv_run.stdout.strip().startswith('{') else {}
        assert pv_run.returncode == 0 and pv_out.get('preview_bootstrap_postgres') == 'pass', (pv_out.get('failed'), {
            k: v.get('failed') for k, v in sorted(pv_out.get('tests', {}).items()) if isinstance(v, dict) and v.get('status') not in (None, 'PASS', 'NOT_RUN')}, pv_run.stderr[-2000:])
        pv_cases = {k: v['status'] for k, v in sorted(pv_out.get('tests', {}).items()) if isinstance(v, dict) and 'status' in v}
        preview_bootstrap = {'preview_bootstrap_postgres': 'pass', 'preview_bootstrap_cases': pv_cases,
                             'preview_bootstrap_not_run': {k: pv_out['tests'][k].get('observed', {}).get('not_run_reentry') for k, v in pv_cases.items() if v == 'NOT_RUN'}}
        assert pv_cases and all(v in ('PASS', 'NOT_RUN') for v in pv_cases.values()), preview_bootstrap
        assert all(isinstance(v, list) and v for v in preview_bootstrap['preview_bootstrap_not_run'].values()), ('NOT_RUN without a named re-entry', preview_bootstrap)
        psql('DROP DATABASE preview_bootstrap WITH (FORCE)')
        # C045 hard floor of independent review (issue #119; governance/B03.json predecessor_bridge C045, catch-up part "B02 hard floor").
        # Test-only: no migration. The suite's database is migrated through the whole chain (`migration`, as every other suite), so its pins
        # apply to every later migration; the suite reads the live catalog, enumerates every table and function that records, writes, approves,
        # reviews or adopts a review-bound request (and the effect tables of the adoption, platform and held paths), pins each to its floor
        # role and proves the floor on synthetic data (self-review refused, database-derived quorum, adoption only after full approval on the
        # e_fixture and DefineFiscalPeriod paths, R-10 observer independence). Receipt key c045_review_floor_census_postgres: every case PASS;
        # the case map is pinned by tools/b02_gates.py. The suite drops its own login role; the database is dropped once recorded.
        psql('CREATE DATABASE c045_review_floor_census'); psql(migration, db='c045_review_floor_census')
        c045_run = subprocess.run(['node', str(root/'tests/b02-c045-review-floor-census-postgres.mjs'), str(socket_dir), 'c045_review_floor_census'], capture_output=True, text=True, env=fixture_env)
        c045_out = json.loads(c045_run.stdout) if c045_run.stdout.strip().startswith('{') else {}
        assert c045_run.returncode == 0 and c045_out.get('c045_review_floor_census_postgres') == 'pass', (c045_out.get('failed'), {
            k: v.get('failed') for k, v in sorted(c045_out.get('tests', {}).items()) if v.get('status') != 'PASS'}, c045_run.stderr[-2000:])
        c045_review_floor_census = {'c045_review_floor_census_postgres': 'pass', 'c045_review_floor_census_cases': {k: v.get('status') for k, v in sorted(c045_out.get('tests', {}).items())}}
        psql('DROP DATABASE c045_review_floor_census WITH (FORCE)')
        # Card #111 temp-schema shadowing (migration 110; K-3 slice SEC-SEARCHPATH-PGTEMP). The suite's database is migrated through 109 (the same
        # chain as `migration`, as a prefix); the suite proves on 001..109 that a TEMP-only LOGIN role's temp views shadow the catalogs two of the
        # seven functions read, applies migrations/110 exactly as tools/migrate.py does (its bytes, then its ledger row) and proves the shadows
        # are ignored. Receipt key h111_search_path_postgres: every case PASS; the case map is pinned by tools/b02_gates.py. The suite drops its
        # role; the database is dropped once recorded.
        psql('CREATE DATABASE h111_search_path'); psql(migration_through(109), db='h111_search_path')
        h111_run = subprocess.run(['node', str(root/'tests/h111-search-path-postgres.mjs'), str(socket_dir), 'h111_search_path'], capture_output=True, text=True, env=fixture_env)
        h111_out = json.loads(h111_run.stdout) if h111_run.stdout.strip().startswith('{') else {}
        assert h111_run.returncode == 0 and h111_out.get('h111_search_path_postgres') == 'pass', (h111_out.get('failed'), {
            k: v.get('failed') for k, v in sorted(h111_out.get('tests', {}).items()) if v.get('status') != 'PASS'}, h111_run.stderr[-2000:])
        h111_search_path = {'h111_search_path_postgres': 'pass', 'h111_search_path_cases': {k: v.get('status') for k, v in sorted(h111_out.get('tests', {}).items())}}
        psql('DROP DATABASE h111_search_path WITH (FORCE)')
        # Center H-21.12 (Owner E-123; migration 114, K-3 slice H2112-OWNER-READS): the tenant's Owner reads every api.ui_* read at every scope of
        # his own tenant. The suite's database is migrated through the migration before 114 (the same chain as `migration`, as a prefix); the
        # suite proves the refusal there (the Owner without action grants is refused by the 14 reads), applies migrations/114 exactly as
        # tools/migrate.py does (its bytes, then its ledger row) and proves the fix, the staff and tenant limits and that reading gives no writing.
        # It builds its hierarchy through the workspace console route (src/*.ts), so it gets the full environment like the UI suites. Receipt key
        # h2112_owner_reads_postgres: every case PASS; the case map is pinned by tools/b02_gates.py. The database is dropped once recorded.
        h2112_n = int(next((root/'migrations').glob('[0-9][0-9][0-9]_h2112_*.sql')).name[:3])
        psql('CREATE DATABASE h2112_owner_reads'); psql(migration_through(h2112_n - 1), db='h2112_owner_reads')
        h2112_run = subprocess.run(['node', str(root/'tests/h2112-owner-reads-postgres.mjs'), str(socket_dir), 'h2112_owner_reads'], capture_output=True, text=True,
                                   env={**os.environ, 'PGPASSFILE': os.devnull}, cwd=root)
        h2112_out = json.loads(h2112_run.stdout) if h2112_run.stdout.strip().startswith('{') else {}
        assert h2112_run.returncode == 0 and h2112_out.get('h2112_owner_reads_postgres') == 'pass', (h2112_out.get('failed'), {
            k: v.get('failed') for k, v in sorted(h2112_out.get('tests', {}).items()) if v.get('status') != 'PASS'}, h2112_run.stderr[-2000:])
        h2112_owner_reads = {'h2112_owner_reads_postgres': 'pass', 'h2112_owner_reads_cases': {k: v.get('status') for k, v in sorted(h2112_out.get('tests', {}).items())}}
        psql('DROP DATABASE h2112_owner_reads WITH (FORCE)')
        # EG-05 (MC04 ruling CORE10_MC04_COMBINED_RULING_B03EXIT_B04_2026-12-11 section 1): the exit suite's database, after its injected-fault
        # rollbacks and clean retries, survives a dump WITH owners and a restore with the listed B03 tables (the master, receipt, occurrence,
        # dedup, form, offline and projection rows the writers touch; not every B03 table) equal, no receipt committed and no effect slot,
        # binding or consumption row on either side, plus the standard owner / ACL / RLS / FK / restricted-role checks.
        b03_tables = ('mdm.party','mdm.party_role','mdm.party_contact','mdm.item','mdm.item_variant','mdm.unit','mdm.conversion','mdm.barcode_alias',
                      'mdm.attribute_version','mdm.identity_crosswalk','mdm.opening_batch','ops.occurrence','ops.command_receipt','ops.dedup_case',
                      'ops.paper_form_version','ops.offline_envelope','ops.offline_dependency','rpt.source_snapshot','rpt.projection_cursor')
        b03_census = ("SELECT md5(string_agg(x,'|' ORDER BY x)) FROM (" + ' UNION ALL '.join(
            f"SELECT '{t}:'||row_to_json(r)::text AS x FROM {t} r" for t in b03_tables) + ") q;")
        b03_counts = "SELECT " + "||','||".join(f"(SELECT count(*) FROM {t})" for t in b03_tables) + ";"
        b03_zero = ("SELECT (SELECT count(*) FROM ops.command_receipt WHERE committed_at IS NOT NULL)||'/'||(SELECT count(*) FROM ops.committed_effect_slot)"
                    "||'/'||(SELECT count(*) FROM ops.effect_binding)||'/'||(SELECT count(*) FROM ops.configuration_consumption_effect);")
        b03_exit_restore = restricted_restore('b03_exit', 'b03_exit_restore', b03_census, subject_pinned=True)
        assert psql(b03_counts, db='b03_exit_restore') == psql(b03_counts, db='b03_exit'), 'B03 row counts differ after restore'
        assert psql(b03_zero, db='b03_exit') == psql(b03_zero, db='b03_exit_restore') == '0/0/0/0', 'committed receipt, effect or consumption after restore'
        b03_exit_restore['b03_row_counts'] = dict(zip(b03_tables, map(int, psql(b03_counts, db='b03_exit_restore').split(','))))
        assert b03_exit_restore['b03_row_counts']['ops.command_receipt'] > 0 and b03_exit_restore['b03_row_counts']['ops.occurrence'] > 0
        b03_exit_restore['committed_receipts_slots_bindings_consumption'] = '0/0/0/0'
        b03_slices['b03_exit_restore'] = b03_exit_restore
        authority_chain = verify_authority_chain(psql, dump_database, socket_dir)
        dump=dump_database('postgres')
        psql('CREATE DATABASE b01_restore;')
        psql(dump,db='b01_restore')
        observations="SELECT state,idempotency_key,payload_hash,effect_refs FROM ops.command_receipt ORDER BY id; SELECT id,event_id FROM int.outbox ORDER BY id; SELECT consumer_key,event_id FROM int.inbox ORDER BY id;"
        assert psql(observations,db='b01_restore')==psql(observations) and psql(ack,db='b01_restore')==''
        assert psql(ledger,db='b01_restore')==expected
        acl="SELECT has_function_privilege('b01_untrusted','ops.replay_receipt(uuid,uuid,uuid,text,text,text,text,uuid)','EXECUTE');"
        assert psql(acl)=='f' and psql(acl,db='b01_restore')=='f'
        assert psql("SELECT relforcerowsecurity FROM pg_class WHERE oid='ops.command_receipt'::regclass;",db='b01_restore')=='t'
        psql(r'\set seed_membership false' + '\n' + membership, db='b01_restore')
        psql(r'\set seed_grants false' + '\n' + grants, db='b01_restore')
        psql(r'\set seed_legal_entity false' + '\n' + entities, db='b01_restore')
        psql(identity_checks, db='b01_restore')
        restored_contracts = probe(psql, "b01_restore")
        function_owner = function_ownership(psql, root/'migrations')
        return dict(function_ownership=function_owner, provider_session=provider_session, authority_chain=authority_chain, legal_entity=['fresh','populated upgrade','populated restore'], root_scope_backend="verified on private Unix socket", native_review_postgres=native_review, owned_provisioning_postgres=owned_provisioning, approval_state_postgres=approval_state, genesis_route_postgres=genesis, lifecycle_postgres=lifecycle, genesis_coordinator_postgres=gcoord, workspace_postgres=workspace, trust_setup_postgres=trust_setup, settings_authority_postgres=settings_authority, settings_workflow_postgres=settings_workflow, runtime_compose=runtime_compose, settings_e2e={'settings_e2e':'pass',**{k:v for k,v in provider_session['settings_e2e'].items() if k not in ('tested','node')}}, restricted_runtime_postgres=restricted_runtime, enforcement_postgres=enforcement, remediation_postgres=remediation, b02_exit_postgres=b02_exit, settings_live_browser=settings_live_browser, trust_anchor_postgres=trust, isolation_guard_postgres=isolation, subject_binding_postgres=subject_binding, quorum_policy_postgres=quorum_policy, support_site_close_postgres=support_site_close, profile_activation_postgres=profile_activation, commercial_lifecycle_postgres=commercial_lifecycle, tenant_suspension_postgres=tenant_suspension, resource_mode_postgres=resource_mode, support_platform_branch_postgres=support_platform_branch, staff_authority_postgres=staff_authority, evidence_verification_postgres=evidence_verification, business_hierarchy_postgres=business_hierarchy, scoped_authority_postgres=scoped_authority, request_lifecycle_postgres=request_lifecycle, capability_method_postgres=capability_method, guards_postgres=guards, configuration_engine_postgres=configuration_engine, effect_basis_postgres=effect_basis, site_writer_postgres=site_writer, b03_slices_postgres=b03_slices, b04_slices_postgres=b04_slices, b05_slices_postgres=b05_slices, preview_bootstrap_postgres=preview_bootstrap, c045_review_floor_census_postgres=c045_review_floor_census, h111_search_path_postgres=h111_search_path, h2112_owner_reads_postgres=h2112_owner_reads, h21_demo_marker_postgres=h21_demo_marker, h135_setup_actions_postgres=h135_setup_actions, runtime_bound_session=runtime_bound_session, ui_slices=ui_slices, grant_identity_concurrency=identity_race, grant_graph_concurrency=graph_race, grant_facts=['fresh','populated upgrade','populated restore'], membership=['fresh','populated upgrade','populated restore'], storage_contracts={"fresh": fresh_contracts, "upgrade": upgraded_contracts, "restore": restored_contracts}, leap_second_upgrade_holds=leap_holds, failed_upgrade_preserved=["overlap", "commit", "payload"], concurrent_roots=1, root_contention=root_contention, postgres=psql("SHOW server_version;"),image=image,migrations=expected.splitlines(),checks=['keys before FK','deny direct SQL','forced RLS','cross-tenant FK','typed subject FK','deferred dependency held','atomic rollback','original receipt replay / changed hash / wrong actor','outbox event and receipt occurrence binding','restored forced RLS and function ACL','concurrent migration replay','checksum drift rejection','fresh empty reset','three competing inbox deliveries plus replay','isolated dump restore and replay'])
    finally:
        invoke([*docker,'stop','--time','2',cid])
if __name__=='__main__':
    try:
        print(json.dumps(suite(),indent=2))
    except subprocess.CalledProcessError as failure:  # surface the failing suite's own diagnostics (a captured stderr is otherwise lost)
        err = failure.stderr or ''
        print(err if len(err) <= 8000 else err[:6000] + '\n...\n' + err[-2000:], file=sys.stderr)
        raise
