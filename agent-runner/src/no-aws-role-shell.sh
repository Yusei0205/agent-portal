#!/bin/sh
# Shell wrapper for a session without AWS access (agent-runner, CLAUDE_CODE_SHELL_PREFIX).
#
# Claude Code runs each Bash tool command as `<shell> -c -l "'<this file>' '<command string>'"`, and each stdio MCP
# server it starts as `<this file> "'<command>' '<arg>'…"`: either way this file receives exactly one argument, a
# shell command string. It runs that string in bash (the shell Claude Code uses in this image) without the runner's
# AWS role: every AWS credential variable is unset and the instance metadata fallback is turned off. The working
# folder, stdin, stdout, stderr and the exit code are the command's own (exec).
#
# The variable list is RUNNER_ROLE_VARS in server/agent/env-scrub.ts (test/runner-aws-role.test.ts keeps them equal).
if [ "$#" -ne 1 ]; then
  echo "no-aws-role-shell: expected one command string, got $# arguments" >&2
  exit 126
fi
unset AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_SESSION_TOKEN AWS_SECURITY_TOKEN AWS_BEARER_TOKEN_BEDROCK \
  AWS_CONTAINER_CREDENTIALS_RELATIVE_URI AWS_CONTAINER_CREDENTIALS_FULL_URI AWS_CONTAINER_AUTHORIZATION_TOKEN \
  AWS_CONTAINER_AUTHORIZATION_TOKEN_FILE AWS_WEB_IDENTITY_TOKEN_FILE AWS_ROLE_ARN AWS_ROLE_SESSION_NAME \
  AWS_PROFILE AWS_DEFAULT_PROFILE AWS_CONFIG_FILE AWS_SHARED_CREDENTIALS_FILE
AWS_EC2_METADATA_DISABLED=true
export AWS_EC2_METADATA_DISABLED
# A session with the project's AWS account on a Bedrock path: Claude Code keeps its own credential for the model calls,
# and the account's read-only keys reach the agent only here, as PORTAL_SHELL_AWS_* (SHELL_AWS_PREFIX in
# server/agent/env-scrub.ts), which no AWS SDK reads. Empty in a session without AWS access.
for v in AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_SESSION_TOKEN AWS_REGION AWS_DEFAULT_REGION; do
  eval "if [ -n \"\${PORTAL_SHELL_$v:-}\" ]; then $v=\"\$PORTAL_SHELL_$v\"; export $v; fi"
done
exec /bin/bash -c "$1"
