// Run from the UI lane root. P1 files are read-only inputs outside the checkout.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const root = resolve('../m008-p1');
const blobs = {
  'src/workspace-console-route.ts': '23d584644bbca4d9bd5bc3d70834c33c6ea4a949',
  'src/workspace-console-postgres.ts': '80411c3755e0524259a7f830e39f905f372af8fd',
  'src/subject-assertion.ts': '3ef7ed09723fbc8456102b1cf976289e85e23119',
  'src/contract.ts': '9499990f5edea88ae45c28d0a1b5b3e948ef6062',
  'governance/B04.json': '2bfb95379e4c89bfad38f657e8d33eb417385d29',
  'web/workspace.js': 'fd1d98d595096e3b95483989a4ef133a8d9e371b',
  'src/approval-settings-route.ts': 'eb83d9ea88aa1886984491ead8c2bfe39a53cd0d',
  'src/server.ts': '846f6d396aee93261c6dba389d6d25a9fa6bbd27',
  'web/language.js': '809a79c2b1ca6a485cc1e89f6062451c557a8358',
};
for (const [path, expected] of Object.entries(blobs)) {
  const bytes = readFileSync(resolve(root, path));
  const hash = createHash('sha1').update('blob ' + bytes.length + '\0').update(bytes).digest('hex');
  assert.equal(hash, expected, 'review source drift at ' + path);
}
export const admission = JSON.parse(readFileSync(resolve(root, 'governance/B04.json')));
const source = path => import(pathToFileURL(resolve(root, path)));
export const {CONSOLE_SCREENS, CONSOLE_OPS, createWorkspaceConsoleRoute} = await source('src/workspace-console-route.ts');
export const {createWorkspaceConsole, OP_FUNCTIONS} = await source('src/workspace-console-postgres.ts');
export const {SCREENS, shownScreens, readsToLoad} = await source('web/workspace.js');

// R02 references, Q05 slice, UI screen and writer. A writer never supplies a list.
export const paths = [
  [46, 'S1', 'b04_ledger',   'b04_post_journal',            'PostJournal',           'POSTING_NOT_ADMITTED'],
  [27, 'S4', 'b04_stock',    'b04_reserve_stock',           'ReserveStock',          'STOCK_SOURCE_NOT_ADMITTED'],
  [29, 'S5', 'b04_transfer', 'b04_confirm_receipt',         'ConfirmReceipt',        'STOCK_SOURCE_NOT_ADMITTED'],
  [23, 'S7', 'b04_purchase', 'b04_authorize_purchase',      'AuthorizePurchase',     'MASTER_CONTRACT_GAP'],
  [24, 'S7', 'b04_purchase', 'b04_record_receipt_evidence', 'RecordReceiptEvidence', 'EVIDENCE_PRODUCER_HELD'],
];
