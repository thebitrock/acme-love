import { jest, describe, test, expect } from '@jest/globals';

type AnyFn = (...args: any[]) => any;
const select = jest.fn<AnyFn>();
jest.unstable_mockModule('@inquirer/prompts', () => ({
  select,
  input: jest.fn(),
  confirm: jest.fn(),
}));

const { askProfile } = await import('../../src/cli/commands/cert.js');

const clientWith = (profiles?: Record<string, string>) =>
  ({ getDirectory: async () => ({ meta: profiles ? { profiles } : {} }) }) as any;

describe('askProfile (interactive cert)', () => {
  test('does not prompt when the CA offers no profiles', async () => {
    select.mockClear();
    expect(await askProfile(clientWith())).toBeUndefined();
    expect(select).not.toHaveBeenCalled();
  });

  test('offers the CA default plus each advertised profile', async () => {
    select.mockClear().mockResolvedValueOnce('shortlived');
    const chosen = await askProfile(
      clientWith({ classic: 'https://ca.test/classic', shortlived: 'https://ca.test/short' }),
    );
    expect(chosen).toBe('shortlived');
    const { choices } = select.mock.calls[0]?.[0] as { choices: Array<{ value: string }> };
    expect(choices.map((c) => c.value)).toEqual(['', 'classic', 'shortlived']);
  });

  test('CA default sends no profile', async () => {
    select.mockClear().mockResolvedValueOnce('');
    expect(await askProfile(clientWith({ classic: 'x' }))).toBeUndefined();
  });
});
