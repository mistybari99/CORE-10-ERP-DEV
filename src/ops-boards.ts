import type {OpSpec} from './workspace-console-route.ts';

export const BOARD_OPS = {
  owner_board:{kind:'read',outcome:'SUPPORTED',fields:{}},
  business_board:{kind:'read',outcome:'SUPPORTED',fields:{business_id:'uuid'}},
  site_board:{kind:'read',outcome:'SUPPORTED',fields:{business_id:'uuid',site_id:'uuid'}},
} satisfies Record<string,OpSpec>;
