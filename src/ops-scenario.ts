import type {OpSpec} from './workspace-console-route.ts';

// 082 hashes the original model_input text. Leave ingress and evaluation to the native adapter.
export const SCENARIO_OPS={
  impact_previews:{kind:'read',outcome:'SUPPORTED',fields:{}},
  create_impact_preview:{kind:'command',action:'CreateImpactPreview',requiresRead:['impact_previews','scenario_runs'],outcome:'SUPPORTED',
    fields:{run_id:'uuid',policy_version_id:'uuid',dimension:'key',mode:['REQUIRED','OPTIONAL','UNTRACKED'],effective_from:'as_of'}},
  scenario_runs:{kind:'read',outcome:'SUPPORTED',fields:{}},
  run_scenario:{kind:'command',action:'RunScenario',requiresRead:'scenario_runs',outcome:'SUPPORTED',
    fields:{scenario_key:'key',formula_version_id:'uuid',model_input:'model_input'}}
} satisfies Record<string,OpSpec>;
