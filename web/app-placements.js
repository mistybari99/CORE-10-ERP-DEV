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
  ...at('task', 'app-main.js', 'app-reports', 'B22 S06', {stock_on_hand: 'ap.report.stock_on_hand ap.stockQty', stock_valuation: 'ap.report.stock_valuation ap.stockValue ap.stockValueNote'}),
  ...at('task', 'app-actions.js', 'app-purchase-screen', 'B15', {
    purchase_requests: 'ap.read.purchase_requests',
    record_purchase_request_synthetic: 'ws.op.record_purchase_request_synthetic ap.site ws.field.needed_at ws.field.reason ws.field.item_id ws.field.qty ws.field.description',
  }),
  ...at('choices', 'app-actions.js', 'app-purchase-screen', 'B15', {manual_purchase_options: 'ap.site ws.field.item_id'}),
  ...at('task', 'app-main.js', 'app-slice1-screens', 'B18 S07', {receipts: 'ap.report.receipts ap.desk.note'}),
  ...at('task', 'app-main.js', 'app-slice1-screens', 'B30', {stock_movements: 'ap.report.stock_movements ap.desk.undo'}),
  ...at('task', 'app-main.js', 'app-slice1-screens', 'B19', {supplier_bills: 'ap.report.supplier_bills ap.desk.bill ap.desk.due ap.desk.open'}),
  ...at('task', 'app-main.js', 'app-slice1-screens', 'B21', {supplier_payables: 'ap.report.supplier_payables ap.desk.open ap.desk.unused'}),
  ...at('task', 'app-main.js', 'app-slice1-screens', 'B41', {supplier_payments: 'ap.report.supplier_payments ap.desk.bankRef'}),
  ...at('task', 'app-buying.js', 'app-slice1-screens', 'B12', {opening_plan: 'ap.read.opening_plan ap.desk.batch ap.stageAsOf ap.desk.total'}),
  ...at('task', 'app-main.js', 'app-review-subject', 'O06 O07', {review_subject: 'ap.read.review_subject ap.desk.askedAt ap.desk.askedSum ws.field.valid_until'}),
  ...at('task', 'app-buying.js', 'app-slice1-screens', 'O23', {
    account_roles: 'ap.read.account_roles ap.desk.rolesLead',
    set_account_role: 'ap.read.set_account_role ap.desk.roleFor ap.desk.account ws.field.effective_from ap.desk.changeNow',
    request_account_role_change: 'ap.read.request_account_role_change ap.desk.ask ap.desk.roleFor ap.desk.account ws.field.effective_from ws.field.reason',
  }),
  ...at('task', 'app-buying.js', 'app-stock-rule', 'B12 O23', {
    method_definitions: 'ap.read.method_definitions ap.method.lead ap.method.rule ap.method.average',
    record_release_evidence: 'ap.design.RecordEvidence ap.method.proof ap.method.release ap.method.paper ap.method.seen ap.method.proofNow',
    review_capability_registration: 'ap.read.review_capability_registration ap.method.check ap.method.proof ws.field.reason ap.method.yes ap.method.no',
    register_capability: 'ap.design.RegisterCapability ap.method.list ap.method.rule ap.method.proof ap.method.check ap.method.listNow',
    request_method_definition: 'ap.design.RegisterRuleDefinition ap.method.ask ap.method.rule ap.method.paper ap.desk.ask ws.field.valid_until',
    register_method_definition: 'ap.design.RegisterRuleDefinition ap.method.answer ap.method.start ap.method.startNow ap.method.openingAfter',
  }),
  ...at('task', 'app-buying.js', 'app-slice1-screens', 'B17', {purchase_orders: 'ap.read.purchase_orders ap.desk.ordered ap.desk.received ap.desk.left'}),
  ...at('task', 'app-buying.js', 'app-slice1-screens', 'B12', {request_opening_approval: 'ap.read.request_opening_approval ap.desk.ask ap.desk.batch ws.field.valid_until'}),
  ...at('task', 'app-buying.js', 'app-slice1-screens', 'B17', {
    request_purchase_approval: 'ap.read.request_purchase_approval ap.desk.ask ap.desk.supplier ws.field.item_id ws.field.qty ap.desk.price ap.desk.limit ws.field.valid_until'}),
  ...at('task', 'app-buying.js', 'app-slice1-screens', 'B18 S07', {
    open_delivery_note: 'ap.read.open_delivery_note ap.desk.noteNo ap.desk.ordered',
    register_delivery_note: 'ap.read.register_delivery_note ap.desk.noteNo ap.desk.ordered',
    request_receipt_approval: 'ap.read.request_receipt_approval ap.desk.ask ap.desk.aboveTitle ap.desk.ordered ap.desk.note ap.desk.when ws.field.item_id ws.field.qty ws.field.valid_until'}),
  ...at('task', 'app-buying.js', 'app-slice1-screens', 'B30', {
    request_stock_reversal: 'ap.read.request_stock_reversal ap.desk.ask ap.report.stock_movements ws.field.reason ws.field.valid_until'}),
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
  // The app fills in what the person never types: a digest and a file number come from the chosen document, a revision from the list.
  open_evidence_intent: Object.freeze({intent_kind: 'ap.evType', intent_key: 'ap.evName', target_key: 'ap.evBlueprint', version_key: 'ws.field.version',
    target_digest: 'ap.evSource', expires_at: 'ap.evUntil'}),
  ...Object.fromEntries(['register_opening_source_evidence', 'register_rule_definition_evidence'].map(op => [op, Object.freeze({
    intent_id: 'ap.evPickIntent', quarantine_id: 'ap.evSource', expected_content_hash: 'ap.evSource', captured_at: 'ap.evSource',
    source_description: 'ap.evDescription', content_base64: 'ap.evSource'})])),
  stage_opening_r1: Object.freeze({artifact_id: 'ap.stageFile', source_hash: 'ap.evSource', as_of: 'ap.stageAsOf', template_version_id: 'ap.evSource',
    source_timezone: 'ap.stageAsOf', blank_policy: 'ap.stagePolicy', mappings: 'ap.stageMap'}),
  request_opening_approval: Object.freeze({batch_id: 'ap.desk.batch'}),
  record_release_evidence: Object.freeze({release_id: 'ap.method.release', environment: 'ap.method.release', artifact_id: 'ap.method.paper', artifact_hash: 'ap.method.paper',
    test_key: 'ap.method.proof', result: 'ap.method.seen'}),
  review_capability_registration: Object.freeze({registration_digest: 'ap.method.proof', decision: 'ap.method.yes ap.method.no', valid_until: 'ap.method.check'}),
  register_capability: Object.freeze({action_key: 'ap.method.rule', handler_key: 'ap.method.rule', schema_version: 'ap.method.rule', proof_id: 'ap.method.proof',
    review_id: 'ap.method.check'}),
  request_method_definition: Object.freeze({action_key: 'ap.method.rule', version_key: 'ap.method.rule', schema_version: 'ap.method.rule', artifact_id: 'ap.method.paper',
    artifact_hash: 'ap.method.paper', intent_id: 'ap.method.paper'}),
  register_method_definition: Object.freeze({approval_id: 'ap.method.answer', effective_from: 'ap.method.start', effective_to: 'ap.method.start'}),
  set_account_role: Object.freeze({role_key: 'ap.desk.roleFor', account_id: 'ap.desk.account', expected_revision: 'ap.desk.account', review_id: 'ap.desk.changeNow'}),
  request_account_role_change: Object.freeze({role_key: 'ap.desk.roleFor', account_id: 'ap.desk.account', expected_revision: 'ap.desk.account',
    valid_until: 'ws.field.effective_from'}),
  request_purchase_approval: Object.freeze({supplier_id: 'ap.desk.supplier', currency: 'ap.desk.limit', approved_limit: 'ap.desk.limit', lines: 'ws.field.item_id ws.field.qty ap.desk.price'}),
  open_delivery_note: Object.freeze({po_id: 'ap.desk.ordered', note_no: 'ap.desk.noteNo', expires_at: 'ap.desk.noteNo'}),
  register_delivery_note: Object.freeze({intent_id: 'ap.desk.noteNo', po_id: 'ap.desk.ordered', note_no: 'ap.desk.noteNo', captured_at: 'ap.desk.noteNo'}),
  request_receipt_approval: Object.freeze({po_id: 'ap.desk.ordered', note_id: 'ap.desk.note', actual_at: 'ap.desk.when',
    receipt_lines: 'ws.field.item_id ws.field.qty'}),
  request_stock_reversal: Object.freeze({movement_id: 'ap.report.stock_movements', evidence_id: 'ap.report.stock_movements'}),
  record_purchase_request_synthetic: Object.freeze({site_id: 'ap.site', lines: 'ws.field.item_id ws.field.qty ws.field.description'}),
});

