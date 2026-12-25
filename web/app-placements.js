// Where the app shows each operation that the old console never had. Data only: the app does not load this file and nothing here grants or
// enables anything. The server's catalog alone decides what is on. tests/app-placements.test.mjs proves every line against the app itself.
//
// An entry may be here before its operation reaches the server. Such an entry has no effect until then.

// op     the operation
// menu   the Center screens (S_Screen_map) that reach it
// as     'task': the screen lists it as a task or a list; 'board': its figures are on the board; 'choices': it fills a picker of the form
// file   the app file that calls it
// words  the title and the labels of what the user fills in, as shown on the screen
// test   the app test that uses it
const at = (as, file, test, menu, ops) => Object.entries(ops).map(([op, words]) =>
  Object.freeze({op, as, menu: Object.freeze(menu.split(' ')), file, words: Object.freeze(words.split(' ')), test}));

export const APP_PLACEMENTS = Object.freeze([
  ...at('board', 'app-main.js', 'app-scope-boards', 'O01', {owner_board: 'ap.kpi.businesses ap.kpi.sites ap.kpi.active_sites ap.kpi.locations'}),
  ...at('board', 'app-main.js', 'app-scope-boards', 'B01', {business_board: 'ap.kpi.sites ap.kpi.active_sites ap.kpi.locations'}),
  ...at('board', 'app-main.js', 'app-scope-boards', 'S01', {site_board: 'ap.kpi.locations'}),
  ...at('task', 'app-main.js', 'app-ledger-browser', 'B42', {journals: 'ap.report.journals ap.ledger.start ap.ledger.end'}),
  ...at('task', 'app-main.js', 'app-ledger-browser', 'B46', {trial_balance: 'ap.report.trial_balance ap.ledger.start ap.ledger.end'}),
  ...at('task', 'app-main.js', 'app-reports', 'B22 S06', {stock_on_hand: 'ap.report.stock_on_hand ap.stockQty', stock_valuation: 'ap.stockValue ap.stockValueNote'}),
  ...at('task', 'app-actions.js', 'app-purchase-screen', 'B15', {
    purchase_requests: 'ap.read.purchase_requests',
    record_purchase_request_synthetic: 'ws.op.record_purchase_request_synthetic ap.site ws.field.needed_at ws.field.reason ws.field.item_id ws.field.qty ws.field.description',
  }),
  ...at('choices', 'app-actions.js', 'app-purchase-screen', 'B15', {manual_purchase_options: 'ap.site ws.field.item_id'}),
  ...at('task', 'app-actions.js', 'app-verified-profile', 'O04 B02', {
    activation_status: 'ap.read.activation_status',
    activate_profile_verified: 'ap.read.activate_profile_verified ap.profilePlan ap.actProof ws.field.effective_from',
  }),
  ...at('task', 'app-actions.js', 'app-pack-screen', 'O04 B02', {
    pack_assignments: 'ap.read.pack_assignments ap.pack.note',
    retire_pack: 'ap.design.RetirePack ws.op.retire_pack ap.field.assignment_id ap.field.effective_from ap.field.disposition_plan_id ws.hold.ASSIGNMENT_ISSUANCE_BLOCKED',
    transition_capability_assignment: 'ap.design.TransitionCapabilityAssignment ws.op.transition_capability_assignment ap.field.assignment_id ws.field.transition ws.field.effective_at ws.hold.EFFECT_BASIS_NOT_NATIVE',
  }),
  ...at('task', 'app-actions.js', 'app-business-reactivation', 'O04 B02', {
    business_reactivation: 'ap.read.business_reactivation',
    set_business_reactivation: 'ap.read.set_business_reactivation ws.field.business_id ap.ra.mode ws.field.reason',
  }),
  ...at('task', 'app-actions.js', 'app-approval-subjects', 'O14', {
    approval_subjects: 'ap.read.approval_subjects',
    register_approval_subject: 'ap.read.register_approval_subject ws.field.action_key',
  }),
  ...at('task', 'app-actions.js', 'app-evidence-screen', 'O25', {
    evidence_intents: 'ap.read.evidence_intents',
    evidence_places: 'ap.read.evidence_places ap.evScope',
    open_evidence_intent: 'ap.read.open_evidence_intent ap.evType ap.evName ap.evBlueprint ws.field.version ap.evUntil ap.evSource',
    rule_evidence: 'ap.read.rule_evidence',
    register_rule_definition_evidence: 'ap.read.register_rule_definition_evidence ap.evPickIntent ap.evDescription ap.evSource',
    opening_evidence: 'ap.read.opening_evidence',
    register_opening_source_evidence: 'ap.read.register_opening_source_evidence ap.evPickIntent ap.evDescription ap.evSource',
  }),
  ...at('task', 'app-actions.js', 'app-evidence-screen', 'O25 B12', {
    opening_staging: 'ap.read.opening_staging',
    stage_opening_r1: 'ap.read.stage_opening_r1 ap.stageFile ap.stageAsOf ap.stagePolicy ap.stageMap ap.evSource',
  }),
  ...at('task', 'app-scenarios.js', 'app-scenarios-screen', 'O27', {
    scenario_runs: 'ap.read.scenario_runs',
    run_scenario: 'ap.design.RunScenario ap.sc.model ap.sc.dimension ap.sc.base ap.sc.trial ap.sc.mandatory ap.sc.evidence',
    impact_previews: 'ap.read.impact_previews',
    create_impact_preview: 'ap.design.CreateImpactPreview ap.sc.comparison ap.sc.policy ap.sc.dimension ap.sc.trial ws.field.effective_from',
  }),
  ...at('task', 'app-scenarios.js', 'app-scenarios-screen', 'O16 O27', {
    tracking_versions: 'ap.read.tracking_versions',
    enable_tracking_synthetic: 'ap.read.enable_tracking_synthetic ap.sc.target',
  }),
  ...at('choices', 'app-scenarios.js', 'app-scenarios-screen', 'O16 O27', {preview_targets: 'ap.sc.target'}),
  ...at('task', 'app-projections.js', 'app-projection-screen', 'O20', {
    read_scoped_projection: 'ap.read.read_scoped_projection',
    refresh_projection: 'ap.design.RefreshProjection ap.projReport',
    publish_metric_definition: 'ap.design.PublishMetricDefinition ap.formulaSelect',
    publish_report: 'ap.design.PublishReport ap.projReport ap.metricSelect',
  }),
  ...at('choices', 'app-projections.js', 'app-projection-screen', 'O20', {
    projection_choices: 'ap.projReport', report_definitions: 'ap.projReport', metric_definitions: 'ap.formulaSelect ap.metricSelect',
  }),
  ...at('task', 'app-main.js', 'app-master-publication-signed', 'O16 B06 B10 B11', {master_attributes: 'ap.masterPage'}),
  ...at('choices', 'app-main.js', 'app-master-publication-signed', 'O16 B06 B10 B11', {
    request_attribute_publication: 'ap.masterRequest ws.field.effective_from ws.field.reason ws.field.valid_until',
  }),
]);

