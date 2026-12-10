import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';

export default tseslint.config(
  {
    ignores: [
      'dist/**',
      'dist-server/**',
      'node_modules/**',
      '.shots/**',
      '.acceptance/**',
      'research/**',
      'public/**',
      'scripts/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    linterOptions: {
      reportUnusedDisableDirectives: 'off',
    },
    plugins: {
      'react-hooks': reactHooks,
    },
    rules: {
      'react-hooks/rules-of-hooks': 'off',
      'react-hooks/exhaustive-deps': 'off',
      'no-irregular-whitespace': 'off',
      'no-useless-assignment': 'warn',
      '@typescript-eslint/no-unused-vars': [
        'warn',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/no-explicit-any': 'off',
    },
  },
  // Clean-Room V2 isolation boundary: src/v2/** may ONLY import pure data/engine/utils/shared modules,
  // NEVER legacy V1 UI components, V1 feature views, V1 App, or V1 stylesheets.
  {
    files: ['src/v2/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                '../components',
                '../components/*',
                '../components/**',
                '../../components',
                '../../components/*',
                '../../components/**',
                '../../../components/**',
                '../styles',
                '../styles/*',
                '../styles/**',
                '../../styles',
                '../../styles/*',
                '../../styles/**',
                '../../../styles/**',
                '../features',
                '../features/*',
                '../features/**',
                '../../features/**',
                '../ui',
                '../ui/*',
                '../ui/**',
                '../../ui/**',
                '../App',
                '../App.*',
                '../../App',
                '../../App.*',
                '../v1Boot',
                '../v1Boot.*',
              ],
              message:
                'Clean-Room V2 boundary violation: src/v2/** must NOT import legacy V1 UI components or stylesheets. Use src/data/*, src/engine/*, src/utils/*, shared/*, or modules inside src/v2/.',
            },
          ],
        },
      ],
    },
  },
);
