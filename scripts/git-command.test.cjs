const test = require('node:test');
const assert = require('node:assert');
const gitCommand = require('../electron/git-command.cjs');

test('validateGitArgs accepts whitelisted read-ish verbs', () => {
    assert.deepEqual(gitCommand.validateGitArgs('rev-parse --short HEAD'), ['rev-parse', '--short', 'HEAD']);
    assert.deepEqual(gitCommand.validateGitArgs('  log   -1  '), ['log', '-1']);
    assert.deepEqual(gitCommand.validateGitArgs('config --get remote.origin.url'), [
        'config',
        '--get',
        'remote.origin.url'
    ]);
    assert.deepEqual(gitCommand.validateGitArgs('config --list'), ['config', '--list']);
    assert.deepEqual(gitCommand.validateGitArgs('remote get-url origin'), ['remote', 'get-url', 'origin']);
});

// Regression: `config --get-all` is a read mode and originTracksBranches needs
// it to read the origin refspec. It used to be rejected, which silently
// degraded every fetch to the explicit-refspec fallback.
test('validateGitArgs accepts every git config read mode', () => {
    for (const ok of [
        'config --get remote.origin.url',
        'config --get-all remote.origin.fetch',
        'config --get-regexp ^remote\\.origin',
        'config -l',
        'config --list',
        'config list'
    ]) {
        assert.doesNotThrow(() => gitCommand.validateGitArgs(ok), `should accept: ${ok}`);
    }
});

// A read mode in args[1] must not smuggle a write mode in a later position.
test('validateGitArgs rejects config write modes in any position', () => {
    for (const bad of [
        'config --get-all --unset core.pager',
        'config --get --add core.pager evil',
        'config --get-all --replace-all core.pager evil',
        'config --list --append core.pager evil',
        'config --get-all --edit',
        'config --get --unset-all core.pager',
        'config --get --rename-section a b',
        'config --get --remove-section a'
    ]) {
        assert.throws(() => gitCommand.validateGitArgs(bad), /config 仅允许读取/, `should reject: ${bad}`);
    }
});

test('validateGitArgs rejects arbitrary verbs, dangerous options and ext:: transports', () => {
    for (const bad of [
        '',
        '   ',
        'exec calc',
        'clone https://github.com/a/b',
        'remote set-url origin ext::calc',
        '-c core.pager=calc status',
        'status -c core.pager=calc',
        'status --git-dir=C:/evil',
        'status --work-tree=C:/evil',
        'status --upload-pack=calc',
        'status -p',
        'config user.name evil',
        'config --unset core.pager',
        'fetch ext::calc',
        'fetch https://example.com/a::b',
        'pull origin ext::calc',
        // file-writing / file-reading options and remote rewrites
        'log --output=C:/evil.txt',
        'log --output C:/evil.txt',
        'config --get --file C:/secret.txt user.name',
        'remote set-url origin https://evil.example/x',
        'remote add evil https://evil.example/x',
        'remote remove origin'
    ]) {
        assert.throws(() => gitCommand.validateGitArgs(bad), /git-command:/, `should reject: ${bad}`);
    }
});

test('buildProxyArgs uses invocation-scoped insteadOf and never touches .git/config', () => {
    const args = ['fetch', '--tags'];
    assert.deepEqual(gitCommand.buildProxyArgs(args, 'https://ghproxy.net/'), [
        '-c',
        'url.https://ghproxy.net/https://github.com/.insteadOf=https://github.com/',
        'fetch',
        '--tags'
    ]);
    assert.deepEqual(args, ['fetch', '--tags'], 'input args must not be mutated');
    assert.deepEqual(gitCommand.buildProxyArgs(args, 'javascript:alert(1)'), args);
    assert.deepEqual(gitCommand.buildProxyArgs(['remote', 'get-url', 'origin'], 'https://ghproxy.net/'), [
        'remote',
        'get-url',
        'origin'
    ]);
});

test('execute reports missing git executable and missing ComfyUI directory', async () => {
    await assert.rejects(
        () =>
            gitCommand.execute({ command: 'status', comfyDir: process.cwd(), gitExe: '', env: process.env }),
        /找不到 Git/
    );
    await assert.rejects(
        () =>
            gitCommand.execute({
                command: 'status',
                comfyDir: 'D:\\__wosai_missing_comfyui__',
                gitExe: process.execPath,
                env: process.env
            }),
        /ComfyUI 目录不存在/
    );
});

test('runGitCommand bounds execution with a timeout', async () => {
    await assert.rejects(
        () =>
            gitCommand.runGitCommand({
                gitExe: process.execPath,
                cwd: process.cwd(),
                env: process.env,
                args: ['-e', 'setTimeout(() => {}, 10000)'],
                timeoutMs: 300
            }),
        (error) => error.code === 'GIT_TIMEOUT' && /TIMEOUT/.test(error.message)
    );
});
