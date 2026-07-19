# Continuous Integration (CI)

## Purpose

StorePilot uses GitHub Actions to automatically verify project health on every push and pull request. This catches syntax errors, missing dependencies, and broken script references before they reach the main branch.

## When It Runs

The CI workflow triggers on:

| Event | Branches |
|---|---|
| **Push** | `main`, `master`, `development`, `develop`, `dev`, `release/**` |
| **Pull Request** | Targeting `main`, `master`, `development`, `develop`, `dev` |

## What It Checks

| Step | Description |
|---|---|
| **Dependencies** | `npm install` completes without errors |
| **Syntax** | Every `.js` file passes `node --check` (valid JavaScript syntax) |
| **HTML** | `index.html` has proper closing tags |
| **Script refs** | Every `<script src="...">` in `index.html` points to an existing file |

### What Is NOT Checked

| Item | Reason |
|---|---|
| **Linting** | No linter is configured in the project |
| **Tests** | No test framework is configured |
| **Build** | No build step exists — vanilla JS loaded via `<script>` tags |
| **`migrate_products.js`** | Standalone Node.js migration script requiring a Firebase service account |

## How to Interpret Results

### All checks pass

```
  OK    app.js
  OK    storage.js
  ...
All files passed syntax check.
```

Workflow succeeds. The project is healthy.

### A check fails

```
  FAIL  dbAdapter.js
Syntax check failed in 1 file(s).
```

Workflow fails. The failing file and error details are printed above the failure message. Fix the syntax error and push again.

## How to Extend

### Add a linter

1. Install: `npm install --save-dev eslint`
2. Add a step before the syntax check:

```yaml
- name: Lint
  run: npx eslint *.js
```

### Add a build step

1. Add your build tool (e.g., `npm install --save-dev esbuild`)
2. Add a `build` script to `package.json`
3. Add a step after dependency install:

```yaml
- name: Build
  run: npm run build
```

### Add tests

1. Install a test framework (e.g., `npm install --save-dev vitest`)
2. Add a `test` script to `package.json`
3. Add a step after the build:

```yaml
- name: Test
  run: npm test
```

### Add more branches

Edit the `on.push.branches` and `on.pull_request.branches` arrays in `.github/workflows/ci.yml`.

## Files

| File | Purpose |
|---|---|
| `.github/workflows/ci.yml` | GitHub Actions workflow definition |
| `CI.md` | This documentation |
