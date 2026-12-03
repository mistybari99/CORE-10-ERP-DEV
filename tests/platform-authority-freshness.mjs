// B02-RV-17. Exercise the real signed authority read through a slow checkpoint
// and a delayed database result. Only synthetic identity state is varied.
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {SignJWT} from 'jose';
import {createPlatformAuthorityVerifier} from '../src/platform-authority.ts';

export async function checkAuthorityFreshness({sql,pin,proof,auth,issuer,trust,subjectVerifier,expectedId}) {
  let currentSubject=await subjectVerifier(auth);
  const check=async bearer=>(await subjectVerifier(bearer)) && currentSubject;
  const findings={};
  for (const replacement of [null,'another-synthetic-subject']) {
    currentSubject='test-platform-604';
    const resolve=createPlatformAuthorityVerifier(sql,check,pin,async()=>{
      currentSubject=replacement;
      return proof;
    });
    findings[replacement===null?'revoked during proof':'subject changed during proof']=(await resolve(auth))?.grant_id??null;
  }

  currentSubject='test-platform-604';
  // Wrap the real pool and delay delivery after the actual native read.
  const afterRead = fn => new Proxy(sql,{get(pool,key) {
    if (key !== 'begin') return pool[key];
    return (...args)=>{
      const tx=pool.begin(...args);
      return {signal:signal=>tx.signal(signal).then(async rows=>{await fn();return rows;})};
    };
  }});
  const changedDuringQuery=afterRead(()=>{currentSubject=null;});
  const lookup=createPlatformAuthorityVerifier(changedDuringQuery,check,pin,async()=>proof);
  findings['revoked during database read']=(await lookup(auth))?.grant_id??null;

  const expires=Math.floor(Date.now()/1000)+1;
  const short=await new SignJWT({sub:'test-platform-604'}).setIssuer(trust.issuer).setAudience(trust.audience)
    .setExpirationTime(expires).setProtectedHeader({alg:'ES256'}).sign(issuer.privateKey);
  const expiry=createPlatformAuthorityVerifier(sql,subjectVerifier,pin,async()=>{
    await delay(Math.max(0,expires*1000+30-Date.now()));
    return proof;
  });
  findings['signed credential expired during proof']=(await expiry('Bearer '+short))?.grant_id??null;

  let observations=0;
  const lastExpiry=Math.floor(Date.now()/1000)+2;
  const expiresAtLastRead=await new SignJWT({sub:'test-platform-604'}).setIssuer(trust.issuer).setAudience(trust.audience)
    .setExpirationTime(lastExpiry).setProtectedHeader({alg:'ES256'}).sign(issuer.privateKey);
  const slowFinal=afterRead(async()=>{if(++observations===2)await delay(Math.max(0,lastExpiry*1000+5-Date.now()));});
  const finalRead=createPlatformAuthorityVerifier(slowFinal,subjectVerifier,pin,async()=>proof);
  assert.equal(await finalRead('Bearer '+expiresAtLastRead),null);
  assert.equal(observations,2);

  let release;
  let calls=0;
  let readCount=0;
  const counted=afterRead(()=>{readCount++;});
  const stalled=createPlatformAuthorityVerifier(counted,subjectVerifier,pin,()=>{
    if (++calls===1) return new Promise(resolve=>{release=resolve;});
    return Promise.resolve(proof);
  });
  const result=stalled(auth);
  const sentinel=Symbol('test watchdog');
  const watchdog=new AbortController();
  const start=Date.now();
  let actual;
  try {
    actual=await Promise.race([result,delay(6500,sentinel,{signal:watchdog.signal})]);
  } finally {
    watchdog.abort();
  }
  findings['stalled independent source']=actual===sentinel?'watchdog':actual;
  findings['database reads before timeout']=readCount;
  const elapsed=Date.now()-start;
  release(proof);
  await result;
  findings['database reads from late result']=readCount;
  assert.equal((await stalled(auth))?.grant_id,expectedId);
  assert.deepEqual(findings,{
    'revoked during proof':null,'subject changed during proof':null,'revoked during database read':null,
    'signed credential expired during proof':null,'stalled independent source':null,
    'database reads before timeout':0,'database reads from late result':0,
  });
  console.log('RV-17 stale subject/proof/database and signed expiry denied; detached timeout',elapsed,'ms, next eligible read recovered');
}
