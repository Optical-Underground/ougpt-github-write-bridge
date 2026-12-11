const approvalLifetimeMs = 30 * 60 * 1000;

export function parseMergePolicies(raw) {
  const entries = JSON.parse(raw || "{}");
  if (!entries || typeof entries !== "object" || Array.isArray(entries)) {
    throw new Error("MERGE_APPROVAL_POLICIES_JSON must be an object keyed by repository");
  }
  const policies = new Map();
  for (const [repo, policy] of Object.entries(entries)) {
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !policy ||
        !/^[\w./-]+$/.test(policy.base_ref || "") ||
        policy.no_auto_deploy !== true ||
        !Array.isArray(policy.approver_user_ids) || !policy.approver_user_ids.length ||
        !policy.approver_user_ids.every(id => Number.isSafeInteger(id) && id > 0)) {
      throw new Error("Invalid guarded merge policy for " + repo);
    }
    policies.set(repo, {
      baseRef: policy.base_ref,
      approvers: new Set(policy.approver_user_ids),
    });
  }
  return policies;
}

export function mergeApprovalText({ repo, prNumber, head, base }) {
  return `Approve OUGPT merge ${repo}#${prNumber} head ${head} base ${base}`;
}

export function findMergeApproval({ policy, pull, reviews, repo, prNumber, actorId, now = Date.now() }) {
  if (!policy || pull.base.ref !== policy.baseRef) return null;
  if (policy.approvers.has(actorId)) throw new Error("Bridge credential belongs to a configured owner approver");
  const expected = mergeApprovalText({repo,prNumber,head:pull.head.sha,base:pull.base.sha});
  const latest = new Map();
  for (const review of reviews) {
    if (!policy.approvers.has(review.user?.id) || review.user.type !== "User" ||
        !["APPROVED","CHANGES_REQUESTED","DISMISSED"].includes(review.state)) continue;
    const prior = latest.get(review.user.id);
    if (!prior || review.id > prior.id) latest.set(review.user.id,review);
  }
  const approvals = [...latest.values()].filter(review => {
    const time = Date.parse(review.submitted_at);
    return review.state === "APPROVED" &&
      review.commit_id === pull.head.sha && review.body?.trim() === expected &&
      time <= now && now - time <= approvalLifetimeMs;
  });
  return approvals.sort((a,b)=>b.id-a.id)[0]?.id ?? null;
}

export async function mergeIfBaseUnchanged({octokit,owner,repoName,prNumber,baseRef,expectedBaseCommit,expectedHeadCommit}) {
  const branch = await octokit.repos.getBranch({owner,repo:repoName,branch:baseRef});
  if (branch.data.protected !== true) throw Object.assign(new Error("Target branch protection could not be verified"),{status:409});
  if (branch.data.commit.sha !== expectedBaseCommit) return null;
  return octokit.pulls.merge({
    owner, repo:repoName, pull_number:prNumber, merge_method:"merge", sha:expectedHeadCommit,
  });
}
