"""CODEX_LOCAL runner. Invoke from the lane checkout. No container or provider coverage."""
import json, os, pathlib, shutil, subprocess as sp, sys, tempfile
Path=pathlib.Path
root=Path.cwd()
sys.path.insert(0,str(root/'tools'))
from migrate import migration_sql
bin_dir=Path(os.getenv('CORE10_PG_BIN') or (Path.home()/'.core10/pg17-bin').read_text().strip())
assert bin_dir.is_absolute() and os.getuid()!=0
os.umask(0o077)
env=dict(PATH=str(bin_dir)+':'+os.environ['PATH'],PGPASSFILE=os.devnull,CHROMIUM_PATH=shutil.which('chromium'),HOME=os.environ['HOME'])
for k in ('LD_LIBRARY_PATH','UI_SHOT_DIR'):
    if os.getenv(k): env[k]=os.environ[k]
def run(*cmd,stdin=None):
    p=sp.run(cmd,input=stdin,text=True,capture_output=True,env=env,check=False)
    if p.returncode: raise RuntimeError((cmd,p.returncode,p.stdout[-600:],p.stderr[-2800:]))
    return p.stdout.strip()
def restore(db):
    dest=db+'_restored'
    sql('CREATE DATABASE '+dest)
    dump=run('pg_dump','-h',sock,'-U','postgres','-d',db)
    assert 'NOT VALID' not in dump and 'session_replication_role' not in dump and 'OWNER TO c10_definer' in dump
    sql(dump+'\n',dest)
    # Read the existing census SQL literals, without importing or running the Docker suite.
    import ast
    census={n.targets[0].id:ast.literal_eval(n.value) for n in ast.walk(ast.parse((root/'tests/postgres.py').read_text()))
            if isinstance(n,ast.Assign) and isinstance(n.targets[0],ast.Name) and n.targets[0].id in ('owner_census','sim_census')}
    owners=sql(census['owner_census'],db)
    assert owners and owners==sql(census['owner_census'],dest)
    print('owner_census equal',owners)
    if db in ('ui_003_postgres','ui_004_postgres'):
        # Compare the full rows without logging payloads. Check the public functions, forced RLS, FKs and app ACLs.
        if db=='ui_003_postgres':
            tables=['ops.evidence_intent','ops.occurrence','ops.command_receipt','aud.audit_record']
            functions=['open_evidence_intent','ui_require_demo_environment']
        else:
            tables=['rpt.metric_definition','rpt.report_definition','rpt.projection_cursor','rpt.source_snapshot']
            functions=['read_scoped_projection','ui_require_demo_environment']
        for fn in functions:
            query=f"""SELECT proowner::regrole,prosecdef,proconfig,proacl,
                has_function_privilege('c10_app_writer',oid,'execute'),has_function_privilege('c10_app_reader',oid,'execute')
                FROM pg_proc WHERE pronamespace='api'::regnamespace AND proname='{fn}'"""
            acl=sql(query,db)
            assert acl==sql(query,dest) and acl.startswith('c10_definer|t|') and acl.endswith('|t|f') and ',=X' not in acl,acl
            print(fn,acl)
        for table in tables:
            query=f"""SELECT relrowsecurity,relforcerowsecurity,relacl,
                has_table_privilege('c10_app_writer',oid,'select,insert,update,delete'),
                has_table_privilege('c10_app_reader',oid,'select,insert,update,delete') FROM pg_class WHERE oid='{table}'::regclass;
                SELECT count(*),bool_and(convalidated) FROM pg_constraint WHERE conrelid='{table}'::regclass AND contype='f';
                SELECT count(*),md5(string_agg(row_to_json(r)::text,'|' ORDER BY row_to_json(r)::text)) FROM {table} r;"""
            rows=sql(query,db)
            assert rows==sql(query,dest)
            access,fks,digest=rows.splitlines()
            assert access.startswith('t|t|') and access.endswith('|f|f') and fks.endswith('|t'),rows
            print('restore equal, RLS forced, direct access denied',table,'FKs',fks,'rows',digest)
        print(run('node','ui/tests/lib-ui-restored.mjs',sock,dest))
        return
    if db=='b02_configuration_engine_postgres':
        def inventory(name):
            inv=json.loads(sql(census['sim_census'],name))
            for role in ('c10_app_writer','c10_app_reader'):
                for stmt in ('SELECT count(*) FROM sim.scenario','SELECT count(*) FROM sim.impact_preview',
                             'INSERT INTO sim.scenario (id) VALUES (gen_random_uuid())','DELETE FROM sim.assumption_set','TRUNCATE sim.simulation_run'):
                    try: sql(f'SET ROLE {role}; {stmt};',name)
                    except RuntimeError as e: assert 'permission denied for schema sim' in str(e)
                    else: raise AssertionError((role,stmt))
            return inv
        inv=inventory(db)
        assert inv==inventory(dest)
        assert all(inv[k]==0 for k in ('app_privileges','app_schema_usage','functions','app_column_privileges','column_acls','types'))
        assert all(t.endswith(':rls=true:force=true') for t in inv['tables']) and all(f.endswith(':validated=true') for f in inv['fks'])
        print('sim inventory and direct SQL denials equal',json.dumps(inv))
        return
    checks="""SELECT n.nspname,p.proname,p.proowner::regrole,p.prosecdef,p.proconfig,p.proacl,has_function_privilege('c10_app_writer',p.oid,'execute'),has_function_privilege('c10_app_reader',p.oid,'execute')
       FROM pg_proc p join pg_namespace n on n.oid=p.pronamespace WHERE n.nspname='api' AND p.proname in ('ui_my_requests','ui_review_queue','resolve_effective_configuration','ui_require_demo_environment') ORDER BY 2;
       SELECT c.oid::regclass,c.relrowsecurity,c.relforcerowsecurity,c.relowner::regrole,c.relacl FROM pg_class c WHERE c.oid IN ('pol.action_request'::regclass,'pol.request_transition'::regclass,'pol.review_decision'::regclass,'ops.command_receipt'::regclass) ORDER BY 1::text,c.relname;
       SELECT conrelid::regclass,conname,convalidated FROM pg_constraint WHERE contype='f' AND conrelid IN ('pol.action_request'::regclass,'pol.request_transition'::regclass,'pol.review_decision'::regclass,'ops.command_receipt'::regclass) ORDER BY 1::text,conname;
       SELECT count(*) FROM pol.request_transition;SELECT count(*) FROM pol.review_decision;SELECT count(*) FROM ops.command_receipt;"""
    facts=sql(checks,db)
    assert facts==sql(checks,dest)
    for line in facts.splitlines()[:4]:
        assert '|c10_definer|t|' in line and line.endswith('|t|f') and ',=X' not in line,line
    assert all(l.endswith('|t') for l in facts.splitlines()[8:-3])
    print('pg_dump and restore equal (function ACL, definer, RLS, validated FKs, rows)',facts,sep='\n')
