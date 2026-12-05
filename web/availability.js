// The FT09 selection has one display-only result. Keep unexpected versions and
// unsupported proof links out of the shell until their consumer is implemented.
export function isHeldActivationStatus(value) {
  return value !== null && typeof value === 'object' && Object.keys(value).length === 9 &&
    value.action === 'TransitionActivationLane' && value.wire_version === '0.15-e15-design' &&
    typeof value.authorized_scope_id === 'string' && value.authorized_scope_id.length === 36 &&
    /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value.authorized_scope_id) &&
    value.state === 'HELD' && value.reason_key === 'platform.activation_lane.producer_held' &&
    Array.isArray(value.evidence_links) && value.evidence_links.length === 0 &&
    value.executable === false && value.route === null && value.apply_action === null;
}
