import {R, C, H} from './ops-spec.ts';

// 055 CURRENT resolver allowlist. MC04-UI002-05 checks the complete list against the migration.
export const CONFIGURATION_KEYS = Object.freeze([
  'accounting.chart','accounting.consolidation','accounting.fx','accounting.tax','agreement.marketing_contribution',
  'agreement.rebate','agreement.royalty','agriculture.method','ai.cost','approval.threshold','asset.warranty_terms','assets.maintenance',
  'attribute.schema','audit.evidence','authority.action_grant','business.timezone','cash.custody_policy','commerce.remedy','customer.consent',
  'customer.subscription_terms','entity.currency','entity.jurisdiction','finance.period_control','hr.competency_policy','hr.exit_clearance',
  'hr.recruitment_policy','inventory.count_tolerance','inventory.eligibility','inventory.fefo','inventory.replenishment','inventory.valuation',
  'item.uom_conversion','locale.display','offline.form','production.recipe','profile.capabilities','project.boq','project.retention',
  'provider.connection','quality.inspection_method','recovery.retention','report.metric','sales.channel','sales.credit','sales.discount',
  'sales.menu','sales.price','simulation.assumptions','supplier.qualification','support.sla','tender.methods','tracking.dimension',
  'treasury.budget','workforce.calendar','workforce.compensation','workforce.leave','workforce.overtime','workforce.shift','workspace.presentation'
]);

export const WORKSPACE_OPS = {
  // ---- B02 workspace and authority (slice B02-A; reads UI-01)
  my_authority:R({actions:'key[]'}),
  staff:R(),
  grant_places:R(),
  grant_authority:C('GrantAuthority',{subject_id:'uuid',action_key:'key',valid_from:'instant',valid_to:'instant',effect:['ALLOW','DENY'],delegable:'bool'}),
  revoke_authority:C('RevokeAuthority',{grant_id:'uuid',reason:'text'}),
  // C-001 below the tenant root (051): one place (entity, business, site or location) from grant_places; the writer re-checks the place.
  grant_authority_below_root:C('GrantAuthority',{subject_id:'uuid',action_key:'key',place_id:'uuid',valid_from:'instant',valid_to:'instant',effect:['ALLOW','DENY'],delegable:'bool'}),
  // ---- B02 support access, tenant suspension and resume, resource mode, configuration, profile (slices B02-B, B02-C)
  support:R(),
  grant_support:C('GrantSupport',{support_principal_id:'uuid',expires_at:'instant',consent_evidence_id:'uuid'}),
  revoke_support:C('RevokeSupport',{support_grant_id:'uuid',reason:'text'}),
  // SuspendTenant is HELD in the 048 grantable-action registry (no workspace member can be given it); ResumeTenant is a platform-side
  // writer (045 _platform_tenant_actor). Both are shown, disabled, with the plain reason; the platform branch is not a workspace screen.
  suspend_tenant:H('SuspendTenant','TENANT_SUSPEND_ACTION_HELD'),
  resume_tenant:H('ResumeTenant','RESUME_IS_PLATFORM_ACTION'),
  lifecycle:R(),
  resource:R(),
  // ---- B02 configuration settings (055) and profile activation preview (043/053) (slice B02-C; reads UI-03)
  configuration:R(),
  resolve_effective_configuration:R({setting_key:CONFIGURATION_KEYS,selectors:'selectors',as_of:'as_of'},'ResolveEffectiveConfiguration'),
  define_attribute:C('DefineAttribute',{entity_kind:['mdm.party','mdm.item_variant'],attribute_key:'key',value_type:['TEXT','DECIMAL','INTEGER','BOOLEAN','DATE','ENUM'],
    sensitivity:'key',allowed_values:'text[]?',precision:'int?',effective_from:'instant',expected_version:'int?'}),
  define_attribute_reference:H('DefineAttribute','ATTRIBUTE_REFERENCE_TARGET_NOT_APPROVED'),
  define_attribute_units:H('DefineAttribute','ATTRIBUTE_UNIT_REGISTRY_NOT_ADMITTED'),
  enable_tracking:H('EnableTracking','PREVIEW_CHAIN_HELD'),
  publish_configuration_assignment:H('PublishConfigurationAssignment','PUBLISH_SET_SOURCE_MEMBER_HELD'),
  reset_configuration_assignment:H('ResetConfigurationAssignment','PREVIEW_CHAIN_HELD'),
  profile:R(),
  compose_profile:C('ComposeProfile',{business_id:'uuid',profile_version_id:'uuid',pack_version_ids:'uuid[]',method_version_ids:'uuid[]'}),
  // PreviewActivation records the preview on the plan (state PREVIEWED, preview hash): a command; repeating it recomputes the same preview.
  preview_activation:C('PreviewActivation',{activation_plan_id:'uuid'}),
  // The proof-free form stays held (043 B-15); only activate_profile_verified (ops-activation.ts) supplies the 049 release evidence. The key is the console's name for that hold.
  activate_profile:H('ActivateProfile','PROFILE_ACTIVATION_PROOF_HELD'),
};
