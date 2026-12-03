// Compose the private bootstrap readers with the same disposable GoTrue session
// used by the registered workspace. The client keeps the bearer in this process.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createPublicKey } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { createPlatformAuthorityVerifier } from '../src/platform-authority.ts';
import { createOwnedBootstrapReviewVerifier } from '../src/platform-review.ts';
import { createSubjectVerifier } from '../src/verified-subject.ts';

export async function prepareProviderReview(sql, database, subject, issuer, auth) {
  const directory = await mkdtemp(join(tmpdir(), 'core10-public-review-'));
  const archive = join(directory, 'public-evidence.json');
  let fixture;
  try {
    await promisify(execFile)(process.execPath, [
      'tests/platform-review.mjs', '/var/run/postgresql', database,
      'provider-seed', archive, subject,
    ]);
    fixture = JSON.parse(await readFile(archive, 'utf8'));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
  const { wire, pin, proof, checkpoint } = fixture;
  const reviewId = wire.payload.activation_review_id;
  const trust = { ...fixture.authorityPin, keys: fixture.publicKeys.map(({ principalId, pem }) => ({
    principalId, publicKey: createPublicKey(pem),
  })) };
  const sources = {
    readCurrentAuthority: async () => checkpoint,
    readCurrentReview: async id => id === reviewId ? proof : null,
  };
  const grantFor = createPlatformAuthorityVerifier(sql, createSubjectVerifier(issuer, auth), trust,
    sources.readCurrentAuthority);
  const reviewFor = createOwnedBootstrapReviewVerifier(trust, pin, sources, issuer, auth);
  return async (authorization, current) => {
    const grant = await grantFor(authorization);
    const review = await reviewFor(sql, authorization, wire);
    if (current) {
      assert.ok(grant && review);
      assert.equal(review.review_id, reviewId);
      assert.equal(review.actor_id, grant.actor_id);
      assert.equal(review.grant_id, grant.grant_id);
      assert.equal(review.root_record_id, grant.root_record_id);
    } else {
      assert.equal(grant, null);
      assert.equal(review, null);
    }
    const [effects] = await sql`SELECT
      (SELECT count(*) FROM sas.tenant)
      + (SELECT count(*) FROM iam.membership)
      + (SELECT count(*) FROM iam.authority_grant)
      + (SELECT count(*) FROM ops.command_receipt)
      + (SELECT count(*) FROM ops.occurrence)
      + (SELECT count(*) FROM int.outbox)
      + (SELECT count(*) FROM int.inbox) AS total`;
    assert.equal(String(effects.total), '0');
    return { qualified: Boolean(grant && review), businessEffects: Number(effects.total) };
  };
}
