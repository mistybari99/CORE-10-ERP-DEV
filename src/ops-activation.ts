import type {OpSpec} from './ops-spec.ts';

// Only 049 decides whether the preview and every proof still match the activation release.
export const ACTIVATION_OPS={
  // 056 always holds the effect consumer. Keep the exact command shape ready without enabling it.
  transition_capability_assignment:{kind:'command',outcome:'HELD',action:'TransitionCapabilityAssignment',
    reason:'EFFECT_BASIS_NOT_NATIVE',fields:{assignment_id:'uuid',transition:['PAUSE','RESUME','WITHDRAW'],
    expected_version:'int',policy_version_id:'uuid',review_id:'uuid',effective_at:'instant',disposition_plan_id:'uuid'}},
  pack_assignments:{kind:'read',outcome:'SUPPORTED',fields:{}},
  // RetirePack stays HELD: 043 needs an ACTIVE assignment and 053 issues only REGISTERED ones, so nothing can be retired yet. A HELD op is
  // never listed in a hosted catalog, so it names no feeding read; requiresReads:['pack_assignments'] comes with its admission.
  retire_pack:{kind:'command',outcome:'HELD',reason:'ASSIGNMENT_ISSUANCE_BLOCKED',action:'RetirePack',
    fields:{assignment_id:'uuid',effective_from:'instant',disposition_plan_id:'uuid'}},
  activation_status:{kind:'read',outcome:'SUPPORTED',fields:{activation_plan_id:'uuid?'}},
  activate_profile_verified:{kind:'command',outcome:'SUPPORTED',action:'ActivateProfile',requiresReads:['activation_status'],
    fields:{activation_plan_id:'uuid',preview_hash:'hash',proof_ids:'uuid[]',effective_from:'instant'}}
} satisfies Record<string,OpSpec>;
