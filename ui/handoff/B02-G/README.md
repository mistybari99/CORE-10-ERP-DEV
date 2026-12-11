# Handoff B02-G — devices (UI thread → Lead)

Branch `ui/workspace`. LOCAL CANDIDATE: not reviewed and not integrated. B02 catch-up (governance/B03.json UI-B02-A: device enrollment).
It builds on B02-A..B02-F, UI-00 and UI-F1.

## What the Lead does at integration
1. **Number the read migration** `ui/migrations/UI-11_device_reads.sql` (the next free number after UI-10's).
   - `api.ui_devices(subject, tenant, scope)`. Rows by kind:
     - SELF: the caller's own person id. A device is enrolled only by its own holder (054 RT-4), so the screen fills the person from
       this row; there is no person field to type.
     - DEVICE: each enrolled device (054 `iam.enrolled_device`): holder, device name, the first 12 characters of the public-key
       fingerprint only, state, version, from / until, revoked at, `own_device`. Once revoked, its REVOKE revision adds the reason, the
       queue disposition (PRESERVED_FOR_REVIEW) and the remote-wipe claim (NOT_CLAIMED).
   - Gate: EnrollDevice or RevokeDevice, at exactly this TENANT scope (`api._prove_scoped`, which inserts nothing).
   - Same rules as UI-01..UI-10: SECURITY DEFINER, owner `c10_definer`, EXECUTE to `c10_app_writer` only, bound subject, READ COMMITTED,
     audit tenant context set and restored. No provider subject, payload hash, idempotency key or whole fingerprint in the rows.
2. **Apply `tests-postgres.py.patch`** in place of the B02-F one.
   - It is cumulative: UI-00, B02-A..B03-B, B02-D, B02-E, B02-F and B02-G, twenty suites, key `ui_slices`.
   - Superseded by the cumulative B02-H patch (`ui/handoff/B02-H/tests-postgres.py.patch`) when both are integrated together. The B04
     suites then come from `ui/handoff/UI-B04/tests-postgres.py.after-B02-H.patch`.
3. The writers are used as they are; no backend file changes: 054 `api.enroll_device` and `api.revoke_device`.
   `api.revalidate_device` is the device's own online check (offline use is B05); it has no console screen and stays in the registry gap.

## What the screen does ("Devices", B02 group)
- **Devices**: one card per device, with state, "your own device", the fingerprint's first 12 characters, from / until, and once ended
  the reason, "unsent work: kept for review" and "phone wipe: not done (nothing is wiped)".
  - "End this device" needs a reason and the confirm tick.
- **Add a device of your own**: device name, the device's 64-character fingerprint, from (now or a time) and until. The person comes from
  the server's row.
- Every refusal token of the two writers has plain words in three languages. Unit test UI-C17 checks this against the migrations.
- All screens: a receipt no longer shows an empty list line (e.g. "Records" with nothing under it).

## Open question for the Lead (17)
The fingerprint is typed (64 characters). Should the browser itself make a device key (WebCrypto, non-extractable) and send only its
fingerprint? That is device-side key handling, close to the B05 offline work, so it is not done here.

## Evidence (local)
- `ui/tests/ui-b02g-postgres.mjs`:
  - UG-01: read gate (EnrollDevice alone is enough; a member without either and a non-member are refused); nothing written.
  - UG-02: enroll an own device; replay; the same name or fingerprint again is a conflict; a device for another person refused; a bad
    fingerprint refused before the database; the list never carries the whole fingerprint.
  - UG-03: no reason refused before the database; revoke (queue kept for review, no wipe claimed); again refused; unknown device refused.
  - UG-04: EnrollDevice alone cannot revoke; nothing written.
  - Red first: all four failed before the route and adapter existed.
- `ui/tests/ui_b02g_browser.py`:
  - UG-05: three languages; the working and the ended device; a member without authority is told once.
  - UG-06: add a device through the screen (a bad fingerprint is refused first); end the working device (reason + tick needed).
  - UG-07: 320 / 360 / 390 px with no sideways scroll.
- Screenshots (Drive "UI screenshots 2026-12-11"): UI-B02-G_{BN,ENG_BNG,EN}-56-devices, UI-B02-G_EN-57-device-added,
  UI-B02-G_EN-58-device-ended.
