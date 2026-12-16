// CORE 10 workspace screens (UI thread, ui/workspace; LOCAL CANDIDATE, unreviewed). Mobile-first, three language profiles.
// The browser decides nothing: every list comes from a server read and every action is one server command (/api/v1/workspace/<op>),
// re-authorized by its api.* writer. Held and real-only actions are shown, disabled, with the plain reason the server catalog gives; the
// caller's own authority (a server read) is shown on every screen. A receipt is shown only after the server returns one. Nothing here is
// a business value, an amount or a total computed in the browser; fields are passed as typed, and the server validates them again.
import { createLanguage, validateBundle, isProfileId } from './language.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const short = v => typeof v === 'string' && UUID.test(v) ? v.slice(0, 8) : String(v ?? '');
// Selects fed from a server read: {read, rows: row => bool, value: row => string, label: (row, t) => text}
const member = { read: 'staff', rows: r => r.kind === 'MEMBER' && r.state === 'ACTIVE', value: r => r.principal_id, label: (r, t) => t('ws.memberLabel', { id: short(r.principal_id) }) };
const catalogRow = (kind, label) => ({ read: 'profile', rows: r => r.kind === kind, value: r => r.id, label: label });
const business = catalogRow('BUSINESS', r => `${r.label} · ${short(r.id)}`);
const profileVersion = catalogRow('PROFILE', r => `${r.label} v${r.version}`);
const packVersion = catalogRow('PACK', r => `${r.label} r${r.version}`);
const methodVersion = catalogRow('METHOD', r => r.label);
// B03 master data: one server read (UI-04) serves the item, unit and barcode screens, so each screen's own read feeds its pick lists.
const unitOf = read => ({ read, requireCurrentSelection: true, rows: r => r.kind === 'UNIT', value: r => r.id, label: r => `${r.code} · ${r.dimension}` });
const itemKind = (r, t) => r.item_kind || t('ws.value.UNKNOWN');
// Put the stable code and kind first in native option text. Keep the full selected identity visible below it.
const itemOf = read => ({ read, rows: r => r.kind === 'ITEM' && r.state === 'ACTIVE', value: r => r.id, requireCurrentSelection: true,
  label: (r, t) => `${r.code} · ${itemKind(r, t)} · ${r.label}`,
  describe: (r, t) => `${t('ws.field.code')}: ${r.code} · ${t('ws.field.item_kind')}: ${itemKind(r, t)} · ${r.label}` });
// B04 S11 (PROVISIONAL): one server read (UI-07) feeds the treasury screen's pick lists.
const tre = (kind, ok, label) => ({ read: 'treasury', rows: r => r.kind === kind && ok(r), value: r => r.id, label });
const entityPick = tre('ENTITY', () => true, r => `${r.label} · ${r.currency}`);
const periodPick = tre('PERIOD', r => r.state === 'OPEN', r => r.label);
const budgetPick = tre('BUDGET', r => r.is_current === true && r.state === 'ACTIVE', r => `${r.label} · v${r.version}`);
const partyPick = { read: 'parties', rows: r => r.state === 'ACTIVE', value: r => r.id, label: r => r.name };
// UI-B04-S1: only the requester may use an approval (the writer adopts for the requester only), once.
const usableApproval = (action, r) => r.action_key === action && r.state === 'APPROVED' && r.used === false && r.mine === true && !!r.review_id;
const bookEntity = { read: 'b04_books', rows: r => r.kind === 'ENTITY', value: r => r.id, label: r => r.label };
const bookCount = (count, t) => count ?? t('ws.value.UNKNOWN');
const bookChart = { read: 'b04_books', requireCurrentSelection: true, rows: r => r.kind === 'CHART', value: r => r.id, label: (r, t) => `${r.label} · ${bookCount(r.accounts, t)}`, disabled: r => r.state !== 'CURRENT' };
// Only a reference in this authorized response can identify an approved target.
// A matching label alone is never a join key. Disambiguate identical names with the full identifier.
function bookTarget(rows, kind, id) {
  if (!UUID.test(id)) return null;
  const matches = rows.filter(r => r.kind === kind && r.id === id);
  if (matches.length !== 1) return null;
  const row = matches[0], label = typeof row.label === 'string' && row.label.trim();
  if (!label) return null;
  const shared = rows.some(r => r.kind === kind && r.id !== id && typeof r.label === 'string' && r.label.trim() === label);
  return { label: shared ? label + ' · ' + id : label, current: kind !== 'CHART' || row.state === 'CURRENT' };
}
const approvalOf = (action, r) => r.action_key === action && r.state === 'APPROVED' && r.used === false && !!r.review_id;
// B04 slices whose every command is HELD by its writer: the screen lists them, disabled, with the writer's own reason.
const heldScreen = (id, ops) => ({ id, group: 'B04', provisional: true, authority: [...new Set(ops.map(o => o[1]))], actions: ops.map(o => ({ op: 'b04_' + o[0] })) });
// B02-F: the current members a reviewer role can be given to (UI-10 MEMBER rows).
const roleMember = { read: 'roles', rows: r => r.kind === 'MEMBER', value: r => r.principal_id, label: (r, t) => t('ws.memberLabel', { id: short(r.principal_id) }) };
// B02-E: one server read (UI-09) feeds the business and sites screen's pick lists (evidence records by id and media type only).
const hier = (kind, ok = () => true, label = r => `${r.label} · ${short(r.id)}`) => ({ read: 'hierarchy', rows: r => r.kind === kind && ok(r), value: r => r.id, label });
const evidencePick = hier('EVIDENCE', () => true, (r, t) => t('ws.evidenceLabel', { id: short(r.id), type: r.label }));
// B02-H: the caller's own work-context read (UI-12) feeds the "may I do this here?" action list and the members a grant may be passed to.
const workAction = { read: 'work_context', rows: r => r.kind === 'ACTION', value: r => r.action_key, label: r => r.action_key };
const workMember = { read: 'work_context', rows: r => r.kind === 'MEMBER', value: r => r.principal_id, label: (r, t) => t('ws.memberLabel', { id: short(r.principal_id) }) };
const placeIds = r => Object.fromEntries(['entity_id', 'business_id', 'site_id', 'location_id'].filter(f => r[f]).map(f => [f, r[f]]));
const grantable = { read: 'staff', rows: r => r.kind === 'ACTION', value: r => r.action_key, label: r => r.action_key, disabled: r => r.state !== 'SUPPORTED' };

