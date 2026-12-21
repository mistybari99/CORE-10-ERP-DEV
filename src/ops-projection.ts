import type {OpSpec} from './workspace-console-route.ts';

// 081 returns one latest snapshot or an explicit UNKNOWN. No client cursor is needed.
export const PROJECTION_OPS={
  report_definitions:{kind:'read',outcome:'SUPPORTED',fields:{}},
  publish_report:{kind:'command',requiresRead:'report_definitions',action:'PublishReport',outcome:'SUPPORTED',
    fields:{report_key:'key',metric_version_id:'uuid',expected_revision:'int'}},
  projection_choices:{kind:'read',outcome:'SUPPORTED',fields:{}},
  read_scoped_projection:{kind:'read',action:'ReadScopedProjection',outcome:'SUPPORTED',
    fields:{projection_key:'key',page_size:'int?'}}
} satisfies Record<string,OpSpec>;
