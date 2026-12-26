"""Protected DEV release check (CI and local). On the real Supabase PostgreSQL image, as its non-superuser `postgres` role:
apply 001-007, prove the catalog fingerprint is stable, apply the rendered 008-036 release unit, assert the restricted-role and Data API
exposure facts, run the restricted PostgreSQL suites and require results identical to the accepted receipt; then start real GoTrue and run
the Worker-vs-Node equivalence acceptance (deploy/worker/local-acceptance.py) against the migrated database. Prints one JSON summary.
Requires docker, node, and `npm ci` in the repository root and in deploy/worker. Local test values only; nothing here is a deployment secret."""
import json, os, re, subprocess, sys, tempfile, time, shutil, secrets
from pathlib import Path
root = Path(__file__).resolve().parents[1]; sys.path[:0] = [str(root/'tools')]
from migrate import migration_sql
IMAGE = 'supabase/postgres@sha256:1fe65f6411963e7aee04b9bbf4dbec784879cf179e447ca54b040454bb01e6a7'   # 17.12.0.006 (live project: 17.12)
AUTH = 'supabase/gotrue@sha256:85c8323c05854ba911a8b2968c513e7e1b4cf7ebf75a30124ae923e7127cf01f'
PORT = '55432'; DB, GT = 'c10-release-db', 'c10-release-auth'
# Hosted-platform shape read back from the live project (2026-12-05): the platform owns RLS tables in auth and storage, and the
# non-superuser migration owner holds grant options on some of them. The image alone has neither, so a release unit that reached
# beyond the CORE 10 schemas would pass here and fail (or leak) on the live project. Reproduce that shape before 001-007.
PLATFORM = """CREATE SCHEMA IF NOT EXISTS storage AUTHORIZATION supabase_admin;
GRANT USAGE ON SCHEMA storage TO postgres WITH GRANT OPTION;
CREATE TABLE storage.objects(id uuid PRIMARY KEY); ALTER TABLE storage.objects OWNER TO supabase_storage_admin;
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY; GRANT ALL ON storage.objects TO postgres WITH GRANT OPTION;
CREATE FUNCTION storage.protect_active_lifecycle_states() RETURNS void LANGUAGE sql AS '';
ALTER FUNCTION storage.protect_active_lifecycle_states() OWNER TO supabase_storage_admin;
REVOKE ALL ON FUNCTION storage.protect_active_lifecycle_states() FROM PUBLIC;
DO $$ BEGIN IF to_regclass('auth.users') IS NOT NULL THEN
    ALTER TABLE auth.users ENABLE ROW LEVEL SECURITY; GRANT SELECT ON auth.users TO postgres WITH GRANT OPTION; END IF; END $$;"""
def platform_shape(db):
    r = subprocess.run(['docker','exec','-i',DB,'psql','-h','127.0.0.1','-p',PORT,'-U','supabase_admin','-d',db,'-XAtq','-v','ON_ERROR_STOP=1','-1'],
                       input=PLATFORM, capture_output=True, text=True)
    if r.returncode: raise RuntimeError('platform shape: '+r.stderr.strip()[-800:])
def sh(*a, **k): return subprocess.run(a, check=True, capture_output=True, text=True, **k).stdout
def psql(db, sql=None, file=None, single=False, ok=True, env=()):
    a = ['docker','exec','-i',*[x for kv in env for x in ('-e', kv)],DB,'psql','-h','127.0.0.1','-p',PORT,'-U','postgres','-d',db,'-XAtq','-v','ON_ERROR_STOP=1'] + (['-1'] if single else [])
    a += ['-f', file] if file else []
    r = subprocess.run(a, input=sql, capture_output=True, text=True)
    if ok and r.returncode: raise RuntimeError(r.stderr.strip()[-800:])
    return r