// Screen registry. read: the screen's list read; authority: action keys whose OWN facts are shown; actions: command ops (from CONSOLE_OPS);
// list.rowActions: commands started from one row (the row fills the id field).
export const SCREENS = Object.freeze([
  { id: 'overview', group: 'B02', read: 'status', authority: ['GrantAuthority', 'RevokeAuthority', 'AddMember', 'GrantSupport', 'RevokeSupport', 'SuspendTenant', 'ResumeTenant',
      'ComposeProfile', 'PreviewActivation', 'ActivateProfile', 'RegisterParty', 'RegisterItem', 'PublishConversion', 'RegisterBarcode', 'CaptureOccurrence', 'ResolveDuplicate',
      'StageOpening', 'ApproveOpening', 'ReviewAction'],
    list: { fields: ['tenant_name', 'tenant_state', 'scope_kind', 'tenant_version'] }, actions: [] },
  { id: 'staff', group: 'B02', read: 'staff', authority: ['GrantAuthority', 'RevokeAuthority', 'AddMember'],
    list: { rows: r => r.kind === 'GRANT', title: r => r.action_key, fields: ['state', 'effect', 'principal_id', 'valid_from', 'valid_to', 'ended_at'],
      rowActions: [{ op: 'revoke_authority', when: r => r.state === 'CURRENT' || r.state === 'FUTURE', fill: r => ({ grant_id: r.id }), fields: [{ name: 'reason', type: 'text' }, { name: 'confirm', type: 'confirm' }] }] },
    extraLists: [{ heading: 'ws.members', rows: r => r.kind === 'MEMBER', title_of: r => short(r.principal_id), fields: ['state', 'valid_from', 'valid_to'] }],
    actions: [
      { op: 'grant_authority', fields: [{ name: 'subject_id', type: 'select', source: member }, { name: 'action_key', type: 'select', source: grantable },
        { name: 'effect', type: 'choice', options: ['ALLOW', 'DENY'] }, { name: 'valid_from', type: 'start' }, { name: 'valid_to', type: 'instant' },
        { name: 'delegable', type: 'bool' }] },
      { op: 'grant_authority_below_root' },
      // B02-F: AddMember (048). A person is named by id (there is no invitation or person search yet); the writer checks they are active.
      { op: 'add_member', fields: [{ name: 'principal_id', type: 'uuid' }, { name: 'valid_to', type: 'instant', optional: true }] }] },
  { id: 'support', group: 'B02', read: 'support', authority: ['GrantSupport', 'RevokeSupport'],
    list: { rows: r => r.kind === 'GRANT', title: r => short(r.support_principal_id), fields: ['state', 'branch', 'expires_at', 'created_at', 'suspension_mode', 'ended_at', 'end_cause'],
      rowActions: [{ op: 'revoke_support', when: r => r.state === 'ACTIVE', fill: r => ({ support_grant_id: r.id }), fields: [{ name: 'reason', type: 'text' }, { name: 'confirm', type: 'confirm' }] }] },
    extraLists: [{ heading: 'ws.consents', rows: r => r.kind === 'CONSENT', title_of: r => short(r.support_principal_id), fields: ['state', 'expires_at', 'created_at', 'ended_at'] }],
    actions: [{ op: 'grant_support', fields: [{ name: 'support_principal_id', type: 'uuid' }, { name: 'expires_at', type: 'instant' }, { name: 'consent_evidence_id', type: 'uuid' }] }] },
  { id: 'suspension', group: 'B02', read: 'lifecycle', authority: ['SuspendTenant', 'ResumeTenant'],
    list: { title: r => r.kind, fields: ['effective_at', 'basis', 'branch', 'reason', 'tenant_version', 'observed_at'] },
    actions: [{ op: 'suspend_tenant' }, { op: 'resume_tenant' }] },
  { id: 'resource', group: 'B02', read: 'resource',
    list: { title: r => r.resource_mode ?? 'UNKNOWN', fields: ['optional_work', 'mandatory_work', 'export_work', 'stale', 'measured_at', 'mode_version', 'environment'] }, actions: [] },
  { id: 'configuration', group: 'B02', read: 'configuration', authority: ['ResolveEffectiveConfiguration', 'DefineAttribute', 'EnableTracking'],
    lookup: { op: 'resolve_effective_configuration', fields: [{ name: 'setting_key', type: 'select' }, { name: 'selectors', type: 'selectors' }, { name: 'as_of', type: 'instant' }] },
    list: { title: r => r.attribute_key, fields: ['entity_kind', 'value_type', 'in_effect', 'effective_state', 'effective_from', 'valid_until', 'version', 'sensitivity', 'allowed_values', 'precision'] },
    actions: [
      { op: 'define_attribute', fields: [{ name: 'entity_kind', type: 'choice', options: ['mdm.party', 'mdm.item_variant'] }, { name: 'attribute_key', type: 'key' },
        { name: 'value_type', type: 'choice', options: ['TEXT', 'DECIMAL', 'INTEGER', 'BOOLEAN', 'DATE', 'ENUM'] }, { name: 'sensitivity', type: 'key' },
        { name: 'allowed_values', type: 'list', optional: true }, { name: 'precision', type: 'int', optional: true }, { name: 'effective_from', type: 'start' },
        { name: 'expected_version', type: 'int', optional: true }] },
      { op: 'define_attribute_reference' }, { op: 'define_attribute_units' }, { op: 'enable_tracking' },
      { op: 'publish_configuration_assignment' }, { op: 'reset_configuration_assignment' }] },
  { id: 'profile', group: 'B02', read: 'profile', authority: ['ComposeProfile', 'PreviewActivation', 'ActivateProfile'],
    list: { rows: r => r.kind === 'PLAN', title: r => short(r.id), fields: ['state', 'result', 'reasons', 'business_id', 'profile_version_id', 'previewed', 'created_at'],
      rowActions: [{ op: 'preview_activation', when: r => r.state === 'COMPATIBLE' || r.state === 'PREVIEWED', fill: r => ({ activation_plan_id: r.id }), fields: [] }] },
    extraLists: [{ heading: 'ws.catalog', rows: r => r.kind !== 'PLAN', title_of: r => r.label ?? short(r.id), fields: ['kind', 'version', 'state'] }],
    actions: [
      { op: 'compose_profile', fields: [{ name: 'business_id', type: 'select', source: business }, { name: 'profile_version_id', type: 'select', source: profileVersion },
        { name: 'pack_version_ids', type: 'multi', source: packVersion }, { name: 'method_version_ids', type: 'multi', source: methodVersion }] },
      { op: 'activate_profile' }] },
  { id: 'approval', group: 'B02', link: '#approval-settings' },
  // B02 catch-up: the review queue (UI-08) and the merged ReviewAction writer (052). The row fills the request exactly as read.
  { id: 'reviews', group: 'B02', read: 'reviews', authority: ['ReviewAction'],
    list: { title: (r, step) => `${step(r.action_key)}${r.amount ? ' · ' + r.amount + ' ' + (r.currency ?? '') : ''}`, fields: ['state', 'approvals', 'required', 'stage_key', 'valid_until', 'created_at'],
      // B02-I: RETURN (back to the requester) and ACKNOWLEDGE (seen; never counts) next to approve and reject (052 ReviewAction)
      rowActions: ['review_approve', 'review_reject', 'review_return', 'review_acknowledge'].map(op => ({ op, fill: r => ({ request_id: r.id, expected_request_version: Number(r.request_version), review_stage_key: r.stage_key,
        request_payload_hash: r.request_payload_hash, route_version_id: r.route_version_id, stage_assignment_id: r.stage_assignment_id }),
        fields: op === 'review_reject' || op === 'review_return' ? [{ name: 'reason', type: 'text' }, { name: 'confirm', type: 'confirm' }] : [{ name: 'reason', type: 'text' }] })) },
    actions: [] },
  // B02 catch-up, slice B02-I: my requests (UI-14) and TransitionRequest (052). The requester withdraws their own open request; once a
  // review window has passed, a TransitionRequest holder marks the request expired. The row fills the request and its version exactly as
  // read; the person types only the reason. Returning a request is a reviewer's step (Reviews); an approval is used inside its own step.
  { id: 'requests', group: 'B02', read: 'my_requests', authority: ['TransitionRequest'],
    list: { rows: r => r.kind === 'MINE', title: (r, step) => `${step(r.action_key)}${r.amount ? ' · ' + r.amount + ' ' + (r.currency ?? '') : ''}`,
      fields: ['id', 'version', 'state', 'approvals', 'required', 'valid_until', 'window_passed', 'reason', 'decision_reason', 'created_at'],
      rowActions: [
        { op: 'withdraw_request', when: r => r.can_withdraw === true, fill: r => ({ request_id: r.id, expected_version: Number(r.version) }),
          fields: [{ name: 'reason', type: 'text' }, { name: 'confirm', type: 'confirm' }] },
        { op: 'expire_request', when: r => r.can_withdraw === true && r.window_passed === true, fill: r => ({ request_id: r.id, expected_version: Number(r.version) }),
          fields: [{ name: 'reason', type: 'text' }, { name: 'confirm', type: 'confirm' }] }] },
    extraLists: [{ heading: 'ws.lapsedRequests', rows: r => r.kind === 'LAPSED', title_of: (r, step) => `${step(r.action_key)}${r.amount ? ' · ' + r.amount + ' ' + (r.currency ?? '') : ''}`,
      fields: ['id', 'version', 'state', 'valid_until', 'created_at'],
      rowActions: [{ op: 'expire_request', when: r => r.window_passed === true, fill: r => ({ request_id: r.id, expected_version: Number(r.version) }), fields: [{ name: 'reason', type: 'text' }, { name: 'confirm', type: 'confirm' }] }] }],
    actions: [{ op: 'return_request' }, { op: 'adopt_request' }] },
  // B02 catch-up, slice B02-F: reviewer roles (051 R-09; read UI-10). A role key is registered once; it is given to a current member and
  // taken back with a reason. The row fills the assignment's version exactly as read (0 for someone who never had the role).
  { id: 'roles', group: 'B02', read: 'roles', authority: ['RegisterRoleKey', 'AssignRoleKey'],
    list: { rows: r => r.kind === 'ASSIGNMENT', title: r => `${r.reviewer_role} · ${short(r.principal_id)}`, fields: ['operation', 'holds_role', 'version', 'valid_from', 'valid_to', 'reason'],
      rowActions: [
        { op: 'revoke_role', when: r => r.holds_role === true, fill: r => ({ reviewer_role: r.reviewer_role, principal_id: r.principal_id, expected_version: Number(r.version) }),
          fields: [{ name: 'reason', type: 'text' }, { name: 'confirm', type: 'confirm' }] },
        { op: 'assign_role', when: r => r.holds_role === false, fill: r => ({ reviewer_role: r.reviewer_role, principal_id: r.principal_id, expected_version: Number(r.version) }),
          fields: [{ name: 'valid_to', type: 'instant', optional: true }] }] },
    extraLists: [{ heading: 'ws.roleKeys', rows: r => r.kind === 'ROLE', title_of: r => r.reviewer_role, fields: ['role_kind', 'created_at'],
      rowActions: [{ op: 'assign_role', fill: r => ({ reviewer_role: r.reviewer_role, expected_version: 0 }),
        fields: [{ name: 'principal_id', type: 'select', source: roleMember }, { name: 'valid_to', type: 'instant', optional: true }] }] }],
    actions: [{ op: 'register_role_key', fields: [{ name: 'reviewer_role', type: 'key' }, { name: 'role_kind', type: 'choice', options: ['REVIEWER'] }] }] },
  // B02 catch-up, slice B02-G: devices (UI-11, 054). A device is enrolled only by its own holder: the server's SELF row fills the person.
  // Ending a device needs a reason and the confirm tick; its unsent work stays for review and nothing is wiped (the writer's own facts).
  { id: 'devices', group: 'B02', read: 'devices', authority: ['EnrollDevice', 'RevokeDevice'],
    list: { rows: r => r.kind === 'DEVICE', title: r => `${r.device_key} · ${short(r.principal_id)}`,
      fields: ['state', 'own_device', 'fingerprint_prefix', 'valid_from', 'valid_to', 'revoked_at', 'reason', 'queue_disposition', 'remote_wipe'],
      rowActions: [
        { op: 'revoke_device', when: r => r.state === 'ACTIVE', fill: r => ({ device_id: r.id }),
          fields: [{ name: 'reason', type: 'text' }, { name: 'effective_at', type: 'start' }, { name: 'confirm', type: 'confirm' }] }] },
    extraLists: [{ heading: 'ws.deviceSelf', rows: r => r.kind === 'SELF', title_of: r => short(r.principal_id), fields: [],
      rowActions: [{ op: 'enroll_device', fill: r => ({ principal_id: r.principal_id }),
        fields: [{ name: 'device_key', type: 'key' }, { name: 'public_key_fingerprint', type: 'key' }, { name: 'valid_from', type: 'start' },
          { name: 'valid_to', type: 'instant' }] }] }] },
  // B02 catch-up, slice B02-H: where I work (UI-12, 051 C/2 SwitchContext), "may I do this here?" (051 ResolveScope) and passing one's own
  // passable grant on (051 GrantAuthority, delegation). Places are only those the caller's own SwitchContext grant reaches; the row fills
  // every id. Passing on keeps the parent's action and place; the writer checks the holder, the chain and the time limits again.
  { id: 'workplace', group: 'B02', read: 'work_context', authority: ['SwitchContext'],
    list: { rows: r => r.kind === 'CURRENT', title: r => r.label ?? short(r.scope_id), fields: ['scope_kind', 'version', 'created_at'] },
    extraLists: [
      { heading: 'ws.places', rows: r => r.kind === 'PLACE', title_of: r => r.label ?? short(r.scope_id), fields: ['scope_kind'],
        rowActions: [
          { op: 'switch_context', fill: placeIds, fields: [] },
          { op: 'check_scope', fill: r => ({ place_id: r.scope_id }), fields: [{ name: 'action_key', type: 'select', source: workAction }] }] },
      { heading: 'ws.myGrants', rows: r => r.kind === 'MYGRANT', title_of: r => `${r.action_key} · ${r.label ?? short(r.scope_id)}`, fields: ['scope_kind', 'valid_from', 'valid_to'],
        rowActions: [{ op: 'delegate_authority', fill: r => ({ parent_grant_id: r.id, action_key: r.action_key, place_id: r.scope_id }),
          fields: [{ name: 'subject_id', type: 'select', source: workMember }, { name: 'valid_from', type: 'start' }, { name: 'valid_to', type: 'instant' },
            { name: 'delegable', type: 'bool' }] }] }] },
  // B02 catch-up, slice B02-E: business and sites (UI-09). Entities and businesses are set up here; sites are opened, paused, resumed and
  // closed by the merged 051 command routes; locations sit under a site. Evidence records are picked by id from the server's list; the
  // row fills the site's or business's version exactly as read, and the writer compares it again.
  { id: 'business', group: 'B02', read: 'hierarchy', authority: ['ProvisionLegalEntity', 'ProvisionBusiness', 'TransitionBusinessLifecycle', 'CreateSite',
      'ConfigureLocation', 'PauseSite', 'ResumeSite', 'CloseSite'],
    list: { rows: r => r.kind === 'SITE', title: r => `${r.label} · ${r.code}`, fields: ['state', 'version', 'subkind', 'effective_from'],
      rowActions: [
        { op: 'configure_location', when: r => r.state === 'ACTIVE', fill: r => ({ site_id: r.id }),
          fields: [{ name: 'location_code', type: 'key' }, { name: 'location_kind', type: 'key' }, { name: 'parent_location_id', type: 'select', source: hier('LOCATION'), optional: true },
            { name: 'effective_from', type: 'start' }] },
        { op: 'pause_site', when: r => r.state === 'ACTIVE', fill: r => ({ site_id: r.id }),
          fields: [{ name: 'reason', type: 'text' }, { name: 'effective_from', type: 'start' }, { name: 'disposition_plan_id', type: 'select', source: evidencePick }] },
        { op: 'resume_site', when: r => r.state === 'PAUSED', fill: r => ({ site_id: r.id, expected_version: Number(r.version) }),
          fields: [{ name: 'effective_at', type: 'start' }, { name: 'review_evidence_id', type: 'select', source: evidencePick },
            { name: 'reconciliation_ids', type: 'multi', source: evidencePick }] },
        { op: 'close_site', when: r => r.state !== 'CLOSED', fill: r => ({ site_id: r.id, expected_version: Number(r.version) }),
          fields: [{ name: 'reason', type: 'text' }, { name: 'effective_at', type: 'start' }, { name: 'review_evidence_id', type: 'select', source: evidencePick },
            { name: 'reconciliation_ids', type: 'multi', source: evidencePick }, { name: 'confirm', type: 'confirm' }] }] },
    extraLists: [
      { heading: 'ws.businesses', rows: r => r.kind === 'BUSINESS', title_of: r => r.label, fields: ['state', 'version', 'subkind', 'effective_from'],
        rowActions: [
          { op: 'create_site', when: r => r.state === 'ACTIVE', fill: r => ({ business_id: r.id }),
            fields: [{ name: 'site_name', type: 'text' }, { name: 'site_code', type: 'key' }, { name: 'site_kind', type: 'key' }, { name: 'effective_from', type: 'start' }] },
          { op: 'transition_business_lifecycle', when: r => r.state === 'ACTIVE' || r.state === 'PAUSED', fill: r => ({ business_id: r.id, expected_version: Number(r.version) }),
            fields: [{ name: 'transition', type: 'choice', options: ['PAUSE', 'RESUME', 'ARCHIVE'] }, { name: 'reason', type: 'text' }, { name: 'effective_at', type: 'start' },
              { name: 'review_evidence_id', type: 'select', source: evidencePick }, { name: 'reconciliation_ids', type: 'multi', source: evidencePick },
              { name: 'confirm', type: 'confirm' }] }] },
      { heading: 'ws.entities', rows: r => r.kind === 'ENTITY', title_of: r => r.label, fields: ['currency', 'code', 'state', 'effective_from'] },
      { heading: 'ws.locations', rows: r => r.kind === 'LOCATION', title_of: r => r.label, fields: ['subkind', 'state', 'effective_from'] }],
    actions: [
      { op: 'provision_legal_entity', fields: [{ name: 'legal_name', type: 'text' }, { name: 'base_currency', type: 'key' }, { name: 'jurisdiction_key', type: 'key' },
        { name: 'effective_from', type: 'start' }, { name: 'evidence_id', type: 'select', source: evidencePick, optional: true }] },
      { op: 'provision_business', fields: [{ name: 'entity_id', type: 'select', source: hier('ENTITY', r => r.state === 'ACTIVE', r => `${r.label} · ${r.currency}`) },
        { name: 'business_name', type: 'text' }, { name: 'profile_version_id', type: 'select', source: hier('PROFILE', () => true, r => `${r.label} v${r.version}`) },
        { name: 'locale', type: 'choice', options: ['BN', 'ENG_BNG', 'EN'] }, { name: 'base_currency', type: 'key' }, { name: 'timezone', type: 'key' },
        { name: 'effective_from', type: 'start' }] }] },
  { id: 'parties', group: 'B03', read: 'parties', authority: ['RegisterParty', 'RegisterPartyContact', 'PublishMasterAttribute'],
    list: { title: r => r.name, fields: ['party_code', 'party_kind', 'roles', 'roles_later', 'roles_ended', 'role_until', 'state', 'created_at'] },
    actions: [
      { op: 'register_party', fields: [{ name: 'party_name', type: 'text' }, { name: 'role_key', type: 'key' }, { name: 'valid_to', type: 'instant', optional: true }] },
      { op: 'register_party_person' }, { op: 'register_party_alias' }, { op: 'register_party_contact' }, { op: 'publish_master_attribute' }] },
  { id: 'items', group: 'B03', read: 'items', authority: ['RegisterItem', 'RetireMasterIdentity'],
    list: { rows: r => r.kind === 'ITEM', title: r => r.label, fields: ['code', 'item_kind', 'base_unit', 'state', 'created_at'] },
    actions: [
      { op: 'register_item', fields: [{ name: 'item_name', type: 'text' }, { name: 'item_kind', type: 'key' }, { name: 'base_uom_id', type: 'select', source: unitOf('items') }] },
      { op: 'register_item_variant' }, { op: 'register_item_alias' }, { op: 'retire_master_identity' }] },
  { id: 'units', group: 'B03', read: 'units', authority: ['PublishConversion'],
    list: { rows: r => r.kind === 'CONVERSION', title: r => `${r.from_unit} → ${r.to_unit}`, fields: ['numerator', 'denominator', 'item_label', 'rounding', 'effective_from', 'in_effect', 'created_at'] },
    extraLists: [{ heading: 'ws.unitList', rows: r => r.kind === 'UNIT', title_of: r => r.code, fields: ['dimension', 'unit_precision'] }],
    actions: [
      { op: 'publish_conversion', fields: [{ name: 'from_uom_id', type: 'select', source: unitOf('units') }, { name: 'to_uom_id', type: 'select', source: unitOf('units') },
        { name: 'numerator', type: 'decimal' }, { name: 'denominator', type: 'decimal' }, { name: 'rounding', type: 'key' }, { name: 'effective_from', type: 'start' },
        { name: 'item_id', type: 'select', source: itemOf('units'), optional: true }] },
      { op: 'publish_unit' }] },
  { id: 'barcodes', group: 'B03', read: 'barcodes', authority: ['RegisterBarcode'],
    list: { rows: r => r.kind === 'BARCODE', title: r => r.code, fields: ['scheme', 'item_label', 'state', 'created_at'] },
    actions: [
      { op: 'register_barcode', fields: [{ name: 'item_id', type: 'select', source: itemOf('barcodes') }, { name: 'code', type: 'key' }, { name: 'scheme', type: 'key' }] },
      { op: 'register_barcode_scheme' }, { op: 'register_barcode_pack' }, { op: 'register_barcode_variant' }] },
  // B03-B. A form version is published by the deployment (PublishFormVersion is held); each form in force offers a capture built from its
  // own typed fields (row action; the form hash the server read returned is sent back and checked again by the writer). No evidence field.
  { id: 'forms', group: 'B03', read: 'forms', authority: ['CaptureOccurrence', 'PublishFormVersion'],
    list: { rows: r => r.kind === 'FORM', title: r => `${r.form_name} · r${r.revision}`, fields: ['effective_from', 'in_force', 'can_capture', 'fields', 'created_at'],
      show: { fields: (r, t) => (r.fields ?? []).map(f => `${factLabel(f, t)} · ${t('ws.factKind.' + f.kind)}${f.required ? '' : ' · ' + t('ws.optional')}${f.sensitive ? ' · ' + t('ws.factSensitive') : ''}`) },
      rowActions: [{ op: 'capture_occurrence', when: r => r.can_capture === true, fill: r => ({ form_version_id: r.id, form_hash: r.form_hash }),
        fields: [{ name: 'origin_id', type: 'key' }, { name: 'occurred_at', type: 'instant' }],
        facts: r => (r.fields ?? []).map(f => ({ name: 'fact:' + f.key, type: 'fact', fact: f })) }] },
    extraLists: [{ heading: 'ws.captureList', rows: r => r.kind === 'CAPTURE', title_of: r => r.origin_id, fields: ['form_name', 'occurred_at', 'capture_state', 'facts', 'dedup_case_id', 'created_at'],
      show: { facts: (r, t) => (r.facts ?? []).map(f => `${factLabel(f, t)}: ${factValue(f, t)}`) } }],
    actions: [{ op: 'publish_form_version' }, { op: 'capture_with_evidence' }, { op: 'offline_replay' }] },
  { id: 'duplicates', group: 'B03', read: 'duplicates', authority: ['ResolveDuplicate', 'CaptureOccurrence'],
    list: { title: r => `${r.first_origin} / ${r.second_origin}`, fields: ['state', 'decision', 'form_name', 'identity', 'first_origin', 'first_at', 'second_origin', 'second_at', 'reason', 'updated_at'],
      show: { identity: (r, t) => (r.identity ?? []).map(f => `${factLabel(f, t)}: ${factValue(f, t)}`) },
      rowActions: [{ op: 'resolve_duplicate', singleUse: true, when: r => r.state === 'OPEN' && r.can_resolve === true, fill: r => ({ dedup_case_id: r.id, decision: 'SAME_OCCURRENCE' }),
        fields: [{ name: 'reason', type: 'text' }, { name: 'confirm', type: 'confirm' }] }] },
    actions: [{ op: 'resolve_duplicate_distinct' }] },
  { id: 'projections', group: 'B03', read: 'work_context', selected: true, authority: ['ReadScopedProjection'],
    lookup: { op: 'read_scoped_projection', fields: [{ name: 'projection_key', type: 'key' }, { name: 'page_size', type: 'int', optional: true }] } },
  { id: 'evidence', group: 'B03', read: 'work_context', selected: true, authority: ['OpenEvidenceIntent'],
    actions: [
      { op: 'open_evidence_intent', fields: [
        { name: 'intent_kind', type: 'choice', options: ['RULE_DEFINITION', 'CAPABILITY_BLUEPRINT'] },
        { name: 'intent_key', type: 'text' }, { name: 'target_key', type: 'text' }, { name: 'version_key', type: 'text' },
        { name: 'target_digest', type: 'text' }, { name: 'expires_at', type: 'instant', label: 'intent_expiry' },
        { name: 'confirm', type: 'confirm' }] },
      { op: 'register_evidence_artifact' }, { op: 'open_opening_intent' }, { op: 'open_other_rule_intent' }] },
  { id: 'openings', group: 'B03', read: 'openings', authority: ['StageOpening', 'ApproveOpening'],
    list: { title: r => r.kind === 'BATCH' ? r.as_of : r.legacy_namespace, fields: ['kind', 'state', 'row_count', 'subject_kind', 'created_at'] },
    actions: [{ op: 'stage_opening' }, { op: 'approve_opening' }, { op: 'register_identity_crosswalk' }] },
  // ---- B04 (PROVISIONAL until the B04 writers reach canonical). S11: budgets, reservations and credit limits. Money steps go: ask for
  // approval (the server computes what is approved) -> two other people approve on the Reviews screen -> use the approval once.
  { id: 'b04_treasury', group: 'B04', provisional: true, read: 'treasury', authority: ['PublishBudget', 'ReserveHeadroom', 'ReleaseCommitment', 'PublishCreditPolicy', 'ReviewAction'],
    list: { rows: r => r.kind === 'BUDGET', title: r => r.label, fields: ['version', 'state', 'is_current', 'amount', 'currency', 'open_amount', 'headroom', 'created_at'] },
    extraLists: [
      { heading: 'ws.approvals', rows: r => r.kind === 'APPROVAL', title_of: (r, step) => `${step(r.action_key)} · ${r.amount} ${r.currency}`, fields: ['state', 'used', 'mine', 'created_at'],
        rowActions: [
          { op: 'publish_budget', when: r => approvalOf('PublishBudget', r), fill: r => ({ review_id: r.review_id, approved_amount: r.amount }),
            fields: [{ name: 'entity_id', type: 'select', source: entityPick }, { name: 'period_id', type: 'select', source: periodPick }, { name: 'purpose_key', type: 'key' }] },
          { op: 'reserve_headroom', when: r => approvalOf('ReserveHeadroom', r), fill: r => ({ amount: r.amount }),
            fields: [{ name: 'budget_envelope_id', type: 'select', source: budgetPick }, { name: 'purpose_ref', type: 'select', source: budgetPick }, { name: 'commitment_until', type: 'instant' }] },
          { op: 'publish_credit_policy', when: r => approvalOf('PublishCreditPolicy', r), fill: r => ({ review_id: r.review_id, credit_limit: r.amount, currency: r.currency }),
            fields: [{ name: 'party_id', type: 'select', source: partyPick }, { name: 'valid_from', type: 'instant' }, { name: 'valid_to', type: 'instant', optional: true }] }] },
      { heading: 'ws.commitments', rows: r => r.kind === 'COMMITMENT', title_of: r => r.label, fields: ['amount', 'remaining', 'currency', 'state', 'expires_at', 'created_at'],
        rowActions: [{ op: 'release_commitment', when: r => r.state === 'RESERVED' && r.remaining !== '0', fill: r => ({ commitment_id: r.id }),
          fields: [{ name: 'reason', type: 'text' }, { name: 'confirm', type: 'confirm' }] }] },
      { heading: 'ws.creditPolicies', rows: r => r.kind === 'CREDIT', title_of: r => r.label, fields: ['amount', 'currency', 'version', 'state', 'valid_from', 'valid_to', 'created_at'] }],
    actions: [
      { op: 'request_budget_approval', fields: [{ name: 'entity_id', type: 'select', source: entityPick }, { name: 'period_id', type: 'select', source: periodPick },
        { name: 'purpose_key', type: 'key' }, { name: 'approved_amount', type: 'decimal' }, { name: 'valid_until', type: 'instant' }] },
      { op: 'request_reserve_approval', fields: [{ name: 'budget_envelope_id', type: 'select', source: budgetPick }, { name: 'amount', type: 'decimal' },
        { name: 'purpose_ref', type: 'select', source: budgetPick }, { name: 'commitment_until', type: 'instant' }, { name: 'valid_until', type: 'instant' }] },
      { op: 'request_credit_approval', fields: [{ name: 'party_id', type: 'select', source: partyPick }, { name: 'credit_limit', type: 'decimal' }, { name: 'currency', type: 'key' },
        { name: 'valid_from', type: 'instant' }, { name: 'valid_to', type: 'instant', optional: true }, { name: 'valid_until', type: 'instant' }] },
      { op: 'b04_consume_commitment' }, { op: 'b04_approve_funding_plan' }, { op: 'b04_assign_restricted_fund' }, { op: 'b04_close_restricted_fund' },
      { op: 'b04_register_bank_instrument' }, { op: 'b04_validate_restricted_spend' }] },
  // UI-B04-S1 (PROVISIONAL; read UI-13): the books. Fiscal periods and the chart of accounts go through the native S1 writers (067): ask for
  // approval of exactly the period or chart revision, two independent reviews on the Reviews screen, then the requester uses the approval
  // (every value comes from the approved request, nothing typed). Registering a chart document and the journal / FX steps stay HELD.
  { id: 'b04_ledger', group: 'B04', provisional: true, read: 'b04_books', authority: ['DefineFiscalPeriod', 'PublishChartOfAccounts', 'PostJournal', 'ReverseJournal', 'PublishFXRate'],
    list: { rows: r => r.kind === 'PERIOD', title: r => r.label, fields: ['state', 'version', 'created_at'] },
    extraLists: [
      { heading: 'ws.approvals', rows: r => r.kind === 'APPROVAL', fields: ['state', 'used', 'mine', 'created_at'],
        title_of: (r, step) => `${step(r.action_key)} · ${r.starts_on ? r.starts_on + ' – ' + r.ends_on : 'r' + r.revision + ' · ' + r.effective_from}`,
        rowActions: [
          { op: 'b04_define_fiscal_period', singleUse: true, when: r => usableApproval('DefineFiscalPeriod', r),
            fill: r => ({ entity_id: r.entity_id, starts_on: r.starts_on, ends_on: r.ends_on, review_id: r.review_id }), fields: [] },
          { op: 'b04_publish_chart_of_accounts', singleUse: true, when: r => usableApproval('PublishChartOfAccounts', r),
            fill: r => ({ entity_id: r.entity_id, revision: Number(r.revision), account_definition_ref: r.definition_id, effective_from: r.effective_from, review_id: r.review_id }), fields: [] }] },
      { heading: 'ws.companies', rows: r => r.kind === 'ENTITY', title_of: r => r.label, fields: ['currency', 'revision'],
        rowActions: [{ op: 'b04_request_chart_approval', fill: r => ({ entity_id: r.id, revision: Number(r.revision) }),
          fields: [{ name: 'account_definition_ref', type: 'select', source: bookChart }, { name: 'effective_from', type: 'date' }, { name: 'reason', type: 'text' },
            { name: 'valid_until', type: 'instant' }] }] },
      { heading: 'ws.charts', rows: r => r.kind === 'CHART', title_of: r => r.label, fields: ['accounts', 'state', 'valid_from', 'valid_to'] },
      { heading: 'ws.accountPlans', rows: r => r.kind === 'PLAN', title_of: r => `${r.label} · r${r.revision}`, fields: ['effective_from', 'state', 'created_at'] },
      { heading: 'ws.accounts', rows: r => r.kind === 'ACCOUNT', title_of: r => r.label, fields: ['account_kind', 'currency', 'state'] }],
    actions: [
      { op: 'b04_request_period_approval', fields: [{ name: 'entity_id', type: 'select', source: bookEntity }, { name: 'starts_on', type: 'date' }, { name: 'ends_on', type: 'date' },
        { name: 'reason', type: 'text' }, { name: 'valid_until', type: 'instant' }] },
      { op: 'b04_register_chart_definition' }, { op: 'b04_post_journal' }, { op: 'b04_reverse_journal' }, { op: 'b04_publish_fx_rate' }] },
  heldScreen('b04_close', [['close_period', 'ClosePeriod'], ['reopen_period', 'ReopenPeriod']]),
  heldScreen('b04_open_items', [['recognize_receivable', 'RecognizeReceivable'], ['allocate_open_item', 'AllocateOpenItem'], ['reverse_tender_allocation', 'ReverseTenderAllocation']]),
  heldScreen('b04_stock', [['reserve_stock', 'ReserveStock'], ['release_reservation', 'ReleaseReservation'], ['reverse_stock_movement', 'ReverseStockMovement'], ['record_disposition', 'RecordDisposition']]),
  heldScreen('b04_transfer', [['dispatch_stock', 'DispatchStock'], ['confirm_receipt', 'ConfirmReceipt'], ['issue_stock', 'IssueStock'], ['move_stock_within_site', 'MoveStockWithinSite'],
    ['record_count', 'RecordCount'], ['approve_count_adjustment', 'ApproveCountAdjustment']]),
  heldScreen('b04_quality', [['place_quality_hold', 'PlaceQualityHold'], ['record_inspection', 'RecordInspection'], ['release_quality', 'ReleaseQuality'], ['open_recall', 'OpenRecall'],
    ['prepare_recall_trace_snapshot', 'PrepareRecallTraceSnapshot'], ['trace_lot_genealogy', 'TraceLotGenealogy'], ['pack_stock', 'PackStock'],
    ['approve_fefo_exception', 'ApproveFEFOException'], ['validate_material_compatibility', 'ValidateMaterialCompatibility']]),
  heldScreen('b04_purchase', [['record_purchase_request', 'RecordPurchaseRequest'], ['publish_rfq', 'PublishRFQ'], ['record_supplier_quote', 'RecordSupplierQuote'],
    ['approve_supplier_qualification', 'ApproveSupplierQualification'], ['authorize_purchase', 'AuthorizePurchase'], ['record_receipt_evidence', 'RecordReceiptEvidence'],
    ['match_supplier_invoice', 'MatchSupplierInvoice'], ['close_purchase_order', 'ClosePurchaseOrder'], ['return_supplier_goods', 'ReturnSupplierGoods'],
    ['register_non_invoice_supplier_credit_basis', 'RegisterNonInvoiceSupplierCreditBasis'], ['resolve_advance', 'ResolveAdvance'], ['certify_grower_delivery', 'CertifyGrowerDelivery'],
    ['record_trade_document', 'RecordTradeDocument'], ['register_trade_shipment', 'RegisterTradeShipment']]),
  heldScreen('b04_tenders', [['record_cash_tender', 'RecordCashTender'], ['record_manual_bank_tender', 'RecordManualBankTender'], ['record_verified_capture', 'RecordVerifiedCapture'],
    ['manage_cash_shift', 'ManageCashShift'], ['record_cash_handover', 'RecordCashHandover'], ['resolve_diversion', 'ResolveDiversion']]),
  heldScreen('b04_bank', [['import_bank_statement', 'ImportBankStatement'], ['match_bank_statement', 'MatchBankStatement'], ['match_settlement', 'MatchSettlement'],
    ['split_tender', 'SplitTender'], ['authorize_refund', 'AuthorizeRefund'], ['record_verified_refund', 'RecordVerifiedRefund'], ['record_payroll_payment', 'RecordPayrollPayment'],
    ['reverse_payroll_payment', 'ReversePayrollPayment']]),
  heldScreen('b04_costing', [['allocate_cost', 'AllocateCost'], ['allocate_landed_cost', 'AllocateLandedCost'], ['publish_period_allocation_schedule', 'PublishPeriodAllocationSchedule'],
    ['execute_period_allocation_slot', 'ExecutePeriodAllocationSlot']]),
  heldScreen('b04_group', [['define_consolidation_perimeter', 'DefineConsolidationPerimeter'], ['match_intercompany', 'MatchIntercompany'], ['generate_consolidated_close', 'GenerateConsolidatedClose'],
    ['publish_asset_book_version', 'PublishAssetBookVersion'], ['prepare_asset_effect_basis', 'PrepareAssetEffectBasis'], ['recognize_asset_effect', 'RecognizeAssetEffect']]),
]);
// A paper form's own field label: the deployment's words for its label key when the catalog has them, else the field key as published.
// A captured value as the server returned it (text); only yes/no gets words, nothing is recomputed.
function factValue(f, t) { return f.kind === 'BOOLEAN' && (f.value === 'true' || f.value === 'false') ? t(f.value === 'true' ? 'ws.yes' : 'ws.no') : String(f.value ?? '—'); }
function factLabel(f, t) { const k = 'ws.formLabel.' + f.label_key; return t.has?.(k) ? t(k) : f.key; }
export const FIELD_TYPES = Object.freeze(['text', 'select', 'choice', 'instant', 'date', 'start', 'bool', 'key', 'decimal', 'uuid', 'int', 'list', 'multi', 'fact', 'confirm']);
// MC04 DEMO-ENV-r1: the environment is DEMO only when the SERVER's status row says so with every ruled field; anything else is unverified.
export function isDemoEnvironment(row) {
  return !!row && row.environment_kind === 'DEMO' && row.synthetic_scope === true && row.production_allowed === false && row.outbound_allowed === false && row.operational_activation === false;
}
export const NOW = '@now'; // 'start now': resolved once per attempt from the SERVER clock (see submit)

