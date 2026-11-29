/** @type {import('jest').Config} */
export default {
  preset: 'ts-jest/presets/default-esm',
  testEnvironment: 'node',

  // Test file patterns
  testMatch: ['**/__tests__/**/*.test.ts', '**/?(*.)+(spec|test).ts'],

  // Don't exclude anything globally - let npm scripts handle filtering
  testPathIgnorePatterns: ['node_modules/', 'dist/'],

  // Transform configuration for ESM + TypeScript
  transform: {
    '^.+\\.ts$': [
      'ts-jest',
      {
        useESM: true,
      },
    ],
  },

  // Module name mapping for TypeScript imports
  moduleNameMapper: {
    '^(\\.{1,2}/.*)\\.js$': '$1',
  },

  // Coverage configuration
  collectCoverageFrom: [
    'src/**/*.ts',
    '!src/**/*.d.ts',
    '!src/**/*.test.ts',
    '!src/**/*.spec.ts',
    '!src/lib/compat-test.ts',
    '!src/lib/demo.ts',
    '!src/lib/example.ts',
    '!src/cli.ts',
    '!src/cli/logger.ts',
    '!src/cli/program.ts',
    '!src/cli/commands/cert.ts',
    '!src/cli/commands/create-account-key.ts',
    '!src/cli/commands/interactive.ts',
    // prompt (inquirer) code; the pure parts are covered by cli-*.test.ts
    '!src/cli/utils/algorithms.ts',
    '!src/cli/utils/directories.ts',
  ],

  // Current level (#30): coverage may not drop silently. Raise it when it goes up.
  coverageThreshold: {
    global: { statements: 95, branches: 86, functions: 96, lines: 95 },
  },

  // Extensions to treat as ESM
  extensionsToTreatAsEsm: ['.ts'],

  // Test timeout for regular tests (stress tests have their own timeout)
  testTimeout: 60000,

  // Clear mocks between tests
  clearMocks: true,

  // Restore mocks after each test
  restoreMocks: true,

  // Setup files
  setupFilesAfterEnv: ['<rootDir>/__tests__/setup.ts'],
};
