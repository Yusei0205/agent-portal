/**
 * Build script for agent-runner.
 * Bundles src/index.ts (and its local imports) into dist/index.mjs.
 * @anthropic-ai/claude-agent-sdk stays external — loaded from node_modules at runtime.
 * The shared/ directory (guard.ts, env-scrub.ts) is inlined into the bundle.
 */
import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)));
const distDir = path.join(root, 'dist');

// ── Portal modules shared with the portal (same source, copied at build time) ──
// In the Docker build the Dockerfile COPYs them into shared/ (the server folder is not
// in the image). In a checkout they are copied here from ../server, so a local build
// and `npm run typecheck` always use the portal's current code.
const SHARED = [
  ['agent/guard.ts', 'agent/guard.ts'],
  ['agent/env-scrub.ts', 'agent/env-scrub.ts'],
  ['agent/tool-policy.ts', 'agent/tool-policy.ts'],
  ['agent/pricing.ts', 'agent/pricing.ts'],
  ['agent/agentcore-approvals.ts', 'agent/agentcore-approvals.ts'],
  ['agent/skill-library.ts', 'agent/skill-library.ts'],
  ['real-path.ts', 'real-path.ts'],
  // The runner's own pure modules (files, repositories, snapshots, MCP, checks).
  ['agent/runner-files.ts', 'runner-files.ts'],
  ['agent/runner-repos.ts', 'runner-repos.ts'],
  ['agent/runner-inspect.ts', 'runner-inspect.ts'],
  ['agent/runner-snapshot.ts', 'runner-snapshot.ts'],
  ['agent/runner-terminal.ts', 'runner-terminal.ts'],
  ['agent/runner-terminal-auth.ts', 'runner-terminal-auth.ts'],
  ['agent/runner-mcp.ts', 'runner-mcp.ts'],
  ['agent/runner-checks.ts', 'runner-checks.ts'],
  ['agent/runner-finalize.ts', 'runner-finalize.ts'],
  ['agent/runner-finalize-run.ts', 'runner-finalize-run.ts'],
  ['agent/runner-memory.ts', 'runner-memory.ts'],
  ['agent/runner-graph.ts', 'runner-graph.ts'],
  ['agent/runner-browser-capture.ts', 'runner-browser-capture.ts'],
];
const serverDir = path.join(root, '..', 'server');
if (fs.existsSync(serverDir)) {
  for (const [from, to] of SHARED) {
    const dest = path.join(root, 'shared', to);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(path.join(serverDir, from), dest);
  }
}
for (const [, to] of SHARED) {
  if (!fs.existsSync(path.join(root, 'shared', to))) throw new Error(`shared/${to} is missing: build from the repo checkout or the Dockerfile`);
}

fs.rmSync(distDir, { recursive: true, force: true });
fs.mkdirSync(distDir, { recursive: true });

await esbuild.build({
  entryPoints: [path.join(root, 'src', 'index.ts')],
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node22',
  outfile: path.join(distDir, 'index.mjs'),
  // Keep the SDK external — install it in the container via npm ci
  external: ['@anthropic-ai/claude-agent-sdk', 'playwright-core', 'zod', 'ws'],
  // node: built-ins stay external automatically with platform: 'node'
  // The AWS SDK (bundled for the browser tools) is CommonJS and calls require() on node: built-ins.
  banner: { js: "import{createRequire as __cr}from'module';const require=__cr(import.meta.url);" },
  sourcemap: false,
  logLevel: 'info',
});

// Stdio MCP proxy in front of one remote MCP integration (holds its secret headers, hides write tools).
await esbuild.build({
  entryPoints: [path.join(root, 'src', 'mcp-proxy.ts')],
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node22',
  outfile: path.join(distDir, 'mcp-proxy.mjs'),
  sourcemap: false,
  logLevel: 'info',
});

// The draw.io MCP server (lookups only), run from the copy installed in the image.
await esbuild.build({
  entryPoints: [path.join(root, 'src', 'drawio-mcp.ts')],
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node22',
  outfile: path.join(distDir, 'drawio-mcp.mjs'),
  sourcemap: false,
  logLevel: 'info',
});

// The shell wrapper for a session without AWS access (CLAUDE_CODE_SHELL_PREFIX, see run.ts NO_AWS_ROLE_SHELL).
fs.copyFileSync(path.join(root, 'src', 'no-aws-role-shell.sh'), path.join(distDir, 'no-aws-role-shell.sh'));
fs.chmodSync(path.join(distDir, 'no-aws-role-shell.sh'), 0o755);
// Claude Code's shell for such a session (CLAUDE_CODE_SHELL: its path must contain "bash").
fs.mkdirSync(path.join(distDir, 'no-aws-role'));
fs.copyFileSync(path.join(root, 'src', 'no-aws-role', 'bash'), path.join(distDir, 'no-aws-role', 'bash'));
fs.chmodSync(path.join(distDir, 'no-aws-role', 'bash'), 0o755);

console.log('agent-runner build complete → dist/index.mjs, dist/mcp-proxy.mjs');
