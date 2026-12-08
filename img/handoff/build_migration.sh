#!/usr/bin/env bash
# Build the numbered IMG migration from the unnumbered candidate SQL (D-IMG-34). Usage, from the repository root:
#   bash img/handoff/build_migration.sh 057
# Writes migrations/<NNN>_img_protected_boundary.sql = 01_img_tables.sql + one blank line + 02_img_writers.sql, with every registry
# handler_migration '000' replaced by the assigned number. For 057 the result must have SHA-256
# d02be0c96f7b7892634e47a3c63355db100bed71b4de13ee9411aba4d3e55a1e (01 b10ccb38…, 02 14ac32dc…).
set -euo pipefail
n="${1:?migration number, e.g. 057}"
[[ "$n" =~ ^[0-9]{3}$ ]] || { echo "number must be three digits" >&2; exit 2; }
out="migrations/${n}_img_protected_boundary.sql"
[ ! -e "$out" ] || { echo "$out exists" >&2; exit 1; }
{ cat img/sql/01_img_tables.sql; echo; sed "s/,'000',/,'${n}',/g" img/sql/02_img_writers.sql; } > "$out"
c=$(grep -c ",'${n}'," "$out"); [ "$c" -eq 20 ] || { echo "expected 20 registry rows numbered ${n}, got $c" >&2; rm -f "$out"; exit 1; }
sha256sum "$out"
