# Integrating HayreBuilds/sentinel, 3 Nov 2026 (branch integrate-sentinel)

## Start point

The brief names `layer2-overnight-2026-10-30` at head `8146232`. The local branch was actually three commits later, at `df0b797`.

- `integrate-sentinel` starts from **`5b0df97`**, the owner's commit directly after `8146232`, which removes the C2PA and container-metadata engines and adds the news window.
- Starting at `8146232` would have brought those engines back.
- Starting at `df0b797` would have put `docs/nvidia-svd-survey.md` into this branch's pushed history, although the owner deleted that doc in `df0b797`. The two commits skipped only add and then remove documents.
- On `layer2-overnight-2026-10-30` the uncommitted deletion of `docs/overnight-2026-11-03b.md` no longer shows, because switching branches clears it. The file is in that branch's history.
- `nim-clients/` is untracked and contains sample videos. It is excluded through `.git/info/exclude` only, so nothing about it is committed.

## Item 1: import with history

- `git subtree add --prefix=integrations/sentinel https://github.com/HayreBuilds/sentinel main`, not squashed. Merge commit `f6a2b2b`; his 8 commits keep their author, `Sentinel Dev <dev@sentinel.ai>`.
- A scan of the imported files for API keys found none.
- Kept his `LICENSE`. Added the top-level `NOTICE` and `integrations/sentinel/PORT-STATUS.md`. Nothing was installed or run from that folder.
