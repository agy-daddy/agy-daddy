# Testing, Compatibility Gates & Registry Submission

## 1. Local Debugging & Unit Tests

```sh
# Symlink your plugin into the local host runtime
./agy-daddy-host/bin/agy-daddy plugin link /path/to/my-agy-plugin

# Run headless smoke test & environment check
./agy-daddy-host/bin/agy-daddy dev smoke
./agy-daddy-host/bin/agy-daddy doctor --json

# Run plugin tests with clean-dispose verification
AGY_DADDY_TEST_MODE=1 node --test test/*.test.js
```

Always use `createMockHostHarness()` and `harness.assertCleanDispose(pluginId)` in tests to verify zero leaked DOM nodes, timers, observers, or bus listeners.

## 2. Theme & Compatibility Gates

- **Purple Theme Gate**: Use `var(--ag-custom-token-accent, var(--ag-token-accent-default, #a78bfa))` and never hardcode the 9 forbidden green/sky-blue/orange hex colors checked by `scripts/monorepo.js`.
- **15 Named DOM Anchors**: Rely on `agy-daddy-registry/anchors.json` rather than brittle DOM selectors.
- **Zero Runtime Dependencies**: Keep `"dependencies": {}` empty in `package.json`.

## 3. Submitting to `agy-daddy-registry` (`T1`)

1. Complete every item in `agy-daddy-.github/REVIEW_CHECKLIST.md` and include `LICENSE` (and `NOTICE` if applicable per `agy-daddy-.github/LICENSE_AUDIT.md`).
2. Compute your manifest SHA-512 digest:
   ```sh
   node -e 'const fs=require("fs"),c=require("crypto");console.log("sha512-"+c.createHash("sha512").update(fs.readFileSync("agy-plugin.json")).digest("base64"));'
   ```
3. Open a PR to `agy-daddy-registry/registry.json` with your plugin metadata, `trustLevel: "T1"`, repository URL / npm package, and `manifestSha512`.
