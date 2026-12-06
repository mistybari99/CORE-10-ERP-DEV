// Owner approval-settings panel (CR-B02-OWNER-CONFIGURABLE-OPTIONS-20261204-01).
// Local checks mirror the server parser (src/approval-policy.ts) and are parity-tested; the SERVER remains authoritative.
// Live mode talks only to /api/v1/approval-settings/* with a workspace the SERVER listed for this session; the browser
// never invents tenant/scope ids. Nothing is pre-filled: amounts, currencies, roles, expiry and qualification age are
// Owner-entered. A submitted value is a PROPOSAL: it is not effective until independently reviewed and published.
export const FIELD_ERRORS = Object.freeze({independent:'errIndependence',threshold_amount:'errThreshold',currency:'errCurrency',reviewer_role_keys:'errRoles',expiry_minutes:'errExpiry',qualification_age_minutes:'errQualAge',required_reviewer_count:'errQuorum'});
// Numbers inside the error texts are typed parameters (formatted by the profile), not literal digits in the resources.
const ERROR_PARAMS = Object.freeze({errThreshold:{places:8},errExpiry:{min:1},errQualAge:{min:1},errQuorum:{min:1,max:20}});
const KEY = /^[A-Za-z0-9_.:/-]{1,160}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// A stored reviewer count counts only when it is what the database accepts: a JSON whole number 1..20 (pol.quorum_of).
const validCount = (v) => Number.isInteger(v) && v >= 1 && v <= 20;
const wholeMinutes = (text, max) => typeof text === 'string' && /^[1-9][0-9]{0,14}$/.test(text) && Number.isSafeInteger(Number(text)) && Number(text) <= max;
export function parseRoles(text) {
  if (typeof text !== 'string') return [];
  return text.split(',').map(part => part.trim()).filter(part => part.length);
}
export const validActionKey = value => typeof value === 'string' && KEY.test(value);
// values: {independent:'independent.required'|'independent.not_required'|null, threshold_amount, currency, reviewer_role_keys (text),
// expiry_minutes (text), qualification_age_minutes (text), required_reviewer_count (text, whole 1..20; M041: the policy's quorum, which the
// database derives every request's stage quorum from)}. The alternative is accepted only when the server catalog offers it.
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
  if (!(typeof values?.required_reviewer_count === 'string' && /^[1-9][0-9]?$/.test(values.required_reviewer_count) && Number(values.required_reviewer_count) <= 20)) errors.push('required_reviewer_count');
  return Object.freeze(errors);
}
const LABEL = v => v === undefined || (typeof v === 'string' && v.length > 0 && v.length <= 200);
export function isWorkspaceList(value) {
  return Array.isArray(value) && value.every(w => w && typeof w === 'object' && !Array.isArray(w) &&
    Object.keys(w).every(k => ['tenant_id', 'scope_id', 'name', 'scope_kind'].includes(k)) && UUID.test(w.tenant_id) && UUID.test(w.scope_id) &&
    LABEL(w.name) && LABEL(w.scope_kind));
}
// Human label for an action key from the shared catalog (resource key 'action.<key>'). Without a reviewed resource the
// original action key itself is shown, unchanged: a label is never synthesized from an identifier (CP0025 language/08).
export function actionLabel(key, lang) {
  return lang && typeof lang.has === 'function' && lang.has('action.' + key) ? lang.t('action.' + key) : String(key);
}
// Which controls a capability set admits. Display only: every write is re-authorized by the server.
const CAN = {submit: ['approval_settings.propose'], withdraw: ['approval_settings.withdraw'], publish: ['approval_settings.publish'], adopt: ['approval_settings.adopt'],
  suspend: ['approval_settings.revoke'], revoke: ['approval_settings.revoke'], resume: ['approval_settings.resume'],
  requestRegister: ['RegisterRuleDefinition'], register: ['RegisterRuleDefinition'], requestPublish: ['PublishPolicy'], approve: ['ReviewAction'], reject: ['ReviewAction']};
