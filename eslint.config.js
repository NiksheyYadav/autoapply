// @ts-check
import eslint from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/coverage/**',
      '**/.next/**',
      'packages/db/migrations/**',
      '**/.venv/**',
      // esbuild-bundled Vercel function output (scripts/bundle-backend.mjs)
      // — vendored build artifact, not hand-written source.
      'api/**',
      // The launch video (marketing/launch-video) is standalone browser + Node tooling, not part of
      // the TypeScript monorepo: its scripts use browser globals and CommonJS on purpose.
      'marketing/**',
      // Agent worktrees (.claude/worktrees/) and local Claude config are not repo source.
      '.claude/**',
    ],
  },
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      // Enforced by the security model: no secrets or PII in stdout.
      'no-console': ['error', { allow: ['error'] }],
      eqeqeq: ['error', 'smart'],
    },
  },
  {
    files: ['**/test/**/*.ts', '**/*.config.ts', 'scripts/**/*.ts'],
    rules: { 'no-console': 'off' },
  },
  {
    // Node CLI scripts: their output is the product, and Node globals are available.
    files: ['scripts/**/*.mjs'],
    languageOptions: {
      globals: {
        process: 'readonly',
        console: 'readonly',
        URL: 'readonly',
        fetch: 'readonly',
        AbortSignal: 'readonly',
      },
    },
    rules: { 'no-console': 'off' },
  },
);
