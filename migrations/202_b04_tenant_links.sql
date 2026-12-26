-- THREE TENANT LINKS THE STORAGE SLICES LEFT OUT (C10-INTEGRATOR; N-195, card #140; control rulings K-081, K-115, K-122; C10-REVIEW's MUST on T-329).
--
-- The Master types these columns and also designs their foreign key. The slice generator kept the type and dropped the key, so the database itself let a row
-- name another tenant's conversion or journal line, or one that does not exist:
--   * T-329 pur.invoice_receipt_allocation.conversion_version_ref -> mdm.conversion. It has a writer since 143. The writer picks the conversion itself, by
--     tenant, item, unit and time, and no request can name one; this is the second lock behind it. NULL stays allowed exactly as 143 says (the base unit).
--   * T-345 pur.supplier_return_line.conversion_version_ref -> mdm.conversion, and T-105 fin.period_allocation_schedule.source_basis_id -> fin.journal_line.
--     Both tables are still HELD by CHECK (false) and empty; nothing is admitted here.
-- Not covered by a key, left to the writer: that a conversion is of this item and unit; the entity, currency and state of a journal line.
-- A database that already has a row with a foreign or unknown reference refuses this file (23503), and nothing of it stays.
-- Test: tests/b04-eng-tenant-links-postgres.mjs.

ALTER TABLE pur.invoice_receipt_allocation ADD CONSTRAINT invoice_receipt_allocation_conversion_version_ref_fkey
    FOREIGN KEY (tenant_id, conversion_version_ref) REFERENCES mdm.conversion(tenant_id, id) ON DELETE RESTRICT NOT VALID;
ALTER TABLE pur.invoice_receipt_allocation VALIDATE CONSTRAINT invoice_receipt_allocation_conversion_version_ref_fkey;
CREATE INDEX invoice_receipt_allocation_conversion_version_ref_idx ON pur.invoice_receipt_allocation(tenant_id, conversion_version_ref);

ALTER TABLE pur.supplier_return_line ADD CONSTRAINT supplier_return_line_conversion_version_ref_fkey
    FOREIGN KEY (tenant_id, conversion_version_ref) REFERENCES mdm.conversion(tenant_id, id) ON DELETE RESTRICT NOT VALID;
ALTER TABLE pur.supplier_return_line VALIDATE CONSTRAINT supplier_return_line_conversion_version_ref_fkey;
CREATE INDEX supplier_return_line_conversion_version_ref_idx ON pur.supplier_return_line(tenant_id, conversion_version_ref);

ALTER TABLE fin.period_allocation_schedule ADD CONSTRAINT period_allocation_schedule_source_basis_id_fkey
    FOREIGN KEY (tenant_id, source_basis_id) REFERENCES fin.journal_line(tenant_id, id) ON DELETE RESTRICT NOT VALID;
ALTER TABLE fin.period_allocation_schedule VALIDATE CONSTRAINT period_allocation_schedule_source_basis_id_fkey;
CREATE INDEX period_allocation_schedule_source_basis_id_idx ON fin.period_allocation_schedule(tenant_id, source_basis_id);