export function allowedControls(capabilities) {
  const has = new Set(Array.isArray(capabilities) ? capabilities : []);
  return Object.fromEntries(Object.entries(CAN).map(([k, need]) => [k, need.some(c => has.has(c))]));
}
// session: {workspaces:[{tenant_id,scope_id}], post(op, body) -> Promise<{status, body}>} or null (preview only).
export function mountApprovalSettings(root) {
  const find = selector => (root && typeof root.querySelector === 'function') ? root.querySelector(selector) : null;
  const form = find('#settings-form'), output = find('#settings-result'), list = find('#settings-errors'), check = find('#settings-check');
  if (!form || !output || !list || !check || !form.elements) return { render() {}, connect() {} };
  const actionSelect = find('#settings-action'), overviewList = find('#settings-overview'), readOnlyNote = find('#settings-readonly'),
    keyField = find('#settings-key-field'), editOnly = root && typeof root.querySelectorAll === 'function' ? [...root.querySelectorAll('[data-edit]')] : [];
  // overview: {actions:[...], capabilities:[...]} for the selected workspace, or null when unavailable (then the earlier free-entry view stays).
  let overview = null;
  const workspace = find('#settings-workspace'), load = find('#settings-load'), submit = find('#settings-submit'),
    withdraw = find('#settings-withdraw'), stateLine = find('#settings-state'), historyList = find('#settings-history'),
    alternative = find('input[value="independent.not_required"]');
  const read = () => ({
    independent: form.elements.independent.value || null,
    threshold_amount: form.elements.threshold_amount.value.trim(), currency: form.elements.currency.value.trim(),
    reviewer_role_keys: form.elements.reviewer_role_keys.value, expiry_minutes: form.elements.expiry_minutes.value.trim(),
    qualification_age_minutes: form.elements.qualification_age_minutes.value.trim(), required_reviewer_count: form.elements.required_reviewer_count.value.trim()});
  let lang = null, last = null, session = null, message = null, loaded = false, allowAlternative = false, busy = false, status = null, versions = [];
  let refreshQueued = 0, overviewLoading = false;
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
  // D1 SUPPORT_LIFECYCLE (migration 042): what a site pause does to support access. No default: with no version in force support grants are
  // refused. The browser only forwards the person's choice and references; review, quorum, binding and every refusal are the database's.
  const sl = {form: find('#support-lifecycle-form'), state: find('#support-lifecycle-state'), versions: find('#support-lifecycle-versions'),
    requests: find('#support-lifecycle-requests'), request: find('#support-lifecycle-request'), approve: find('#support-lifecycle-approve'),
    reject: find('#support-lifecycle-reject'), apply: find('#support-lifecycle-apply')};
  let support = null;   // {current, versions, requests} of the selected workspace, or null when not read or refused (then nothing is claimed)
  const slValue = name => (sl.form && sl.form.elements[name] ? sl.form.elements[name].value.trim() : '');
  const modeName = m => lang && lang.has('supportModeName.' + m) ? lang.t('supportModeName.' + m) : String(m);
  const lcValue = name => (lc.form && lc.form.elements[name] ? lc.form.elements[name].value.trim() : '');
  const actionKey = () => (form.elements.action_key ? form.elements.action_key.value.trim() : '');
  const say = key => { message = key; show(); };
  const show = () => {
    list.replaceChildren(); output.textContent = '';
    const live = session !== null;
    const flow = [lc.requestRegister, lc.requestPublish, lc.approve, lc.reject, lc.register];
    for (const node of [workspace, load, submit, withdraw, lc.publish, lc.adopt, lc.suspend, lc.resume, lc.revoke, ...flow]) if (node) node.hidden = !live;
    for (const node of [lc.publish, lc.adopt, lc.suspend, lc.resume, lc.revoke, ...flow]) if (node) node.disabled = !live || busy || !loaded;
    const can = overview ? allowedControls(overview.capabilities) : null;
    // Browse-only (no mutation authority at all in this workspace, e.g. the Owner's read-only demo membership): no editing controls, and the
    // action is chosen from the list. A caller who holds ANY workflow authority keeps the full form as before; the server refuses what the
    // caller's own role does not allow (accepted behaviour, covered by the real-provider browser test).
    const browseOnly = !!can && !Object.values(can).some(Boolean);
    // Only when the overview itself succeeded: a refused or absent overview says nothing about authority, so the earlier full form stays
    // (the server still refuses every write the caller is not entitled to).
    const hideEdit = live && (browseOnly || overviewLoading);
    const named = [submit, withdraw, lc.publish, lc.adopt, lc.suspend, lc.resume, lc.revoke, lc.requestRegister, lc.register, lc.requestPublish, lc.approve, lc.reject];
    if (hideEdit) for (const node of named) if (node) node.hidden = true;
    if (lc.form) lc.form.hidden = hideEdit;
    for (const node of editOnly) node.hidden = hideEdit;
    if (keyField) keyField.hidden = !!can && !!overview && overview.actions.length > 0 && browseOnly;
    if (readOnlyNote) readOnlyNote.hidden = !browseOnly;
    if (actionSelect) {
      actionSelect.hidden = !overview || !overview.actions.length;
      for (const option of actionSelect.options) { const a = overview?.actions.find(x => x.action_key === option.value); if (a && lang) option.textContent = actionLabel(a.action_key, lang); }
      if (actionSelect.value !== actionKey() && [...actionSelect.options].some(o => o.value === actionKey())) actionSelect.value = actionKey();
    }
    if (overviewList) {
      overviewList.replaceChildren();
      if (overview && lang) {
        const t = lang.t;
        if (!overview.actions.length) { const item = document.createElement('li'); item.textContent = t('overviewNone'); overviewList.append(item); }
        for (const a of overview.actions) {
          const item = document.createElement('li'), title = document.createElement('strong'), detail = document.createElement('span'), tech = document.createElement('small');
          title.textContent = actionLabel(a.action_key, lang);
          if (!lang.has('action.' + a.action_key)) item.dataset.labelMissing = 'true';
          // A suspension or revocation ends effect; show it as such rather than as a pending proposal. The reason is the
          // person's own audit text and is shown unchanged in every language.
          const ended = a.status !== 'EFFECTIVE' && a.last_event && (a.last_event.kind === 'SUSPEND' || a.last_event.kind === 'REVOKE');
          const state = ended ? t('overviewEnded', { state: t(a.last_event.kind === 'SUSPEND' ? 'stateSuspended' : 'stateRevoked'), reason: a.last_event.reason })
            : t(a.status === 'EFFECTIVE' ? 'stateEffective' : a.status === 'PROPOSED' ? 'stateProposed' : 'stateSetup');
          // Amounts and currencies are canonical values: passed through unchanged, never reformatted by language.
          const parts = [state];
          if (a.effective && a.effective.currency && a.effective.threshold_amount)
            parts.push(t('overviewEffectiveLimit', { currency: a.effective.currency, amount: a.effective.threshold_amount, version: String(a.effective.version_no) }));
          else if (a.effective) parts.push(t('overviewVersion', { version: String(a.effective.version_no) }));
          if (a.latest && a.latest.state === 'PROPOSED' && (!a.effective || a.latest.version_no > a.effective.version_no) && a.latest.currency && a.latest.threshold_amount)
            parts.push(t('overviewPendingLimit', { currency: a.latest.currency, amount: a.latest.threshold_amount }));
          detail.textContent = ' · ' + parts.join(' · ');
          tech.textContent = ' (' + a.action_key + ')';
          item.dataset.status = ended ? a.last_event.kind : (a.status ?? '');
          item.append(title, detail, tech); overviewList.append(item);
        }
      }
    }
    if (lc.effective && lang) lc.effective.textContent = (refreshQueued > 0 || busy) && !loaded ? lang.t('lcLoading') : effective
      ? lang.t('lcEffectiveLine', { version: String(effective.version_no), currency: effective.parameters.currency, amount: effective.parameters.threshold_amount,
        from: effective.effective_from, end: effective.effective_to ? 'until' : 'open', until: effective.effective_to ?? '' })
        + ' ' + (validCount(effective.parameters.required_reviewer_count)
          ? lang.t('lcEffectiveQuorum', { count: effective.parameters.required_reviewer_count }) : lang.t('lcQuorumMissing'))
      : lang.t('lcNone');
    // Event kinds are shown in the selected language; the stored audit value stays on the element and is shown unchanged
    // when no reviewed resource exists for it. The reason is the person's own text.
    if (lc.events) { lc.events.replaceChildren(); for (const e of events) { const item = document.createElement('li');
      item.dataset.kind = String(e.kind);
      item.textContent = lang ? lang.t('lcEventLine', { seq: String(e.seq), kind: lang.has('event.' + e.kind) ? lang.t('event.' + e.kind) : String(e.kind), reason: e.reason }) : '';
      lc.events.append(item); } }
    if (load) load.disabled = !live || busy || !selected() || !validActionKey(actionKey());
    if (submit) submit.disabled = !live || busy || !loaded;
    if (withdraw) withdraw.disabled = !live || busy || !loaded || status !== 'PROPOSED';
    if (alternative) alternative.disabled = !allowAlternative;
    if (stateLine && lang) stateLine.textContent = lang.t(status === 'PROPOSED' ? 'settingsProposed' : status === 'EFFECTIVE' ? 'settingsEffective' : 'settingsSetupRequired');
    if (historyList) {
      historyList.replaceChildren();
      if (lang) for (const v of versions) { const item = document.createElement('li'); item.dataset.state = String(v.state);
        item.textContent = lang.t('historyLine', { version: String(v.version_no), state: lang.has('versionState.' + v.state) ? lang.t('versionState.' + v.state) : String(v.state),
          currency: v.parameters.currency, amount: v.parameters.threshold_amount });
        historyList.append(item); }
    }
    // Controls follow the caller's own capabilities when the overview listed them; otherwise all show and the server refuses what is not allowed.
    const slCaps = overview ? new Set(overview.capabilities) : null, canConfigure = !slCaps || slCaps.has('ConfigureSupportLifecycle'),
      canReview = !slCaps || slCaps.has('ReviewAction');
    if (sl.form) sl.form.hidden = !live || !support || overviewLoading || (!canConfigure && !canReview);
    for (const node of [sl.request, sl.apply]) if (node) node.hidden = !canConfigure;
    for (const node of [sl.approve, sl.reject]) if (node) node.hidden = !canReview;
    for (const node of [sl.request, sl.approve, sl.reject, sl.apply]) if (node) node.disabled = !live || busy || !support;
    if (sl.state) sl.state.hidden = !support;
    if (sl.state && lang && support) sl.state.textContent = support.current
      ? lang.t('slCurrent', { mode: modeName(support.current.suspension_mode), version: String(support.current.version_no), from: support.current.effective_from })
      : lang.t('slNotConfigured');
    for (const [node, rows, line] of [[sl.versions, support?.versions ?? [], v => lang.t('slVersionLine', { version: String(v.version_no), mode: modeName(v.suspension_mode), from: v.effective_from })],
      [sl.requests, support?.requests ?? [], r => lang.t('slRequestLine', { mode: modeName(r.suspension_mode), state: String(r.state), at: r.at })]])
      if (node) { node.replaceChildren(); if (lang) for (const row of rows) { const item = document.createElement('li'); item.textContent = line(row); node.append(item); } }
    if (!lang) return;
    if (message) { output.textContent = lang.t(message); return; }
    if (last === null) return;
    if (last.length === 0) { output.textContent = lang.t('settingsValid'); return; }
    output.textContent = lang.t('settingsInvalid');
    for (const field of last) { const item = document.createElement('li'); const key = FIELD_ERRORS[field] ?? 'settingsInvalid'; item.textContent = lang.t(key, ERROR_PARAMS[key]); list.append(item); }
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
  // The five reads are independent and read-only, so they run together inside one busy period (the panel still drops clicks while busy).
  const readAll = async () => {
    const target = selected();
    if (!session || !target || busy) return null;
    busy = true; show();
    const one = async op => {
      try { const reply = await session.post(op, { tenant_id: target.tenant_id, scope_id: target.scope_id, action_key: actionKey() }); return reply && typeof reply.status === 'number' ? reply : { status: 0, body: null }; }
      catch { return { status: 0, body: null }; }
    };
    try { const [history, state, catalog, eff, life] = await Promise.all(['history', 'status', 'catalog', 'effective', 'lifecycle'].map(one)); return { history, state, catalog, eff, life }; }
    finally { busy = false; }
  };
  const refreshNow = async () => {
    const r = await readAll();
    if (!r) { loaded = false; return say('settingsHeld'); }
    const { history, state, catalog, eff, life } = r;
    if (!history || history.status !== 200 || !Array.isArray(history.body?.versions)) { loaded = false; status = null; versions = []; return say('settingsHeld'); }
    versions = history.body.versions;
    status = state?.status === 200 && ['SETUP_REQUIRED', 'PROPOSED', 'EFFECTIVE'].includes(state.body?.status) ? state.body.status : null;
    if (status === null) { loaded = false; return say('settingsHeld'); }
    if (!catalog || catalog.status !== 200 || typeof catalog.body?.mandatory_review !== 'boolean') { loaded = false; return say('settingsHeld'); }
    // Maker-checker is configurable only where the trusted server says review is not mandatory.
    allowAlternative = catalog.body.mandatory_review === false &&
      Array.isArray(catalog.body.fields) && catalog.body.fields.some(f => f.field === 'independent' && f.options.some(o => o.id === 'independent.not_required'));
    effective = eff?.status === 200 && eff.body && 'effective' in eff.body ? eff.body.effective : null;
    events = life?.status === 200 && Array.isArray(life.body?.events) ? life.body.events : [];
    loaded = true; message = null; last = null; show();
  };
  // Refreshes never overlap: the panel drops a click that arrives while a read is in flight, so an automatic refresh (opening the first
  // action after the overview) must not run beside the person's own Load. A refresh for the same workspace and action coalesces with the
  // one already running or queued; a different one queues behind it. Controls stay disabled until the last refresh has finished.
  let refreshTail = Promise.resolve(), queuedKey = null, queuedRun = null;
  const refresh = () => {
    const wanted = (workspace ? workspace.value : '') + '|' + actionKey();
    if (queuedRun && queuedKey === wanted) return queuedRun;
    refreshQueued += 1; loaded = false; queuedKey = wanted;
    const run = refreshTail.then(async () => { if (queuedRun === run) { queuedRun = null; queuedKey = null; } await refreshNow(); })
      .catch(() => {}).finally(() => { refreshQueued -= 1; if (refreshQueued > 0) loaded = false; });
    queuedRun = run; refreshTail = run; show();
    return run;
  };
  // Support lifecycle calls carry only the workspace and their own fields (the server refuses any other field).
  const slPost = async (op, extra) => {
    const target = selected();
    if (!session || !target) return { status: 0, body: null };
    try { const reply = await session.post(op, { tenant_id: target.tenant_id, scope_id: target.scope_id, ...extra }); return reply && typeof reply.status === 'number' ? reply : { status: 0, body: null }; }
    catch { return { status: 0, body: null }; }
  };
  const isMode = m => m === 'REVERSIBLE' || m === 'TERMINAL';
  const loadSupport = async () => {
    const target = selected();
    const reply = await slPost('support-lifecycle', {});
    if (selected() !== target) return;
    const b = reply.status === 200 ? reply.body : null;
    const row = v => v && typeof v === 'object' && isMode(v.suspension_mode) && Number.isInteger(v.version_no) && typeof v.effective_from === 'string';
    support = b && Array.isArray(b.versions) && b.versions.every(row) && (b.current === null || row(b.current)) && Array.isArray(b.requests)
      && b.requests.every(r => r && isMode(r.suspension_mode) && typeof r.state === 'string' && typeof r.at === 'string' && typeof r.request_id === 'string') ? b : null;
    show();
  };
  const slCall = async (op, extra) => {
    if (busy) return null;
    busy = true; show();
    try { return await slPost(op, extra); } finally { busy = false; }
  };
  if (sl.request) sl.request.addEventListener('click', async () => {
    const mode = sl.form?.elements.suspension_mode?.value ?? '';
    if (!isMode(mode)) return say('settingsHeld');
    const reply = await slCall('support-lifecycle-request', { suspension_mode: mode, review_until: slValue('review_until') });
    if (reply?.status === 201 && typeof reply.body?.request_id === 'string') { sl.form.elements.request_id.value = reply.body.request_id; await loadSupport(); say('slRequested'); } else say('settingsHeld');
  });
  // A vote on a support lifecycle request uses the ordinary review route; the reviewer is the verified subject and the quorum the stored one.
  for (const [node, decision] of [[sl.approve, 'APPROVE'], [sl.reject, 'REJECT']]) if (node) node.addEventListener('click', async () => {
    const reply = await slCall('vote', { action_key: 'ConfigureSupportLifecycle', request_id: slValue('request_id'), decision, reason: slValue('reason') });
    if (reply?.status === 201 && typeof reply.body?.decision_id === 'string') { await loadSupport(); say('lcVoted'); } else say('settingsHeld');
  });
  if (sl.apply) sl.apply.addEventListener('click', async () => {
    const reply = await slCall('support-lifecycle-apply', { request_id: slValue('request_id') });
    if (reply?.status === 201 && isMode(reply.body?.suspension_mode)) { await loadSupport(); say('slApplied'); } else say('settingsHeld');
  });
  // Load the browse summary of the selected workspace, fill the action list and open the first action. On refusal the free-entry view stays.
  const loadOverview = async () => {
    const target = selected();
    overview = null; overviewLoading = !!(session && target);
    if (actionSelect) actionSelect.replaceChildren();
    show();   // hide the editing controls at once while the overview is in flight
    if (!session || !target) { overviewLoading = false; return show(); }
    let reply = null;
    try { reply = await session.post('overview', { tenant_id: target.tenant_id, scope_id: target.scope_id }); } catch { reply = null; }
    if (selected() !== target) return;
    overviewLoading = false;
    void loadSupport();
    const body = reply?.status === 200 ? reply.body : null;
    if (!body || !Array.isArray(body.actions) || !Array.isArray(body.capabilities) || !body.actions.every(a => a && typeof a.action_key === 'string' && validActionKey(a.action_key))) return show();
    overview = { actions: body.actions, capabilities: body.capabilities.filter(c => typeof c === 'string') };
    if (actionSelect) for (const a of overview.actions) { const option = document.createElement('option'); option.value = a.action_key; option.textContent = a.action_key; actionSelect.append(option); }
    if (overview.actions.length && form.elements.action_key && !overview.actions.some(a => a.action_key === actionKey())) form.elements.action_key.value = overview.actions[0].action_key;
    show();
    if (overview.actions.length && validActionKey(actionKey())) await refresh();
  };
  // The newest proposal still open is what publication targets; the server re-checks that it is the newest and that it was independently approved.
  const latestProposal = () => { const open = versions.filter(v => v.state === 'PROPOSED'); return open.length ? open[open.length - 1] : null; };
  const isoOrNull = text => text === '' ? null : text;
  // Native approval workflow. The browser only forwards what the person typed; the REVIEWER is always the signed-in user the server verifies, and the
  // quorum (derived by the database from the policy, M041), stage and scope are the database's. A request, a vote and a registration each need their own current authority.
  if (lc.requestRegister) lc.requestRegister.addEventListener('click', async () => {
    const target = latestProposal(); if (!target) return say('settingsHeld');
    const reply = await call('request-register', { settings_version_id: target.id, review_until: lcValue('review_until') });
    if (reply?.status === 201 && typeof reply.body?.request_id === 'string') { lc.form.elements.request_id.value = reply.body.request_id; say('lcRequested'); } else say('settingsHeld');
  });
  if (lc.requestPublish) lc.requestPublish.addEventListener('click', async () => {
    const target = latestProposal(); if (!target) return say('settingsHeld');
    const reply = await call('request-publish', { settings_version_id: target.id, proof_id: lcValue('proof_id'), effective_from: lcValue('effective_from'),
      effective_to: isoOrNull(lcValue('effective_to')), review_until: lcValue('review_until') });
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
    // A resumption makes the settings govern again; suspension and revocation end their effect.
    if (reply?.status === 201) { await refresh(); say(kind === 'RESUME' ? 'lcResumed' : 'lcEnded'); } else say('settingsHeld');
  });
  form.addEventListener('submit', event => event.preventDefault());
  check.addEventListener('click', () => { message = null; last = validateApprovalSettings(read(), { allowAlternative }); show(); });
  form.addEventListener('input', () => { last = null; message = null; show(); });
  if (workspace) workspace.addEventListener('change', () => { loaded = false; allowAlternative = false; status = null; versions = []; effective = null; events = []; support = null; message = null; show(); void loadOverview(); });
  if (actionSelect) actionSelect.addEventListener('change', () => {
    if (!form.elements.action_key) return;
    form.elements.action_key.value = actionSelect.value; loaded = false; status = null; versions = []; effective = null; events = []; message = null; show(); void refresh();
  });
  if (form.elements.action_key) form.elements.action_key.addEventListener('input', () => { loaded = false; allowAlternative = false; status = null; versions = []; effective = null; events = []; show(); });
  if (load) load.addEventListener('click', () => { void refresh(); });
  if (submit) submit.addEventListener('click', async () => {
    const values = read(); last = validateApprovalSettings(values, { allowAlternative });
    if (last.length) { message = null; return show(); }
    const reply = await call('propose', { parameters: {
      action_key: actionKey(), threshold_amount: values.threshold_amount, currency: values.currency, reviewer_role_keys: parseRoles(values.reviewer_role_keys),
      independent: values.independent === 'independent.required', expiry_minutes: Number(values.expiry_minutes), qualification_age_minutes: Number(values.qualification_age_minutes),
      required_reviewer_count: Number(values.required_reviewer_count) } });
    if (reply?.status === 201) { await refresh(); say('settingsSubmitted'); } else say('settingsHeld');
  });
  if (withdraw) withdraw.addEventListener('click', async () => {
    const reply = await call('withdraw', {});
    if (reply?.status === 200) { await refresh(); say('settingsWithdrawn'); } else say('settingsHeld');
  });
  return {
    // nextLang: the shared language context from web/language.js (createLanguage). Re-rendering keeps every field value.
    render(nextLang) { lang = nextLang; show(); },
    connect(next) {
      session = next && isWorkspaceList(next.workspaces) && next.workspaces.length && typeof next.post === 'function' ? next : null;
      loaded = false; allowAlternative = false; status = null; versions = []; effective = null; events = []; support = null; message = null;
      if (workspace) {
        workspace.replaceChildren();
        (session?.workspaces ?? []).forEach((w, index) => { const option = document.createElement('option'); option.value = String(index);
          option.textContent = w.name ? w.name : w.tenant_id.slice(0, 8) + ' / ' + w.scope_id.slice(0, 8); workspace.append(option); });
      }
      overview = null;
      show();
      void loadOverview();
    },
  };
}
