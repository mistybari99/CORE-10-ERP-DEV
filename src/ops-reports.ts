import type {OpSpec} from './workspace-console-route.ts';

// B42 and B46 use the selected business, optionally narrowed to one site.
const ledgerRead = ():OpSpec => ({
  kind:'read', outcome:'SUPPORTED', fields:{business_id:'uuid',site_id:'uuid?'}
});
export const REPORT_OPS = {journals:ledgerRead(), trial_balance:ledgerRead()};

// Money stays in decimal strings. Round each positive product like PostgreSQL numeric round(_,8).
export function balancedLines(value:unknown,uuid:(v:unknown)=>boolean):boolean {
  if(!Array.isArray(value)||value.length<2||value.length>200)return false;
  let net=0n;
  function scaled(x:unknown){
    if(typeof x!=='string'||!/^\d{1,26}(\.\d{1,12})?$/.test(x))return 0n;
    const [whole,fraction='']=x.split('.');
    return BigInt(whole+fraction.padEnd(12,'0'));
  }
  for(const l of value){
    if(!l||typeof l!=='object'||Array.isArray(l)||Object.keys(l).length!==7||
       !uuid(l.account_id)||!uuid(l.business_id)||!uuid(l.site_id)||
       typeof l.currency!=='string'||!/^[A-Z]{3}$/.test(l.currency)||
       (l.side!=='DEBIT'&&l.side!=='CREDIT'))return false;
    const base=(scaled(l.transaction_amount)*scaled(l.fx_rate)+5000000000000000n)/10000000000000000n;
    if(base===0n||base>=10n**38n)return false;
    net+=l.side==='DEBIT'?base:-base;
  }
  return net===0n;
}
