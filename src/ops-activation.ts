import type {OpSpec} from './ops-spec.ts';

// Only 049 decides whether the preview and every proof still match the activation release.
export const ACTIVATION_OPS={
  activation_status:{kind:'read',outcome:'SUPPORTED',fields:{activation_plan_id:'uuid?'}},
  activate_profile_verified:{kind:'command',outcome:'SUPPORTED',action:'ActivateProfile',requiresReads:['activation_status'],
    fields:{activation_plan_id:'uuid',preview_hash:'hash',proof_ids:'uuid[]',effective_from:'instant'}}
} satisfies Record<string,OpSpec>;
