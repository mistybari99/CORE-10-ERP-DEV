# M003 supplier role provenance

**CODEX_LOCAL** on `codex/m003-supplier` from `8e98d005b71bedf428c61449d652faabcd9c218a`.
[Code and evidence](https://github.com/mistybari99/CORE-10-ERP-DEV/commit/f5738a04e37c44a2683f802dd38a61b0877e5b1d) `f5738a04e37c44a2683f802dd38a61b0877e5b1d`.
This continues the [C134 candidate](README.md), [R02 assignments](source.log) and MC06 closure E. PR #80 remains untouched.

The private SQL lookup locks the supplier, role and scope, then reads the database clock. It resolves only the existing 060 `supplier` role at the requested scope with matching party, tenant, version, coverage and original RegisterParty receipt, result digest and role list. The receipt is checked again after the approval lock. The proposed binding retains the role receipt separately from the evidence receipt. The detached C134 comparison binds that role and interval to review without adding fields to /35.

- [Fail-first role checks](role-red.log) and [13 passing groups](role.log) cover role replacement and receipt drift. [Initial missing SQL lookup](party-red.log) precedes the [native PostgreSQL proof](party.log).
- Two PG17.12 groups exercise actual restricted RegisterParty, receipt replay, mixed customer and supplier roles, wrong party, wrong scope or tenant, version, dates and expiry during a real row wait. The predicate runs privately. Fourteen wire denials, client ACLs, immutable bindings, restore and all five existing action holds passed.
- [B03 S2, B04 S7 and S7MD](party-regression.log) passed with T-06 still NOT_RUN. [Typecheck, 101 Node and four runner tests](party-node.log) and [132 existing K-3 tests](shared-k3.log) passed. Commands and exits are in the logs.

`CODEX-label-unknown-0008-g-fin-03` has ceased W2 M003 edits for independent exact-head review. An active role alone cannot qualify a supplier. The 011 typed document, qualified issuer, current procurement reviewer resolver, definition and /35 binding remain unadmitted. No C134 apply, C132 invitation, monetary C133 quote, C23 order or C24 receipt was produced. The prior #80 holds remain. Lead retains integration and CI.
