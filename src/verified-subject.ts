// S05C-0002: only the authenticated subject goes to the current membership lookup.
import { isUuid } from './contract.ts';
import { createLocalJWKSet, jwtVerify, type JSONWebKeySet, type JWTPayload } from 'jose';

export interface SubjectTrust {
  issuer: string;
  audience: string;
  algorithm: string;
  publicKeys: JSONWebKeySet;
}

// The configured Auth client belongs to the issuer. Requests cannot select it.
export interface ProviderSessionClient {
  getUser(jwt: string, signal?: AbortSignal): Promise<{
    data: { user: { id: string; is_anonymous?: boolean } | null };
    error: { status?: number; code?: string; name?: string } | null;
  }>;
}

export function createSubjectVerifier({ issuer, audience, algorithm, publicKeys }: SubjectTrust,
                                      auth?: ProviderSessionClient) {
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
    let payload: JWTPayload;
    try {
      const verified = await jwtVerify(bearer[1], keys, {
        algorithms: [algorithm], issuer, audience, requiredClaims: ['exp', 'sub'],
      });
      payload = verified.payload;
    } catch {
      return null;
    }
    const subject = payload.sub;
    if (typeof subject !== 'string' || !subject.trim() || /[\u0000\uD800-\uDFFF]/u.test(subject) ||
        Array.from(subject).length > 4000) return null;
    if (!auth) return subject;

    // GoTrue's /user verifies a supplied session_id against current provider
    // storage. A token with no session_id cannot qualify for this path.
    if (!isUuid(subject) || !isUuid(payload.session_id) ||
        payload.session_id === '00000000-0000-0000-0000-000000000000') return null;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error('identity_provider_unavailable'));
      }, 5000);
    });
    let result;
    try {
      result = await Promise.race([auth.getUser(bearer[1], controller.signal), deadline]);
    } catch {
      throw new Error('identity_provider_unavailable');
    } finally {
      clearTimeout(timer);
    }
    if (result.error) {
      if (result.error.status === 401 || result.error.status === 403 ||
          (result.error.name === 'AuthSessionMissingError' && result.error.status === 400) ||
          result.error.code === 'user_not_found' || result.error.code === 'session_not_found') return null;
      throw new Error('identity_provider_unavailable');
    }
    const user = result.data.user;
    return user?.id === subject && user.is_anonymous === false ? subject : null;
  };
}
