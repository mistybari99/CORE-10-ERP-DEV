// Owner approval-settings panel (CR-B02-OWNER-CONFIGURABLE-OPTIONS-20261204-01).
// Local checks mirror the server parser (src/approval-policy.ts) and are parity-tested; the SERVER remains authoritative.
// Live mode talks only to /api/v1/approval-settings/* with a workspace the SERVER listed for this session; the browser
// never invents tenant/scope ids. Nothing is pre-filled: amounts, currencies, roles, expiry and qualification age are
// Owner-entered. A submitted value is a PROPOSAL: it is not effective until independently reviewed and published.
export const FIELD_ERRORS = Object.freeze({independent:'errIndependence',threshold_amount:'errThreshold',currency:'errCurrency',reviewer_role_keys:'errRoles',expiry_minutes:'errExpiry',qualification_age_minutes:'errQualAge'});
const KEY = /^[A-Za-z0-9_.:/-]{1,160}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const wholeMinutes = (text, max) => typeof text === 'string' && /^[1-9][0-9]{0,14}$/.test(text) && Number.isSafeInteger(Number(text)) && Number(text) <= max;
export function parseRoles(text) {
  if (typeof text !== 'string') return [];
  return text.split(',').map(part => part.trim()).filter(part => part.length);
}
export const validActionKey = value => typeof value === 'string' && KEY.test(value);
// values: {independent:'independent.required'|'independent.not_required'|null, threshold_amount, currency, reviewer_role_keys (text),
// expiry_minutes (text), qualification_age_minutes (text)}. The alternative is accepted only when the server catalog offers it.
export function validateApprovalSettings(values, options = {}) {
  const errors = [];
  const allowed = options.allowAlternative === true ? ['independent.required', 'independent.not_required'] : ['independent.required'];
  if (!allowed.includes(values?.independent)) errors.push('independent');
  const amount = values?.threshold_amount;
  if (!(typeof amount === 'string' && amount.length <= 36 && /^(0|[1-9][0-9]*)(\.[0-9]{1,8})?$/.test(amount))) errors.push('threshold_amount');
  if (!(typeof values?.currency === 'string' && /^[A-Z]{3}$/.test(values.currency))) errors.push('currency');
  const roles = parseRoles(values?.reviewer_role_keys);
  if (!(roles.length > 0 && roles.every(role => KEY.test(role)) && new Set(roles).size === roles.length)) errors.push('reviewer_role_keys');
  if (!wholeMinutes(values?.expiry_minutes, Number.MAX_SAFE_INTEGER)) errors.push('expiry_minutes');
  if (!wholeMinutes(values?.qualification_age_minutes, 52560000)) errors.push('qualification_age_minutes');
  return Object.freeze(errors);
}
export function isWorkspaceList(value) {
  return Array.isArray(value) && value.every(w => w && typeof w === 'object' && !Array.isArray(w) &&
    Object.keys(w).length === 2 && UUID.test(w.tenant_id) && UUID.test(w.scope_id));
}
// session: {workspaces:[{tenant_id,scope_id}], post(op, body) -> Promise<{status, body}>} or null (preview only).
export function mountApprovalSettings(root) {
  const find = selector => (root && typeof root.querySelector === 'function') ? root.querySelector(selector) : null;
  const form = find('#settings-form'), output = find('#settings-result'), list = find('#settings-errors'), check = find('#settings-check');
  if (!form || !output || !list || !check || !form.elements) return { render() {}, connect() {} };
  const workspace = find('#settings-workspace'), load = find('#settings-load'), submit = find('#settings-submit'),
    withdraw = find('#settings-withdraw'), stateLine = find('#settings-state'), historyList = find('#settings-history'),
    alternative = find('input[value="independent.not_required"]');
  const read = () => ({
    independent: form.elements.independent.value || null,
    threshold_amount: form.elements.threshold_amount.value.trim(), currency: form.elements.currency.value.trim(),
    reviewer_role_keys: form.elements.reviewer_role_keys.value, expiry_minutes: form.elements.expiry_minutes.value.trim(),
    qualification_age_minutes: form.elements.qualification_age_minutes.value.trim()});
  let strings = null, last = null, session = null, message = null, loaded = false, allowAlternative = false, busy = false, status = null, versions = [];
  const selected = () => {
    if (!session || !workspace) return null;
    const index = Number(workspace.value);
    return Number.isInteger(index) && session.workspaces[index] ? session.workspaces[index] : null;
  };
  // Publication / adoption / lifecycle controls (CP07). All decisions stay on the server; the browser only forwards references and shows results.
  const lc = {form: find('#lifecycle-form'), effective: find('#lifecycle-effective'), events: find('#lifecycle-events'), publish: find('#lifecycle-publish'), adopt: find('#lifecycle-adopt'),
    requestRegister: find('#lifecycle-request-register'), requestPublish: find('#lifecycle-request-publish'), approve: find('#lifecycle-approve'), reject: find('#lifecycle-reject'),
    register: find('#lifecycle-register'), suspend: find('#lifecycle-suspend'), resume: find('#lifecycle-resume'), revoke: find('#lifecycle-revoke')};
  let effective = null, events = [];
  const lcValue = name => (lc.form && lc.form.elements[name] ? lc.form.elements[name].value.trim() : '');
  const actionKey = () => (form.elements.action_key ? form.elements.action_key.value.trim() : '');
  const say = key => { message = key; show(); };
  const show = () => {
    list.replaceChildren(); output.textContent = '';
    const live = session !== null;
    const flow = [lc.requestRegister, lc.requestPublish, lc.approve, lc.reject, lc.register];
    for (const node of [workspace, load, submit, withdraw, lc.publish, lc.adopt, lc.suspend, lc.resume, lc.revoke, ...flow]) if (node) node.hidden = !live;
    for (const node of [lc.publish, lc.adopt, lc.suspend, lc.resume, lc.revoke, ...flow]) if (node) node.disabled = !live || busy || !loaded;
    if (lc.effective && strings) lc.effective.textContent = effective
      ? strings.lcEffective + ': v' + effective.version_no + ' · ' + effective.parameters.currency + ' ' + effective.parameters.threshold_amount + ' · ' + strings.lcFrom + ' ' + effective.effective_from +
        ' · ' + (effective.effective_to ? strings.lcUntil + ' ' + effective.effective_to : strings.lcOpen)
      : strings.lcNone;
    if (lc.events) { lc.events.replaceChildren(); for (const e of events) { const item = document.createElement('li'); item.textContent = e.seq + ' · ' + e.kind + ' · ' + e.reason; lc.events.append(item); } }
    if (load) load.disabled = !live || busy || !selected() || !validActionKey(actionKey());
    if (submit) submit.disabled = !live || busy || !loaded;
    if (withdraw) withdraw.disabled = !live || busy || !loaded || status !== 'PROPOSED';
    if (alternative) alternative.disabled = !allowAlternative;
    if (stateLine && strings) stateLine.textContent = strings[status === 'PROPOSED' ? 'settingsProposed' : status === 'EFFECTIVE' ? 'settingsEffective' : 'settingsSetupRequired'];
    if (historyList) {
      historyList.replaceChildren();
      for (const v of versions) { const item = document.createElement('li'); item.textContent = 'v' + v.version_no + ' · ' + v.state + ' · ' + v.parameters.currency + ' ' + v.parameters.threshold_amount; historyList.append(item); }
    }
    if (!strings) return;
    if (message) { output.textContent = strings[message]; return; }
    if (last === null) return;
    if (last.length === 0) { output.textContent = strings.settingsValid; return; }
    output.textContent = strings.settingsInvalid;
    for (const field of last) { const item = document.createElement('li'); item.textContent = strings[FIELD_ERRORS[field]] ?? strings.settingsInvalid; list.append(item); }
  };
  const call = async (op, extra) => {
    const target = selected();
    if (!session || !target || busy) return null;
    busy = true; show();
    try {
      const reply = await session.post(op, { tenant_id: target.tenant_id, scope_id: target.scope_id, action_key: actionKey(), ...extra });
      return reply && typeof reply.status === 'number' ? reply : { status: 0, body: null };
    } catch { return { status: 0, body: null }; }
    finally { busy = false; }
  };
  const refresh = async () => {
    const history = await call('history', {});
    if (!history || history.status !== 200 || !Array.isArray(history.body?.versions)) { loaded = false; status = null; versions = []; return say('settingsHeld'); }
    versions = history.body.versions;
    const state = await call('status', {});
    status = state?.status === 200 && ['SETUP_REQUIRED', 'PROPOSED', 'EFFECTIVE'].includes(state.body?.status) ? state.body.status : null;
    if (status === null) { loaded = false; return say('settingsHeld'); }
    const catalog = await call('catalog', {});
    if (!catalog || catalog.status !== 200 || typeof catalog.body?.mandatory_review !== 'boolean') { loaded = false; return say('settingsHeld'); }
    // Maker-checker is configurable only where the trusted server says review is not mandatory.
    allowAlternative = catalog.body.mandatory_review === false &&
      Array.isArray(catalog.body.fields) && catalog.body.fields.some(f => f.field === 'independent' && f.options.some(o => o.id === 'independent.not_required'));
    const eff = await call('effective', {});
    effective = eff?.status === 200 && eff.body && 'effective' in eff.body ? eff.body.effective : null;
    const life = await call('lifecycle', {});
    events = life?.status === 200 && Array.isArray(life.body?.events) ? life.body.events : [];
    loaded = true; message = null; last = null; show();
  };
  // The newest proposal still open is what publication targets; the server re-checks that it is the newest and that it was independently approved.
  const latestProposal = () => { const open = versions.filter(v => v.state === 'PROPOSED'); return open.length ? open[open.length - 1] : null; };
  const isoOrNull = text => text === '' ? null : text;
  const whole = text => /^[0-9]{1,3}$/.test(text) ? Number(text) : NaN;
  // Native approval workflow. The browser only forwards what the person typed; the REVIEWER is always the signed-in user the server verifies, and the
  // stored quorum, stage and scope are the database's. A request, a vote and a registration each need their own current authority.
  if (lc.requestRegister) lc.requestRegister.addEventListener('click', async () => {
    const target = latestProposal(); if (!target) return say('settingsHeld');
    const reply = await call('request-register', { settings_version_id: target.id, review_until: lcValue('review_until'), quorum: whole(lcValue('quorum')) });
    if (reply?.status === 201 && typeof reply.body?.request_id === 'string') { lc.form.elements.request_id.value = reply.body.request_id; say('lcRequested'); } else say('settingsHeld');
  });
  if (lc.requestPublish) lc.requestPublish.addEventListener('click', async () => {
    const target = latestProposal(); if (!target) return say('settingsHeld');
    const reply = await call('request-publish', { settings_version_id: target.id, proof_id: lcValue('proof_id'), effective_from: lcValue('effective_from'),
      effective_to: isoOrNull(lcValue('effective_to')), review_until: lcValue('review_until'), quorum: whole(lcValue('quorum')) });
    if (reply?.status === 201 && typeof reply.body?.request_id === 'string') { lc.form.elements.request_id.value = reply.body.request_id; say('lcRequested'); } else say('settingsHeld');
  });
  for (const [node, decision] of [[lc.approve, 'APPROVE'], [lc.reject, 'REJECT']]) if (node) node.addEventListener('click', async () => {
    const reply = await call('vote', { request_id: lcValue('request_id'), decision, reason: lcValue('reason') });
    if (reply?.status === 201 && typeof reply.body?.decision_id === 'string') {
      // The decision that completes the stored quorum is the approval reference the requester registers or publishes with.
      if (decision === 'APPROVE' && reply.body.request_state === 'APPROVED') lc.form.elements.approval_id.value = reply.body.decision_id;
      say('lcVoted');
    } else say('settingsHeld');
  });
  if (lc.register) lc.register.addEventListener('click', async () => {
    const reply = await call('register', { approval_id: lcValue('approval_id'), version_key: lcValue('version_key'), schema_version: lcValue('schema_version'), artifact_id: lcValue('artifact_id') });
    if (reply?.status === 201 && typeof reply.body?.rule_definition_id === 'string') { lc.form.elements.rule_definition_id.value = reply.body.rule_definition_id; say('lcRegistered'); } else say('settingsHeld');
  });
  if (lc.publish) lc.publish.addEventListener('click', async () => {
    const target = latestProposal(); if (!target) return say('settingsHeld');
    const reply = await call('publish', { settings_version_id: target.id, approval_id: lcValue('approval_id'), rule_definition_id: lcValue('rule_definition_id'), proof_id: lcValue('proof_id'),
      effective_from: lcValue('effective_from'), effective_to: isoOrNull(lcValue('effective_to')), schema_version: lcValue('schema_version') });
    if (reply?.status === 201 && typeof reply.body?.publication_id === 'string') { lc.form.elements.publication_id.value = reply.body.publication_id; await refresh(); say('lcPublished'); } else say('settingsHeld');
  });
  if (lc.adopt) lc.adopt.addEventListener('click', async () => {
    const reply = await call('adopt', { publication_id: lcValue('publication_id') });
    if (reply?.status === 201) { await refresh(); say('lcAdopted'); } else say('settingsHeld');
  });
  for (const [node, kind] of [[lc.suspend, 'SUSPEND'], [lc.resume, 'RESUME'], [lc.revoke, 'REVOKE']]) if (node) node.addEventListener('click', async () => {
    const reply = await call('end', { kind, reason: lcValue('reason') });
    if (reply?.status === 201) { await refresh(); say('lcEnded'); } else say('settingsHeld');
  });
  form.addEventListener('submit', event => event.preventDefault());
  check.addEventListener('click', () => { message = null; last = validateApprovalSettings(read(), { allowAlternative }); show(); });
  form.addEventListener('input', () => { last = null; message = null; show(); });
  if (workspace) workspace.addEventListener('change', () => { loaded = false; allowAlternative = false; status = null; versions = []; effective = null; events = []; message = null; show(); });
  if (form.elements.action_key) form.elements.action_key.addEventListener('input', () => { loaded = false; allowAlternative = false; status = null; versions = []; effective = null; events = []; show(); });
  if (load) load.addEventListener('click', () => { void refresh(); });
  if (submit) submit.addEventListener('click', async () => {
    const values = read(); last = validateApprovalSettings(values, { allowAlternative });
    if (last.length) { message = null; return show(); }
    const reply = await call('propose', { parameters: {
      action_key: actionKey(), threshold_amount: values.threshold_amount, currency: values.currency, reviewer_role_keys: parseRoles(values.reviewer_role_keys),
      independent: values.independent === 'independent.required', expiry_minutes: Number(values.expiry_minutes), qualification_age_minutes: Number(values.qualification_age_minutes) } });
    if (reply?.status === 201) { await refresh(); say('settingsSubmitted'); } else say('settingsHeld');
  });
  if (withdraw) withdraw.addEventListener('click', async () => {
    const reply = await call('withdraw', {});
    if (reply?.status === 200) { await refresh(); say('settingsWithdrawn'); } else say('settingsHeld');
  });
  return {
    render(nextStrings) { strings = nextStrings; show(); },
    connect(next) {
      session = next && isWorkspaceList(next.workspaces) && next.workspaces.length && typeof next.post === 'function' ? next : null;
      loaded = false; allowAlternative = false; status = null; versions = []; effective = null; events = []; message = null;
      if (workspace) {
        workspace.replaceChildren();
        (session?.workspaces ?? []).forEach((w, index) => { const option = document.createElement('option'); option.value = String(index); option.textContent = w.tenant_id.slice(0, 8) + ' / ' + w.scope_id.slice(0, 8); workspace.append(option); });
      }
      show();
    },
  };
}
