import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { extractSignInUrl, extractToken, safeSignInUrl, validAuthCode, stripAnsi, startClaudeLogin, submitClaudeLoginCode, getClaudeLoginState, _resetClaudeLoginsForTest } from '../server/claude-login.ts';
import { _overridePtyForTest, _resetPtyStateForTest } from '../server/terminal.ts';
import { isLoopbackAddress } from '../server/credentials.ts';

const ESC = String.fromCharCode(27);
const BEL = String.fromCharCode(7);
const ST = ESC + String.fromCharCode(92); // ESC \ — the OSC string terminator
const CRLF = String.fromCharCode(13, 10);

describe('claude-login helpers', () => {
  it('reads the sign-in URL from the OSC 8 hyperlink', () => {
    const url = 'https://claude.com/cai/oauth/authorize?code=true&client_id=abc&state=xyz';
    const out = `Browser didn't open?${ESC}]8;id=u-1;${url}${ST}${ESC}[22;1Hhttps://claude.com/cai/oauth/auth${CRLF}orize...${ESC}]8;;${ST}`;
    assert.equal(extractSignInUrl(out), url);
  });
  it('rejects non-Claude or non-https URLs', () => {
    assert.equal(safeSignInUrl('https://evil.example/claude.com'), null);
    assert.equal(safeSignInUrl('http://claude.com/x'), null);
    assert.equal(safeSignInUrl('javascript:alert(1)'), null);
    assert.equal(extractSignInUrl(`${ESC}]8;;https://evil.example/x${ST}`), null);
  });
  it('extracts the long-lived token from styled output', () => {
    const tok = 'sk-ant-oat01-' + 'A1b2_-'.repeat(15);
    assert.equal(extractToken(`${ESC}[32mYour OAuth token (valid for 1 year):${ESC}[m${CRLF}${ESC}[1m${tok}${ESC}[m${CRLF}`), tok);
    assert.equal(extractToken('no token here'), null);
  });
  it('does not glue the next line onto the token when ConPTY draws spaces as cursor moves', () => {
    const tok = 'sk-ant-oat01-' + 'B'.repeat(95);
    assert.equal(extractToken(`${tok}${ESC}[12;1HStore${ESC}[1Cthis${ESC}[1Ctoken${ESC}[1Csecurely`), tok);
  });
  it('validates the pasted code and refuses control characters', () => {
    assert.equal(validAuthCode('abcDEF123_-~.%#xyz987654'), true);
    assert.equal(validAuthCode('short'), false);
    assert.equal(validAuthCode(`abcdefghij${CRLF}rm -rf /`), false);
    assert.equal(validAuthCode(`abcdefghij${ESC}[A`), false);
  });
  it('strips ANSI sequences', () => {
    assert.equal(stripAnsi(`${ESC}[31mred${ESC}[m ${ESC}]0;t${BEL}ok`), 'red ok');
  });
  it('treats only loopback callers as the portal host (the CLI opens the sign-in tab there)', () => {
    for (const a of ['127.0.0.1', '::1', '::ffff:127.0.0.1']) assert.equal(isLoopbackAddress(a), true, a);
    for (const a of ['10.0.0.5', '::ffff:192.168.1.2', '', undefined]) assert.equal(isLoopbackAddress(a), false, String(a));
  });
});

describe('claude-login without a pasted code', () => {
  it('keeps the token when the CLI finishes through its own localhost callback', async () => {
    const tok = 'sk-ant-oat01-' + 'a'.repeat(40);
    let emit: (d: string) => void = () => {};
    let exit: () => void = () => {};
    _overridePtyForTest({ spawn: () => ({
      onData: (cb: (d: string) => void) => { emit = cb; setTimeout(() => cb(`${ESC}]8;;https://claude.com/cai/oauth/authorize?x=1${ST}link${ESC}]8;;${ST}`), 5); },
      onExit: (cb: () => void) => { exit = cb; },
      write: () => {}, kill: () => {}, resize: () => {},
    }) } as any);
    const prevCli = process.env.PORTAL_CLAUDE_CLI;
    process.env.PORTAL_CLAUDE_CLI = process.execPath; // any existing file stands in for the CLI
    try {
      const state = await startClaudeLogin('u-cb');
      assert.equal(state.status, 'awaiting_code');
      emit(`Your OAuth token (valid for 1 year):${CRLF}${tok}${CRLF}`);
      exit();
      assert.equal(getClaudeLoginState('u-cb')?.status, 'complete');
      assert.equal(await submitClaudeLoginCode('u-cb', ''), tok);
      assert.equal(getClaudeLoginState('u-cb'), null);
    } finally {
      _resetClaudeLoginsForTest(); _resetPtyStateForTest();
      if (prevCli === undefined) delete process.env.PORTAL_CLAUDE_CLI; else process.env.PORTAL_CLAUDE_CLI = prevCli;
    }
  });
});