// The catalog groups the app looks for, in the shape of the server's screen index. An id the old console also has is an addition to that entry.
const group = (g, read, authority, ops) => Object.freeze({group: g, ...(read ? {read} : {}), authority: Object.freeze(authority.split(' ').filter(Boolean)), ops: Object.freeze(ops)});
export const APP_SCREENS = Object.freeze({
  b04_purchase: group('B04', null, 'RecordPurchaseRequestSynthetic', {
    record_purchase_request_synthetic: ['manual_purchase_options', 'purchase_requests'], request_purchase_approval: ['purchase_orders'],
    open_delivery_note: ['purchase_orders'], register_delivery_note: ['purchase_orders'], request_receipt_approval: ['purchase_orders'],
  }),
  // The old console's entry names the permissions of this group already.
  openings: group('B03', 'openings', '', {request_opening_approval: ['opening_plan']}),
  account_roles: group('B04', 'account_roles', 'SetAccountRole', {set_account_role: ['account_roles'], request_account_role_change: ['account_roles']}),
  b04_stock: group('B04', null, '', {request_stock_reversal: ['stock_movements']}),
  verified_profile: group('B02', 'activation_status', 'ActivateProfile', {activate_profile_verified: []}),
  pack_retirement: group('B02', 'pack_assignments', 'RetirePack', {retire_pack: ['pack_assignments'], transition_capability_assignment: []}),
  reactivation: group('B02', 'business_reactivation', 'ConfigureBusinessReactivation', {set_business_reactivation: []}),
  approval_subjects: group('B02', 'approval_subjects', 'approval_settings.register_action', {register_approval_subject: []}),
  evidence: group('B03', 'evidence_intents', 'OpenEvidenceIntent', {open_evidence_intent: []}),
  evidence_places: group('B03', 'evidence_places', 'OpenEvidenceIntent RegisterOpeningSourceEvidence RegisterRuleDefinitionEvidence', {}),
  rule_evidence: group('B03', 'rule_evidence', 'RegisterRuleDefinitionEvidence', {register_rule_definition_evidence: []}),
  opening_evidence: group('B03', 'opening_evidence', 'RegisterOpeningSourceEvidence', {register_opening_source_evidence: []}),
  method_definitions: group('B03', 'method_definitions', 'RecordEvidence ReviewCapabilityRegistration RegisterCapability RegisterRuleDefinition',
    {record_release_evidence: ['method_definitions'], review_capability_registration: ['method_definitions'], register_capability: ['method_definitions'],
      request_method_definition: ['method_definitions'], register_method_definition: ['method_definitions']}),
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
