-- CR-B02-MC-CP06-CLOSURE-01 R3: a genesis route opened by the coordinator records the exact signing key and the key's event-chain head that were
-- proved active inside the SAME transaction. Both columns are set together or not at all (routes inserted by other reviewed paths stay valid).
ALTER TABLE pol.genesis_route ADD COLUMN signing_key_id text, ADD COLUMN key_head_chain char(64);
ALTER TABLE pol.genesis_route ADD CONSTRAINT genesis_route_key_evidence_both CHECK ((signing_key_id IS NULL) = (key_head_chain IS NULL)),
    ADD CONSTRAINT genesis_route_key_evidence_shape CHECK (signing_key_id IS NULL OR (signing_key_id COLLATE "C" ~ '^[a-f0-9]{64}$' AND key_head_chain COLLATE "C" ~ '^[a-f0-9]{64}$'));
