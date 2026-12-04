import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // The fake binaries the recorder tests spawn are plain CommonJS scripts run by node
  // itself, not modules the bundler ever sees, so they load their builtins with require.
  {
    files: ["src/test/fake-*.js"],
    rules: { "@typescript-eslint/no-require-imports": "off" },
  },
  // A parameter a signature requires but the body never reads is named with a leading
  // underscore -- a stubbed `fetch` has to accept `(_input, _init)` to be a `typeof fetch` at
  // all. That is the convention everywhere in this repo, so say so once here rather than
  // disable the rule at five call sites.
  {
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "warn",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" },
      ],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Build output of the things this repo ships alongside the app. Cargo's target/ alone holds
    // around nine thousand JavaScript files, which is the difference between a lint that takes
    // seconds and one that does not finish.
    "desktop/src-tauri/target/**",
    "desktop/src-tauri/gen/**",
    "desktop/build/**",
    "helper/*/.build/**",
  ]),
]);

export default eslintConfig;
