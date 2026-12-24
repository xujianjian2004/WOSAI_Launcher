'use strict';

// Fixture corpus: the 2026-12-23 bulk-update incident (vlauncher-log-2026-12-23T01-21-03).
// Running ComfyUI held cv2.pyd open, pip died with WinError 5 halfway through
// "Installing collected packages", and the failure surfaced as 60 lines of raw
// pip log. installDependencies must now map exactly that output to a short,
// actionable DEPENDENCY_LOCKED error — without swallowing unrelated failures.

const { test } = require('node:test');
const assert = require('node:assert/strict');

const nodes = require('../electron/custom-nodes-service.cjs');

test('real incident output (zh locale) maps to DEPENDENCY_LOCKED with the locked file', () => {
    const pipTail = [
        'Installing collected packages: segment-anything, tifffile, piexif, opencv-python-headless, lazy-loader, imageio, dill, scikit-image',
        "ERROR: Could not install packages due to an OSError: [WinError 5] 拒绝访问。: 'D:\\\\Comfy-Desktop\\\\ComfyUI-Installs\\\\ComfyUI\\\\ComfyUI\\\\.venv\\\\Lib\\\\site-packages\\\\cv2\\\\cv2.pyd'",
        'Check the permissions.'
    ].join('\n');

    const error = nodes.lockedDependencyError(pipTail);
    assert.ok(error, 'locked output must be classified');
    assert.equal(error.code, 'DEPENDENCY_LOCKED');
    assert.match(error.message, /cv2\.pyd/);
    assert.match(error.message, /Stop ComfyUI/);
});

test('en-US pip wording is classified too', () => {
    const locked = nodes.lockedDependencyError(
        "ERROR: Could not install packages due to an OSError: [WinError 5] Access is denied: 'C:\\\\env\\\\Lib\\\\site-packages\\\\cv2\\\\cv2.pyd'"
    );
    assert.ok(locked && locked.code === 'DEPENDENCY_LOCKED');

    const used = nodes.lockedDependencyError(
        'The process cannot access the file because it is being used by another process: libopencv_world.dll'
    );
    // No quotes around the dll here — still a lock, just without a file hint.
    assert.ok(used && used.code === 'DEPENDENCY_LOCKED');
    assert.doesNotMatch(used.message, /libopencv_world/);
});

test('unrelated pip failures are left untouched', () => {
    const network =
        'ERROR: Could not find a version that satisfies the requirement somepkg (from versions: none)';
    assert.equal(nodes.lockedDependencyError(network), null);
    const resolver =
        'ERROR: Cannot install a and b because these package versions have conflicting dependencies.';
    assert.equal(nodes.lockedDependencyError(resolver), null);
    assert.equal(nodes.lockedDependencyError(''), null);
    assert.equal(nodes.lockedDependencyError(undefined), null);
});

test('a plain permission issue is not mislabeled as a process lock', () => {
    // "Permission denied" without any in-use/WinError 5 marker is a real
    // permissions problem, not a locked file; the classifier must not guess.
    assert.equal(
        nodes.lockedDependencyError(
            "ERROR: Could not install packages due to an OSError: [Errno 13] Permission denied: '/usr/lib/x.so'"
        ),
        null
    );
});
