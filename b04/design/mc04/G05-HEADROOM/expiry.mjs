// Extra cases for the unchanged Q07 S11 suite. Use only the restricted
// writer for commands. The fixture session holds locks and observes state.
export async function expiryCases({admin, A, EA, PF, pubOk, reserveReq, approve, rsv, rel,
  openOf, key, test, nw, empty, refusal, one, uuid, AUTH, as, S}) {
  const pause = () => new Promise(resolve => setTimeout(resolve, 25));
  const purposeLock = q => `tre.spend_commitment:${A.T}:${EA}:${q.purpose_ref}`;
  const keyLock = (action, k) =>
    `tre.${action === 'ReserveHeadroom' ? 'spend_commitment' : 'commitment_release'}.key:${A.T}:${k}`;
  const deadline = async () => one(await admin`SELECT clock_timestamp() + interval '3 seconds' AS deadline`).deadline;
  const allowUntil = async (action, end) => {
    await admin`INSERT INTO iam.authority_grant
      (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,valid_from,valid_to,effect)
      VALUES (${uuid()},${A.T},1,now(),now(),${A.m.nob},${action},${A.R},now(),${end},'ALLOW')`;
  };
  const snapshot = async () => one(await admin`SELECT
    (SELECT md5(string_agg(to_jsonb(x)::text,'|' ORDER BY id)) FROM pol.action_request x WHERE tenant_id=${A.T}) requests,
    (SELECT md5(string_agg(to_jsonb(x)::text,'|' ORDER BY id)) FROM pol.effect_enforcement x WHERE tenant_id=${A.T}) approvals,
    (SELECT md5(string_agg(to_jsonb(x)::text,'|' ORDER BY id)) FROM ops.command_receipt x WHERE tenant_id=${A.T}) receipts,
    (SELECT md5(string_agg(to_jsonb(x)::text,'|' ORDER BY id)) FROM tre.commitment_event x WHERE tenant_id=${A.T}) history`);

  // Confirm the same backend is waiting on our lock before and after
  // expiry. A slow setup or a missing wait must fail the test.
  async function cross(o, ok, lock, until, call, expected) {
    const before = await snapshot();
    const result = await nw(async () => {
      let pending;
      await admin.begin(async tx => {
        if (lock === 'receipt') await tx`LOCK TABLE ops.command_receipt IN SHARE MODE`;
        else if (lock === 'enforcement') await tx`LOCK TABLE pol.effect_enforcement IN SHARE MODE`;
        else await tx`SELECT pg_advisory_xact_lock(hashtextextended(${lock}::text,0))`;
        pending = refusal(call);
        let waiter;
        for (let i=0; i<240; i++) {
          const [sample] = await tx`SELECT l.pid, clock_timestamp() < ${until}::timestamptz live
            FROM pg_locks l WHERE NOT l.granted AND pg_backend_pid()=ANY(pg_blocking_pids(l.pid))
              AND l.locktype=${['receipt','enforcement'].includes(lock) ? 'relation' : 'advisory'}`;
          if (sample?.live) {
            waiter ??= sample.pid;
            o.blockedLive = true;
          } else if (sample && waiter === sample.pid) {
            o.blockedExpired = true;
            break;
          }
          await pause();
        }
      });
      return pending;
    });
    Object.assign(o, result, {sameHistory: JSON.stringify(before) === JSON.stringify(await snapshot())});
    ok(o.blockedLive && o.blockedExpired, 'observed the same lock waiter across database expiry');
    ok(o.out === expected && empty(o.changed) && o.sameHistory, 'exact refusal and complete rollback');
  }
  const envelope = async name => (await pubOk({period_id:PF, purpose_key:'g05.'+name,
    approved_amount:'100'})).budget_envelope_id;
  const request = async id => reserveReq(id,{amount:'12.3456', purpose_ref:id});

  // Elapsed business time is not a new EXPIRE event. An authorized retry
  // must read the original receipt without renewing or spending the funds.
  await test('G05-historical',async(o,ok)=>{
    const id = await envelope('history');
    const q = await request(id);
    const k = key('g05');
    const end = await deadline();
    q.expires_at = end.toISOString();
    const first = await rsv('clerk',await approve(q),k);
    await admin`SELECT pg_sleep(greatest(0,extract(epoch FROM ${end}::timestamptz-clock_timestamp()))+0.05)`;
    o.elapsed = one(await admin`SELECT clock_timestamp() >= ${end}::timestamptz expired`).expired;
    const before = await snapshot();
    const again = await rsv('clerk',q,k);
    o.original = again.replayed && again.command_receipt_id===first.command_receipt_id
      && again.effect_slot_id===first.effect_slot_id && again.commitment_id===first.commitment_id;
    ok(o.elapsed && o.original && JSON.stringify(before)===JSON.stringify(await snapshot()),
      'historical replay, no new receipt, event or enforcement');
    ok(Number(await openOf(id))===12.3456,'elapsed wall time never silently restores headroom');
    const release = await rel('clerk',{commitment_id:first.commitment_id,reason:'synthetic unused balance'},key('g05'));
    o.released = !release.replayed && release.state==='RELEASED' && Number(await openOf(id))===0;
    ok(o.released,'explicit release after expiry, no automatic spend');
  });

  for (const stage of ['purpose','budget','enforcement','receipt']) {
    await test('G05-reserve-'+stage, async (o,ok) => {
      const id = await envelope(stage);
      const q = await request(id);
      const until = await deadline();
      q.expires_at = until.toISOString();
      await approve(q);
      const k = key('g05');
      const lock = stage === 'budget' ? `tre.budget_envelope:${A.T}:${EA}:${PF}:g05.budget`
        : stage === 'purpose' ? purposeLock(q) : stage;
      await cross(o,ok,lock,until,()=>rsv('clerk',q,k),'23514:commitment_expiry_not_future');
      ok(Number(await openOf(id)) === 0, 'no headroom taken');
      if (o.out !== 'OK') {
        // A changed deadline needs fresh approval. Never recycle an expired digest.
        const fresh = await request(id);
        o.staleApproval = await refusal(()=>rsv('clerk',fresh,k));
        ok(o.staleApproval === 'C1E01:enforcement_held:APPROVAL_INVALID','old basis does not cover new expiry');
        await approve(fresh);
        const issue = await rsv('clerk',fresh,k), replay = await rsv('clerk',fresh,k);
        o.retry = !issue.replayed && replay.replayed && issue.command_receipt_id === replay.command_receipt_id
          && issue.effect_slot_id === replay.effect_slot_id && Number(await openOf(id)) === 12.3456;
        ok(o.retry,'fresh approval and same key commit once');
      }
    });
  }

  // nob has no persistent grant for either action. Temporary ALLOWs end
  // before any later case can use the same action.
  for (const stage of ['purpose','receipt']) {
    await test('G05-release-'+stage,async(o,ok)=>{
      const id = await envelope('release.'+stage);
      const q = await approve(await request(id));
      const issue = await rsv('clerk',q,key('g05'));
      const release = {commitment_id:issue.commitment_id,reason:'synthetic unused balance'};
      const k = key('g05');
      const until = await deadline();
      await allowUntil('ReleaseCommitment',until);
      await cross(o,ok,stage==='purpose'?purposeLock(q):stage,until,()=>rel('nob',release,k),AUTH);
      ok(Number(await openOf(id))===12.3456,'original ISSUE remains open');
      if (o.out === AUTH) {
        const retry = await rel('clerk',release,k);
        o.retry = !retry.replayed && retry.state==='RELEASED' && Number(await openOf(id))===0;
        ok(o.retry,'authorized release uses the original key once');
      }
    });
  }
  // Leave the transaction open after the API has returned. The provisional
  // result must not survive an elapsed deadline at the deferred boundary.
  for (const action of ['ReserveHeadroom','ReleaseCommitment']) {
    await test('G05-commit-'+action,async(o,ok)=>{
      const release = action==='ReleaseCommitment';
      const id = await envelope('commit.'+action);
      const q = await request(id);
      const k = key('g05');
      const end = await deadline();
      if (!release) q.expires_at = end.toISOString();
      await approve(q);
      let req;
      if (release) {
        const issue = await rsv('clerk',q,key('issue'));
        req = {commitment_id:issue.commitment_id,reason:'synthetic pending transaction'};
        await allowUntil(action,end);
      }
      const before = await snapshot();
      const result = await nw(()=>as(release?'nob':'clerk',async tx=>{
        const [row] = release
          ? await tx`SELECT * FROM api.release_commitment(${S('nob')},${A.T},${tx.json(req)},${k})`
          : await tx`SELECT * FROM api.reserve_headroom(${S('clerk')},${A.T},${tx.json(q)},${k})`;
        o.liveResult = !row.replayed && one(await tx`SELECT clock_timestamp()<${end}::timestamptz live`).live;
        await tx`SELECT pg_sleep(greatest(0,extract(epoch FROM ${end}::timestamptz-clock_timestamp()))+0.05)`;
        o.expiredBeforeCommit = one(await tx`SELECT clock_timestamp()>=${end}::timestamptz expired`).expired;
      }));
      Object.assign(o,result,{sameHistory:JSON.stringify(before)===JSON.stringify(await snapshot())});
      ok(o.liveResult && o.expiredBeforeCommit,'writer returned while live, expiry before commit');
      ok(o.out===(release?AUTH:'23514:commitment_expiry_not_future') && empty(o.changed) && o.sameHistory,
        'deferred guard rejects and rolls back all rows');
      ok(Number(await openOf(id))===(release?12.3456:0),'exact pre-command headroom');
    });
  }
  for (const action of ['ReserveHeadroom','ReleaseCommitment']) {
    await test('G05-replay-'+action,async(o,ok)=>{
      const id = await envelope('replay.'+action);
      const q = await approve(await request(id));
      const k = key('g05');
      const release = action==='ReleaseCommitment';
      const original = release ? await rsv('clerk',q,key('g05')) : null;
      const req = release ? {commitment_id:original.commitment_id,reason:'synthetic replay'} : q;
      const call = () => (release ? rel : rsv)('nob',req,k);
      const until = await deadline();
      await allowUntil(action,until);
      const first = await call();
      ok(!first.replayed,'real command under live grant');
      await cross(o,ok,keyLock(action,k),until,call,AUTH);
      await allowUntil(action,await deadline());
      const again = await call();
      o.original = again.replayed && again.command_receipt_id===first.command_receipt_id
        && again.effect_slot_id===first.effect_slot_id && again.commitment_id===first.commitment_id;
      ok(o.original,'original receipt and slot readable on fresh authority');
    });
  }
}
