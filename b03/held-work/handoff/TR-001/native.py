"""CODEX_LOCAL targeted suites only. Run from a mirror with the documented handoffs applied."""
import contextlib, hashlib, json, os, re, shlex, signal, subprocess, sys, tempfile
from pathlib import Path

root = Path.cwd()
sys.path[:0] = [str(root/'tests'),str(root/'tools')]
from migrate import migration_sql
from postgres import function_ownership
import b02_gates

bin_dir = Path(os.getenv('CORE10_PG_BIN') or (Path.home()/'.core10/pg17-bin').read_text().strip())
assert bin_dir.is_absolute() and os.getuid() == os.geteuid() != 0
env = {'PATH': str(bin_dir)+':'+os.environ['PATH'], 'LC_ALL':'C', 'TZ':'UTC', 'PGPASSFILE':os.devnull}
os.umask(0o077)
def terminate(*_):
    raise SystemExit(143)
signal.signal(signal.SIGTERM,terminate)

def run(*args, data=None, show=True, reject=None, trace=True):
    if trace:
        suffix=' stdin sha256='+hashlib.sha256(data.encode()).hexdigest() if data else ''
        print('+',shlex.join(map(str,args))+suffix,flush=True)
    child_env = env if args[0]=='node' else {k:v for k,v in env.items() if k!='PGPASSFILE'}
    r=subprocess.run(args,env=child_env,input=data,capture_output=True,text=True)
    if show and r.stdout:
        print(r.stdout.rstrip())
    if trace or r.returncode:
        print('exit',r.returncode,flush=True)
    if r.returncode or (show and r.stderr):
        print(r.stderr.rstrip(),flush=True)
    if reject:
        assert r.returncode and reject in r.stderr, reject
    else:
        r.check_returncode()
    return r.stdout.strip()

@contextlib.contextmanager
def cluster():
    with tempfile.TemporaryDirectory(prefix='tr01-',dir='/tmp') as tmp:
        data=Path(tmp)/'data'
        sock=Path(tmp)/'socket'
        sock.mkdir(mode=0o700)
        run('initdb','-D',data,'-U','postgres','--auth-local=trust','--auth-host=reject','--no-locale','-E','UTF8',show=False)
        for d in (Path(tmp),data,sock):
            assert d.stat().st_uid==os.getuid() and d.stat().st_mode&0o777==0o700
        try:
            run('pg_ctl','-D',data,'-l',Path(tmp)/'log','-o',f"-c listen_addresses='' -c unix_socket_directories={sock} -c unix_socket_permissions=0700",'-w','start')
            pid=int((data/'postmaster.pid').read_text().splitlines()[0])
            assert Path(f'/proc/{pid}').stat().st_uid==os.getuid()
            yield sock
        finally:
            if (data/'postmaster.pid').exists():
                run('pg_ctl','-D',data,'-w','-m','fast','stop')

def psql(sql,db='postgres',failure=None,trace=True):
    return run('psql','-X','-qAt','-v','ON_ERROR_STOP=1','-h',sock,'-U','postgres','-d',db,
               data=sql,show=False,trace=trace,reject=failure)

