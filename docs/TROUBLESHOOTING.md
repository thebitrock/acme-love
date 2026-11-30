# Troubleshooting

<a id="common-issues"></a>

## Common Issues

**WebCrypto API Errors**

```bash
# Error: crypto.subtle is undefined
# Solution: use a Node.js version that package.json "engines" allows
```

**JWK Import/Export Issues**

```ts
// Wrong algorithm specification
await crypto.subtle.importKey('jwk', jwkData, { name: 'ECDSA' }, false, ['sign']);

// Correct algorithm with namedCurve
await crypto.subtle.importKey('jwk', jwkData, { name: 'ECDSA', namedCurve: 'P-256' }, false, [
  'sign',
]);
```

**Debug Logging Control**

```bash
# Production: Debug disabled by default (no DEBUG environment variable)
node your-app.js

# Development: Enable specific debug output
DEBUG=acme-love:nonce node your-app.js

# Troubleshooting: Enable all debug output
DEBUG=acme-love:* node your-app.js
```

Debug lines go to stderr. `DEBUG` entries are separated by commas or spaces; only `*`, `acme-love:*` and `acme-love:<namespace>` turn them on, so `DEBUG=express:*` in your app does not.

```ts
// Programmatic control for tests or specific environments
import { disableDebug } from 'acme-love';

// Ensure clean logs in production
if (process.env.NODE_ENV === 'production') {
  disableDebug();
}
```

**DNS Challenge Validation Timeout**

```bash
# If DNS propagation is slow, increase timeout in your waitFor function
await new Promise(resolve => setTimeout(resolve, 30000)); // Wait 30s
```

**File Permission Errors**

```bash
# Ensure write permissions for certificate output directory
chmod 755 ./certificates/
```
