"""Disposable PG17 only. Separate the canonical catalog probe from the C15 contract fixtures."""
import hashlib
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[3]
ENV = {'PATH': os.environ['PATH'], 'LC_ALL':'C', 'TZ':'UTC'}


def run(*args, data=None, capture=False):
    result = subprocess.run(args, input=data, stdout=subprocess.PIPE if capture else None,
                            cwd=ROOT, env=ENV, check=True)
    return result.stdout


def psql(db, sql):
    return run('psql','-X','-qAt','-v','ON_ERROR_STOP=1','-h',sock,'-U','postgres','-d',db,
               data=sql.encode() if isinstance(sql,str) else sql, capture=True).decode().strip()


def canonical():
    psql('postgres', 'CREATE DATABASE m006_catalog')
    chain = run(sys.executable, '-B', 'tools/migrate.py', capture=True)
    print('migration input sha256', hashlib.sha256(chain).hexdigest(), flush=True)
    psql('m006_catalog', chain)
    # No fixture, synthetic marker or grant in this database.
    actual = psql('m006_catalog', """
      BEGIN READ ONLY;
      SELECT count(*), max(sequence) FROM foundation.migration;
      SELECT to_regclass('org.business') IS NOT NULL, to_regclass('org.business_entity') IS NOT NULL,
             to_regclass('org.reporting_group') IS NULL, to_regclass('org.group_membership') IS NULL;
      SELECT count(*) FROM pg_proc WHERE pronamespace='api'::regnamespace AND proname='change_group';
      SELECT count(*) FROM iam.grantable_action WHERE action_key='ChangeGroup';
      SELECT state FROM iam.grantable_action WHERE action_key='DefineConsolidationPerimeter';
      SELECT convalidated, pg_get_expr(conbin,conrelid) FROM pg_constraint
       WHERE conrelid='fin.consolidation_perimeter'::regclass AND conname='consolidation_perimeter_unadmitted';
      SELECT count(*) FROM fin.journal;
      COMMIT;
    """)
    print('catalog', repr(actual), flush=True)
    assert actual.splitlines() == ['100|100','t|t|t|t','0','0','HELD','t|false','0']
    print('PASS canonical 001–100, C15 absent, S12 HELD, validated CHECK(false), zero journals', flush=True)


def owners():
    # Use the existing static and runtime controls verbatim, with a fresh DB.
    sys.path.insert(0,str(ROOT/'tests'))
    from postgres import function_ownership
    import b02_gates
    files = sorted((ROOT/'migrations').glob('*.sql'))
    gov = b02_gates._governance()
    assert b02_gates.check_function_ownership(gov, {int(p.name[:3]):p.read_text() for p in files})
    print('PASS K-3 static',flush=True)
    report = function_ownership(lambda sql,db='postgres':psql(db,sql),ROOT/'migrations')
    assert b02_gates.check_function_ownership_receipt(report,gov,[p.name for p in files])
    print('PASS K-3 runtime and receipt',len(report['checked_migrations']),'migrations, violations',
          report['violations'],flush=True)


def check_db(name):
    actual = psql(name, """
      SELECT count(*) FROM pg_constraint WHERE NOT convalidated;
      SELECT count(*) FROM fixture.changes;
      SELECT count(*) FROM fixture.book;
      SELECT count(*) FROM fixture.book WHERE posted_units <> 37 OR posted_cost <> 60;
      SELECT count(*) FROM fixture.journal;
      SELECT count(*) FROM pg_namespace WHERE nspname IN ('api','org','fin','ops');
    """).splitlines()
    assert actual[0]=='0' and int(actual[1])>0 and int(actual[2])>0 and actual[3:]==['0','0','0'], actual
    print(name, 'changes', actual[1], 'frozen book rows',actual[2],'invalid FKs / changed balances / journals / app schemas = 0')
    items = []
    for table in ['business','groups','access','changes','book','journal']:
        items.append(psql(name, f"""SELECT coalesce(string_agg(row_to_json(t)::text,chr(10)
                    ORDER BY row_to_json(t)::text),'') FROM fixture.{table} t"""))
    return hashlib.sha256(b'\0'.join(t.encode() for t in items)).hexdigest()


def exercise():
    psql('postgres','CREATE DATABASE m006_vectors')
    psql('m006_vectors',(HERE/'fixtures.sql').read_bytes())
    run('node','--test','--test-reporter=spec',HERE/'vectors.test.mjs')
    before = check_db('m006_vectors')
    start = time.monotonic()
    dump = run('pg_dump','-h',sock,'-U','postgres','-d','m006_vectors',capture=True)
    psql('postgres','CREATE DATABASE m006_restored')
    psql('m006_restored',dump)
    restored = check_db('m006_restored')
    print('dump and restore seconds',round(time.monotonic()-start,3))
    print('six-table SHA-256 before and after restore',before,restored,flush=True)
    assert before == restored
    run('node',HERE/'replay.mjs')
    assert check_db('m006_restored') == before
    print('PASS restore, as-of history and exact replay without extra rows')


if __name__ == '__main__':
    if not __debug__ or os.getuid()==0 or sys.argv[1:] not in ([], ['--catalog'], ['--vectors'], ['--k3']):
        sys.exit('use python3 -B run.py [--catalog | --vectors | --k3] as a non-root user')
    os.umask(0o077)
    for program in ('postgres','initdb','pg_ctl','psql','pg_dump'):
        assert shutil.which(program)
        version = run(program,'--version',capture=True).decode().strip()
        print(version)
        assert ' 17.12 ' in version
    with tempfile.TemporaryDirectory(prefix='m006-',dir='/tmp') as tmp:
        sock, data = Path(tmp)/'socket', Path(tmp)/'db'
        sock.mkdir(mode=0o700)
        run('initdb','-D',data,'-U','postgres','--auth-local=trust','--auth-host=reject','--no-locale','-E','UTF8',capture=True)
        for d in [Path(tmp), data, sock]:
            assert d.stat().st_uid == os.getuid() and d.stat().st_mode & 0o777 == 0o700
        try:
            run('pg_ctl','-D',data,'-l',Path(tmp)/'server.log','-o',
                f"-c listen_addresses='' -c unix_socket_directories={sock} -c unix_socket_permissions=0700",'-w','start')
            ENV['M006_SOCKET'] = str(sock)
            proof = psql('postgres', """SELECT current_user,current_setting('server_version_num'),
                     current_setting('listen_addresses'),current_setting('unix_socket_permissions'),3*7""")
            print('isolated preflight',proof,flush=True)
            assert proof=='postgres|170012||0700|21'
            if sys.argv[1:] in ([], ['--catalog']):
                canonical()
            if sys.argv[1:] in ([], ['--k3']):
                owners()
            if sys.argv[1:] in ([], ['--vectors']):
                exercise()
        finally:
            if (data/'postmaster.pid').exists():
                run('pg_ctl','-D',data,'-w','-m','fast','stop')
    assert not Path(tmp).exists()
    print('PASS disposable cluster removed')
