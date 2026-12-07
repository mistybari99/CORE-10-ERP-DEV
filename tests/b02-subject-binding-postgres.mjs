// M040 verified-subject binding (migration 040) on real PostgreSQL, through ACTUAL restricted LOGIN roles.
//   local <unix-socket-dir> <database>: compatibility stage (no key pinned: unchanged behaviour), then the database owner pins a SYNTHETIC
//     ES256 key (a throwaway key generated here; never a real provider key) and every api.* entry point that takes a subject refuses
//     unless the same transaction bound a provider-signed token for exactly that subject. Negative tokens, impersonation, cross-transaction
//     replay, retired keys, role safety, immutability, the TypeScript runtime in binding mode, and the database-side ES256 verifier against
//     node:crypto vectors.
//   operational <host> <database> (release-check; PGPORT, user postgres = the non-superuser migration owner): the shipped state of an\n//     operational-shaped database, read from the privilege catalog.
// SYNTHETIC principals, tenants and keys in a throwaway database; nothing here is real identity.
import assert from 'node:assert/strict';
import {generateKeyPairSync, randomUUID as uuid, randomBytes, sign as cryptoSign} from 'node:crypto';
import postgres from 'postgres';
import {SignJWT, importJWK} from 'jose';
import {DAY, seedPlan, world} from './lib-settings-flow.mjs';

const [mode, hostOrSocket, database] = process.argv.slice(2);
const results = {};
const err = async p => { try { await p; return 'OK'; } catch (e) { return e.code ?? String(e.message); } };
const why = async p => { try { await p; return 'OK'; } catch (e) { return e.code === '42501' ? (e.detail ?? e.message) : `${e.code}:${e.message}`; } };

if (mode === 'operational') {
    // The hosted image as its non-superuser migration owner. Privileges are read from the catalog (the owner cannot necessarily assume the
    // runtime roles, and a refused SET ROLE must not count as a refused write).
    const owner = postgres({host: hostOrSocket, user: 'postgres', database, max: 1, onnotice: () => {}});
    try {
        const [me] = await owner`SELECT rolsuper FROM pg_roles WHERE rolname=current_user`;
        assert.equal(me.rolsuper, false);
        const [s] = await owner`SELECT iam.subject_verification_required() AS r, (SELECT count(*)::int FROM iam.subject_trust_key) AS keys,
                                       (SELECT count(*)::int FROM iam.subject_binding) AS bindings,
                                       (SELECT bool_and(relrowsecurity AND relforcerowsecurity) FROM pg_class WHERE oid IN ('iam.subject_trust_key'::regclass,'iam.subject_binding'::regclass)) AS rls`;
        const [p] = await owner`WITH r(role) AS (SELECT rolname::text FROM pg_roles WHERE rolname IN ('c10_app_writer','c10_app_reader','c10_runtime','c10_definer'))
            SELECT (SELECT count(*)::int FROM r, unnest(ARRAY['INSERT','UPDATE','DELETE','TRUNCATE']) AS k(p) WHERE has_table_privilege(r.role,'iam.subject_trust_key',k.p)) AS key_writes,
                   (SELECT count(*)::int FROM r, unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE']) AS k(p) WHERE r.role<>'c10_definer' AND (has_table_privilege(r.role,'iam.subject_binding',k.p) OR has_table_privilege(r.role,'iam.subject_trust_key',k.p))) AS app_table_access,
                   (SELECT array_agg(r.role ORDER BY r.role) FROM r WHERE r.role IN ('c10_app_writer','c10_app_reader') AND has_function_privilege(r.role,'api.bind_subject(text)','EXECUTE')) AS bind_callers,
                   (SELECT count(*)::int FROM pg_proc WHERE oid IN ('api.bind_subject(text)'::regprocedure,'api._require_verified_subject(text)'::regprocedure,'iam.p256_verify(bytea,bytea,bytea,bytea)'::regprocedure)
                       AND (proacl IS NULL OR EXISTS (SELECT 1 FROM aclexplode(proacl) a WHERE a.grantee=0))) AS public_execute,
                   (SELECT count(*)::int FROM r WHERE r.role<>'c10_definer' AND has_function_privilege(r.role,'api._require_verified_subject(text)','EXECUTE')) AS app_guard_execute`;
        results.compatibility_stage = !s.r;
        results.keys_pinned = s.keys;
        results.bindings = s.bindings;
        results.forced_rls = s.rls;
        results.runtime_key_writes = p.key_writes;
        results.app_table_access = p.app_table_access;
        results.bind_callers = p.bind_callers;
        results.public_execute = p.public_execute;
        results.app_guard_execute = p.app_guard_execute;
        process.stdout.write(JSON.stringify(results) + '\n');
    } finally { await owner.end(); }
    process.exit(0);
}

