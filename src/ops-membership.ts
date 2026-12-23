import {R, C} from './ops-spec.ts';

export const MEMBERSHIP_OPS = {
  // ---- B02 catch-up, slice B02-F: members (048 AddMember, on the staff screen) and reviewer roles (051 R-09; read UI-10). A role is given
  // or taken back at the workspace's root scope; the row fills the assignment's version exactly as read and the writer compares it again.
  add_member:C('AddMember',{principal_id:'uuid',valid_to:'instant?'}),
  roles:R(),
  register_role_key:C('RegisterRoleKey',{reviewer_role:'key',role_kind:['REVIEWER']}),
  assign_role:C('AssignRoleKey',{reviewer_role:'key',principal_id:'uuid',expected_version:'int',valid_to:'instant?'}),
  revoke_role:C('AssignRoleKey',{reviewer_role:'key',principal_id:'uuid',expected_version:'int',reason:'text'}),
  devices:R(),
  enroll_device:C('EnrollDevice',{principal_id:'uuid',device_key:'key',public_key_fingerprint:'hash',valid_from:'instant',valid_to:'instant'}),
  revoke_device:C('RevokeDevice',{device_id:'uuid',reason:'text',effective_at:'instant'}),
  work_context:R(),
  switch_context:C('SwitchContext',{entity_id:'uuid?',business_id:'uuid?',site_id:'uuid?',location_id:'uuid?'}),
  // "May I do this here?": the 051 resolver records the decision and answers allowed or not with its own fact. Amount resolution is HELD by
  // the writer (H3), so the console has no amount field.
  check_scope:C('ResolveScope',{place_id:'uuid',action_key:'key'}),
  // Passing on (delegating) one's own passable grant (051 GrantAuthority, delegation branch): same action and place as the parent, ALLOW
  // only, within the parent's time; the writer checks the holder, the chain and every limit again.
  delegate_authority:C('GrantAuthority',{parent_grant_id:'uuid',subject_id:'uuid',action_key:'key',place_id:'uuid',valid_from:'instant',valid_to:'instant',delegable:'bool'}),
};
