import os, pathlib, subprocess, tempfile, shlex, re
P=pathlib.Path
uid=os.getuid()
assert uid!=0 and os.geteuid()==uid
b=P(os.getenv('CORE10_PG_BIN') or (P.home()/'.core10/pg17-bin').read_text().strip())
assert b.is_absolute() and b.is_dir()
env={'PATH':str(b)+':/usr/bin:/bin','LC_ALL':'C','TZ':'UTC'}
print('CODEX_LOCAL uid',uid,'bin',b)
def call(*args):
    print('+',shlex.join(map(str,args)),flush=True)
    r=subprocess.run(args,env=env,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True)
    print(r.stdout,end='')
    print('exit',r.returncode,flush=True)
    r.check_returncode()
    return r.stdout.strip()
for tool in ['initdb','postgres','pg_ctl','pg_isready','psql','pg_dump']:
    assert os.access(b/tool,os.X_OK) and (b/tool).is_file(), tool
    assert re.search(r'PostgreSQL\) 17\.12(?:\s|$)',call(tool,'--version')), tool
os.umask(0o077)
with tempfile.TemporaryDirectory(prefix='tr02-',dir='/tmp') as tmp:
    data=P(tmp)/'data'
    sock=P(tmp)/'socket'
    sock.mkdir(mode=0o700)
    call('initdb','-D',data,'-U','postgres','--auth-local=trust','--auth-host=reject','--no-locale','-E','UTF8')
    for d in [P(tmp),data,sock]:
        assert d.stat().st_uid==uid and d.stat().st_mode&0o777==0o700, d
    try:
        call('pg_ctl','-D',data,'-l',P(tmp)/'log','-o',f"-c listen_addresses='' -c unix_socket_directories={sock} -c unix_socket_permissions=0700",'-w','start')
        pid=int((data/'postmaster.pid').read_text().splitlines()[0])
        assert P(f'/proc/{pid}').stat().st_uid==uid
        print('postmaster',pid,'owner uid',uid)
        connect=['-h',sock,'-U','postgres','-d','postgres']
        call('pg_isready',*connect)
        result=call('psql','-X','-v','ON_ERROR_STOP=1',*connect,'-Atc',"SELECT current_user,current_setting('server_version_num'),current_setting('listen_addresses'),current_setting('unix_socket_permissions'),3*7;")
        assert result=='postgres|170012||0700|21', result
    finally:
        if (data/'postmaster.pid').exists():
            call('pg_ctl','-D',data,'-w','-m','fast','stop')
    assert not (data/'postmaster.pid').exists()
assert not P(tmp).exists()
print('PASS MC04-ENV-ROOTLESS-r1, disposable cluster removed')
