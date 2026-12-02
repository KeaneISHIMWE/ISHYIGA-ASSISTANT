function lowerLogin(value) {
  const login = String(value || "").trim().toLowerCase();
  return login || null;
}

function commitActivity(repo, commit, branch) {
  const login = lowerLogin(commit && commit.author && (commit.author.username || commit.author.name));
  const sha = commit && commit.id ? String(commit.id) : "";
  if (!login || !sha || !repo) {
    return null;
  }
  const title = String(commit.message || "").split("\n")[0].trim() || "Commit";
  return {
    gitLogin: login,
    activityKind: "commit",
    status: "in_progress",
    repo,
    sha,
    prNumber: null,
    branch: branch || null,
    title,
    url: commit.url || null,
    occurredAt: commit.timestamp || new Date().toISOString(),
    idempotencyKey: `github:commit:${sha}`,
    eventType: "developer_commit",
    eventDescription: `Commit on ${branch || "a branch"}: ${title}`,
  };
}

function pullRequestActivities(repo, pullRequest, action) {
  const login = lowerLogin(
    pullRequest && pullRequest.user && pullRequest.user.login
  );
  const number = pullRequest && pullRequest.number;
  if (!login || !repo || !number) {
    return [];
  }
  const title = String(pullRequest.title || "").trim() || `Pull request ${number}`;
  const occurredAt =
    (pullRequest.merged_at || pullRequest.updated_at || pullRequest.created_at) &&
    new Date(pullRequest.merged_at || pullRequest.updated_at || pullRequest.created_at).toISOString();
  if (action === "closed" && pullRequest.merged) {
    return [
      {
        gitLogin: login,
        activityKind: "merge",
        status: "merged",
        repo,
        sha: pullRequest.merge_commit_sha || null,
        prNumber: number,
        branch: pullRequest.base && pullRequest.base.ref ? pullRequest.base.ref : null,
        title,
        url: pullRequest.html_url || null,
        occurredAt: occurredAt || new Date().toISOString(),
        idempotencyKey: `github:merge:${repo}:${number}`,
        eventType: "feature_implemented",
        eventDescription: `Merged pull request: ${title}`,
      },
    ];
  }
  if (action === "opened" || action === "reopened") {
    return [
      {
        gitLogin: login,
        activityKind: "pull_request",
        status: "in_progress",
        repo,
        sha: pullRequest.head && pullRequest.head.sha ? pullRequest.head.sha : null,
        prNumber: number,
        branch: pullRequest.head && pullRequest.head.ref ? pullRequest.head.ref : null,
        title,
        url: pullRequest.html_url || null,
        occurredAt: occurredAt || new Date().toISOString(),
        idempotencyKey: `github:pr:${repo}:${number}:${action}`,
        eventType: null,
        eventDescription: null,
      },
    ];
  }
  return [];
}

function deploymentActivity(repo, deploymentStatus, deployment) {
  if (!deploymentStatus || deploymentStatus.state !== "success") {
    return null;
  }
  const login = lowerLogin(
    (deploymentStatus.creator && deploymentStatus.creator.login) ||
      (deployment && deployment.creator && deployment.creator.login)
  );
  const id = deploymentStatus.id || (deployment && deployment.id);
  if (!repo || !id) {
    return null;
  }
  const loginOrSource = login || "github-deploy";
  const environment = (deployment && deployment.environment) || deploymentStatus.environment || "production";
  return {
    gitLogin: loginOrSource,
    activityKind: "deploy",
    status: "deployed",
    repo,
    sha: (deployment && deployment.sha) || null,
    prNumber: null,
    branch: (deployment && deployment.ref) || null,
    title: `Deployed to ${environment}`,
    url: deploymentStatus.target_url || deploymentStatus.log_url || null,
    occurredAt: deploymentStatus.created_at || deploymentStatus.updated_at || new Date().toISOString(),
    idempotencyKey: `github:deploy:${repo}:${id}`,
    eventType: "feature_deployed",
    eventDescription: `Deployed to ${environment}`,
  };
}

function activitiesFromGitHub(eventName, payload) {
  const body = payload || {};
  const repo = body.repository && body.repository.full_name ? body.repository.full_name : null;
  if (eventName === "push") {
    const branch = String(body.ref || "").replace(/^refs\/heads\//, "");
    return (Array.isArray(body.commits) ? body.commits : [])
      .map((commit) => commitActivity(repo, commit, branch))
      .filter(Boolean);
  }
  if (eventName === "pull_request") {
    return pullRequestActivities(repo, body.pull_request, body.action);
  }
  if (eventName === "deployment_status") {
    const row = deploymentActivity(repo, body.deployment_status, body.deployment);
    return row ? [row] : [];
  }
  return [];
}

module.exports = {
  activitiesFromGitHub,
  commitActivity,
  pullRequestActivities,
  deploymentActivity,
};
