// Intentionally red until the first native read prerequisites exist. Even with a listed
// read, result schema, source receipt and authority would need independent verification.
import {CONSOLE_SCREENS, CONSOLE_OPS, OP_FUNCTIONS, paths, admission} from './snapshot.mjs';

console.log('Q05', admission.status, admission.admission_receipt.commit);
for (const [ref, slice, screen, writer, action] of paths) {
  const read = CONSOLE_SCREENS[screen]?.read;
  const hasRead = read && read !== 'b04_books' && CONSOLE_OPS[read]?.kind === 'read'
    && CONSOLE_OPS[read].outcome === 'SUPPORTED' && OP_FUNCTIONS[read]?.length;
  const op = CONSOLE_OPS[writer];
  const missing = [];
  if (!hasRead) missing.push('no result read (' + (read ?? 'none') + ')');
  if (op?.action !== action || op.outcome !== 'SUPPORTED') missing.push(op?.reason ?? 'no writer');
  if (missing.length) {
    console.error('BLOCKED C' + ref, slice, action, screen, missing.join(', '));
    process.exitCode = 1;
  }
}
console.log('Native positive, receipt and screen acceptance NOT_RUN');
