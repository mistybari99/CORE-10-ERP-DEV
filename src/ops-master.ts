import {R, C, H} from './ops-spec.ts';

export const MASTER_OPS = {
  // ---- B03 master data (slice B03-A; reads UI-04). The adapter adds only the writers' sole admitted options: an ORGANIZATION party with
  // one role at the workspace root, a barcode at the workspace root on the plain (unselected-scheme) branch.
  parties:R(),
  register_party:C('RegisterParty',{party_name:'text',role_key:'key',valid_to:'instant?'}),
  register_party_person:H('RegisterParty','PARTY_KIND_HELD'),
  register_party_alias:H('RegisterParty','PARTY_ALIAS_HELD'),
  register_party_contact:H('RegisterPartyContact','CONTACT_CONSENT_HELD'),
  // publish_master_attribute lives in ops-publications.ts since 112 admitted the approval-bound form (#340); its approval-free form stays held
  // in the route under the same key, ATTRIBUTE_PUBLICATION_HELD.
  items:R(),
  register_item:C('RegisterItem',{item_name:'text',item_kind:'key',base_uom_id:'uuid'}),
  register_item_variant:H('RegisterItem','VARIANT_BRANCH_HELD'),
  register_item_alias:H('RegisterItem','ITEM_ALIAS_HELD'),
  retire_master_identity:H('RetireMasterIdentity','RETIREMENT_EVIDENCE_PAIR_NOT_ADMITTED'),
  units:R(),
  publish_conversion:C('PublishConversion',{from_uom_id:'uuid',to_uom_id:'uuid',numerator:'decimal',denominator:'decimal',rounding:'key',effective_from:'instant',item_id:'uuid?'}),
  // Units have no workspace writer: 061 publishes them only in a synthetic database (private genesis); the screen says so.
  publish_unit:H('PublishUnit','UNIT_REGISTRY_NOT_ADMITTED'),
  barcodes:R(),
  register_barcode:C('RegisterBarcode',{item_id:'uuid',code:'key',scheme:'key'}),
  register_barcode_variant:H('RegisterBarcode','BARCODE_VARIANT_BRANCH_HELD'),
  register_barcode_scheme:H('RegisterBarcode','BARCODE_SCHEME_BRANCH_HELD'),
  register_barcode_pack:H('RegisterBarcode','BARCODE_PACK_BRANCH_HELD'),
};
