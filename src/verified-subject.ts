// S05C-0002: only the authenticated subject goes to the current membership lookup.
import { createLocalJWKSet, jwtVerify, type JSONWebKeySet } from 'jose';

export interface SubjectTrust {
  issuer: string;
  audience: string;
  algorithm: string;
  publicKeys: JSONWebKeySet;
}

export function createSubjectVerifier({ issuer, audience, algorithm, publicKeys }: SubjectTrust) {
  if (![issuer, audience, algorithm].every(value => typeof value === 'string' && value.trim())) {
    throw new TypeError('Incomplete ERP issuer configuration');
  }
  const privateParameters = ['k', 'd', 'p', 'q', 'dp', 'dq', 'qi', 'oth', 'priv'];
  if (!publicKeys.keys.length || publicKeys.keys.some(key =>
    key.kty === 'oct' || privateParameters.some(name => name in key))) {
    throw new TypeError('Expected public ERP verification keys');
  }
  const keys = createLocalJWKSet(publicKeys);
  return async (authorization: string | undefined): Promise<string | null> => {
    if (!authorization) return null;
    const bearer = /^Bearer +(\S+)$/i.exec(authorization);
    if (!bearer || bearer[0] !== authorization) return null;
    try {
      const { payload } = await jwtVerify(bearer[1], keys, {
        algorithms: [algorithm], issuer, audience, requiredClaims: ['exp', 'sub'],
      });
      const subject = payload.sub;
      // Preserve exact identity and accept only values representable by iam.principal.auth_subject.
      if (typeof subject !== 'string' || !subject.trim() || /[\u0000\uD800-\uDFFF]/u.test(subject) ||
          Array.from(subject).length > 4000) return null;
      return subject;
    } catch {
      return null;
    }
  };
}
