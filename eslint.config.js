import js from '@eslint/js';
import pluginVue from 'eslint-plugin-vue';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist/', 'playwright-report/**', 'test-results/**', 'src/generated/', 'node_modules/', 'coverage/', 'design/', 'docs/', '.scaffold/', '.playwright-mcp/', '.nuxt/', '.output/', '.claude/'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  ...pluginVue.configs['flat/recommended'],
  {
    rules: {
      // Leading underscore marks intentionally unused names (Express error-handler arity, omitted fields).
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', ignoreRestSiblings: true }],
    },
  },
  {
    files: ['web/**/*.{ts,vue}', 'app/**/*.{ts,vue}', 'server/**/*.ts', 'nuxt.config.ts'],
    languageOptions: { parserOptions: { parser: tseslint.parser } },
    rules: {
      // vue-tsc checks undefined names (and knows the DOM globals).
      'no-undef': 'off',
      // Prettier-style formatting rules off: the templates are formatted by hand.
      'vue/max-attributes-per-line': 'off',
      'vue/singleline-html-element-content-newline': 'off',
      'vue/html-self-closing': 'off',
      'vue/no-v-html': 'error',
    },
  },
  {
    // Plain Node scripts.
    files: ['scripts/**/*.mjs'],
    languageOptions: { globals: { process: 'readonly', console: 'readonly', setTimeout: 'readonly' } },
  },
  {
    // Nuxt names pages and layouts after their route or role (login.vue, default.vue).
    files: ['app/pages/**/*.vue', 'app/layouts/*.vue', 'app/app.vue', 'app/error.vue'],
    rules: { 'vue/multi-word-component-names': 'off' },
  },
);