// The label of a command's field, where it is not the field's own word ws.field.<name>. The coverage check asks for a label of every field
// except the business and the legal entity, which come from the place the person has chosen.
export const APP_FIELD_WORDS = Object.freeze({
  record_purchase_request_synthetic: Object.freeze({site_id: 'ap.site', lines: 'ws.field.item_id ws.field.qty ws.field.description'}),
});

// The catalog groups the app looks for, in the shape of the server's screen index. An id the old console also has is an addition to that entry.
const group = (g, read, authority, ops) => Object.freeze({group: g, ...(read ? {read} : {}), authority: Object.freeze(authority.split(' ')), ops: Object.freeze(ops)});
export const APP_SCREENS = Object.freeze({
  b04_purchase: group('B04', null, 'RecordPurchaseRequestSynthetic', {record_purchase_request_synthetic: ['manual_purchase_options', 'purchase_requests']}),
  verified_profile: group('B02', 'activation_status', 'ActivateProfile', {activate_profile_verified: []}),
  pack_retirement: group('B02', 'pack_assignments', 'RetirePack', {retire_pack: ['pack_assignments'], transition_capability_assignment: []}),
  reactivation: group('B02', 'business_reactivation', 'ConfigureBusinessReactivation', {set_business_reactivation: []}),
  approval_subjects: group('B02', 'approval_subjects', 'approval_settings.register_action', {register_approval_subject: []}),
  evidence: group('B03', 'evidence_intents', 'OpenEvidenceIntent', {open_evidence_intent: []}),
  evidence_places: group('B03', 'evidence_places', 'OpenEvidenceIntent RegisterOpeningSourceEvidence RegisterRuleDefinitionEvidence', {}),
  rule_evidence: group('B03', 'rule_evidence', 'RegisterRuleDefinitionEvidence', {register_rule_definition_evidence: []}),
  opening_evidence: group('B03', 'opening_evidence', 'RegisterOpeningSourceEvidence', {register_opening_source_evidence: []}),
  opening_staging: group('B03', 'opening_staging', 'StageOpeningR1', {stage_opening_r1: []}),
  scenarios: group('B03', 'scenario_runs', 'RunScenario', {run_scenario: []}),
  impact: group('B03', 'impact_previews', 'CreateImpactPreview', {create_impact_preview: ['scenario_runs']}),
  tracking_history: group('B03', 'tracking_versions', 'EnableTracking', {enable_tracking_synthetic: ['impact_previews']}),
  preview_targets: group('B03', 'preview_targets', 'CreateImpactPreview', {}),
  projection: group('B03', 'read_scoped_projection', 'ReadScopedProjection RefreshProjection', {refresh_projection: []}),
  projection_choices: group('B03', 'projection_choices', 'ReadScopedProjection', {}),
  metric_publication: group('B03', 'metric_definitions', 'PublishMetricDefinition', {publish_metric_definition: []}),
  report_publication: group('B03', 'report_definitions', 'PublishReport', {publish_report: []}),
  publications: group('B03', 'master_attributes', 'PublishMasterAttribute',
    {request_attribute_publication: ['master_attributes'], publish_master_attribute: ['master_attributes']}),
});

// The part of APP_SCREENS that applies to a server with these operations (its CONSOLE_OPS). Operations it does not have yet are left out, and a
// group with a list appears with that list.
export function servedScreens(ops) {
  const actions = new Set(Object.values(ops).map(o => o.action));
  return Object.fromEntries(Object.entries(APP_SCREENS).map(([id, s]) => [id, {...s, authority: s.authority.filter(a => actions.has(a)),
    ops: Object.fromEntries(Object.entries(s.ops).filter(([op]) => Object.hasOwn(ops, op)))}])
    .filter(([, s]) => s.read ? Object.hasOwn(ops, s.read) : Object.keys(s.ops).length));
}
