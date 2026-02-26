import type { Request, Response } from 'express';
import { Octokit } from '@octokit/rest';
import { verifyApproveToken } from 'visual-reg';

interface ApproveBody {
  checkRunId: string;
  repoOwner: string;
  repoName: string;
  sha: string;
  token: string;
  /** GitHub OAuth access token from the browser (used to identify the approver) */
  githubAccessToken?: string;
}

export async function handleApprove(req: Request, res: Response): Promise<void> {
  const body = req.body as Partial<ApproveBody>;

  // Validate required fields
  const { checkRunId, repoOwner, repoName, sha, token } = body;
  if (!checkRunId || !repoOwner || !repoName || !sha || !token) {
    res.status(400).json({ error: 'Missing required fields' });
    return;
  }

  // Verify HMAC token
  const secret = process.env.APPROVE_SECRET;
  if (!secret) {
    res.status(500).json({ error: 'Server misconfiguration: APPROVE_SECRET not set' });
    return;
  }

  try {
    verifyApproveToken(token, checkRunId, sha, secret);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Token verification failed';
    res.status(401).json({ error: msg });
    return;
  }

  // Identify the approver
  let approverLogin = 'unknown';
  if (body.githubAccessToken) {
    try {
      const userOctokit = new Octokit({ auth: body.githubAccessToken });
      const { data } = await userOctokit.users.getAuthenticated();
      approverLogin = data.login;
    } catch {
      // Non-fatal — still approve, just can't identify the user
    }
  }

  // Update the GitHub Check Run to success
  const githubToken = process.env.GITHUB_APP_TOKEN;
  if (!githubToken) {
    res.status(500).json({ error: 'Server misconfiguration: GITHUB_APP_TOKEN not set' });
    return;
  }

  const octokit = new Octokit({ auth: githubToken });

  try {
    await octokit.checks.update({
      owner: repoOwner,
      repo: repoName,
      check_run_id: parseInt(checkRunId, 10),
      status: 'completed',
      conclusion: 'success',
      output: {
        title: 'Visual Regression Approved',
        summary: `Approved by @${approverLogin}`,
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to update check run';
    console.error('[approve] Failed to update check run:', msg);
    res.status(502).json({ error: `GitHub API error: ${msg}` });
    return;
  }

  // Find the PR associated with this SHA and post a comment
  try {
    const { data: pulls } = await octokit.pulls.list({
      owner: repoOwner,
      repo: repoName,
      state: 'open',
    });

    const pr = pulls.find((p) => p.head.sha === sha);
    if (pr) {
      await octokit.issues.createComment({
        owner: repoOwner,
        repo: repoName,
        issue_number: pr.number,
        body: `✅ **Visual regression approved** by @${approverLogin}`,
      });
    }
  } catch (err) {
    // Non-fatal — check run is already updated
    console.warn('[approve] Could not post PR comment:', err);
  }

  res.json({ ok: true, approvedBy: approverLogin });
}
