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
    ],
  },
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      globals: { ...globals.node },
    },
    rules: {
      // Production code is free of explicit `any` — keep it that way.
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-unused-vars": [
        "warn",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" },
      ],
    },
  },
  {
    files: ["**/__tests__/**", "tests/**", "**/*.test.ts", "src/testing/**"],
    languageOptions: {
      globals: { ...globals.jest },
    },
    rules: {
      // ~750 existing uses in tests and test helpers: surface them without
      // failing lint. Don't add new ones.
      "@typescript-eslint/no-explicit-any": "warn",
    },
  },
);
