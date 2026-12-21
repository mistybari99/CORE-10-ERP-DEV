import type {OpSpec} from './workspace-console-route.ts';

// The caller selects a key. Only the immutable native registry supplies the mandatory review classification.
export const SUBJECT_OPS={
  approval_subjects:{kind:'read',outcome:'SUPPORTED',fields:{}},
  register_approval_subject:{kind:'command',outcome:'SUPPORTED',action:'approval_settings.register_action',
    requiresRead:'approval_subjects',fields:{action_key:'key'}}
} satisfies Record<string,OpSpec>;
