import {R, C} from './ops-spec.ts';

export const ORGANIZATION_OPS = {
  // ---- B02 catch-up, slice B02-E: business and sites (read UI-09). The merged writers decide everything: 050 ProvisionLegalEntity (the
  // caller's key is the setup key; registration numbers stay HELD by R-06 and are never sent), ProvisionBusiness, ConfigureLocation,
  // TransitionBusinessLifecycle; the 051 command routes of the 038/042 site writers. Evidence records go by id; the read lists them.
  hierarchy:R(),
  provision_legal_entity:C('ProvisionLegalEntity',{legal_name:'text',base_currency:'key',jurisdiction_key:'key',effective_from:'instant',evidence_id:'uuid?'}),
  provision_business:C('ProvisionBusiness',{entity_id:'uuid',business_name:'text',profile_version_id:'uuid',locale:['BN','ENG_BNG','EN'],base_currency:'key',timezone:'key',effective_from:'instant'}),
  transition_business_lifecycle:C('TransitionBusinessLifecycle',{business_id:'uuid',transition:['PAUSE','RESUME','ARCHIVE'],effective_at:'instant',reason:'text',
    review_evidence_id:'uuid',reconciliation_ids:'uuid[]',expected_version:'int'}),
  create_site:C('CreateSite',{business_id:'uuid',site_name:'text',site_kind:'key',site_code:'key',effective_from:'instant'}),
  configure_location:C('ConfigureLocation',{site_id:'uuid',parent_location_id:'uuid?',location_code:'key',location_kind:'key',custodian_id:'uuid?',effective_from:'instant'}),
  pause_site:C('PauseSite',{site_id:'uuid',reason:'text',effective_from:'instant',disposition_plan_id:'uuid'}),
  resume_site:C('ResumeSite',{site_id:'uuid',effective_at:'instant',review_evidence_id:'uuid',reconciliation_ids:'uuid[]',expected_version:'int'}),
  close_site:C('CloseSite',{site_id:'uuid',effective_at:'instant',reason:'text',review_evidence_id:'uuid',reconciliation_ids:'uuid[]',expected_version:'int'}),
};