// Refusal body -> message key (plain words), plus the writer's hold key when the server gave one.
export function refusalMessage(status, body) {
  const code = typeof body?.code === 'string' ? body.code : (status >= 500 ? 'unavailable' : 'unavailable');
  const known = ['not_authorized', 'held', 'not_approved', 'real_only', 'conflict', 'refused_invalid', 'retry', 'unavailable', 'unauthenticated', 'invalid_request'];
  return { key: 'ws.err.' + (known.includes(code) ? code : 'unavailable'), reason: typeof body?.reason !== 'string' ? null : (code === 'held' || code === 'not_approved') ? (/^[A-Z][A-Z0-9_]{2,80}$/.test(body.reason) ? body.reason : null)
    : /^[a-z][a-z0-9_]{2,80}$/.test(body.reason) ? body.reason : null };
}
// The typed input of one action from the person's entries. Only listed fields are sent; an empty optional field is left out; nothing is
// defaulted on the person's behalf (no preselected choice, no assumed date). datetime-local values carry the device's own offset.
export function buildInput(action, values) {
  const input = {}, missing = [];
  for (const f of action.fields ?? []) {
    const raw = values?.[f.name];
    if (f.type === 'bool') { if (raw === true || raw === false) input[f.name] = raw; else missing.push(f.name); continue; }
    // confirm: a destructive or reversing action needs the person's explicit tick; it is never sent (the server decides again).
    if (f.type === 'confirm') { if (raw !== true) missing.push(f.name); continue; }
    if (f.type === 'start') {
      const mode = values?.[f.name + ':mode'], iso = mode === 'later' ? localInstant(String(raw ?? '')) : null;
      if (mode === 'now') input[f.name] = NOW; else if (iso) input[f.name] = iso; else missing.push(f.name);
      continue;
    }
    // multi: the ticked server rows, always sent (an empty list is a real choice); list: one value per line, as typed; int: digits only.
    if (f.type === 'multi') { input[f.name] = Array.isArray(raw) ? [...raw] : []; continue; }
    // fact: one typed value of a paper form, collected into values[{key, kind, value}] in the form's order. A sensitive or REFERENCE fact is
    // never sent (the writer holds both); a decimal goes as typed text, a whole number as a number, a date-time with the device's offset.
    if (f.type === 'fact') {
      const d = f.fact;
      if (d.sensitive || d.kind === 'REFERENCE') continue;
      if (raw === undefined || raw === null || String(raw).trim() === '') { if (d.required) missing.push(f.name); continue; }
      const x = String(raw).trim();
      const v = d.kind === 'BOOLEAN' ? (raw === true || raw === false ? raw : null) : d.kind === 'INTEGER' ? (/^-?[0-9]{1,16}$/.test(x) && Number.isSafeInteger(Number(x)) ? Number(x) : null)
        : d.kind === 'DATETIME' ? localInstant(x) : x;
      if (v === null) { missing.push(f.name); continue; }
      (input.values ??= []).push({ key: d.key, kind: d.kind, value: v });
      continue;
    }
    if (f.type === 'list') {
      const items = String(raw ?? '').split('\n').map(x => x.trim()).filter(Boolean);
      if (items.length) input[f.name] = items; else if (!f.optional) missing.push(f.name);
      continue;
    }
    if (raw === undefined || raw === null || String(raw).trim() === '') { if (!f.optional) missing.push(f.name); continue; }
    if (f.type === 'int') { const v = String(raw).trim(); if (/^[0-9]{1,15}$/.test(v)) input[f.name] = Number(v); else missing.push(f.name); continue; }
    if (f.type === 'instant') { const iso = localInstant(String(raw)); if (iso) input[f.name] = iso; else missing.push(f.name); continue; }
    // date: a calendar day as the device's date picker gives it (YYYY-MM-DD); the route checks that the day exists
    if (f.type === 'date') { const v = String(raw).trim(); if (/^\d{4}-\d{2}-\d{2}$/.test(v)) input[f.name] = v; else missing.push(f.name); continue; }
    input[f.name] = f.type === 'text' ? String(raw).trim() : String(raw);
  }
  return { input, missing };
}
export function localInstant(v) {
  if (typeof v !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(v);
  if (!m || m[1] === '0000') return null;
  // An offset-free ISO date-time is local. Reject calendar rollover and clocks that skipped this minute.
  const d = new Date(v);
  const matches = date => date.getFullYear() === +m[1] && date.getMonth() === +m[2] - 1 &&
    date.getDate() === +m[3] && date.getHours() === +m[4] && date.getMinutes() === +m[5];
  if (!matches(d)) return null;
  // Date picks the earlier occurrence of a repeated minute. Try the offset after the
  // transition as well, using the actual shift (some zones move by only half an hour).
  const tomorrow = new Date(d.getTime() + 24 * 60 * 60000);
  const shift = tomorrow.getTimezoneOffset() - d.getTimezoneOffset();
  if (shift > 0 && matches(new Date(d.getTime() + shift * 60000))) return null;
  const off = -d.getTimezoneOffset(), sign = off >= 0 ? '+' : '-', a = Math.abs(off);
  const wire = `${v}:00${sign}${String(Math.floor(a / 60)).padStart(2, '0')}:${String(a % 60).padStart(2, '0')}`;
  return Date.parse(wire) === d.getTime() ? wire : null;
}
// One idempotency key per attempted request: the same key while the input is unchanged (a retry, a language switch or a second tap can
// only replay), a new key once the input changes or after a committed receipt.
export function attemptKey(state, op, input, mint = () => crypto.randomUUID()) {
  const sig = JSON.stringify(input);
  if (!state.key || state.sig !== sig || state.done) { state.key = 'ui-' + op.replace(/_/g, '-') + '-' + mint(); state.sig = sig; state.done = false; }
  return state.key;
}

// Only the reviewed aggregate fields are displayable. Missing source counts stay absent.
export function projectionDetails(row) {
  const fields = row.coverage_state === 'UNKNOWN' ? ['eligible_count'] : ['eligible_count', 'covered_count', 'unknown_count'];
  const details = fields.filter(k => row[k] != null).map(k => [k, String(row[k])]);
  const ratio = row.coverage_ratio;
  if (ratio) details.push(['coverage_ratio', ratio.numerator + ' / ' + ratio.denominator]);
  details.push(['source_watermark', row.source_watermark]);
  return details;
}

export function mountWorkspace(section, deps = {}) {
  const doc = section.ownerDocument ?? document;
  const host = section.querySelector?.('.panel') ?? section; // the page's rail/panel frame stays; only the panel content is rendered
  const el = (tag, attrs = {}, ...kids) => { const n = doc.createElement(tag); for (const [k, v] of Object.entries(attrs)) { if (v === undefined || v === null || v === false) continue; if (k === 'text') n.textContent = v; else if (k in n && k !== 'list') n[k] = v; else n.setAttribute(k, v === true ? '' : v); } n.append(...kids.filter(Boolean)); return n; };
  let bundle = null, lang = null, profile = null, conn = null, ws = null, screenId = 'overview', catalog = null;
  const data = new Map(), authority = new Map(), forms = new Map(), results = new Map(), openCards = new Set(); // open cards survive a re-render (language switch)
  let busy = false, loadVersion = 0, skew = 0; // skew: server clock minus device clock, from each response's Date header
  // Offline: nothing is sent while the device says it is offline; typed entries stay on the screen (MC04 §7: clear not-committed status).
  const win = doc.defaultView;
  let online = win?.navigator?.onLine !== false;
  win?.addEventListener?.('online', () => { online = true; render(); });
  win?.addEventListener?.('offline', () => { online = false; render(); });
  const demoNow = () => { const st = data.get('status'); return isDemoEnvironment(st?.status === 200 ? st.body.rows?.[0] : null); };
  const t = (k, p) => lang ? lang.t(k, p) : '';
  t.has = k => !!lang?.has(k);
  const fmtInstant = v => { const d = new Date(v); return Number.isNaN(d.getTime()) ? String(v) : new Intl.DateTimeFormat(lang?.formatter ?? 'en', { dateStyle: 'medium', timeStyle: 'short', numberingSystem: bundle?.profiles?.find(p => p.id === profile)?.numbering ?? 'latn' }).format(d); };
  const value = (field, v) => {
    if (field === 'accounts') return String(bookCount(v, t));
    if (v === null || v === undefined || v === '') return '—';
    if (typeof v === 'boolean') return t(v ? 'ws.yes' : 'ws.no');
    // A Books plan takes effect on the approved calendar day. Other reads also use this key for instants.
    if (field === 'effective_from' && typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
    if (/(_at|_from|_to|_until|^at)$/.test(field) && typeof v === 'string' && !Number.isNaN(Date.parse(v))) return fmtInstant(v);
    if (field === 'reasons' && typeof v === 'string') { // a writer's reason token, optionally naming a pack or action: plain words when known
      const m = /^([a-z][a-z_]{2,60})(?::(.{1,160}))?$/.exec(v);
      if (m && lang?.has('ws.composeReason.' + m[1])) return t('ws.composeReason.' + m[1], { x: m[2] ?? '' });
    }
    if (typeof v === 'string' && /^[a-z][a-z_]{0,40}\.[a-z_.]{1,60}$/.test(v) && lang?.has('ws.value.' + field + '.' + v)) return t('ws.value.' + field + '.' + v); // e.g. mdm.party
    if (typeof v === 'string' && /^[A-Z][A-Z_]{1,40}$/.test(v)) {
      const own = 'ws.value.' + field + '.' + v, key = 'ws.value.' + v; // a field's own word first (e.g. branch TENANT), then the shared one
      if (lang?.has(own)) return t(own);
      if (lang?.has(key)) return t(key);
    }
    return UUID.test(String(v)) ? short(v) : String(v);
  };
  async function loadBundle() {
    if (bundle) return bundle;
    const r = await fetch('/workspace-locales.json', { cache: 'no-store' });
    const b = await r.json();
    if (validateBundle(b, { structuralOnly: true }).length) throw new Error('locale_unavailable');
    return (bundle = b);
  }
  const screen = () => SCREENS.find(s => s.id === screenId) ?? SCREENS[0];
  const post = async (op, extra) => {
    const r = await conn.post(op, { tenant_id: ws.tenant_id, scope_id: ws.scope_id, ...extra });
    const at = r?.date ? Date.parse(r.date) : NaN;
    if (!Number.isNaN(at)) skew = at - Date.now();
    return r;
  };
  // UI-002. The selected context is UI-12's CURRENT row. A workspace with no selection uses
  // its session scope. The read has no command key, receipt, automatic retry or local result.
  let lookup = null;
  async function loadLookup(version) {
    const ctx = await post('work_context', {});
    if (version !== loadVersion || ctx.status !== 200) return;
    const current = ctx.body.rows.find(r => r.kind === 'CURRENT');
    const scope = current?.scope_id ?? ws.scope_id;
    const serverTime = Date.parse(ctx.date);
    if (!scope || !Number.isFinite(serverTime)) return;
    const fact = await post('my_authority', { scope_id: scope, input: { actions: ['ResolveEffectiveConfiguration'] } });
    if (version !== loadVersion) return;
    lookup = {
      scope, label: current?.label, level: current?.scope_kind ?? data.get('status')?.body?.rows?.[0]?.scope_kind,
      allowed: fact.status === 200 && fact.body.rows?.some(r => r.action_key === 'ResolveEffectiveConfiguration' && r.allowed === true),
      at: new Date(serverTime).toISOString(), key: 'attribute.schema', ref: '', paired: false, pending: false,
    };
  }
  function lookupView(spec) {
    const x = lookup;
    const card = el('details', { className: 'ws-action', 'data-op': spec.op, open: true },
      el('summary', { text: t('ws.op.' + spec.op) }));
    if (!x) { card.append(el('p', { className: 'ws-hold', text: t('ws.err.unavailable') })); return card; }
    card.append(el('p', { text: t('ws.configGuide', { screen: t('ws.screen.workplace') }) }), el('strong', { text: [x.label, value('scope_kind', x.level)].filter(Boolean).join(' · ') }));
    const enabled = x.allowed && demoNow() && online && !x.pending;
    const form = el('form', { className: 'ws-form' });
    const field = (key, control) => {
      control.disabled = !enabled;
      form.append(el('label', { className: 'ws-field', for: control.id }, el('span', { text: t(key) }), control));
      return control;
    };
    const clear = () => {
      x.row = x.error = null;
      card.querySelector('#ws-resolution, .ws-bad')?.remove();
    };
    const option = (key, name) => el('option', { value: key, text: name, selected: x.key === key });
    const setting = field('ws.field.setting_key', el('select', { id: 'ws-setting' },
      option('attribute.schema', t('ws.configAttribute')), option('tracking.dimension', t('ws.configTracking')),
      el('optgroup', { label: t('ws.configOther') }, ...(catalog?.configuration_settings ?? [])
        .filter(k => !['attribute.schema', 'tracking.dimension'].includes(k)).map(k => option(k, k)))));
    setting.addEventListener('change', () => { clear(); x.key = setting.value; x.ref = ''; x.paired = false; render(); });
    const attr = x.key === 'attribute.schema', tracking = x.key === 'tracking.dimension';
    if (attr || tracking) {
      // Only the selected workspace's existing, authorized list can populate this picker.
      const rows = attr ? (data.get('configuration')?.body?.rows ?? []).filter(r => r.scope_id === x.scope) : [];
      const pick = rows.length ? field('ws.field.selectors', el('select', { id: 'ws-attribute' },
        el('option', { value: '', text: t('ws.choose') }), ...rows.map(r => el('option', {
          value: r.id, selected: r.id === x.ref, text: r.attribute_key + ' · ' + t('ws.field.version') + ' ' + r.version + ' · ' + value('entity_kind', r.entity_kind),
        })))) : null;
      const ref = field(tracking ? 'ws.configDimension' : pick ? 'ws.configRecord' : 'ws.configFieldRef', el('input', {
        id: 'ws-record-ref', type: 'text', required: true, maxLength: 36, autocomplete: 'off', value: x.ref,
      }));
      pick?.addEventListener('change', () => { clear(); x.ref = ref.value = pick.value; });
      ref.addEventListener('input', () => { clear(); x.ref = ref.value.trim(); if (pick) pick.value = x.ref; });
      if (attr) {
        const pair = el('input', { type: 'checkbox', checked: x.paired, disabled: !enabled });
        pair.addEventListener('change', () => { clear(); x.paired = pair.checked; });
        form.append(el('label', { className: 'ws-confirm' }, pair, el('span', { text: t('ws.configPair') })));
      }
    }
    const at = field('ws.configAt', el('input', { id: 'ws-as-of', type: 'text', value: x.at, required: true, autocomplete: 'off' }));
    at.addEventListener('input', () => { clear(); x.at = at.value.trim(); });
    form.append(el('button', { id: 'ws-resolve', type: 'submit', disabled: !enabled, text: t('ws.op.' + spec.op) }));
    if (!x.allowed || !demoNow()) card.append(el('p', { className: 'ws-hold', text: t(!x.allowed ? 'ws.configDenied' : 'ws.envUnverifiedAction') }));
    card.append(form, el('small', { text: t('ws.hold.RESOLVE_HISTORICAL_VIEW_HELD') }));
    form.addEventListener('submit', async ev => {
      ev.preventDefault();
      if (!enabled || !form.isConnected || x.pending || lookup !== x) return;
      clear();
      const kinds = tracking ? ['dimension'] : !attr ? [] : x.paired ? ['attribute_key', 'entity_kind'] : ['attribute_key'];
      const input = { setting_key: x.key, selectors: kinds.map(kind => ({ kind, record_ref: x.ref })), as_of: x.at };
      x.pending = true; render();
      try {
        const r = await post(spec.op, { scope_id: x.scope, input });
        if (r.status === 200 && r.body?.rows?.length === 1) x.row = r.body.rows[0];
        else x.error = refusalMessage(r.status, r.body);
      } catch { x.error = refusalMessage(503, null); }
      finally { x.pending = false; if (lookup === x) render(); }
    });
    if (x.pending) card.append(el('p', { 'aria-live': 'polite', text: t('ws.loading') }));
    if (x.error) card.append(el('div', { className: 'ws-bad', role: 'alert' }, el('p', { text: t(x.error.key) }), x.error.reason && reasonView(x.error)));
    if (x.row) {
      const row = x.row;
      const details = ['definition_version', 'policy_epoch', 'reason_keys', 'effective_value_ref', 'origin_scope_ref', 'valid_until'];
      card.append(el('article', { id: 'ws-resolution', className: 'ws-row', 'data-state': row.state, 'aria-live': 'polite' },
        el('h4', { text: value('state', row.state) }),
        el('dl', {}, ...details.filter(k => row[k] != null).flatMap(k => [
          el('dt', { text: t('ws.field.' + k) }),
          el('dd', { text: k === 'reason_keys' ? row[k].map(v => t('ws.value.' + v)).join(' · ') || '—' : value(k, row[k]) }),
        ]))));
    }
    return card;
  }
  // C190 is an explicit, one-page read. Discard the result on edit, navigation or a change of place.
  function projectionView(spec) {
    const x = lookup;
    const card = el('details', { className: 'ws-action', 'data-op': spec.op, open: true },
      el('summary', { text: t('ws.op.' + spec.op) }));
    const allowed = place && authority.get('ReadScopedProjection')?.allowed === true;
    const enabled = x && allowed && online && demoNow() && !x.pending;
    if (place && !allowed) card.append(el('p', { className: 'ws-hold', text: t('ws.projectionDenied') }));
    if (!demoNow()) card.append(el('p', { className: 'ws-hold', text: t('ws.envUnverifiedAction') }));
    const form = el('form', { className: 'ws-form', noValidate: true });
    for (const f of spec.fields) {
      const size = f.name === 'page_size', id = size ? 'ws-page-size' : 'ws-projection-key';
      const control = el('input', { id, type: 'text', inputMode: size ? 'numeric' : undefined,
        autocomplete: 'off', value: x?.values[f.name] ?? '', disabled: !enabled });
      control.addEventListener('input', () => {
        x.values[f.name] = control.value;
        x.row = x.error = null;
        card.querySelector('#ws-projection-result, .ws-bad')?.remove();
      });
      form.append(el('label', { className: 'ws-field', for: id }, el('span', { text: t('ws.field.' + f.name) }), control));
    }
    form.append(el('button', { type: 'submit', text: t('ws.op.' + spec.op), disabled: !enabled }));
    form.addEventListener('submit', async ev => {
      ev.preventDefault();
      if (!enabled || !form.isConnected || x.pending || x !== lookup) return;
      const { input, missing } = buildInput(spec, x.values);
      x.row = x.error = null;
      if (missing.length) { x.error = refusalMessage(400, { code: 'invalid_request' }); render(); return; }
      x.pending = true;
      render();
      try {
        const r = await post(spec.op, { scope_id: x.scope, input });
        if (r.status === 200 && r.body?.scope_id === x.scope && r.body.projection_key === input.projection_key) x.row = r.body;
        else x.error = refusalMessage(r.status, r.body);
      } catch { x.error = refusalMessage(503, null); }
      finally { x.pending = false; if (x === lookup) render(); }
    });
    card.append(form);
    if (x?.pending) card.append(el('p', { 'aria-live': 'polite', text: t('ws.loading') }));
    if (x?.error) card.append(el('div', { className: 'ws-bad', role: 'alert' }, el('p', { text: t(x.error.key) }),
      x.error.reason && reasonView(x.error)));
    if (x?.row) {
      const { coverage_state: state, reason_key: reason, rows, projection_key: key } = x.row;
      const result = el('article', { className: 'ws-row', id: 'ws-projection-result', 'data-state': state, 'aria-live': 'polite' },
        el('h4', { text: value('coverage_state', state) }), el('strong', { text: key }));
      if (reason) result.append(el('p', { text: value('reason_key', reason) }));
      const aggregate = rows[0];
      if (aggregate) {
        result.append(el('dl', {}, ...projectionDetails(aggregate).flatMap(([k, text]) => [
          el('dt', { text: t('ws.field.' + k) }),
          el('dd', { text }),
        ])));
      }
      card.append(result);
    }
    return card;
  }
  // UI-12 is read at the session root. Only an actual CURRENT row selects the place for these operations.
  let place = null;
  async function load() {
    if (!conn || !ws) return;
    const v = ++loadVersion, s = screen();
    lookup = null;
    place = null;
    if (s.selected) authority.clear();
    if (s.link) { render(); return; }
    data.set('loading', true); render();
    try {
      const every = [...(s.actions ?? []), ...(s.list?.rowActions ?? []), ...(s.extraLists ?? []).flatMap(x => x.rowActions ?? [])];
      const reads = [...new Set([s.read, 'status', ...every.flatMap(a => (a.fields ?? []).map(f => f.source?.read)).filter(Boolean)])].filter(Boolean);
      const [cat, ...rs] = await Promise.all([catalog ? Promise.resolve({ status: 200, body: catalog }) : post('catalog', {}), ...reads.map(op => post(op, {})),
        s.authority?.length && !s.selected ? post('my_authority', { input: { actions: s.authority } }) : Promise.resolve(null)]);
      if (v !== loadVersion) return;
      if (cat.status === 200) catalog = cat.body;
      reads.forEach((op, i) => data.set(op, rs[i]));
      let mine = rs[reads.length];
      if (s.selected) {
        const ctx = data.get('work_context');
        const current = ctx?.status === 200 ? ctx.body.rows.filter(r => r.kind === 'CURRENT') : [];
        if (current.length === 1 && current[0].scope_kind && UUID.test(current[0].scope_id)) {
          const selected = current[0];
          mine = await post('my_authority', { scope_id: selected.scope_id, input: { actions: s.authority } });
          if (v !== loadVersion) return;
          place = selected;
        }
      }
      authority.clear();
      if (mine?.status === 200) for (const row of mine.body.rows ?? []) authority.set(row.action_key, row);
      if (s.lookup && s.selected) lookup = { scope: place?.scope_id, values: { page_size: '50' } };
      else if (s.lookup) await loadLookup(v).catch(() => {}); // a lookup failure must not discard the configuration list
      if (v !== loadVersion) return;
    } catch { if (v !== loadVersion) return; data.set(s.read, { status: 503, body: { code: 'unavailable' } }); }
    data.set('loading', false); render();
  }
  async function submit(op, fill, fields, formKey, scope) {
    if (busy || data.get('loading')) return;
    const submissionWorkspace = ws;
    const state = forms.get(formKey) ?? {}; forms.set(formKey, state);
    const { input, missing } = buildInput({ fields }, state.values ?? {});
    // The current page can omit a still-valid unit. Keep the draft and require an explicit selection.
    const staleSelections = new Set();
    for (const f of fields) {
      if (f.type !== 'select' || !f.source?.requireCurrentSelection || !input[f.name]) continue;
      const resp = data.get(f.source.read);
      if (resp?.status === 200 && (resp.body.rows ?? []).some(r => f.source.rows(r) && f.source.value(r) === input[f.name] && !f.source.disabled?.(r))) continue;
      staleSelections.add(f.name);
      if (!missing.includes(f.name)) missing.push(f.name);
    }
    Object.assign(input, fill ?? {});
    if (missing.length) {
      const invalid = fields.filter(f => missing.includes(f.name)).map(f => ({
        field: f, staleSelection: staleSelections.has(f.name), localTime: f.type === 'instant' || f.fact?.kind === 'DATETIME' ||
          (f.type === 'start' && state.values?.[f.name + ':mode'] === 'later'),
        integer: f.type === 'fact' && f.fact.kind === 'INTEGER' && String(state.values?.[f.name] ?? '').trim() !== ''
      }));
      results.set(formKey, { missing: invalid });
      render();
      const group = [...host.querySelectorAll('[data-validation-group]')].find(n => n.dataset.validationGroup === formKey);
      const target = group?.querySelector('[aria-invalid="true"]') ?? group?.querySelector('[role="alert"]');
      target?.focus();
      return;
    }
    if (!online) { results.set(formKey, { offline: true }); render(); return; }
    const key = attemptKey(state, op, input);
    // 'Start now' is fixed once per attempt from the server's clock, so a retry of the same attempt sends the same instant and replays.
    if (state.nowKey !== key) { state.nowKey = key; state.nowAt = new Date(Date.now() + skew).toISOString(); }
    for (const f of fields) if (f.type === 'start' && input[f.name] === NOW) input[f.name] = state.nowAt;
    busy = true; results.set(formKey, { pending: true }); render();
    let out;
    try { out = await post(op, { scope_id: scope, input, idempotency_key: key }); } catch { out = { status: 503, body: { code: 'unavailable' } }; }
    busy = false;
    // A previous session or workspace may finish after a new one has opened the same form.
    if (ws !== submissionWorkspace || forms.get(formKey) !== state) { render(); return; }
    if (out.status === 200 && out.body?.receipt && (out.body?.status === 'COMMITTED' || out.body?.status === 'REPLAYED')) { state.done = true; state.values = {}; results.set(formKey, { receipt: out.body }); await load(); return; }
    const refusal = refusalMessage(out.status, out.body);
    const staleDuplicate = op === 'resolve_duplicate' && out.status === 422 &&
      out.body?.code === 'refused_invalid' && refusal.reason === 'dedup_case_not_open';
    if (staleDuplicate) {
      results.set(formKey, { refusal, staleDuplicate: true });
      // The recorded refusal is final for this attempted action. Refresh authoritative read data once, never resubmit.
      if (screen().id === 'duplicates' && scope === ws?.scope_id) { await load(); return; }
    } else results.set(formKey, { refusal });
    render();
  }
  const outcomeOf = op => catalog?.ops?.[op] ?? null;
  function resultView(formKey) { const n = resultNode(formKey); if (n) n.dataset.form = formKey; return n; }
  function resultNode(formKey) {
    const r = results.get(formKey);
    if (!r) return null;
    if (r.pending) return el('p', { className: 'ws-result', 'aria-live': 'polite', text: t('ws.sending') });
    if (r.offline) return el('p', { className: 'ws-result ws-bad', role: 'alert', text: t('ws.offlineNotSent') });
    if (r.missing) {
      const times = [], integers = [], stale = [], other = [];
      for (const { field: f, localTime, integer, staleSelection } of r.missing) {
        const label = f.type === 'fact' ? factLabel(f.fact, t) : t('ws.field.' + (f.label ?? f.name));
        (staleSelection ? stale : localTime ? times : integer ? integers : other).push(label);
      }
      const messages = [];
      if (times.length) messages.push(t('ws.invalidLocalTime', { fields: times.join(', ') }));
      if (integers.length) messages.push(t('ws.invalidInteger', { fields: integers.join(', ') }));
      if (stale.length) {
        const item = r.missing.some(m => m.staleSelection && m.field.source.describe);
        messages.push(stale.join(', ') + ': ' + (item ? t('ws.value.UNKNOWN') + '. ' + t('ws.choose') : t('ws.reselect')));
      }
      if (other.length) messages.push(t('ws.missing', { fields: other.join(', ') }));
      return el('p', { className: 'ws-result ws-bad', role: 'alert', text: messages.join(' ') });
    }
    if (r.refusal) return el('div', { className: 'ws-result ws-bad', role: 'alert' }, el('p', { text: t(r.refusal.key) }),
      r.staleDuplicate ? el('p', { className: 'ws-hint', text: t('ws.field.dedup_case_id') + ': ' + formKey.slice('resolve_duplicate:'.length) }) : null,
      r.refusal.reason ? reasonView(r.refusal) : null);
    const rc = r.receipt, held = rc.receipt?.state === 'HELD'; // a writer may record a request and hold it: never shown as done
    const hr = held && typeof rc.receipt.hold_reason === 'string' ? rc.receipt.hold_reason : null;
    const intent = formKey.startsWith('open_evidence_intent:');
    const success = intent ? (rc.status === 'REPLAYED' ? 'ws.intentReplay' : 'ws.intentRecorded')
      : rc.status === 'REPLAYED' ? 'ws.replayed' : 'ws.committed';
    return el('div', { className: 'ws-result ' + (held ? 'ws-bad' : 'ws-good'), 'aria-live': 'polite' },
      el('p', { text: t(held ? 'ws.recordedHeld' : success) }),
      hr ? el('p', { className: 'ws-hold', text: lang.has('ws.hold.' + hr) ? t('ws.hold.' + hr) : t('ws.holdUnnamed') }) : null,
      el('dl', {}, ...Object.entries(rc.receipt ?? {}).filter(([, v]) => v !== null && v !== '' && !(Array.isArray(v) && v.length === 0)).flatMap(([k, v]) => [el('dt', { text: lang.has('ws.field.' + k) ? t('ws.field.' + k) : k }), (k === 'reasons' && Array.isArray(v) && v.length) ? el('dd', {}, el('ul', { className: 'ws-reasons' }, ...v.map(x => el('li', { text: value(k, x) })))) : el('dd', { text: Array.isArray(v) ? v.map(x => value(k, x)).join(', ') : value(k, v) })])));
  }
  // Which rule refused, in plain words: a hold key (upper case) or a writer's refusal token (lower case); the key itself stays as a small reference.
  function reasonView(refusal) {
    const upper = refusal.key === 'ws.err.held' || refusal.key === 'ws.err.not_approved';
    const k = (upper ? 'ws.hold.' : 'ws.reason.') + refusal.reason;
    const words = lang.has(k) ? t(k) : upper ? t('ws.holdUnnamed') : null;
    return el('p', { className: 'ws-hold' }, words ? el('span', { text: words }) : null, el('small', { text: (words ? ' · ' : '') + refusal.reason }));
  }
  function fieldView(f, formKey) {
    const state = forms.get(formKey) ?? {}; forms.set(formKey, state); state.values ??= {};
    const id = 'ws-' + formKey.replace(/[^a-z0-9]/gi, '-') + '-' + f.name, cur = state.values[f.name];
    // A change answers the last warning: drop it from the screen too (no full re-render, so typing keeps its focus). A receipt stays.
    const clearWarning = () => {
      const was = results.get(formKey);
      results.delete(formKey);
      if (was?.missing) for (const group of host.querySelectorAll('[data-validation-group]')) {
        if (group.dataset.validationGroup !== formKey) continue;
        for (const control of group.querySelectorAll('[aria-invalid="true"]')) {
          control.removeAttribute('aria-invalid');
          control.removeAttribute('aria-describedby');
        }
      }
      if (was && !was.receipt) for (const n of host.querySelectorAll('[data-form]')) if (n.dataset.form === formKey) n.remove();
    };
    const set = v => {
      if (results.get(formKey)?.pending) return;
      state.values[f.name] = v; clearWarning();
    };
    const name = f.label ?? f.name;
    const hintKey = 'ws.hint.' + name, label = el('span', { text: t('ws.field.' + name) }, lang.has(hintKey) ? el('small', { className: 'ws-hint', text: t(hintKey) }) : null);
    if (f.type === 'start') {
      const mode = state.values[f.name + ':mode'];
      const box = el('fieldset', { className: 'ws-choice' }, el('legend', { text: t('ws.field.' + f.name) }));
      const at = el('input', { id, type: 'datetime-local', value: cur ?? '', hidden: mode !== 'later', 'aria-label': t('ws.field.' + f.name) });
      at.addEventListener('input', () => set(at.value));
      for (const m of ['now', 'later']) {
        const r = el('input', { type: 'radio', name: id + '-mode', checked: mode === m });
        r.addEventListener('change', () => { state.values[f.name + ':mode'] = m; clearWarning(); at.hidden = m !== 'later'; });
        box.append(el('label', {}, r, el('span', { text: t(m === 'now' ? 'ws.startNow' : 'ws.startLater') })));
      }
      box.append(at);
      return box;
    }
    if (f.type === 'fact') return factView(f, id, cur, set);
    if (f.type === 'confirm') {
      const box = el('input', { id, type: 'checkbox', checked: cur === true });
      box.addEventListener('change', () => set(box.checked));
      return el('label', { className: 'ws-confirm', for: id }, box, el('span', { text: t('ws.field.confirm') }));
    }
    if (f.type === 'multi') {
      const resp = data.get(f.source.read), rows = resp?.status === 200 ? (resp.body.rows ?? []).filter(f.source.rows) : [];
      const chosen = new Set(Array.isArray(cur) ? cur : []);
      const box = el('fieldset', { className: 'ws-choice', id }, el('legend', { text: t('ws.field.' + f.name) }));
      if (!rows.length) box.append(el('p', { className: 'ws-empty', text: t('ws.noChoices') }));
      for (const r of rows) {
        const v = f.source.value(r), input = el('input', { type: 'checkbox', value: v, checked: chosen.has(v), disabled: f.source.disabled?.(r) ?? false });
        input.addEventListener('change', () => { if (input.checked) chosen.add(v); else chosen.delete(v); set([...chosen]); });
        box.append(el('label', {}, input, el('span', { text: f.source.label(r, t) })));
      }
      return box;
    }
    if (f.type === 'list') {
      const area = el('textarea', { id, rows: 4, autocomplete: 'off' }); area.value = cur ?? '';
      area.addEventListener('input', () => set(area.value));
      return el('label', { className: 'ws-field', for: id }, label, el('small', { text: t('ws.onePerLine') }), area);
    }
    if (f.type === 'choice' || f.type === 'bool') {
      const opts = f.type === 'bool' ? [true, false] : f.options;
      return el('fieldset', { className: 'ws-choice' }, el('legend', { text: t('ws.field.' + f.name) }), ...opts.map(o => {
        const input = el('input', { type: 'radio', name: id, checked: cur === o });
        input.addEventListener('change', () => set(o));
        return el('label', {}, input, el('span', { text: f.type === 'bool' ? t(o ? 'ws.yes' : 'ws.no') : value(f.name, o) }));
      }));
    }
    if (f.type === 'select') {
      const resp = data.get(f.source.read), rows = resp?.status === 200 ? (resp.body.rows ?? []).filter(f.source.rows) : [];
      const unavailable = f.source.requireCurrentSelection && cur && !rows.some(r => f.source.value(r) === cur);
      // A missing required unit or chart has no selectable value. Keep its identity visible
      // in the placeholder and in the draft until the user explicitly chooses a replacement.
      // Item pickers also support clearing an optional item and retain their separate hint.
      const absent = unavailable && !f.source.describe;
      const unknown = () => t('ws.value.UNKNOWN') + ' · ' + cur;
      const sel = el('select', { id }, el('option', { value: '', text: absent ? unknown() : t('ws.choose'), disabled: !!absent, selected: !!absent }),
        unavailable && !absent ? el('option', { value: cur, text: unknown(), selected: true, disabled: true }) : null,
        ...rows.map(r => {
          const disabled = f.source.disabled?.(r) ?? false;
          const text = f.source.label(r, t) + (disabled && f.source === bookChart ? ' · ' + value('state', r.state) : '');
          return el('option', { value: f.source.value(r), text, disabled, selected: cur === f.source.value(r) });
        }));
      const field = el('label', { className: 'ws-field', for: id }, label, sel);
      const describe = f.source.describe;
      if (!describe) { sel.addEventListener('change', () => set(sel.value)); return field; }
      const selectedText = id => { const row = rows.find(r => f.source.value(r) === id); return row ? describe(row, t) : id && f.source.requireCurrentSelection ? t('ws.value.UNKNOWN') + ' · ' + id : ''; };
      const identity = el('small', { className: 'ws-hint ws-item-selection', 'aria-live': 'polite', text: selectedText(cur) });
      sel.addEventListener('change', () => { set(sel.value); identity.textContent = selectedText(sel.value); });
      return el('div', { className: 'ws-item-picker' }, field, identity);
    }
    const input = el('input', { id, type: f.type === 'instant' ? 'datetime-local' : f.type === 'date' ? 'date' : 'text', value: cur ?? '', autocomplete: 'off', inputMode: f.type === 'decimal' ? 'decimal' : f.type === 'int' ? 'numeric' : undefined });
    input.addEventListener('input', () => set(input.value));
    return el('label', { className: 'ws-field', for: id }, label, input);
  }
  // One typed fact of a paper form: the input fits the kind; a sensitive or REFERENCE field is shown, disabled, with the plain reason.
  function factView(f, id, cur, set) {
    const d = f.fact, name = factLabel(d, t);
    const hint = el('small', { className: 'ws-hint', text: [t('ws.factKind.' + d.kind), d.unit_key, d.required ? null : t('ws.optional')].filter(Boolean).join(' · ') });
    if (d.sensitive || d.kind === 'REFERENCE')
      return el('label', { className: 'ws-field', for: id }, el('span', { text: name }, hint), el('input', { id, type: 'text', disabled: true, value: '' }),
        el('small', { className: 'ws-hold', text: t(d.sensitive ? 'ws.factSensitive' : 'ws.factReference') }));
    if (d.kind === 'BOOLEAN')
      return el('fieldset', { className: 'ws-choice' }, el('legend', { text: name }), hint, ...[true, false].map(o => {
        const input = el('input', { type: 'radio', name: id, checked: cur === o });
        input.addEventListener('change', () => set(o));
        return el('label', {}, input, el('span', { text: t(o ? 'ws.yes' : 'ws.no') }));
      }));
    if (d.kind === 'ENUM' && Array.isArray(d.allowed_values)) {
      const sel = el('select', { id }, el('option', { value: '', text: t('ws.choose') }), ...d.allowed_values.map(v => el('option', { value: v, text: v, selected: cur === v })));
      sel.addEventListener('change', () => set(sel.value));
      return el('label', { className: 'ws-field', for: id }, el('span', { text: name }, hint), sel);
    }
    const type = d.kind === 'DATE' ? 'date' : d.kind === 'DATETIME' ? 'datetime-local' : 'text';
    const input = el('input', { id, type, value: cur ?? '', autocomplete: 'off', inputMode: d.kind === 'DECIMAL' ? 'decimal' : d.kind === 'INTEGER' ? 'numeric' : undefined });
    input.addEventListener('input', () => set(input.value));
    return el('label', { className: 'ws-field', for: id }, el('span', { text: name }, hint), input);
  }
  function actionView(a, opts = {}) {
    const op = a.op, spec = outcomeOf(op), selected = screen().selected;
    const scope = selected ? place?.scope_id : ws.scope_id;
    const formKey = opts.formKey ?? (selected ? op + ':' + scope : op);
    const card = el('details', { className: 'ws-action', open: openCards.has(formKey) || results.has(formKey) || undefined, 'data-op': op });
    card.addEventListener('toggle', () => { if (card.open) openCards.add(formKey); else openCards.delete(formKey); });
    const fact = spec?.action ? authority.get(spec.action) : null;
    const requiresFact = selected || ['ReviewAction', 'TransitionRequest'].includes(spec?.action);
    const status = !spec ? 'unknown' : spec.outcome !== 'SUPPORTED' ? spec.outcome :
      requiresFact && !fact ? 'unknown' : fact && fact.allowed !== true ? 'NOT_ALLOWED' : 'OK';
    card.append(el('summary', {}, el('span', { text: t(opts.titleKey ?? 'ws.op.' + op) }), status !== 'OK' ? el('span', { className: 'ws-chip ws-chip-' + status.toLowerCase(), text: t('ws.outcome.' + status) }) : null));
    if (spec && spec.outcome !== 'SUPPORTED') {
      card.append(el('p', { className: 'ws-hold', text: lang.has('ws.hold.' + spec.reason) ? t('ws.hold.' + spec.reason) : t('ws.holdUnnamed') }),
        el('p', {}, el('small', { text: t('ws.holdRef', { ref: spec.reason }) })),
        el('button', { type: 'button', disabled: true, text: t('ws.op.' + op) }));
      return card;
    }
    if (status === 'NOT_ALLOWED') card.append(el('p', { className: 'ws-hold', text: t('ws.notAllowed', { fact: t('ws.fact.' + (fact.fact ?? 'NO_CURRENT_GRANT')) }) }));
    const form = el('form', { className: 'ws-form', noValidate: true });
    const missing = results.get(formKey)?.missing;
    const errorId = 'ws-validation-' + encodeURIComponent(formKey);
    if (missing) card.setAttribute('data-validation-group', formKey);
    for (const f of a.fields ?? []) {
      const field = fieldView(f, formKey);
      if (missing?.some(item => item.field.name === f.name)) {
        for (const control of field.querySelectorAll('input, select, textarea')) {
          if (control.disabled || control.hidden || (f.type === 'start' && control.type === 'radio' && forms.get(formKey)?.values?.[f.name + ':mode'] === 'later')) continue;
          control.setAttribute('aria-invalid', 'true');
          control.setAttribute('aria-describedby', errorId);
        }
      }
      form.append(field);
    }
    if (status === 'OK' && !demoNow()) card.append(el('p', { className: 'ws-hold', text: t('ws.envUnverifiedAction') }));
    const button = el('button', { type: 'submit', disabled: !scope || busy || data.get('loading') || status !== 'OK' || !online || !demoNow(), text: t('ws.op.' + op) });
    // Lock only the submitted draft until its outcome is known, including on language changes.
    if (results.get(formKey)?.pending || (selected && button.disabled))
      for (const control of form.querySelectorAll('input, select, textarea')) control.disabled = true;
    form.append(button);
    form.addEventListener('submit', ev => { ev.preventDefault(); if (!button.disabled && form.isConnected) void submit(op, opts.fill, a.fields ?? [], formKey, scope); });
    const res = resultView(formKey);
    if (missing && res) { res.id = errorId; res.tabIndex = -1; }
    if (selected && res) card.append(res);
    card.append(form);
    if (!selected && res) card.append(res);
    return card;
  }
  function retryListButton() {
    const retry = el('button', { type: 'button', className: 'ws-retry-read', text: t('ws.retryRead'), disabled: data.get('loading') || !online });
    retry.addEventListener('click', () => { if (!data.get('loading') && online) void load(); });
    return retry;
  }
  function listView(s, spec, resp) {
    const wrap = el('div', { className: 'ws-list' });
    if (!resp) return wrap;
    if (resp.status !== 200) {
      // The failed read hides all lists, including Books approvals. Keep confirmed outcomes
      // for this screen once, separate from the read failure. Never replay the command here.
      const actions = [spec, ...(s.extraLists ?? [])].flatMap(list => list.rowActions ?? []);
      let retained = false, confirmed = false;
      for (const [key, result] of results) {
        if (!result.receipt && !result.staleDuplicate) continue;
        const action = actions.find(a => key.startsWith(a.op + ':'));
        if (!action) continue;
        retained = true;
        if (result.receipt) confirmed = true;
        const caseId = result.receipt?.receipt?.dedup_case_id;
        wrap.append(el('article', { className: result.receipt ? 'ws-row ws-done' : 'ws-row' },
          el('h4', { text: t('ws.op.' + action.op) }),
          caseId ? el('p', { className: 'ws-hint', text: t('ws.field.dedup_case_id') + ': ' + caseId }) : null, resultView(key)));
      }
      // Generic transport copy invites retrying the original request. After confirmation
      // only the list failed. Keep specific denials and the original refusal copy intact.
      const readOnlyError = confirmed && resp.status >= 500;
      const message = readOnlyError ? 'ws.staleList' : refusalMessage(resp.status, resp.body).key;
      wrap.append(el('p', { className: 'ws-bad', role: 'alert', text: t(message) }));
      if (retained) {
        if (!readOnlyError) wrap.append(el('p', { className: 'ws-hint', text: t('ws.staleList') }));
        wrap.append(retryListButton());
      }
      return wrap;
    }
    const rows = (resp.body.rows ?? []).filter(spec.rows ?? (() => true));
    // A row the person just acted on may leave the list (a reviewed request leaves the reviewer's queue): its receipt stays in view (UI-F15).
    const shown = new Set(rows.map(r => r.id ?? ''));
    // Expiry appears in two lists. Retain a departed row's receipt only in its original list.
    const listKey = spec.heading ?? '';
    for (const ra of spec.rowActions ?? []) for (const [k, v] of results)
      if ((v?.receipt || (ra.op === 'resolve_duplicate' && v?.staleDuplicate)) &&
          forms.get(k)?.listKey === listKey && k.startsWith(ra.op + ':') && !shown.has(k.slice(ra.op.length + 1)))
        wrap.append(el('article', { className: v.receipt ? 'ws-row ws-done' : 'ws-row' }, el('h4', { text: t('ws.op.' + ra.op) }), resultView(k)));
    if (!rows.length) { wrap.append(el('p', { className: 'ws-empty', text: t('ws.empty') })); return wrap; }
    for (const r of rows) {
      // A title may name an action: its plain name (ws.moneyStep.<action>) when the catalog has one, else the key as the server sent it.
      const step = k => lang?.has('ws.moneyStep.' + k) ? t('ws.moneyStep.' + k) : k;
      const title = spec.title ? spec.title(r, step) : spec.title_of ? spec.title_of(r, step) : null;
      // A 200 response can still offer a one-use action already confirmed for
      // this row. Keep the identifying details and omit the obsolete decision.
      const staleAction = spec.rowActions?.find(a => {
        if (!a.singleUse) return false;
        const receipt = results.get(a.op + ':' + r.id)?.receipt?.receipt;
        return receipt && receipt.state !== 'HELD' && a.when(r);
      });
      const fields = staleAction ? spec.fields.filter(f => !['state', 'used', 'decision', 'reason', 'updated_at'].includes(f)) : spec.fields;
      const card = el('article', { className: 'ws-row', 'data-state': staleAction ? '' : r.state ?? r.tenant_state ?? '' },
        title ? el('h4', { text: value('title', title) }) : null,
        // A missing chart count has the same meaning as a null count in the Books picker.
        el('dl', {}, ...fields.filter(f => r[f] !== undefined || (r.kind === 'CHART' && f === 'accounts')).flatMap(f => {
          const items = spec.show?.[f] ? spec.show[f](r, t) : (f === 'reasons' && Array.isArray(r[f])) ? r[f].map(x => value(f, x)) : null;
          return [el('dt', { text: t('ws.field.' + f) }), items ? (items.length ? el('dd', {}, el('ul', { className: 'ws-reasons' }, ...items.map(x => el('li', { text: x })))) : el('dd', { text: '—' }))
            : el('dd', { text: Array.isArray(r[f]) ? (r[f].length ? r[f].map(x => value(f, x)).join(', ') : '—') : value(f, r[f]) })];
        })));
      let identified = true;
      if (s.id === 'b04_ledger' && r.kind === 'APPROVAL') {
        const company = bookTarget(resp.body.rows, 'ENTITY', r.entity_id);
        const publishing = r.action_key === 'PublishChartOfAccounts';
        const chart = publishing && bookTarget(resp.body.rows, 'CHART', r.definition_id);
        const details = el('dl', {}, el('dt', { text: t('ws.field.entity_id') }), el('dd', { text: company?.label ?? t('ws.value.UNKNOWN') }));
        if (publishing) details.append(el('dt', { text: t('ws.field.account_definition_ref') }), el('dd', { text: chart?.label ?? t('ws.value.UNKNOWN') }));
        card.append(details);
        identified = !!company && (!publishing || !!chart?.current);
        if (!identified && !r.used && !staleAction) card.append(el('p', { className: 'ws-hold', text: t('ws.checkApproval') }));
      }
      for (const ra of spec.rowActions ?? []) {
        const formKey = ra.op + ':' + (r.id ?? '');
        const outcome = results.get(formKey);
        if (ra === staleAction) {
          card.append(resultView(formKey), el('p', { className: 'ws-bad', role: 'alert', text: t('ws.staleRow') }), retryListButton());
        } else if (ra.op === 'resolve_duplicate' && outcome?.staleDuplicate) {
          card.append(resultView(formKey));
        } else if (identified && (!ra.when || ra.when(r))) {
          if (!forms.has(formKey)) forms.set(formKey, { listKey });
          card.append(actionView(ra.facts ? { ...ra, fields: [...(ra.fields ?? []), ...ra.facts(r)] } : ra, { fill: ra.fill(r), formKey, titleKey: 'ws.op.' + ra.op }));
        } else if (outcome?.receipt) card.append(resultView(formKey));   // the step is over for this row: keep its receipt in view
      }
      wrap.append(card);
    }
    return wrap;
  }
  function render() {
    if (!lang) return;
    host.replaceChildren();
    section.hidden = !conn || !ws;
    if (section.hidden) return;
    const s = screen(), st = data.get('status'), row = st?.status === 200 ? st.body.rows?.[0] : null;
    const head = el('div', { className: 'ws-head' }, el('h2', { id: 'ws-title', text: t('ws.title') }));
    if (conn.workspaces.length > 1) {
      const pick = el('select', { id: 'ws-workspace', 'aria-label': t('ws.workspace') }, ...conn.workspaces.map((w, i) => el('option', { value: String(i), text: w.name ?? short(w.tenant_id), selected: w === ws })));
      pick.addEventListener('change', () => { ws = conn.workspaces[Number(pick.value)]; catalog = null; data.clear(); results.clear(); forms.clear(); authority.clear(); openCards.clear(); void load(); });
      head.append(el('label', { className: 'ws-field', for: 'ws-workspace' }, el('span', { text: t('ws.workspace') }), pick));
    }
    const nav = el('select', { id: 'ws-screen', 'aria-label': t('ws.screen') }, ...['B02', 'B03', 'B04'].map(g => {
      const items = SCREENS.filter(x => x.group === g);
      return items.length ? el('optgroup', { label: t('ws.group.' + g) }, ...items.map(x => el('option', { value: x.id, text: t('ws.screen.' + x.id), selected: x.id === s.id }))) : null;
    }).filter(Boolean));
    nav.addEventListener('change', () => { screenId = nav.value; void load(); });
    head.append(el('label', { className: 'ws-field', for: 'ws-screen' }, el('span', { text: t('ws.screen') }), nav));
    host.append(head);
    if (!online) host.append(el('p', { className: 'ws-offline', role: 'note', 'aria-live': 'polite', text: t('ws.offline') }));
    if (row) {
      const level = s.selected ? place?.scope_kind : row.scope_kind;
      host.append(el('p', { className: 'ws-context' }, el('strong', { text: row.tenant_name }), ' · ', el('span', { text: value('scope_kind', level) }), ' · ',
        el('span', { className: 'ws-chip', text: value('tenant_state', row.tenant_state) })));
      // The environment banner is always shown and comes only from the server's status row (never from the address, storage or a role).
      const demo = isDemoEnvironment(row);
      host.append(el('div', { className: demo ? 'ws-demo' : 'ws-demo ws-unverified', role: 'note', 'data-environment': demo ? 'DEMO' : 'UNVERIFIED' },
        el('strong', { className: 'ws-mark', text: t(demo ? 'ws.demoMark' : 'ws.envUnverified') }), el('p', { text: t(demo ? 'ws.demo' : 'ws.envUnverifiedWhy') })));
    }
    host.append(el('h3', { text: t('ws.screen.' + s.id) }), el('p', { className: 'ws-intro', text: t('ws.intro.' + s.id) }));
    // PROVISIONAL: built on writers that are not on canonical yet (B04); said on the screen, never hidden.
    if (s.provisional) host.append(el('p', { className: 'ws-provisional', role: 'note' }, el('strong', { text: t('ws.provisionalMark') }), ' ', el('span', { text: t('ws.provisional') })));
    if (s.link) { host.append(el('p', {}, el('a', { href: s.link, text: t('ws.open.' + s.id) }))); return; }
    if (data.get('loading')) host.append(el('p', { 'aria-live': 'polite', text: t('ws.loading') }));
    if (s.authority?.length) {
      const facts = s.authority.map(k => authority.get(k)).filter(Boolean);
      const box = el('details', { className: 'ws-authority', open: openCards.has('authority:' + s.id) || s.id === 'overview' || undefined }, el('summary', { text: t('ws.yourAuthority', { n: facts.filter(f => f.allowed).length }) }));
      box.append(el('ul', {}, ...facts.map(f => el('li', { 'data-allowed': String(f.allowed) }, el('span', { text: f.action_key }), ' — ',
        el('span', { text: f.allowed ? (f.valid_to ? t('ws.allowedUntil', { until: fmtInstant(f.valid_to) }) : t('ws.allowedOpen')) : t('ws.fact.' + f.fact) })))));
      box.addEventListener('toggle', () => { if (box.open) openCards.add('authority:' + s.id); else openCards.delete('authority:' + s.id); });
      host.append(box);
    }
    // One read feeds the main list and every extra list: a refused read is said once (UI-F16), not once per list.
    if (s.lookup && !s.selected && !data.get('loading')) host.append(lookupView(s.lookup));
    const resp = data.get(s.read);
    if (s.selected && !data.get('loading')) {
      host.append(el('p', { className: 'ws-place' }, place ? el('strong', { text: [place.label, value('scope_kind', place.scope_kind)].filter(Boolean).join(' · ') })
        : el('span', { className: 'ws-hold', text: t('ws.selectPlace') }), el('br'), t('ws.configGuide', { screen: t('ws.screen.workplace') })));
      if (s.lookup) host.append(projectionView(s.lookup));
    }
    if (s.list) host.append(listView(s, s.list, resp));
    if (!resp || resp.status === 200)
      for (const x of s.extraLists ?? []) { host.append(el('h4', { className: 'ws-subhead', text: t(x.heading) })); host.append(listView(s, x, resp)); }
    if (s.actions?.length) { host.append(el('h4', { className: 'ws-subhead', text: t('ws.actions') })); for (const a of s.actions) host.append(actionView(a)); }
  }
  return {
    async setProfile(id) { if (!isProfileId(id)) return; try { await loadBundle(); profile = id; lang = createLanguage(bundle, id); } catch { lang = null; } render(); },
    connect(next) {
      lookup = null; ++loadVersion;
      conn = next && Array.isArray(next.workspaces) && next.workspaces.length && typeof next.post === 'function' ? next : null;
      ws = conn ? conn.workspaces[0] : null; catalog = null; data.clear(); results.clear(); forms.clear(); authority.clear();
      if (conn) void load(); else render();
    },
    render, get screen() { return screenId; }, show(id) { if (SCREENS.some(s => s.id === id)) { screenId = id; void load(); } },
  };
}