failed=[]
with tempfile.TemporaryDirectory(prefix='gu1-') as tmp:
    data=Path(tmp)/'pg'; sock=Path(tmp)/'s'; sock.mkdir(mode=0o700)
    run('initdb','-D',data,'-U','postgres','--auth-local=trust','--auth-host=reject','-E','UTF8','--locale=C')
    def sql(s,d='postgres'):
        return run('psql','-XAtq','-v','ON_ERROR_STOP=1','-h',sock,'-U','postgres','-d',d,stdin=s)
    try:
        run('pg_ctl','-D',data,'-l',Path(tmp)/'server.log','-o',f"-k {sock} -c listen_addresses='' -c unix_socket_permissions=0700",'-w','start')
        assert Path('/proc/'+(data/'postmaster.pid').read_text().splitlines()[0]).stat().st_uid==os.getuid()
        assert sql("select current_user,current_setting('server_version_num'),current_setting('listen_addresses')")=='postgres|170012|'
        chain=migration_sql(root/'migrations')
        ui='\n'.join(p.read_text() for p in sorted((root/'ui/migrations').glob('UI-*.sql')))
        for suite in sys.argv[1:]:
            db=Path(suite).stem.replace('-','_')
            if 'b04' in db:
                print(suite,'NOT_RUN migration 077 absent');continue
            sql('CREATE DATABASE '+db)
            sql(chain+('\n'+ui if suite.startswith('ui/') else ''),db)
            args=[sys.executable if suite.endswith('.py') else 'node',suite]
            if suite.startswith(('tests/b02-', 'tests/b03-')): args.append('local')
            args.extend([str(sock),db])
            print('$',' '.join(args),flush=True)
            p=sp.run(args,env=env,capture_output=True,text=True)
            print(p.stdout,p.stderr,'exit',p.returncode,sep='\n',flush=True)
            if p.returncode: failed.append(suite)
            elif db in ('ui_b02i_postgres','ui_002_postgres','ui_003_postgres','ui_004_postgres','b02_configuration_engine_postgres'): restore(db)
    finally:
        if (data/'postmaster.pid').exists(): print(run('pg_ctl','-D',data,'-m','fast','-w','stop'))
print('FAILED',failed)
sys.exit(bool(failed))
