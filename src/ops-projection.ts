import type {OpSpec} from './ops-spec.ts';

// 081 returns one latest snapshot or an explicit UNKNOWN. No client cursor is needed.
export const PROJECTION_OPS={
  report_definitions:{kind:'read',outcome:'SUPPORTED',fields:{}},
  publish_report:{kind:'command',requiresReads:['report_definitions'],action:'PublishReport',outcome:'SUPPORTED',
    fields:{report_key:'key',metric_version_id:'uuid',expected_revision:'int'}},
  projection_choices:{kind:'read',outcome:'SUPPORTED',fields:{}},
  metric_definitions:{kind:'read',outcome:'SUPPORTED',fields:{}},
  publish_metric_definition:{kind:'command',requiresReads:['metric_definitions'],action:'PublishMetricDefinition',outcome:'SUPPORTED',
    fields:{formula_definition_id:'uuid',expected_revision:'int'}},
  refresh_projection:{kind:'command',requiresReads:['read_scoped_projection'],action:'RefreshProjection',outcome:'SUPPORTED',fields:{projection_key:'key'}},
  read_scoped_projection:{kind:'read',action:'ReadScopedProjection',outcome:'SUPPORTED',
    fields:{projection_key:'key',page_size:'int?'}}
} satisfies Record<string,OpSpec>;
