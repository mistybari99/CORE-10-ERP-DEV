import type {OpSpec} from './workspace-console-route.ts';

// 081 returns one latest snapshot or an explicit UNKNOWN. No client cursor is needed.
export const PROJECTION_OPS={
  refresh_projection:{kind:'command',requiresRead:'read_scoped_projection',action:'RefreshProjection',outcome:'SUPPORTED',fields:{projection_key:'key'}},
  read_scoped_projection:{kind:'read',action:'ReadScopedProjection',outcome:'SUPPORTED',
    fields:{projection_key:'key',page_size:'int?'}}
} satisfies Record<string,OpSpec>;
