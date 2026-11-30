import { describe, it, expect, jest, beforeEach } from '@jest/globals';

// Mock undici before imports
const mockRequest = jest.fn<(...args: any[]) => any>();
jest.unstable_mockModule('undici', () => ({ request: mockRequest }));

// Dynamic import after mock
const { validateHttp01Challenge, validateHttp01ChallengeByUrl } =
  await import('../../src/lib/challenges/http-validator.js');

function mockResponse(statusCode: number, body: string, headers: Record<string, string> = {}) {
  return {
    statusCode,
    headers: { 'content-type': 'text/plain', ...headers },
    body: { text: async () => body, dump: async () => {} },
  };
}

describe('validateHttp01Challenge', () => {
  beforeEach(() => {
    mockRequest.mockReset();
  });

  it('validates matching key authorization', async () => {
    mockRequest.mockResolvedValue(mockResponse(200, 'expected-key-auth'));
    const result = await validateHttp01Challenge('example.com', 'token123', 'expected-key-auth');
    expect(result.ok).toBe(true);
    expect(result.content).toBe('expected-key-auth');
    expect(result.statusCode).toBe(200);
  });

  it('returns ok without expected value', async () => {
    mockRequest.mockResolvedValue(mockResponse(200, 'some-content'));
    const result = await validateHttp01Challenge('example.com', 'token123');
    expect(result.ok).toBe(true);
    expect(result.content).toBe('some-content');
  });

  it('fails on content mismatch', async () => {
    mockRequest.mockResolvedValue(mockResponse(200, 'wrong-value'));
    const result = await validateHttp01Challenge('example.com', 'token123', 'expected-value');
    expect(result.ok).toBe(false);
    expect(result.reasons).toBeDefined();
    expect(result.reasons![0]).toContain('mismatch');
  });

  it('fails on non-200 status', async () => {
    mockRequest.mockResolvedValue(mockResponse(404, 'not found'));
    const result = await validateHttp01Challenge('example.com', 'token123', 'expected');
    expect(result.ok).toBe(false);
    expect(result.statusCode).toBe(404);
    expect(result.reasons![0]).toContain('404');
  });

  it('handles network error', async () => {
    mockRequest.mockRejectedValue(new Error('ECONNREFUSED'));
    const result = await validateHttp01Challenge('example.com', 'token123');
    expect(result.ok).toBe(false);
    expect(result.reasons![0]).toContain('ECONNREFUSED');
  });

  it('trims whitespace from response content', async () => {
    mockRequest.mockResolvedValue(mockResponse(200, '  expected-value  \n'));
    const result = await validateHttp01Challenge('example.com', 'token', 'expected-value');
    expect(result.ok).toBe(true);
    expect(result.content).toBe('expected-value');
  });

  it('constructs correct URL', async () => {
    mockRequest.mockResolvedValue(mockResponse(200, 'auth'));
    await validateHttp01Challenge('example.com', 'my-token');
    expect(mockRequest).toHaveBeenCalledWith(
      'http://example.com/.well-known/acme-challenge/my-token',
      expect.any(Object),
    );
  });
});

