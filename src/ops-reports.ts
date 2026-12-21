import type {OpSpec} from './workspace-console-route.ts';

// B42 and B46 use the selected business, optionally narrowed to one site.
const ledgerRead = ():OpSpec => ({
  kind:'read', outcome:'SUPPORTED', fields:{business_id:'uuid',site_id:'uuid?'}
});
export const REPORT_OPS = {journals:ledgerRead(), trial_balance:ledgerRead()};