out = {'image': IMAGE}
tmp = Path(tempfile.mkdtemp(prefix='c10-release-'))
try:
    subprocess.run(['docker','rm','-f',DB,GT], capture_output=True)
    sh('docker','run','-d','--name',DB,'--network','host','-e','POSTGRES_PASSWORD='+secrets.token_hex(16),'-e','PGPORT='+PORT,'-e','POSTGRES_PORT='+PORT,IMAGE)
    for _ in range(180):
        if psql('postgres', "SELECT 1 FROM pg_roles WHERE rolname='supabase_auth_admin'", ok=False).stdout.strip() == '1' and \
           'ready to accept connections' in subprocess.run(['docker','logs',DB],capture_output=True,text=True).stderr: break
        time.sleep(1)
    time.sleep(5)
    role = psql('postgres', "SELECT rolsuper::text||rolbypassrls::text||rolcreaterole::text||coalesce(current_setting('createrole_self_grant'),'') FROM pg_roles WHERE rolname=current_user").stdout.strip()
    assert role == 'falsetruetrue', role   # same migration-owner shape as the live project
    m7 = tmp/'m7'; m7.mkdir(); [shutil.copy(f, m7) for f in sorted((root/'migrations').glob('*.sql'))[:7]]
    (tmp/'m7.sql').write_text(migration_sql(m7))
    out['bundle_sha256'] = sh(sys.executable, str(root/'deploy/supabase/render_release.py'), str(tmp/'rel.sql')).split()[0]
    # Later migrations ship as single-migration increments onto the released ledger (render_increment.py), rehearsed here the same way.
    increments = [int(f.name[:3]) for f in sorted((root/'migrations').glob('*.sql')) if int(f.name[:3]) > 36]
    out['increment_sha256'] = {n: sh(sys.executable, str(root/'deploy/supabase/render_increment.py'), str(n), str(tmp/f'inc{n:03d}.sql')).split()[0] for n in increments}
    for f in ('m7.sql','rel.sql',*[f'inc{n:03d}.sql' for n in increments]): sh('docker','cp',str(tmp/f),f'{DB}:/tmp/{f}')
    sh('docker','cp',str(root/'deploy/supabase/fingerprint.sql'),f'{DB}:/tmp/fp.sql')
    fixture = json.loads((root/'tests/fixtures/b02_receipt_valid.json').read_text())
    def migrate(db, through=None):
        if db != 'postgres': psql('postgres', f'CREATE DATABASE {db}')
        platform_shape(db)
        psql(db, file='/tmp/m7.sql'); fp7 = psql(db, file='/tmp/fp.sql').stdout
        psql(db, file='/tmp/rel.sql', single=True)
        assert psql(db, 'SELECT count(*)::text||max(sequence)::text FROM foundation.migration').stdout.strip() == '3636'
        steps = [n for n in increments if through is None or n <= through]
        for n in steps: psql(db, file=f'/tmp/inc{n:03d}.sql', single=True)
        last = max([36, *steps])
        assert psql(db, 'SELECT count(*)::text||max(sequence)::text FROM foundation.migration').stdout.strip() == f'{last}{last}'
        return fp7, psql(db, file='/tmp/fp.sql').stdout
    fps = {}
    suites = {'restricted-runtime':'restricted_runtime_postgres','enforcement':'enforcement_postgres','remediation':'remediation_postgres','settings-workflow':'settings_workflow_postgres'}
    # Q-E2 (056) holds the public api.enforce_effect (55000). tests/enforcement-postgres.mjs (B01 CP07, outside the CI allow-list) still
    # expects the pre-056 permits, so it is rehearsed on the release ledger through 055 as the labelled B01 CP07 baseline, as in
    # tests/postgres.py; every one of its paths is re-proved HELD on the full ledger by tests/b02-effect-basis-postgres.mjs.
    through = {'enforcement': 55}
    out['enforcement_ledger'] = '001-055 (B01 CP07 baseline; 056 re-proved by effect_basis_postgres)'
    for t in suites: fps[t] = migrate('rel_'+t.replace('-','_'), through.get(t))   # all units first: the unit refuses pre-existing c10 members
    migrate('rel_isolation')   # M039 G1: the operational-shaped probe database (no provisioning role, no marker)
    # Owner instruction 2026-12-09 22:08: the Protected DEV release 039-057 ships as two atomic range units (render_increment.py N-M,
    # each under the 1 MB connector limit) onto the live 038 ledger. Rehearsed here as the connector runs them (one simple-query message,
    # deploy/supabase/apply-simple.mjs), with the stop rules (batch 2 on 038 and batch 1 on 048 are refused and change nothing), and
    # required to equal the one-migration path in catalog, ledger rows and per-table row counts.
    # Q03 (CORE10_LEAD_INTEGRATION_PLAN): the milestone M1 batch 058-078 the same way: refused on the 048 ledger and once applied.
    # Q04b (milestone M2): the TR batch 079-083 the same way: refused on the 057 ledger, committed on 078, refused once applied.
    # M3 (MC06 PLAN_C_RULINGS): the B04 batch 084-102 (Q06-Q08) the same way: refused on the 078 ledger, committed on 083, refused once applied.
    # M4 (MC06-FIN02-103-C014-20261215-01 item 7): G-FIN-02 (103) as its own forward batch 103-103: refused on the 083 ledger, committed on 102, refused once applied.
    # MC06-INTAKE-0013-20261215: the B03 S4 correction (104) as its own forward batch 104-104: refused on the 102 ledger, committed on 103, refused once applied.
    batches = [(39, 48), (49, 57), (58, 78), (79, 83), (84, 102), (103, 103), (104, 104)]
    out['batch_sha256'] = {f'{a:03d}-{b:03d}': sh(sys.executable, str(root/'deploy/supabase/render_increment.py'), f'{a}-{b}', str(tmp/f'batch{a:03d}.sql')).split()[0] for a, b in batches}
    def apply_simple(db, unit):
        return subprocess.run(['node', str(root/'deploy/supabase/apply-simple.mjs'), '127.0.0.1', db, str(tmp/unit)], capture_output=True, text=True, cwd=root,
                              env={'PATH': os.environ['PATH'], 'PGPORT': PORT, 'PGPASSFILE': os.devnull})
    ledger = lambda db, env=(): psql(db, "SELECT count(*)||'/'||max(sequence)||'/'||md5(string_agg(sequence||':'||name||':'||sha256, ',' ORDER BY sequence)) FROM foundation.migration", env=env).stdout.strip()
    counts = lambda db: psql(db, """SELECT string_agg(format('%s.%s=%s', n.nspname, c.relname,
        (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM %I.%I', n.nspname, c.relname), false, true, '')))[1]::text), ',' ORDER BY n.nspname, c.relname)
        FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('api','aud','foundation','iam','int','ops','org','pol','pro','sas','sim','rpt','mdm','fin','inv','pur','pay','tre','com','mfg') AND c.relkind IN ('r','p')""").stdout.strip()
    psql('postgres', 'CREATE DATABASE rel_batches'); platform_shape('rel_batches')
    psql('rel_batches', file='/tmp/m7.sql'); psql('rel_batches', file='/tmp/rel.sql', single=True)
    for n in (37, 38): psql('rel_batches', file=f'/tmp/inc{n:03d}.sql', single=True)
    at38, fp38 = ledger('rel_batches'), psql('rel_batches', file='/tmp/fp.sql').stdout
    drills = {'batch2_on_038_refused': apply_simple('rel_batches', 'batch049.sql').returncode != 0}
    drills['unchanged_after_refusal'] = ledger('rel_batches') == at38 and psql('rel_batches', file='/tmp/fp.sql').stdout == fp38
    for a, b in batches:
        r = apply_simple('rel_batches', f'batch{a:03d}.sql')
        if r.returncode: raise RuntimeError(f'batch {a}-{b}: '+r.stderr[-800:])
        assert ledger('rel_batches').startswith(f'{b}/{b}/'), ledger('rel_batches')
        if a == 39:
            at48 = ledger('rel_batches')
            drills['batch1_on_048_refused'] = apply_simple('rel_batches', 'batch039.sql').returncode != 0 and ledger('rel_batches') == at48
            drills['batch3_on_048_refused'] = apply_simple('rel_batches', 'batch058.sql').returncode != 0 and ledger('rel_batches') == at48
        if a == 49:
            # review NIT: the refusal must be the batch's own ledger guard, not some other failure of 079 on the 057 schema
            at57_batches = ledger('rel_batches'); r4 = apply_simple('rel_batches', 'batch079.sql')
            drills['batch4_on_057_refused'] = r4.returncode != 0 and 'expected exactly 78 migrations' in r4.stderr and ledger('rel_batches') == at57_batches
        if a == 58:
            at78 = ledger('rel_batches')
            drills['batch3_on_078_refused'] = apply_simple('rel_batches', 'batch058.sql').returncode != 0 and ledger('rel_batches') == at78
            r5 = apply_simple('rel_batches', 'batch084.sql')   # its own ledger guard, as for batch 4 on 057
            drills['batch5_on_078_refused'] = r5.returncode != 0 and 'expected exactly 83 migrations' in r5.stderr and ledger('rel_batches') == at78
        if a == 79:
            at83 = ledger('rel_batches')
            r4 = apply_simple('rel_batches', 'batch079.sql')
            drills['batch4_on_083_refused'] = r4.returncode != 0 and 'expected exactly 78 migrations' in r4.stderr and ledger('rel_batches') == at83
            r6 = apply_simple('rel_batches', 'batch103.sql')   # its own ledger guard, as for batch 5 on 078
            drills['batch6_on_083_refused'] = r6.returncode != 0 and 'expected exactly 102 migrations' in r6.stderr and ledger('rel_batches') == at83
        if a == 84:
            at102 = ledger('rel_batches')
            r5 = apply_simple('rel_batches', 'batch084.sql')
            drills['batch5_on_102_refused'] = r5.returncode != 0 and 'expected exactly 83 migrations' in r5.stderr and ledger('rel_batches') == at102
            r7 = apply_simple('rel_batches', 'batch104.sql')   # its own ledger guard, as for batch 6 on 083
            drills['batch7_on_102_refused'] = r7.returncode != 0 and 'expected exactly 103 migrations' in r7.stderr and ledger('rel_batches') == at102
        if a == 103:
            at103 = ledger('rel_batches')
            r6 = apply_simple('rel_batches', 'batch103.sql')
            drills['batch6_on_103_refused'] = r6.returncode != 0 and 'expected exactly 102 migrations' in r6.stderr and ledger('rel_batches') == at103
        if a == 104:
            at104 = ledger('rel_batches')
            r7 = apply_simple('rel_batches', 'batch104.sql')
            drills['batch7_on_104_refused'] = r7.returncode != 0 and 'expected exactly 103 migrations' in r7.stderr and ledger('rel_batches') == at104
    for n in (n for n in increments if n > 104): psql('rel_batches', file=f'/tmp/inc{n:03d}.sql', single=True)
    fp_batches, ledger_batches, counts_batches = psql('rel_batches', file='/tmp/fp.sql').stdout, ledger('rel_batches'), counts('rel_batches')
    # Q03: the remote batch path itself (remote-apply.mjs applyRemote, run by apply-simple.mjs --remote: verified TLS, SCRAM, ledger before, one simple-query batch, ledger
    # after) on a disposable database that accepts only TLS with SCRAM, under a throwaway authority made here. The command line with the
    # pinned Supabase authority is refused before anything is sent (this server is not Supabase's); the same function with the throwaway
    # authority commits 058-078 onto the 057 ledger and then refuses it again; a plaintext connection is refused by the server.
    psql('postgres', 'CREATE DATABASE rel_tls'); platform_shape('rel_tls')
    psql('rel_tls', file='/tmp/m7.sql'); psql('rel_tls', file='/tmp/rel.sql', single=True)
    for n in range(37, 58): psql('rel_tls', file=f'/tmp/inc{n:03d}.sql', single=True)
    at57 = ledger('rel_tls')
    (tmp/'server.ext').write_text('subjectAltName=DNS:localhost\nbasicConstraints=CA:FALSE\nkeyUsage=digitalSignature\nextendedKeyUsage=serverAuth\n')
    for args in (['req','-x509','-newkey','ec','-pkeyopt','ec_paramgen_curve:prime256v1','-nodes','-keyout','ca.key','-out','ca.pem','-days','1',
                  '-subj','/CN=c10 release-check throwaway CA','-addext','basicConstraints=critical,CA:TRUE','-addext','keyUsage=critical,keyCertSign,cRLSign'],
                 ['req','-new','-newkey','ec','-pkeyopt','ec_paramgen_curve:prime256v1','-nodes','-keyout','server.key','-out','server.csr','-subj','/CN=localhost'],
                 ['x509','-req','-in','server.csr','-CA','ca.pem','-CAkey','ca.key','-CAcreateserial','-out','server.crt','-days','1','-extfile','server.ext']):
        sh('openssl', *args, cwd=tmp)
    sh('docker','exec','-u','root',DB,'mkdir','-p','/var/lib/postgresql/c10-tls')
    for f in ('server.crt','server.key'): sh('docker','cp',str(tmp/f),f'{DB}:/var/lib/postgresql/c10-tls/{f}')
    sh('docker','exec','-u','root',DB,'sh','-c','chown -R postgres:postgres /var/lib/postgresql/c10-tls && chmod 600 /var/lib/postgresql/c10-tls/server.key')
    hba = psql('postgres', 'SHOW hba_file').stdout.strip()
    sh('docker','exec','-u','root',DB,'sh','-c','printf "%s\\n" "hostnossl rel_tls all all reject" "hostssl rel_tls postgres all scram-sha-256" | cat - "$0" > /tmp/hba.new && cat /tmp/hba.new > "$0"',hba)
    tls_pw = secrets.token_hex(16)
    r = subprocess.run(['docker','exec','-i',DB,'psql','-h','127.0.0.1','-p',PORT,'-U','supabase_admin','-d','postgres','-XAtq','-v','ON_ERROR_STOP=1'],
                       input="ALTER SYSTEM SET ssl_cert_file='/var/lib/postgresql/c10-tls/server.crt';ALTER SYSTEM SET ssl_key_file='/var/lib/postgresql/c10-tls/server.key';"
                             f"ALTER SYSTEM SET ssl='on';ALTER ROLE postgres PASSWORD '{tls_pw}';SELECT pg_reload_conf();", capture_output=True, text=True)
    if r.returncode: raise RuntimeError('tls setup: '+r.stderr[-800:])
    tls_env = ['PGPASSWORD='+tls_pw, 'PGSSLMODE=require']
    for _ in range(60):   # review F2: the reload is in effect (TLS on, the rel_tls rules active) before any drill runs
        if psql('postgres', 'SHOW ssl').stdout.strip() == 'on' and psql('rel_tls', 'SELECT 1', env=tls_env, ok=False).returncode == 0: break
        time.sleep(1)
    else: raise RuntimeError('tls setup: the reload did not take effect')
    remote = {'PATH': os.environ['PATH'], 'PGHOST': 'localhost', 'PGPORT': PORT, 'PGUSER': 'postgres', 'PGDATABASE': 'rel_tls', 'PGPASSWORD': tls_pw}
    def remote_apply(ca):   # the function the command line runs, with the authority given here
        return subprocess.run(['node','--input-type=module','-e',"import {readFileSync} from 'node:fs'; import {applyRemote} from './deploy/supabase/remote-apply.mjs';"
                               " process.exitCode = await applyRemote(process.env, readFileSync(process.argv[1], 'utf8'), readFileSync(process.argv[2], 'utf8'));",
                               str(tmp/ca), str(tmp/'batch058.sql')], capture_output=True, text=True, cwd=root, env=remote)
    pinned = subprocess.run(['node', str(root/'deploy/supabase/apply-simple.mjs'), '--remote', str(tmp/'batch058.sql')], capture_output=True, text=True, cwd=root, env=remote)
    tls = {'ssl_on': psql('postgres', 'SHOW ssl').stdout.strip() == 'on',
           # review F2/tls-5: refused for the right reason, the certificate (not a reload window, a password or a network error)
           'pinned_ca_not_connected': pinned.returncode == 1 and 'apply-simple: NOT CONNECTED - ' in pinned.stderr and 'COMMITTED' not in pinned.stdout + pinned.stderr
                                      and re.search(r'unable to verify the first certificate|unable to get local issuer certificate|self[- ]signed certificate', pinned.stderr) is not None,
           'unchanged_after_pinned': ledger('rel_tls', tls_env) == at57}
    plain = psql('rel_tls', 'SELECT 1', env=['PGPASSWORD='+tls_pw, 'PGSSLMODE=disable'], ok=False)
    tls['plaintext_refused'] = plain.returncode != 0 and 'pg_hba.conf rejects connection' in plain.stderr and 'no encryption' in plain.stderr
    r = remote_apply('ca.pem')
    tls['committed'] = r.returncode == 0 and r.stdout.splitlines() == ['ledger before apply: count 57, max sequence 57', 'apply-simple: BATCH COMMITTED (one transaction)',
                                                                       'ledger after apply: count 78, max sequence 78']
    tls['ledger_equals_batch_path'] = ledger('rel_tls', tls_env) == at78
    r = remote_apply('ca.pem')
    tls['reapply_not_committed'] = r.returncode == 1 and 'apply-simple: NOT COMMITTED - ' in r.stderr
    drills['tls_rehearsal'] = all(tls.values())
    out['tls_rehearsal'] = tls
    fps['postgres'] = migrate('postgres')
    out['batch_drills'] = drills
    out['batches_equal_single_units'] = {'catalog': fp_batches == fps['postgres'][1], 'ledger': ledger_batches == ledger('postgres'), 'row_counts': counts_batches == counts('postgres')}
    for t, key in suites.items():
        db = 'rel_'+t.replace('-','_')
        admin_drill = t in ('restricted-runtime','enforcement')   # these suites revoke/alter objects owned by c10_definer as the administrator
        if admin_drill: psql('postgres', 'GRANT c10_definer TO postgres WITH INHERIT TRUE, SET TRUE')
        try:
            r = subprocess.run(['node', str(root/f'tests/{t}-postgres.mjs'), '127.0.0.1', db], capture_output=True, text=True, cwd=root,
                               env={'PATH': os.environ['PATH'], 'PGPORT': PORT, 'PGPASSFILE': os.devnull})
        finally:
            if admin_drill: psql('postgres', 'REVOKE c10_definer FROM postgres')
        if r.returncode: raise RuntimeError(t+': '+r.stderr[-800:])
        got = json.loads(r.stdout); ref = {k: v for k, v in fixture[key].items() if k != 'restore'}
        out[t] = 'identical_to_accepted_receipt' if got == ref else {'diff': sorted(k for k in set(got)|set(ref) if got.get(k) != ref.get(k))}
    # M039 G1 on the operational-shaped database: synthetic trust cannot be armed, claimed or switched on by the migration owner or a flag.
    r = subprocess.run(['node', str(root/'tests/b02-isolation-guard-postgres.mjs'), 'operational', '127.0.0.1', 'rel_isolation'], capture_output=True, text=True, cwd=root,
                       env={'PATH': os.environ['PATH'], 'PGPORT': PORT, 'PGPASSFILE': os.devnull})
    if r.returncode: raise RuntimeError('isolation guard: '+r.stderr[-800:])
    out['isolation_guard'] = json.loads(r.stdout)['operational']
    ISOLATION = {'live_marker': None, 'harness_refuses_unarmed': True, 'provisioning_role_present': False, 'marker_by_migration_owner': '42501', 'root_classified_operational': True,
                 'direct_classification_write': '42501', 'synthetic_key_with_session_flag': '23514', 'runtime_roles_write_isolation': 0, 'app_roles_read_marker': 0}
    # M040 on the operational-shaped database: compatibility stage (no key pinned), no runtime role can pin a key or touch a binding.
    r = subprocess.run(['node', str(root/'tests/b02-subject-binding-postgres.mjs'), 'operational', '127.0.0.1', 'rel_isolation'], capture_output=True, text=True, cwd=root,
                       env={'PATH': os.environ['PATH'], 'PGPORT': PORT, 'PGPASSFILE': os.devnull})
    if r.returncode: raise RuntimeError('subject binding: '+r.stderr[-800:])
    out['subject_binding'] = json.loads(r.stdout)
    SUBJECT = {'compatibility_stage': True, 'keys_pinned': 0, 'bindings': 0, 'forced_rls': True, 'runtime_key_writes': 0, 'app_table_access': 0,
               'bind_callers': ['c10_app_reader', 'c10_app_writer'], 'public_execute': 0, 'app_guard_execute': 0}
    out['fingerprint_001_007_stable'] = len({v[0] for v in fps.values()}) == 1
    out['fingerprint_036_stable'] = len({fps[k][1] for k in ('restricted-runtime','postgres','remediation')}) == 1
    facts = psql('postgres', """SELECT json_build_object(
      'c10_roles', (SELECT json_agg(json_build_object('role',rolname,'super',rolsuper,'bypassrls',rolbypassrls,'login',rolcanlogin) ORDER BY rolname) FROM pg_roles WHERE rolname IN ('c10_definer','c10_app_writer','c10_app_reader')),
      'owner_memberships', (SELECT json_agg(json_build_object('role',r.rolname,'admin',a.admin_option,'inherit',a.inherit_option,'set',a.set_option) ORDER BY r.rolname)
          FROM pg_auth_members a JOIN pg_roles r ON r.oid=a.roleid WHERE a.member='postgres'::regrole AND r.rolname IN ('c10_definer','c10_app_writer','c10_app_reader')),
      'tables_without_forced_rls', (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('api','aud','iam','int','ops','org','pol','pro','sas','sim','rpt','mdm','fin','inv','pur','pay','tre','com','mfg') AND c.relkind='r' AND NOT (c.relrowsecurity AND c.relforcerowsecurity)),
      'data_api_schema_usage', (SELECT count(*) FROM pg_namespace n, unnest(ARRAY['anon','authenticated','service_role']) g WHERE n.nspname IN ('foundation','api','aud','iam','int','ops','org','pol','pro','sas','sim','rpt','mdm','fin','inv','pur','pay','tre','com','mfg') AND has_schema_privilege(g,n.oid,'USAGE')),
      'c10_grants_outside_core', (SELECT count(*) FROM information_schema.role_table_grants WHERE grantee LIKE 'c10\\_%' AND table_schema NOT IN ('foundation','api','aud','iam','int','ops','org','pol','pro','sas','sim','rpt','mdm','fin','inv','pur','pay','tre','com','mfg'))
          + (SELECT count(*) FROM pg_namespace n, aclexplode(n.nspacl) a JOIN pg_roles r ON r.oid=a.grantee WHERE r.rolname LIKE 'c10\\_%' AND n.nspname NOT IN ('foundation','api','aud','iam','int','ops','org','pol','pro','sas','sim','rpt','mdm','fin','inv','pur','pay','tre','com','mfg'))
          + (SELECT count(*) FROM pg_policies WHERE schemaname NOT IN ('foundation','api','aud','iam','int','ops','org','pol','pro','sas','sim','rpt','mdm','fin','inv','pur','pay','tre','com','mfg') AND roles::text LIKE '%c10\\_%'),
      'data_api_table_grants', (SELECT count(*) FROM information_schema.role_table_grants WHERE grantee IN ('anon','authenticated','service_role') AND table_schema IN ('foundation','api','aud','iam','int','ops','org','pol','pro','sas','sim','rpt','mdm','fin','inv','pur','pay','tre','com','mfg')))""").stdout
    out['facts'] = facts = json.loads(facts)
    assert all(not (r['super'] or r['bypassrls'] or r['login']) for r in facts['c10_roles']) and len(facts['c10_roles']) == 3
    assert all(m['admin'] and not m['inherit'] and not m['set'] for m in facts['owner_memberships'])
    assert facts['c10_grants_outside_core'] == 0, facts['c10_grants_outside_core']
    assert facts['tables_without_forced_rls'] == 0 and facts['data_api_schema_usage'] == 0 and facts['data_api_table_grants'] == 0
    # Restricted LOGIN role exactly as the runbook creates it (local password only), then real GoTrue and the Node-vs-Worker equivalence.
    pw = secrets.token_hex(16)
    psql('postgres', f"CREATE ROLE c10_runtime LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE PASSWORD '{pw}' IN ROLE c10_app_writer")
    keys = json.loads(sh('node','-e',"const {generateKeyPairSync}=require('node:crypto');const {privateKey:k,publicKey:p}=generateKeyPairSync('ec',{namedCurve:'prime256v1'});"
        "process.stdout.write(JSON.stringify({priv:[{...k.export({format:'jwk'}),kid:'ci',alg:'ES256',use:'sig',key_ops:['sign']}],pub:{keys:[{...p.export({format:'jwk'}),kid:'ci',alg:'ES256',use:'sig'}]}}))"))
    origin = 'http://127.0.0.1:9999'
    gt = subprocess.Popen(['docker','run','--rm','-i','--name',GT,'--network','host','--pull=never',
        *[x for k, v in {'GOTRUE_API_HOST':'127.0.0.1','GOTRUE_API_PORT':'9999','API_EXTERNAL_URL':origin,'GOTRUE_SITE_URL':origin,'GOTRUE_JWT_ISSUER':origin,
          'GOTRUE_JWT_AUD':'authenticated','GOTRUE_JWT_DEFAULT_GROUP_NAME':'authenticated','GOTRUE_DB_DRIVER':'postgres',
          'DATABASE_URL':f'postgres://supabase_auth_admin@127.0.0.1:{PORT}/postgres?search_path=auth&sslmode=disable',
          'GOTRUE_EXTERNAL_EMAIL_ENABLED':'true','GOTRUE_MAILER_AUTOCONFIRM':'true'}.items() for x in ('-e', k+'='+v)],
        '--entrypoint','/bin/sh',AUTH,'-c','IFS= read -r GOTRUE_JWT_KEYS && IFS= read -r GOTRUE_JWT_SECRET && export GOTRUE_JWT_KEYS GOTRUE_JWT_SECRET && exec auth'],
        stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, text=True)
    gt.stdin.write(json.dumps(keys['priv'])+'\n'+secrets.token_hex(32)+'\n'); gt.stdin.flush()
    for _ in range(90):
        if subprocess.run(['curl','-sf','--noproxy','*',origin+'/health'],capture_output=True).returncode == 0: break
        time.sleep(1)
    cfg = {'C10_DATABASE_URL':f'postgres://c10_runtime:{pw}@127.0.0.1:{PORT}/postgres','C10_AUTH_ISSUER':origin,'C10_AUTH_AUDIENCE':'authenticated',
           'C10_AUTH_ALGORITHM':'ES256','C10_AUTH_PUBLIC_KEYS':json.dumps(keys['pub']),'C10_AUTH_API_URL':origin,'C10_BROWSER_AUTH_URL':origin}
    (tmp/'cfg.json').write_text(json.dumps(cfg))
    r = subprocess.run([sys.executable, str(root/'deploy/worker/local-acceptance.py'), str(tmp/'cfg.json')], capture_output=True, text=True, cwd=root)
    eq = json.loads(r.stdout) if r.stdout.strip().startswith('{') else {'error': r.stderr[-800:]}
    out['worker_equivalence'] = {'all_equal': eq.get('all_equal'), 'requests': sum(len(eq.get(k, [])) for k in ('configured','unconfigured')),
                                 'concurrent': eq.get('worker_concurrent_sessions'), **({'detail': eq} if r.returncode else {})}
    out['restricted_role_db_calls'] = int(psql('postgres', "SELECT coalesce(sum(calls),0) FROM pg_stat_statements s JOIN pg_roles r ON r.oid=s.userid WHERE r.rolname='c10_runtime'").stdout.strip() or 0)
    ok = r.returncode == 0 and all(out[t] == 'identical_to_accepted_receipt' for t in suites) and out['fingerprint_001_007_stable'] and out['fingerprint_036_stable'] and all(out['batches_equal_single_units'].values()) and all(out['batch_drills'].values()) and out['restricted_role_db_calls'] > 0 and out['isolation_guard'] == ISOLATION and out['subject_binding'] == SUBJECT
    out['result'] = 'pass' if ok else 'fail'
finally:
    subprocess.run(['docker','rm','-f',GT,DB], capture_output=True); shutil.rmtree(tmp, ignore_errors=True)
print(json.dumps(out, indent=1)); sys.exit(0 if out.get('result') == 'pass' else 1)
