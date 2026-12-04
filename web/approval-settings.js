// Owner approval-settings PREVIEW (CR-B02-OWNER-CONFIGURABLE-OPTIONS-20261204-01). Local, non-operative and display-only:
// nothing is sent, saved or activated, no value is pre-filled and no amount/currency/role/expiry default exists.
// The same field rules as the server parser (src/approval-policy.ts) are mirrored here and parity-tested; the server
// remains authoritative. Review is mandatory, so only the recommended independence option is selectable.
export const FIELD_ERRORS = Object.freeze({independent:'errIndependence',threshold_amount:'errThreshold',currency:'errCurrency',reviewer_role_keys:'errRoles',expiry_minutes:'errExpiry'});
const KEY = /^[A-Za-z0-9_.:/-]{1,160}$/;
export function parseRoles(text) {
  if (typeof text !== 'string') return [];
  return text.split(',').map(part => part.trim()).filter(part => part.length);
}
// values: {independent:'independent.required'|null, threshold_amount, currency, reviewer_role_keys (text), expiry_minutes (text)}
export function validateApprovalSettings(values) {
  const errors = [];
  if (values?.independent !== 'independent.required') errors.push('independent');
  const amount = values?.threshold_amount;
  if (!(typeof amount === 'string' && amount.length <= 36 && /^(0|[1-9][0-9]*)(\.[0-9]{1,8})?$/.test(amount))) errors.push('threshold_amount');
  if (!(typeof values?.currency === 'string' && /^[A-Z]{3}$/.test(values.currency))) errors.push('currency');
  const roles = parseRoles(values?.reviewer_role_keys);
  if (!(roles.length > 0 && roles.every(role => KEY.test(role)) && new Set(roles).size === roles.length)) errors.push('reviewer_role_keys');
  const expiry = values?.expiry_minutes;
  if (!(typeof expiry === 'string' && /^[1-9][0-9]{0,14}$/.test(expiry) && Number.isSafeInteger(Number(expiry)))) errors.push('expiry_minutes');
  return Object.freeze(errors);
}
export function mountApprovalSettings(root) {
  // The preview is display-only: if its elements are not present the access shell must still work unchanged.
  const find = selector => (root && typeof root.querySelector === 'function') ? root.querySelector(selector) : null;
  const form = find('#settings-form'), output = find('#settings-result'), list = find('#settings-errors'), check = find('#settings-check');
  if (!form || !output || !list || !check || !form.elements) return { render() {} };
  const read = () => ({
    independent: form.elements.independent.value || null,
    threshold_amount: form.elements.threshold_amount.value.trim(), currency: form.elements.currency.value.trim(),
    reviewer_role_keys: form.elements.reviewer_role_keys.value, expiry_minutes: form.elements.expiry_minutes.value.trim()});
  let strings = null, last = null;
  const show = () => {
    list.replaceChildren(); output.textContent = '';
    if (!strings || last === null) return;
    if (last.length === 0) { output.textContent = strings.settingsValid; return; }
    output.textContent = strings.settingsInvalid;
    for (const field of last) { const item = document.createElement('li'); item.textContent = strings[FIELD_ERRORS[field]]; list.append(item); }
  };
  form.addEventListener('submit', event => event.preventDefault()); // there is no submission path
  check.addEventListener('click', () => { last = validateApprovalSettings(read()); show(); });
  form.addEventListener('input', () => { last = null; show(); });
  return { render(nextStrings) { strings = nextStrings; show(); } };
}