assert.equal(mode, 'local');
const socketDir = hostOrSocket;
const admin = postgres({host: socketDir, user: 'postgres', database, max: 4, onnotice: () => {}});
const run = uuid().slice(0, 8), W = 'c10_sb_w_' + run, R = 'c10_sb_r_' + run;
await admin.unsafe(`CREATE ROLE ${W} LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE IN ROLE c10_app_writer`);
await admin.unsafe(`CREATE ROLE ${R} LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE IN ROLE c10_app_reader`);
const w = postgres({host: socketDir, user: W, database, max: 2, onnotice: () => {}});
const rd = postgres({host: socketDir, user: R, database, max: 1, onnotice: () => {}});
try {
    const P = {maker: uuid(), owner: uuid(), staff: uuid(), outsider: uuid()};
    const PLAN = uuid(), ACTION = 'approval_settings.read';
    await seedPlan(admin, P, PLAN);
    const A = await world(admin, P, PLAN, 'sb', ['owner', 'staff']);
    await A.grant('owner', ACTION);
    const ownerSub = 'synthetic-owner', staffSub = 'synthetic-staff';

    // ---- 0. ES256 verifier in the database against node:crypto (valid, flipped signature bit, flipped message bit, wrong key) ----
    {
        let good = 0, forged = 0; const N = 24;
        for (let i = 0; i < N; i++) {
            const {privateKey, publicKey} = generateKeyPairSync('ec', {namedCurve: 'P-256'});
            const other = generateKeyPairSync('ec', {namedCurve: 'P-256'}).publicKey.export({format: 'jwk'});
            const j = publicKey.export({format: 'jwk'}), x = Buffer.from(j.x, 'base64url'), y = Buffer.from(j.y, 'base64url');
            const msg = randomBytes(1 + i * 13), sig = cryptoSign('sha256', msg, {key: privateKey, dsaEncoding: 'ieee-p1363'});
            const badSig = Buffer.from(sig); badSig[(i * 7) % 64] ^= 1 << (i % 8);
            const badMsg = Buffer.from(msg); badMsg[msg.length - 1] ^= 0x80;
            const [r] = await admin`SELECT iam.p256_verify(${msg},${sig},${x},${y}) AS ok, iam.p256_verify(${msg},${badSig},${x},${y}) AS a,
                                           iam.p256_verify(${badMsg},${sig},${x},${y}) AS b,
                                           iam.p256_verify(${msg},${sig},${Buffer.from(other.x, 'base64url')},${Buffer.from(other.y, 'base64url')}) AS c`;
            good += r.ok ? 1 : 0; forged += [r.a, r.b, r.c].filter(Boolean).length;
        }
        const n = 115792089210356248762697446949407573529996955224135760342422259061068512044369n;
        const hex = v => Buffer.from(v.toString(16).padStart(64, '0'), 'hex');
        const {publicKey} = generateKeyPairSync('ec', {namedCurve: 'P-256'}); const j = publicKey.export({format: 'jwk'});
        const x = Buffer.from(j.x, 'base64url'), y = Buffer.from(j.y, 'base64url');
        // Off-curve probe: flip the lowest bit of y (always a different y; the other on-curve y for this x is p - y, never y ^ 1).
        // The earlier probe set the last byte to 7, which left the point ON the curve whenever y already ended in 0x07 (1 run in 256).
        const yOff = Buffer.from(y); yOff[31] ^= 1;
        const [e] = await admin`SELECT iam.p256_verify('\\x00',${Buffer.concat([hex(0n), hex(1n)])},${x},${y}) AS r0,
                                       iam.p256_verify('\\x00',${Buffer.concat([hex(n), hex(1n)])},${x},${y}) AS rn,
                                       iam.p256_verify('\\x00',${Buffer.concat([hex(1n), hex(0n)])},${x},${y}) AS s0,
                                       iam.p256_on_curve(${x},${y}) AS on, iam.p256_on_curve(${x},${yOff}) AS off`;
        results.es256_verifier = {valid_accepted: `${good}/${N}`, forged_accepted: forged, r_zero: e.r0, r_equal_n: e.rn, s_zero: e.s0,
                                  point_on_curve: e.on, point_off_curve: e.off};
    }

    // ---- 1. compatibility stage: nothing pinned, behaviour unchanged ----
    results.compatibility = {
        required: (await admin`SELECT iam.subject_verification_required() AS r`)[0].r,
        unbound_workspaces: (await w`SELECT count(*)::int AS n FROM api.workspaces(${ownerSub})`)[0].n,
        unbound_authorize: await err(w.begin(tx => tx`SELECT * FROM api.authorize(${ownerSub},${A.T}::uuid,${A.R}::uuid,${ACTION})`)),
        bind: await why(w.begin(tx => tx`SELECT * FROM api.bind_subject('a.b.c')`)),
    };

    // ---- 2. role safety and key immutability ----
    const {privateKey: kPriv, publicKey: kPub} = generateKeyPairSync('ec', {namedCurve: 'P-256'});
    const pub = kPub.export({format: 'jwk'}), signKey = await importJWK({...kPriv.export({format: 'jwk'}), alg: 'ES256'}, 'ES256');
    const ISS = 'https://synthetic-idp.invalid/auth/v1', AUD = 'authenticated', KID = 'sk-' + run;
    const X = Buffer.from(pub.x, 'base64url'), Y = Buffer.from(pub.y, 'base64url');
    const insertKey = (sql, {kid = KID, x = X, y = Y, state = 'ACTIVE'} = {}) =>
        sql`INSERT INTO iam.subject_trust_key (issuer,audience,kid,algorithm,public_x,public_y,state,pinned_at) VALUES (${ISS},${AUD},${kid},'ES256',${x},${y},${state},'2000-01-01') RETURNING id`;
    const asRole = (role, f) => err(admin.begin(async tx => { await tx.unsafe(`SET LOCAL ROLE ${role}`); await f(tx); }));
    results.role_safety = {
        writer_pins_key: await err(insertKey(w)),
        reader_pins_key: await err(insertKey(rd)),
        definer_pins_key: await asRole('c10_definer', tx => insertKey(tx)),
        writer_reads_keys: await err(w`SELECT 1 FROM iam.subject_trust_key`),
        writer_writes_binding: await err(w`INSERT INTO iam.subject_binding (id,xact_id,subject,session_id,trust_key_id,token_digest,expires_at,bound_at) VALUES (${uuid()},'0','x',${uuid()},${uuid()},${'a'.repeat(64)},now(),now())`),
        reader_reads_bindings: await err(rd`SELECT 1 FROM iam.subject_binding`),
        writer_becomes_definer: await err(w`SET ROLE c10_definer`),
        writer_calls_guard: await err(w`SELECT api._require_verified_subject('x')`),
        writer_calls_verifier: await err(w`SELECT iam.p256_verify('\\x00','\\x00','\\x00','\\x00')`),
        off_curve_key: await err(insertKey(admin, {kid: 'off', y: Buffer.from(Y).fill(1, 30)})),
        pinned_retired: await err(insertKey(admin, {kid: 'ret', state: 'RETIRED'})),
    };
    const [{id: keyId}] = await insertKey(admin);
    const [pinned] = await admin`SELECT pinned_at > now() - interval '1 minute' AS stamped FROM iam.subject_trust_key WHERE id=${keyId}`;
    results.key_immutability = {
        pinned_at_server_stamped: pinned.stamped,
        change_issuer: await err(admin`UPDATE iam.subject_trust_key SET issuer='https://other.invalid' WHERE id=${keyId}`),
        change_point: await err(admin`UPDATE iam.subject_trust_key SET public_x=${Y}, public_y=${X} WHERE id=${keyId}`),
        delete: await err(admin`DELETE FROM iam.subject_trust_key WHERE id=${keyId}`),
        truncate: await err(admin`TRUNCATE iam.subject_trust_key CASCADE`),
        // One identity provider per database (bindings and principals carry no issuer).
        second_issuer: await err(admin`INSERT INTO iam.subject_trust_key (issuer,audience,kid,algorithm,public_x,public_y) VALUES ('https://staging-idp.invalid/auth/v1',${AUD},'k2','ES256',${X},${Y})`),
        second_audience: await err(admin`INSERT INTO iam.subject_trust_key (issuer,audience,kid,algorithm,public_x,public_y) VALUES (${ISS},'other','k3','ES256',${X},${Y})`),
        same_issuer_rotation_key: await err(admin.begin(async tx => {
            await tx`INSERT INTO iam.subject_trust_key (issuer,audience,kid,algorithm,public_x,public_y) VALUES (${ISS},${AUD},'k4','ES256',${X},${Y})`;
            throw Object.assign(new Error('rollback'), {code: 'OK'}); })),
    };

    // ---- 3. verified-only stage ----
    const token = async ({sub = ownerSub, sid = uuid(), iss = ISS, aud = AUD, exp = '5m', header = {alg: 'ES256', kid: KID}, claims = {}, key = signKey, iat = true} = {}) => {
        let j = new SignJWT({session_id: sid, ...claims}).setProtectedHeader(header).setIssuer(iss).setAudience(aud).setSubject(sub);
        if (exp !== null) j = j.setExpirationTime(exp);
        if (iat) j = j.setIssuedAt();
        return j.sign(key);
    };
    const bindThen = (tok, f) => w.begin(async tx => { await tx`SELECT * FROM api.bind_subject(${tok})`; return f(tx); });
    const T0 = await token();
    results.verified = {required: (await admin`SELECT iam.subject_verification_required() AS r`)[0].r};

    // Every api function that takes p_subject refuses an unbound but otherwise authorized subject, at the binding guard.
    const fns = await admin`SELECT p.oid::regprocedure::text AS sig, p.proname, p.proargnames AS names, (SELECT array_agg(format_type(t,NULL) ORDER BY o) FROM unnest(p.proargtypes::oid[]) WITH ORDINALITY u(t,o)) AS types
                            FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='api' AND 'p_subject'=ANY(p.proargnames) ORDER BY 1`;
    const argFor = (name, type) => name === 'p_subject' ? ownerSub : name === 'p_tenant' ? A.T : name === 'p_scope' ? A.R : name === 'p_action' || name === 'p_action_key' ? ACTION
        : name === 'p_kind' ? 'SUSPEND' : name === 'p_decision' ? 'APPROVE' : name === 'p_currency' ? 'BDT' : name === 'p_amount' ? '1' : name === 'p_effect_digest' ? 'a'.repeat(64)
        : type === 'uuid' ? uuid() : type === 'text' ? 'x' : type === 'jsonb' ? {} : type === 'boolean' ? 'false' : type === 'integer' ? '2'
        : type === 'timestamp with time zone' ? new Date().toISOString() : type === 'uuid[]' ? '{}' : null;
    // A function that refuses its input BEFORE reaching the guard must refuse identically when the subject IS bound: that refusal
    // does not depend on the subject (it never read p_subject).
    const callAs = async (f, args, tok) => {
        const sqlText = `SELECT * FROM api.${f.proname}(${f.types.map((t, i) => `$${i + 1}::${t}`).join(',')})`;
        try { await admin.begin(async tx => { await tx`SET LOCAL ROLE c10_definer`; if (tok) await tx`SELECT * FROM api.bind_subject(${tok})`; await tx.unsafe(sqlText, args); }); return 'OK'; }
        catch (e) { return e.code === '42501' && e.message === 'subject is not verified in this transaction' ? 'GUARD' : `${e.code}:${e.message}`; }
    };
    let atGuard = 0; const beforeGuard = {}, notCovered = {};
    for (const f of fns) {
        const args = f.names.slice(0, f.types.length).map((n, i) => argFor(n, f.types[i]));
        const u = await callAs(f, args, null);
        if (u === 'GUARD') { atGuard++; continue; }
        const b = await callAs(f, args, T0);
        if (u === b && u !== 'OK') beforeGuard[f.proname] = u; else notCovered[f.sig] = {unbound: u, bound: b};
    }
    results.verified.subject_functions = fns.length;
    results.verified.refused_at_guard = atGuard;
    results.verified.input_refused_before_subject_use = beforeGuard;
    results.verified.not_covered = notCovered;
    results.verified.unbound_workspaces_writer = await err(w`SELECT * FROM api.workspaces(${ownerSub})`);
    results.verified.unbound_workspaces_reader = await err(rd`SELECT * FROM api.workspaces(${ownerSub})`);

    // Bound positives (writer and reader), and the decision is recorded for the bound subject.
    const started = Date.now();
    results.verified.bound_workspaces = (await bindThen(T0, tx => tx`SELECT count(*)::int AS n FROM api.workspaces(${ownerSub})`))[0].n;
    results.verified.bind_under_2s = Date.now() - started < 2000;
    results.verified.bound_reader = (await rd.begin(async tx => { await tx`SELECT * FROM api.bind_subject(${T0})`; return tx`SELECT count(*)::int AS n FROM api.workspaces(${ownerSub})`; }))[0].n;
    results.verified.bound_authorize = (await bindThen(T0, tx => tx`SELECT * FROM api.authorize(${ownerSub},${A.T}::uuid,${A.R}::uuid,${ACTION})`)).length;
    results.verified.bound_but_no_grant = await err(bindThen(await token({sub: staffSub}), tx => tx`SELECT * FROM api.authorize(${staffSub},${A.T}::uuid,${A.R}::uuid,${ACTION})`));
    results.verified.impersonation = await err(bindThen(await token({sub: staffSub}), tx => tx`SELECT * FROM api.authorize(${ownerSub},${A.T}::uuid,${A.R}::uuid,${ACTION})`));
    results.verified.replay_next_transaction = await err((async () => { await bindThen(T0, () => null); return w.begin(tx => tx`SELECT * FROM api.workspaces(${ownerSub})`); })());
    results.verified.same_token_new_transaction = (await bindThen(T0, tx => tx`SELECT count(*)::int AS n FROM api.workspaces(${ownerSub})`))[0].n;
    results.verified.autocommit_bind_then_call = await err((async () => { await w`SELECT * FROM api.bind_subject(${T0})`; return w`SELECT * FROM api.workspaces(${ownerSub})`; })());
    const [audit] = await admin`SELECT count(*)::int AS n, bool_and(token_digest ~ '^[0-9a-f]{64}$') AS digest_only, bool_and(trust_key_id=${keyId}) AS key,
                                       bool_and(subject IN (${ownerSub},${staffSub})) AS subj FROM iam.subject_binding`;
    results.verified.audit = {rows_positive: audit.n > 0, digest_only: audit.digest_only, key: audit.key, subjects: audit.subj,
        token_text_stored: (await admin`SELECT count(*)::int AS n FROM iam.subject_binding b WHERE b.token_digest=${T0}`)[0].n};
    results.verified.binding_update = await err(admin`UPDATE iam.subject_binding SET subject='x'`);
    results.verified.binding_delete = await err(admin`DELETE FROM iam.subject_binding`);

    // Refused tokens: every one 42501 at bind time, reason in DETAIL.
    const {privateKey: otherPriv} = generateKeyPairSync('ec', {namedCurve: 'P-256'});
    const otherKey = await importJWK({...otherPriv.export({format: 'jwk'}), alg: 'ES256'}, 'ES256');
    const [h, p, s] = T0.split('.');
    const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
    const claimsOf = JSON.parse(Buffer.from(p, 'base64url'));
    const now = Math.floor(Date.now() / 1000);
    const resign = async (headerObj, payloadRaw) => {           // ES256 over arbitrary bytes (duplicate members etc.)
        const input = b64(headerObj) + '.' + Buffer.from(payloadRaw).toString('base64url');
        return input + '.' + cryptoSign('sha256', Buffer.from(input), {key: kPriv, dsaEncoding: 'ieee-p1363'}).toString('base64url');
    };
    const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    const nonCanonical = sig => {                                 // 64 bytes -> 86 chars; the last carries 2 data bits and 4 zero bits
        const v = sig.slice(0, -1) + B64[B64.indexOf(sig.at(-1)) | 1];
        assert.ok(v !== sig && Buffer.from(v, 'base64url').equals(Buffer.from(sig, 'base64url')));
        return v;
    };
    const flip = t => { const b = Buffer.from(t.split('.')[2], 'base64url'); b[5] ^= 1; return t.split('.').slice(0, 2).join('.') + '.' + b.toString('base64url'); };
    const bad = {
        expired: await token({exp: now - 10}),
        not_yet_valid: await token({claims: {nbf: now + 600}}),
        issued_in_future: await resign({alg: 'ES256', kid: KID}, JSON.stringify({...claimsOf, iat: now + 600})),
        lifetime_over_24h: await token({exp: '25h'}),
        no_exp: await token({exp: null}),
        wrong_issuer: await token({iss: 'https://evil.invalid'}),
        wrong_audience: await token({aud: 'other'}),
        audience_array_without: await token({aud: ['other', 'more']}),
        alg_none: b64({alg: 'none', kid: KID}) + '.' + p + '.',
        alg_hs256: b64({alg: 'HS256', kid: KID}) + '.' + p + '.' + s,
        alg_es384_label: await resign({alg: 'ES384', kid: KID}, Buffer.from(p, 'base64url')),
        embedded_jwk: await resign({alg: 'ES256', kid: KID, jwk: pub}, Buffer.from(p, 'base64url')),
        crit_header: await resign({alg: 'ES256', kid: KID, crit: ['exp']}, Buffer.from(p, 'base64url')),
        unknown_kid: await token({header: {alg: 'ES256', kid: 'nope'}}),
        other_key_same_kid: await token({key: otherKey}),
        tampered_payload: h + '.' + b64({...claimsOf, sub: staffSub}) + '.' + s,
        tampered_signature: flip(T0),
        swapped_signature_halves: h + '.' + p + '.' + Buffer.concat([Buffer.from(s, 'base64url').subarray(32), Buffer.from(s, 'base64url').subarray(0, 32)]).toString('base64url'),
        // Same 64 signature bytes, non-canonical last character (an unused low bit set): only a strict decoder refuses it, and a
        // lenient one would accept a validly signed token.
        non_canonical_base64: h + '.' + p + '.' + nonCanonical(s),
        duplicate_sub: await resign({alg: 'ES256', kid: KID}, JSON.stringify(claimsOf).replace('{', `{"sub":"${staffSub}",`)),
        no_session: await resign({alg: 'ES256', kid: KID}, JSON.stringify({...claimsOf, session_id: undefined})),
        nil_session: await token({sid: '00000000-0000-0000-0000-000000000000'}),
        anonymous: await token({claims: {is_anonymous: true}}),
        empty_subject: await resign({alg: 'ES256', kid: KID}, JSON.stringify({...claimsOf, sub: ''})),
        no_subject: await resign({alg: 'ES256', kid: KID}, JSON.stringify({...claimsOf, sub: undefined})),
        oversized: await token({claims: {pad: 'x'.repeat(13000)}}),
        not_a_jws: 'Bearer ' + T0,
        // Review M040 M1: an absent aud must refuse (a NULL test must never pass); likewise absurd times and a non-user role.
        no_aud: await resign({alg: 'ES256', kid: KID}, JSON.stringify({...claimsOf, aud: undefined})),
        aud_null: await resign({alg: 'ES256', kid: KID}, JSON.stringify({...claimsOf, aud: null})),
        aud_number: await resign({alg: 'ES256', kid: KID}, JSON.stringify({...claimsOf, aud: 7})),
        exp_absurd: await resign({alg: 'ES256', kid: KID}, JSON.stringify({...claimsOf, exp: 1e300})),
        iat_negative: await resign({alg: 'ES256', kid: KID}, JSON.stringify({...claimsOf, iat: -1})),
        role_service: await token({claims: {role: 'service_role'}}),
    };
    results.refused_tokens = {};
    for (const [k, t] of Object.entries(bad)) results.refused_tokens[k] = await why(w.begin(tx => tx`SELECT * FROM api.bind_subject(${t})`));
    results.accepted_variants = {
        audience_array_with: await err(w.begin(async tx => tx`SELECT * FROM api.bind_subject(${await token({aud: ['other', AUD]})})`)),
        no_iat: await err(w.begin(async tx => tx`SELECT * FROM api.bind_subject(${await token({iat: false})})`)),
        typ_jwt: await err(w.begin(async tx => tx`SELECT * FROM api.bind_subject(${await token({header: {alg: 'ES256', kid: KID, typ: 'JWT'}})})`)),
        is_anonymous_false: await err(w.begin(async tx => tx`SELECT * FROM api.bind_subject(${await token({claims: {is_anonymous: false}})})`)),
        role_authenticated: await err(w.begin(async tx => tx`SELECT * FROM api.bind_subject(${await token({claims: {role: 'authenticated'}})})`)),
    };
    // Retention: the owner can remove a binding only after its token expired; live bindings stay.
    results.retention = await admin.begin(async tx => {
        const old = uuid();
        await tx`INSERT INTO iam.subject_binding (id,xact_id,subject,session_id,trust_key_id,token_digest,expires_at,bound_at) VALUES (${old},'0',${ownerSub},${uuid()},${keyId},${'b'.repeat(64)},now()-interval '1 day',now())`;
        const r = {expired_removed: await err(tx.savepoint(sp => sp`DELETE FROM iam.subject_binding WHERE id=${old}`)),
                   live_removed: await err(tx.savepoint(sp => sp`DELETE FROM iam.subject_binding WHERE expires_at > now()`))};
        throw Object.assign(new Error('rollback'), {r});
    }).catch(e => e.r ?? e.message);

    // TypeScript runtime: binding mode works; legacy mode now fails closed against this database.
    const {createRestrictedLifecycle} = await import('../src/restricted-runtime-postgres.ts');
    const verify = async a => { const t = /^Bearer (.+)$/.exec(a)?.[1]; return t ? JSON.parse(Buffer.from(t.split('.')[1], 'base64url')).sub : null; };  // app check stub
    const bound = createRestrictedLifecycle(w, verify, undefined, {bindSubject: true}), legacy = createRestrictedLifecycle(w, verify);
    const auth = 'Bearer ' + await token();
    results.runtime = {
        bound_workspaces: (await bound.workspaces(auth)).length,
        legacy_workspaces: await err(legacy.workspaces(auth)),
        bound_mismatched_subject: await err(createRestrictedLifecycle(w, async () => staffSub, undefined, {bindSubject: true}).workspaces(auth)),
        bound_expired: await err(bound.workspaces('Bearer ' + bad.expired)),
    };

    // Retiring every key never reverts to self-assertion: everything fails closed.
    await admin`UPDATE iam.subject_trust_key SET state='RETIRED' WHERE id=${keyId}`;
    results.retired = {
        retired_at_stamped: (await admin`SELECT retired_at IS NOT NULL AS r FROM iam.subject_trust_key WHERE id=${keyId}`)[0].r,
        still_required: (await admin`SELECT iam.subject_verification_required() AS r`)[0].r,
        bind_with_retired_key: await why(w.begin(tx => tx`SELECT * FROM api.bind_subject(${T0})`)),
        unbound_call: await err(w`SELECT * FROM api.workspaces(${ownerSub})`),
        unretire: await err(admin`UPDATE iam.subject_trust_key SET state='ACTIVE', retired_at=NULL WHERE id=${keyId}`),
    };
    process.stdout.write(JSON.stringify(results) + '\n');
} finally {
    await w.end(); await rd.end();
    await admin.unsafe(`DROP ROLE IF EXISTS ${W}`).catch(() => {}); await admin.unsafe(`DROP ROLE IF EXISTS ${R}`).catch(() => {});
    await admin.end();
}
