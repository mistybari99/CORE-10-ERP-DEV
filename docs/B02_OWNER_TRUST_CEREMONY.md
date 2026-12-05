# B02 — Owner trust ceremony: exact authorized setup (LOCAL CANDIDATE, unreviewed)

Status: this describes the interface that exists in the candidate. **No Owner key, signature, root record, grant or approval has been created or invented.**
Test fixtures (`SYNTHETIC_TEST` provenance, public trust-key fixtures) are isolated-test only and never resolve on an operational server.

## Who does what (enforced by the database, migrations 016 + 030)
| Step | Route (POST, session-authenticated, JSON) | Allowed actor |
|---|---|---|
| Enroll a public key | `/api/v1/trust-setup/enroll` `{principal_id, root_record_id, public_key, proof_signature}` | the signed-in enroller (taken from the verified session, never from the body) |
| Independent verification | `/api/v1/trust-setup/verify` `{key_id, observed_fingerprint}` | an **independent witness** named on the root record; not the enroller, not the key holder |
| Activate | `/api/v1/trust-setup/activate` `{key_id}` | the enroller |
| Rotate / Revoke | `/api/v1/trust-setup/rotate`, `/revoke` | enroller or root principal (witness may also revoke) |
| History | `/api/v1/trust-setup/history` `{key_id}` | participants of that key's ceremony only (holder, enroller, recorded actors/witnesses, root principal/witness) |

## Preconditions the Owner / Master Control must arrange (not done by this software)
1. A `sas.platform_root_trust_record` ESTABLISH row naming the Owner root principal and an independent witness principal (a different person/account). Created through the reviewed platform path, never by editing SQL by hand.
2. The Owner generates an Ed25519 key pair **on the Owner's own device**. The private key never leaves it and is never pasted into chat, a ticket, a log or this repository.
3. The Owner sends only the **public** key (base64url SPKI) and a **proof-of-possession signature** over the enrollment digest
   `semanticHash({protocol:'core10.trust-enroll.v1', keyId, principalId, rootRecordId, enrolledBy})` (see `enrollmentDigest` in `src/trust-anchor.ts`).
4. The independent witness compares the fingerprint (`key_id`) through a separate channel and calls `verify` with the fingerprint they observed.
5. Only then `activate`. A genesis intent may then be signed on the Owner device and opened with the genesis coordinator; it is re-validated atomically (key active, not revoked, expiry, current authority) at write time and the key + key-event chain head are recorded on the route (migration 033).

## What stays held until genuine independent actors exist
Operational grants, the Owner root record, the independent witness, the first genesis route, and every reviewer/publisher/adopter assignment. Activation holds are preserved.

## Readiness checklist (CP07 — engineering is complete locally; nothing below has been performed)
| Item | State |
|---|---|
| Route, database roles/guards, atomic revalidation, history | implemented and tested with SYNTHETIC fixtures only |
| Ceremony connection | the route is mounted only when `C10_CEREMONY_DATABASE_URL` names a separate privileged connection held by the ceremony operator; the restricted application role never carries the ceremony |
| Public keys only | the server accepts a public key and a proof-of-possession signature; any `private`/PEM/secret-like field is refused (400) |
| Owner key pair | **not created** — to be generated on the Owner's own device; this repository contains no Owner key, no signature, no actor |
| Independent witness | **not named** — Master Control / Owner must supply a genuinely independent person/account |
| Root record, operational grants, first genesis route | **not created** — held |
| Separate nonauthor review | to be arranged by Master Control / Pakna (security-review + code-review) before any activation |
Synthetic and public-trust-key fixtures remain isolated-test only and cannot resolve on an operational server.
