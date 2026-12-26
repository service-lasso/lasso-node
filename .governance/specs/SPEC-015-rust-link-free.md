# SPEC-015: explicit link-free Node24 Linux artifact

Active Development specification for lasso-node #15 and Core #2267.

- RF1: Keep the normal package function, default service manifest, published pins,
  Node22/24/25 channels and publication workflows unchanged. Offer a distinct,
  explicitly requested Linux x64 v24.15.0 artifact named
  `lasso-node-v24.15.0-linux-rust.tar.gz`. No other host/version is qualified.
- RF2: Reuse the existing official checksum-verified package input. Build a fresh
  independent payload using ordinary files/directories only. Preserve provenance;
  record the variant and retained wrappers. Use USTAR file/directory headers with
  numeric ownership; do not emit GNU long-name or PAX metadata records. Bound entries/bytes and reject unknown
  links, escaping/absolute/unexpected link targets, special files and duplicate
  portable names. Never write a symbolic or hard link in the variant payload.
- RF3: Replace only bin/npm, bin/npx and bin/corepack when each exact upstream
  link exists with its expected regular in-bundle target. Regular executable
  wrappers must invoke the bundled Node by an anchored absolute path, preserve
  caller cwd and every argument, and work with empty PATH. Do not invent absent
  commands. Reject every other link instead of silently dropping it.
- RF4: Prove actual packaged node, npm, npx and corepack versions where retained,
  working-directory behavior and relocation to a path containing spaces. Keep
  normal-package verification and refusal tests. Verify the final archive has
  only regular files/directories and normal/default bytes remain unchanged.
- RF5: Rehearse the unmodified native Core archive parser and cold/warm node
  execution in disposable workspaces. Distinguish local archive/parser and cache
  fixture proofs from real network cold acquisition: the unpublished variant
  cannot satisfy a GitHub acquisition gate without separate release authority.
  Never fabricate published provenance, change Catalog trust or treat source
  qualification as adoption. Preserve exact candidates and every blocked outcome.
- RF6: Signed immediate pushes, distinct exact-source review, normal develop PR
  gates/eligible merge and postmerge issue/worktree closure. No release,
  promotion, publication, default selector transition or live migration is
  authorized. Published-variant and multi-host acceptance remain separate gates.

Local qualification checkpoint: all 17 unit cases pass on Node22.23.2, and the
normal Linux package passes the existing filesystem/crypto/HTTP verification with
its original three portable links. The USTAR variant passes the unmodified Core
3f0a21ff raw archive parser, actual Node twice, npm/npx/corepack version checks,
relocated path-with-spaces cwd preservation, offline cache reuse and tamper
refusal. The normal linked archive still fails that same parser. Both archive
hashes are fenced before/after the native invocation. Default manifest and normal
artifact remain byte-identical through variant construction.

Retained failed attempts distinguish a missing copied reference fixture, GNU
long-name metadata rejected by the unchanged parser, and a withdrawn exploratory
receipt whose normal artifact was regenerated concurrently by baseline checking.
The final sequential run includes post-invocation identity fences and passes.
These are local source/parser and seeded-cache proofs, not cold network
acquisition, publication or multi-host acceptance.
