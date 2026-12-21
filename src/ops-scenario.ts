import type {OpSpec} from './workspace-console-route.ts';

// 082 hashes the original model_input text. Leave ingress and evaluation to the native adapter.
export const SCENARIO_OPS={
  scenario_runs:{kind:'read',outcome:'SUPPORTED',fields:{}},
  run_scenario:{kind:'command',action:'RunScenario',requiresRead:'scenario_runs',outcome:'SUPPORTED',
    fields:{scenario_key:'key',formula_version_id:'uuid',model_input:'model_input'}}
} satisfies Record<string,OpSpec>;
