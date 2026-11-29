---
name: ship-issue
description: Full delivery cycle for one GitHub issue of acme-love — pick the highest-priority open issue (or the one given), implement it, open a PR, merge, watch the npm release, close the issue and update the roadmap.
argument-hint: '[issue number] [--dry-run]'
disable-model-invocation: true
---

# Ship one issue, end to end

Arguments: `$ARGUMENTS`

- A number → work on that issue.
- Empty → pick the next issue by priority (step 1).
- `--dry-run` → do steps 1–2 only: name the issue and the plan, change nothing.

One run ships **one** issue. Merging to `main` publishes to npm and cannot be undone, so stop and report instead of improvising whenever a step below says "stop".

## 1. Pick the issue

```bash
gh issue list --state open --limit 100 --json number,title,labels,milestone
gh issue view 42            # pinned roadmap: order inside each milestone
```

Priority, first match wins:

1. Milestone: `2.7 – stabilization` → `3.0 – modernization` → `Backlog – features`.
2. Inside the milestone: label `priority:high` first.
3. Then the order of the checklist in roadmap #42.
4. Then the lowest issue number.

Skip an issue and take the next one when:

- its body or the roadmap says it depends on an issue that is still open;
- it has an open PR already (`gh pr list --search "<number> in:body"`);
- it needs something only the maintainer can do (npmjs.com settings, repository secrets, decisions marked "decide"). Report these at the end as blocked, with the exact action needed.

Read the whole issue, including comments. State which issue was picked and why in one line.

## 2. Verify and plan

- Reproduce the defect or confirm the gap in the current code first. Issues were written from an audit and file/line references drift.
- If the problem no longer exists: comment with the evidence, close the issue as not planned, tick it in #42, and pick the next one.
- Label `needs-verification`: do the verification the issue asks for before any fix. If it cannot be done locally, stop and report.
- If the issue is too big for one reviewable PR, split it: create follow-up issues (same milestone and labels), ship the first part only.

## 3. Branch

Breaking or not decides the target branch:

| Issue                                             | Base and PR target | Released by this run |
| ------------------------------------------------- | ------------------ | -------------------- |
| no `breaking-change` label                        | `main`             | yes, if `fix`/`feat` |
| `breaking-change` label, or the fix breaks an API | `next`             | no                   |

```bash
git fetch origin
git switch -c <type>/<number>-<short-slug> origin/main      # or origin/next
```

`<type>` is the Conventional Commits type from the issue title. If `next` does not exist, create it from `origin/main` and push it. Never send a breaking change to `main`: each one would publish its own major version. `next` is merged to `main` by the maintainer when 3.0 is ready.

If the working tree has uncommitted changes that are not yours, stop and ask.

## 4. Implement

Follow `CLAUDE.md` (layer rules, protocol rules, errors, tests). In short:

- test first for a bug: it must fail before the fix;
- protocol changes get a test that runs more than one request/poll cycle;
- public API change → update `README.md` / `docs/` in the same PR;
- stay inside the issue; open a new issue for anything else found.

Then run the Definition of Done and fix until everything passes:

```bash
npm run lint:check && npm run lint:arch && npm run format:check
npx tsc -p tsconfig.prod.json --noEmit
npx tsc -p tsconfig.json --noEmit
npm test
```

## 5. Commit and PR

- Conventional Commits. The type decides the release: `fix`/`perf` → patch, `feat` → minor, `docs`/`test`/`refactor`/`chore`/`ci` → none. Use the type that matches the effect on users, not the issue title, if they differ.
- On `next`, mark breaking commits with `!` and a `BREAKING CHANGE:` footer that says what to change.

```bash
git push -u origin HEAD
gh pr create --base <main|next> --title "<commit subject>" --body "<what and why, how it was tested>

Closes #<number>"
```

## 6. Merge

PR to `main` or `next`. First make sure the PR was tested on top of the current base: if `origin/<base>` is not an ancestor of the PR head, update it and let CI run again. `mergeStateStatus: BEHIND` is not reliable; check it directly:

```bash
git fetch origin <base> pull/<pr>/head:refs/remotes/origin/pr-<pr>
git merge-base --is-ancestor origin/<base> origin/pr-<pr> || gh pr update-branch <pr>
gh pr checks <pr> --watch
```

Two PRs that each passed alone can still break the base together (it happened with #58 and #56).

- A check fails → read the log (`gh run view <id> --log-failed`), fix, push, watch again. Stop after two failed attempts on the same cause.
- All green → `gh pr merge --merge --delete-branch` (merge commit, as in the project history; do not squash, the commit types drive the release).

PR to `next`: CI runs as for `main`, but the release job does not (it is `main`-only). Merge the same way, then go to step 8. After each merge to `main`, also merge `origin/main` into `next` so 3.0 keeps the 2.x fixes.

## 7. Release (PR to `main` only)

```bash
gh run list --branch main --workflow "CI & Release" --limit 1
gh run watch <id> --exit-status
```

- Commit type releases (`fix`/`feat`/`perf`): confirm the new version with `npm view acme-love version` and `gh release view`. semantic-release comments on the issue and adds the `released` label by itself.
- Commit type does not release: nothing to verify beyond a green run.
- The release job fails → stop. Report the failing step and its log. Do not retry the publish, re-tag, or publish by hand. Publishing uses npm trusted publishing (OIDC, #23). A failure at the publish step (for example `404 package not found` or an OIDC error) needs the maintainer to check the trusted publisher on npmjs.com.

## 8. Close out

- Issue: closed automatically by `Closes #N` on merge to `main`. On `next` it stays open until 3.0 ships: comment "Merged to `next` in <PR>, ships with 3.0" instead of closing.
- Roadmap: tick the checkbox for the issue in #42 (`gh issue view 42 --json body`, edit the line, `gh issue edit 42 --body-file -`).
- Sync the long-lived branch: `git switch development && git merge --ff-only origin/main && git push` (after a merge to `main`).
- Close a milestone when its last issue closes.

## 9. Report

Four lines: issue and PR links; released version or "no release" / "on `next`"; follow-up issues created; the next issue in the queue and anything blocked on the maintainer.
