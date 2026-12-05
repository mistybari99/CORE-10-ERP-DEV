"""Exercise one disposable GoTrue instance on the PostgreSQL fixture's loopback."""
import json
import os
import secrets
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory
import time

from session_browser import exercise_session_shell
from settings_e2e_browser import exercise_settings_flow
from migrate import migration_sql

AUTH_IMAGE = "supabase/gotrue@sha256:85c8323c05854ba911a8b2968c513e7e1b4cf7ebf75a30124ae923e7127cf01f"
NODE_IMAGE = "node@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530"
ORIGIN = "http://127.0.0.1:9999"


def verify_provider(root, docker, cid, socket_dir, psql):
    env = {"PATH": os.environ["PATH"]}
    def run(args, **options):
        return subprocess.run(args, capture_output=True, text=True, env=env, **options)

    mode = run([*docker, "inspect", "-f", "{{.HostConfig.NetworkMode}}", cid], check=True)
    assert mode.stdout.strip() == "none" and psql("SHOW listen_addresses;") == ""
    psql("CREATE DATABASE b02_provider_review")
    psql(migration_sql(root / "migrations"), db="b02_provider_review")
    psql("CREATE DATABASE b02_provider_availability")
    psql(migration_sql(root / "migrations"), db="b02_provider_availability")
    psql("CREATE DATABASE b02_settings_e2e")
    psql(migration_sql(root / "migrations"), db="b02_settings_e2e")
    psql("CREATE ROLE b02_auth LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;")
    psql("CREATE DATABASE b02_auth OWNER b02_auth;")
    psql("CREATE SCHEMA auth AUTHORIZATION b02_auth; ALTER ROLE b02_auth IN DATABASE b02_auth SET search_path=auth;",
         db="b02_auth")
    assert psql("SELECT has_schema_privilege('b02_auth','iam','USAGE') OR "
                "has_table_privilege('b02_auth','ops.command_receipt','INSERT');") == "f"

    name = "core10-fixture-auth-" + secrets.token_hex(8)
    shared = ["--pull=never", "--network", "container:" + cid, "--log-driver", "none",
              "--mount", f"type=bind,src={socket_dir},dst=/var/run/postgresql,readonly"]
    settings = {
        "GOTRUE_API_HOST": "127.0.0.1", "GOTRUE_API_PORT": "9999", "API_EXTERNAL_URL": ORIGIN,
        "GOTRUE_SITE_URL": ORIGIN, "GOTRUE_JWT_ISSUER": ORIGIN, "GOTRUE_JWT_AUD": "authenticated",
        "GOTRUE_JWT_DEFAULT_GROUP_NAME": "authenticated", "GOTRUE_DB_DRIVER": "postgres",
        "DATABASE_URL": "postgres://b02_auth@/b02_auth?host=/var/run/postgresql&search_path=auth",
        "GOTRUE_EXTERNAL_EMAIL_ENABLED": "true", "GOTRUE_MAILER_AUTOCONFIRM": "true",
    }
    flags = [option for key, value in settings.items() for option in ("-e", key + "=" + value)]
    # Feed the ephemeral signing material directly to the provider's stdin.
    # Neither Docker config/arguments nor any test logs contain replayable secrets.
    key = run(["node", "-e", """
        const { generateKeyPairSync } = require('node:crypto');
        const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
        const jwk = privateKey.export({ format: 'jwk' });
        process.stdout.write(JSON.stringify([{ ...jwk, kid: 'fixture', alg: 'ES256', use: 'sig', key_ops: ['sign'] }]));
    """], check=True).stdout
    entry = "IFS= read -r GOTRUE_JWT_KEYS && IFS= read -r GOTRUE_JWT_SECRET && " \
            "export GOTRUE_JWT_KEYS GOTRUE_JWT_SECRET && exec auth"
    args = [*docker, "run", "--rm", "-i", "--name", name, *shared, *flags, "--entrypoint", "/bin/sh",
            AUTH_IMAGE, "-c", entry]
    with subprocess.Popen(args, env=env, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL,
                          stderr=subprocess.DEVNULL, text=True) as service:
        try:
            service.stdin.write(key + "\n" + secrets.token_hex(32) + "\n")
            service.stdin.close()
            deadline = time.monotonic() + 25
            while time.monotonic() < deadline:
                if service.poll() is not None:
                    raise RuntimeError("local GoTrue failed to start")
                response = run([*docker, "exec", name, "wget", "-Y", "off", "-q", "-O", "-", ORIGIN + "/health"])
                if response.returncode == 0:
                    assert json.loads(response.stdout)["version"].lstrip("v") == "2.199.0"
                    break
                time.sleep(.2)
            else:
                raise RuntimeError("local GoTrue health check timed out")

            # Only repository source, dependencies and the disposable socket are visible.
            mounts = []
            for path in ("src", "web", "node_modules", "package.json", "tests/provider-session.mjs",
                         "tests/provider-review.mjs", "tests/platform-review.mjs",
                         "tests/provider-availability.mjs", "tests/resolve-authority-provider.mjs", "tests/activation-policy.mjs",
                         "tests/settings-e2e-provider.mjs", "tests/lib-settings-flow.mjs", "tests/lib-pg-fixtures.mjs"):
                mounts.extend(["--mount", f"type=bind,src={root/path},dst=/project/{path},readonly"])
            with TemporaryDirectory(prefix="core10-session-browser-") as tmp:
                credentials = {kind: {"email": "qa-" + secrets.token_hex(12) + "@example.test","password": secrets.token_hex(32)}
                               for kind in ("ordinary","restricted")}
                args = [*docker, "run", "--rm", "-i", *shared, *mounts,
                        "--mount", f"type=bind,src={tmp},dst=/session-browser",
                        "-w", "/project", NODE_IMAGE, "node", "tests/provider-session.mjs"]
                with subprocess.Popen(args, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True) as result:
                    result.stdin.write(json.dumps(credentials))
                    result.stdin.close()
                    result.stdin = None
                    browser_passed = exercise_session_shell(Path(tmp), result, credentials)
                    stdout, stderr = result.communicate(timeout=12)
            if result.returncode:
                # The test supplies a named stage; never print SDK/HTTP payloads.
                stage = next((s for s in stderr.splitlines()
                              if s.startswith("S05C-0470 failed at ") and s.replace("-", "").replace(" ", "").isalnum()), "")
                raise RuntimeError(stage or "local provider verification failed")
            assert browser_passed
            evidence = json.loads(stdout)
            evidence["settings_e2e"] = run_settings_e2e(shared, mounts, env, docker)
            assert evidence["tested"] == "S05C-0470"
            assert evidence["platform_review"] == {"current": True, "after_logout": False, "business_effects": 0}
            assert evidence["held_browser"] == {"checked": True, "business_effects": 0}
            return {**evidence, "provider_image": AUTH_IMAGE, "node_image": NODE_IMAGE,
                    "provider_version": "2.199.0", "network": "isolated PostgreSQL loopback and Unix socket"}
        finally:
            run([*docker, "rm", "-f", name])


