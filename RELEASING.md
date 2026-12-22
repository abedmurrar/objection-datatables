# Releasing

1. Add the changes under a new version in `CHANGELOG.md`, and set that version in `package.json`.
2. Merge to `main`, then tag the merge and push the tag:

   ```sh
   git tag v3.0.1
   git push origin v3.0.1
   ```

The `release` workflow runs the tests, checks that the tag matches `package.json`, and publishes to npm through [trusted publishing](https://docs.npmjs.com/trusted-publishers), with provenance. No npm token is stored anywhere.

The trusted publisher on npmjs.com (Settings of `objection-datatables`, Trusted publishing): GitHub Actions, `abedmurrar/objection-datatables`, workflow `release.yml`, no environment, npm publish allowed.
