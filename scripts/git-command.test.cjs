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