def run_settings_e2e(shared, mounts, env, docker):
    """CP07: the real-provider settings workflow (restricted DB role + composed runtime + real GoTrue sign-in + Chromium)."""
    users = ("proposer", "requester", "rev1", "rev2", "publisher", "adopter", "revoker", "outsider")
    with TemporaryDirectory(prefix="core10-settings-e2e-") as tmp:
        credentials = {u: {"email": "qa-" + secrets.token_hex(12) + "@example.test", "password": secrets.token_hex(32)} for u in users}
        args = [*docker, "run", "--rm", "-i", *shared, *mounts, "--mount", f"type=bind,src={tmp},dst=/session-browser",
                "-w", "/project", NODE_IMAGE, "node", "tests/settings-e2e-provider.mjs"]
        with subprocess.Popen(args, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True) as node:
            node.stdin.write(json.dumps(credentials))
            node.stdin.close()
            node.stdin = None
            try:
                browser = exercise_settings_flow(Path(tmp), node, credentials)
            finally:
                (Path(tmp) / "done").touch()
            stdout, stderr = node.communicate(timeout=60)
    if node.returncode:
        stage = next((l for l in stderr.splitlines() if l.startswith("B02-CP07-E2E failed at ") and l.replace("-", "").replace(" ", "").isalnum()), "")
        raise RuntimeError(stage or "settings workflow verification failed")
    assert browser
    result = json.loads(stdout)
    assert result["tested"] == "B02-CP07-E2E" and result["real_provider_sessions"] and result["application_role_restricted"]
    return {**result, "browser": browser}
