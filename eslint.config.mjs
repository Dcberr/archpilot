export default [
  { ignores: ['**/.next/**', '**/dist/**', '**/next-env.d.ts'] },
  {
    files: ['**/*.mjs'],
    rules: { 'no-unreachable': 'error', 'no-dupe-keys': 'error', 'no-unused-vars': ['error', { ignoreRestSiblings: true }] },
  },
];
