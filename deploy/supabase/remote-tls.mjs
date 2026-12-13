// Verified TLS for the Protected DEV database connection (Q03). The batch path (apply-simple.mjs --remote, run only by
// .github/workflows/protected-dev-db-apply.yml) trusts exactly one certificate authority: the Supabase Root 2021 CA in
// supabase-root-2021-ca.crt (sha256 fingerprint 80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA,
// the same CA the Worker's Hyperdrive origin already verifies the project's session pooler against with verify-full, docs/B02_PROTECTED_DEV_RELEASE.md
// section 3). The server certificate must chain to it and name the host connected to; there is no option, variable or fallback that
// weakens this (no require-only mode, no disabled certificate check, no plaintext retry). A server that fails the check gets no startup message,
// no password exchange and no SQL. Self-test: deploy/supabase/remote-tls-test.mjs; rehearsal on PostgreSQL: deploy/release-check.py.
import net from 'node:net';
import tls from 'node:tls';

export const SUPABASE_CA = new URL('./supabase-root-2021-ca.crt', import.meta.url);

export function verifiedTls(ca, host) {
  if (typeof host !== 'string' || !/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/.test(host) || net.isIP(host))
    throw new Error('verified TLS needs a DNS host name (not an address)');
  if (typeof ca !== 'string' || !/^-----BEGIN CERTIFICATE-----\n[\s\S]+\n-----END CERTIFICATE-----\n$/.test(ca))
    throw new Error('verified TLS needs a PEM certificate authority');
  return Object.freeze({ ca, rejectUnauthorized: true, servername: host, checkServerIdentity: tls.checkServerIdentity, minVersion: 'TLSv1.2' });
}
