import {R, C, H} from './ops-spec.ts';

const goods={business_id:'uuid',item_id:'uuid',expected_revision:'int',effective_from:'instant'} as const;

export const MASTER_OPS = {
  // ---- B03 master data (slice B03-A; reads UI-04). The adapter adds only the writers' sole admitted options: an ORGANIZATION party with
  // one role at the workspace root, a barcode at the workspace root on the plain (unselected-scheme) branch.
  parties:R(),
  register_party:C('RegisterParty',{party_name:'text',role_key:'key',valid_to:'instant?'}),
  register_party_person:H('RegisterParty','PARTY_KIND_HELD'),
  register_party_alias:H('RegisterParty','PARTY_ALIAS_HELD'),
  register_party_contact:H('RegisterPartyContact','CONTACT_CONSENT_HELD'),
  publish_master_attribute:H('PublishMasterAttribute','ATTRIBUTE_PUBLICATION_HELD'),
  items:R(),
  register_item:C('RegisterItem',{item_name:'text',item_kind:'key',base_uom_id:'uuid'}),
  // C-311 (115, 118, 166, 178): what one business does with an item. The writer keeps every version, and a change names the last one it has seen. The adapter adds
  // the only valuation there is and 'never below zero'. Setting an item aside sends no settings; setting them again takes it back into use.
  item_settings:R({business_id:'uuid?',item_id:'uuid?'}),
  set_item_settings:{...C('SetBusinessItemProfile',{...goods,roles:'key[]',can_buy:'bool',can_sell:'bool',can_stock:'bool',can_manufacture:'bool',can_rent:'bool',can_maintain:'bool',accounting_class:'key',
    tracking_mode:'key',expiry_required:'bool',stock_cost_per_site:'bool',stock_uom_id:'uuid',purchase_uom_id:'uuid',sales_uom_id:'uuid'}),requiresReads:['item_settings']},
  set_item_aside:{...C('SetBusinessItemProfile',goods),requiresReads:['item_settings']},
  register_item_variant:H('RegisterItem','VARIANT_BRANCH_HELD'),
  register_item_alias:H('RegisterItem','ITEM_ALIAS_HELD'),
  retire_master_identity:H('RetireMasterIdentity','RETIREMENT_EVIDENCE_PAIR_NOT_ADMITTED'),
  units:R(),
  publish_conversion:C('PublishConversion',{from_uom_id:'uuid',to_uom_id:'uuid',numerator:'decimal',denominator:'decimal',rounding:'key',effective_from:'instant',item_id:'uuid?'}),
  // C-330: a unit has a code, what it measures and how many decimals. It is made once and stays: no command changes or retires a unit.
  publish_unit:C('PublishUnit',{unit_code:'key',dimension:['COUNT','MASS','VOLUME','LENGTH','AREA','TIME'],precision:'int'}),
  barcodes:R(),
  register_barcode:C('RegisterBarcode',{item_id:'uuid',code:'key',scheme:'key'}),
  register_barcode_variant:H('RegisterBarcode','BARCODE_VARIANT_BRANCH_HELD'),
  register_barcode_scheme:H('RegisterBarcode','BARCODE_SCHEME_BRANCH_HELD'),
  register_barcode_pack:H('RegisterBarcode','BARCODE_PACK_BRANCH_HELD'),
};
