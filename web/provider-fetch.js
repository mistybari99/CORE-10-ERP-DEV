// The browser AuthClient can contact only the configured provider's API path.
// Redirects fail before a password, refresh token or authorization can be resent.
export function createProviderFetch(providerUrl) {
  const provider = new URL(providerUrl);
  const prefix = provider.pathname.replace(/\/$/, '') + '/';
  return async (input, options) => {
    const request = new Request(input, { ...options, redirect: 'error' });
    const target = new URL(request.url);
    if (target.origin !== provider.origin || !target.pathname.startsWith(prefix) ||
        target.username || target.password || target.hash) {
      throw new TypeError('Request outside the configured authentication provider');
    }
    return fetch(request);
  };
}
