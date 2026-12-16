// @ts-check
import eslint from "@eslint/js";
import tseslint from "typescript-eslint";
import globals from "globals";

export default tseslint.config(
  {
    ignores: [
      "dist/**",
      "node_modules/**",
      "demo-site/**",
      "demo-site-template/**",
      ".wrangler/**",
      "test-results/**",
      ".claude/**",
      "**/.claude/**",
      "**/.wrangler/**",
      "docs/**",
      "src/umbraco-api/api/generated/**",
    ],
  },
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      globals: { ...globals.node },
    },
    rules: {
      // ~900 existing uses, mostly in tests: surface them without failing lint.
      "@typescript-eslint/no-explicit-any": "warn",
      "@typescript-eslint/no-unused-vars": [
        "warn",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" },
      ],
    },
  },
  {
    files: ["**/__tests__/**", "tests/**", "**/*.test.ts"],
    languageOptions: {
      globals: { ...globals.jest },
    },
  },
);