describe('validateHttp01ChallengeByUrl', () => {
  beforeEach(() => {
    mockRequest.mockReset();
  });

  it('validates with direct URL', async () => {
    mockRequest.mockResolvedValue(mockResponse(200, 'key-auth'));
    const result = await validateHttp01ChallengeByUrl(
      'http://example.com/.well-known/acme-challenge/token',
      'key-auth',
    );
    expect(result.ok).toBe(true);
  });

  it('uses custom timeout', async () => {
    mockRequest.mockResolvedValue(mockResponse(200, 'ok'));
    await validateHttp01ChallengeByUrl('http://example.com/test', undefined, { timeoutMs: 1000 });
    const callOpts = mockRequest.mock.calls[0][1] as any;
    expect(callOpts.bodyTimeout).toBe(1000);
    expect(callOpts.headersTimeout).toBe(1000);
  });

  it('uses custom user agent', async () => {
    mockRequest.mockResolvedValue(mockResponse(200, 'ok'));
    await validateHttp01ChallengeByUrl('http://example.com/test', undefined, {
      userAgent: 'custom/1.0',
    });
    const callOpts = mockRequest.mock.calls[0][1] as any;
    expect(callOpts.headers['User-Agent']).toBe('custom/1.0');
  });

  it('checks private, loopback and local hosts since 4.0 (#152)', async () => {
    mockRequest.mockResolvedValue(mockResponse(200, 'auth'));
    for (const host of ['10.0.0.1', '127.0.0.1', '[::1]', '[fd00::1]', 'localhost', 'ca.local']) {
      const url = `http://${host}/.well-known/acme-challenge/token`;
      expect(await validateHttp01ChallengeByUrl(url, 'auth')).toMatchObject({ ok: true });
      expect(mockRequest.mock.calls.at(-1)![0]).toBe(url);
    }
  });

  it('rejects invalid hostname', async () => {
    const result = await validateHttp01ChallengeByUrl(
      'http://not valid!/.well-known/acme-challenge/token',
      'auth',
    );
    expect(result.ok).toBe(false);
  });

  it('rejects ftp protocol', async () => {
    const result = await validateHttp01ChallengeByUrl(
      'ftp://example.com/.well-known/acme-challenge/token',
      'auth',
    );
    expect(result.ok).toBe(false);
    expect(result.reasons![0]).toContain('protocol');
  });

  it('allows public IP address', async () => {
    mockRequest.mockResolvedValue(mockResponse(200, 'key-auth'));
    const result = await validateHttp01ChallengeByUrl(
      'http://8.8.8.8/.well-known/acme-challenge/token',
      'key-auth',
    );
    expect(result.ok).toBe(true);
  });
});

describe('redirects and IPv6 (#133)', () => {
  const URL0 = 'http://example.com/.well-known/acme-challenge/t';
  beforeEach(() => {
    mockRequest.mockReset();
  });

  it('follows a redirect to the key authorization', async () => {
    mockRequest
      .mockResolvedValueOnce(mockResponse(301, '', { location: 'https://www.example.com/k' }))
      .mockResolvedValueOnce(mockResponse(200, 'ka'));
    expect((await validateHttp01ChallengeByUrl(URL0, 'ka')).ok).toBe(true);
    expect(mockRequest.mock.calls[1]![0]).toBe('https://www.example.com/k');
  });

  it('does not follow with followRedirects: false', async () => {
    mockRequest.mockResolvedValue(mockResponse(301, '', { location: '/k' }));
    const r = await validateHttp01ChallengeByUrl(URL0, 'ka', { followRedirects: false });
    expect(r).toMatchObject({ ok: false, statusCode: 301 });
    expect(mockRequest).toHaveBeenCalledTimes(1);
  });

  it('stops after 3 hops and checks every hop', async () => {
    mockRequest.mockResolvedValue(mockResponse(302, '', { location: '/again' }));
    expect((await validateHttp01ChallengeByUrl(URL0, 'ka')).statusCode).toBe(302);
    expect(mockRequest).toHaveBeenCalledTimes(4);

    mockRequest.mockReset();
    mockRequest.mockResolvedValue(mockResponse(301, '', { location: 'ftp://example.com/x' }));
    const r = await validateHttp01ChallengeByUrl(URL0, 'ka');
    expect(r.ok).toBe(false);
    expect(r.reasons![0]).toContain('protocol');
  });

  it('accepts a bracketed public IPv6 URL', async () => {
    mockRequest.mockResolvedValue(mockResponse(200, 'ka'));
    const r = await validateHttp01ChallengeByUrl(
      'http://[2001:db8::1]/.well-known/acme-challenge/t',
      'ka',
    );
    expect(r.ok).toBe(true);
  });
});

describe('validateHttp01Challenge result contract (#184)', () => {
  beforeEach(() => {
    mockRequest.mockReset();
  });

  it('returns ok: false for an invalid domain instead of throwing', async () => {
    const r = await validateHttp01Challenge('not valid!', 'token', 'ka');
    expect(r).toEqual({ ok: false, reasons: ['Invalid domain name: "not valid!"'] });
    expect(mockRequest).not.toHaveBeenCalled();
  });

  it('puts an IPv6 identifier in brackets', async () => {
    mockRequest.mockResolvedValue(mockResponse(200, 'ka'));
    expect((await validateHttp01Challenge('2001:db8::1', 'tok', 'ka')).ok).toBe(true);
    expect(mockRequest.mock.calls[0]![0]).toBe(
      'http://[2001:db8::1]/.well-known/acme-challenge/tok',
    );
  });
});
