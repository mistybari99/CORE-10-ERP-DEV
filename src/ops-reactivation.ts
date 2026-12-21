import type {OpSpec} from './workspace-console-route.ts';

export const REACTIVATION_OPS={
  business_reactivation:{kind:'read',outcome:'SUPPORTED',fields:{}},
  set_business_reactivation:{kind:'command',action:'ConfigureBusinessReactivation',requiresRead:'business_reactivation',
    outcome:'SUPPORTED',fields:{business_id:'uuid',mode:['REFUSE','SUPERSEDE'],expected_seq:'int',reason:'text'}}
} satisfies Record<string,OpSpec>;
