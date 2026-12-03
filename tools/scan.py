"""Scan the exact Git index or a named commit in an offline disposable container."""
import argparse, io, os, subprocess, sys, tarfile, tempfile
from pathlib import Path

IMAGE='ghcr.io/gitleaks/gitleaks@sha256:b5918eb91b8d2473cec722f066abb4352e4ffdc4ec9f4283ec143aba9ec9ebc4'
ROOT=Path(__file__).resolve().parents[1]
def scan(source):
    env={k:v for k,v in os.environ.items() if k not in ('DOCKER_HOST','DOCKER_CONTEXT','DOCKER_TLS','DOCKER_TLS_VERIFY','DOCKER_CERT_PATH')}
    return subprocess.run(['docker','--host=unix:///var/run/docker.sock','run','--rm','--pull=never','--network','none','-i','--entrypoint','sh',IMAGE,'-ec',
        'mkdir -m 700 /tmp/source; tar -xf - -C /tmp/source; exec gitleaks dir --no-banner --redact /tmp/source'],
        stdin=source,env=env,capture_output=True,text=True)

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--commit')
    parser.add_argument('--self-test',action='store_true')
    args=parser.parse_args()
    with tempfile.TemporaryFile() as stream:
        if args.self_test:
            from secrets import token_hex
            synthetic=('github_token = "gh'+'p_'+token_hex(18)+'"').encode()
            with tarfile.open(fileobj=stream,mode='w') as archive:
                member=tarfile.TarInfo('synthetic.txt');member.size=len(synthetic)
                archive.addfile(member,io.BytesIO(synthetic))
        else:
            tree=subprocess.check_output(['git','rev-parse','--verify',args.commit+'^{tree}'] if args.commit else ['git','write-tree'],cwd=ROOT,text=True).strip()
            subprocess.run(['git','archive','--format=tar',tree],cwd=ROOT,stdout=stream,check=True)
        stream.seek(0)
        result=scan(stream)
        sys.stderr.write(result.stderr)
        sys.stdout.write(result.stdout)
        status=result.returncode
        if args.self_test:
            if status!=1 or 'leaks found: 1' not in result.stderr+result.stdout:raise RuntimeError(f'expected synthetic detection, observed exit {status}')
            print('Synthetic scanner positive control detected')
            return 0
        return status
if __name__=='__main__':
    sys.exit(main())