def restore(db):
    target=db+'_restore'
    psql('CREATE DATABASE '+target)
    dump=run('pg_dump','-h',sock,'-U','postgres','-d',db,show=False)
    assert 'NOT VALID' not in dump and 'session_replication_role' not in dump and 'OWNER TO c10_definer' in dump
    psql(dump,target)
    runner=(root/'tests/postgres.py').read_text()
    owner=runner.split('owner_census = """',1)[1].split('"""',1)[0]
    tables=['sim.scenario','sim.assumption_set','sim.simulation_run','sim.impact_preview','pol.tracking_version',
            'ops.command_receipt','ops.occurrence','ops.evidence_artifact','ops.artifact_provenance','ops.artifact_typed_subject',
            'iam.scope_registry','iam.authority_grant','iam.authority_revision','iam.membership','pol.policy_version','aud.audit_record']
    rows="SELECT md5(string_agg(x,'|' ORDER BY x)) FROM ("+' UNION ALL '.join(
        f"SELECT '{t}:'||row_to_json(r)::text AS x FROM {t} r" for t in tables)+") q;"
    checks={'owner_acl_policy':(owner,None),'tracking_receipts_provenance':(rows,None),
        'fk_unvalidated_over_total':("SELECT count(*) FILTER (WHERE NOT convalidated)||'/'||count(*) FROM pg_constraint WHERE contype='f';",'0/686'),
        'privileged':("SELECT count(*) FROM pg_roles WHERE rolname LIKE 'c10_%' AND (rolsuper OR rolbypassrls);",'0'),
        'unprotected':("""SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='api' AND p.prosecdef AND
          (has_function_privilege('public',p.oid,'EXECUTE') OR NOT (coalesce(p.proconfig,'{}')::text[] @> ARRAY['search_path=pg_catalog, pg_temp']));""",'0'),
        'effects':("""SELECT (SELECT count(*) FROM ops.command_receipt WHERE committed_at IS NOT NULL)||'/'||(SELECT count(*) FROM ops.committed_effect_slot)
            ||'/'||(SELECT count(*) FROM ops.effect_binding)||'/'||(SELECT count(*) FROM ops.configuration_consumption_effect);""",'0/0/0/0')}
    for name,(q,want) in checks.items():
        before,after=[psql(q,d,trace=False) for d in (db,target)]
        print(name,before,after)
        assert before and before==after and (want is None or before==want)
    for q in ['SELECT count(*) FROM iam.principal','INSERT INTO pol.settings_adoption DEFAULT VALUES',
              'SELECT * FROM pol.tracking_version','SELECT * FROM sim.impact_preview',
              'SELECT pol.read_tracking_requirement(null,null,null,null)','SELECT pol.tracking_scope_fingerprint(null,null)']:
        psql('SET ROLE c10_app_writer; '+q,target,'permission denied')
    psql("SET ROLE c10_app_reader; SELECT * FROM api.workspaces('no-such-subject');",target,'subject is not verified in this transaction')
    psql("SET ROLE c10_app_reader; SELECT api.settings_append('x','{}'::jsonb,'{}'::jsonb);",target,'permission denied')
    marker="SELECT count(*),foundation.live_synthetic_marker() IS NULL FROM foundation.synthetic_isolation_marker;"
    assert psql(marker,db)=='1|f' and psql(marker,target)=='1|t'
    print('WITH owners restore, dead copied marker and restricted checks PASS')
    copy=json.loads(run('node','tests/b03-tr001-postgres.mjs','local',sock,target,'--restored'))
    assert copy['b03_tr001_postgres']=='pass' and copy['tests']['MC04-TR001-05-copy']['status']=='PASS'
    return copy['tests']

if __name__=='__main__':
    print('CODEX_LOCAL',shlex.join(['python3','-B',*sys.argv]),flush=True)
    for name in ['postgres','initdb','pg_ctl','pg_isready','psql','pg_dump']:
        assert os.access(bin_dir/name,os.X_OK)
        assert re.search(r'PostgreSQL\) 17\.12(?:\s|$)', run(name,'--version'))
    assert sys.argv[1:] and all(re.fullmatch('[a-z0-9]+',x) for x in sys.argv[1:])
    failed=[]
    for suite in sys.argv[1:]:
        with cluster() as sock:
            assert psql("SELECT current_user,current_setting('server_version_num'),current_setting('listen_addresses'),current_setting('unix_socket_permissions')")=='postgres|170012||0700'
            if suite=='k3':
                out=function_ownership(lambda sql,db='postgres':psql(sql,db,trace=False),root/'migrations')
                print(json.dumps(out,indent=1))
                assert not out['violations']
                ms={int(p.name[:3]):p.read_text() for p in Path('migrations').glob('*.sql')}
                assert b02_gates.check_function_ownership(b02_gates._governance(),ms)
                print('K-3 static and runtime PASS')
                continue
            db='b03_'+suite.replace('-','_')
            path='tests/'+('b02-configuration-engine' if suite=='config' else 'b03-'+suite)+'-postgres.mjs'
            assert Path(path).is_file() and db.isidentifier()
            psql('CREATE DATABASE '+db)
            migration=migration_sql(root/'migrations')
            psql(migration,db)
            print('ledger',psql('SELECT count(*), max(name) FROM foundation.migration',db))
            try:
                result=json.loads(run('node',path,'local',sock,db))
                if suite!='config':
                    assert result[db+'_postgres']=='pass' and not result['failed']
                if suite=='tr001':
                    psql(migration,db)
                    result['tests'].update(restore(db))
                    cases={k:v['status'] for k,v in result['tests'].items()}
                    assert cases==b02_gates.B03_CASES[suite]
                    print('TR-001 gate case map matches, including NOT_RUN:',[k for k,v in cases.items() if v=='NOT_RUN'])
                if suite=='config':
                    assert not result['configuration_engine_postgres']['failed']
            except subprocess.CalledProcessError:
                failed.append(suite)
    if failed:
        sys.exit('failed: '+str(failed))
