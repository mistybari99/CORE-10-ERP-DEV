import type {OpSpec} from './workspace-console-route.ts';

// 081 returns one latest snapshot or an explicit UNKNOWN. No client cursor is needed.
export const PROJECTION_OPS={
  metric_definitions:{kind:'read',outcome:'SUPPORTED',fields:{}},
  publish_metric_definition:{kind:'command',requiresRead:'metric_definitions',action:'PublishMetricDefinition',outcome:'SUPPORTED',
    fields:{formula_definition_id:'uuid',expected_revision:'int'}},
  read_scoped_projection:{kind:'read',action:'ReadScopedProjection',outcome:'SUPPORTED',
    fields:{projection_key:'key',page_size:'int?'}}
} satisfies Record<string,OpSpec>;
