'use strict';

/** Fixed renderer fixtures so documentation screenshots are deterministic. */

// A fixed set of releases and commits, so the captured version list is the
// same on every run instead of whatever GitHub happens to serve today.
const RELEASES = [
    ['v0.3.40', '9acc82de6b6fd5a9f128e066156227f709f28a42', '2026-10-02T09:14:22Z'],
    ['v0.3.39', '1b7c4d9e2f5a6038c7e1d4b9a2f6c8d0e3b5a71', '2026-09-18T11:02:10Z'],
    ['v0.3.38', '4d8e2c1a7b9f035e6c2a8d4f1b7e3c5a9d0f2b64', '2026-08-27T16:48:03Z'],
    ['v0.3.37', '7c5a3e9b1d4f8026a5c9e3b7d1f4a8c2e6b0d3f95', '2026-08-05T08:31:57Z'],
    ['v0.3.36', '2f9b6d4a8c1e7350b9d6f2a4c8e0b3d7a1f5c62', '2026-07-22T13:05:44Z']
];

const COMMITS = [
    [
        '9acc82de6b6fd5a9f128e066156227f709f28a42',
        'Add samplers for the new scheduler',
        '2026-10-02 09:14:22 +0800'
    ],
    [
        '1b7c4d9e2f5a6038c7e1d4b9a2f6c8d0e3b5a71',
        'Fix the image loader node for masked latents',
        '2026-09-28 21:40:11 +0800'
    ],
    [
        '4d8e2c1a7b9f035e6c2a8d4f1b7e3c5a9d0f2b64',
        'Cache the controlnet models between runs',
        '2026-09-21 18:22:03 +0800'
    ],
    [
        '7c5a3e9b1d4f8026a5c9e3b7d1f4a8c2e6b0d3f95',
        'Rework the checkpoint loader widgets',
        '2026-09-09 10:55:47 +0800'
    ],
    [
        '2f9b6d4a8c1e7350b9d6f2a4c8e0b3d7a1f5c62',
        'Support the new conditioning API',
        '2026-08-30 15:12:09 +0800'
    ],
    [
        '6a1d4e7c9b2f3058d7e1a4c6b9d2f0e8c3a7b5d1',
        'Reduce the memory use of the upscale node',
        '2026-08-19 09:30:41 +0800'
    ]
];

const SETTINGS = {
    comfyDir: '',
    pythonPath: '',
    gitPath: '',
    customArgs: '',
    useGitHubProxy: false,
    wosaiPluginPath: '',
    useGithubMirror: false,
    githubMirrorUrl: 'https://ghproxy.net/',
    usePypiMirror: false,
    pypiMirrorUrl: 'https://pypi.tuna.tsinghua.edu.cn/simple',
    useHfMirror: false,
    hfMirrorUrl: 'https://hf-mirror.com'
};

const PACKAGES = [
    ['numpy', '2.1.2'],
    ['torch', '2.5.1+cu121'],
    ['torchvision', '0.20.1+cu121'],
    ['pillow', '11.0.0'],
    ['transformers', '4.47.1'],
    ['diffusers', '0.31.0'],
    ['accelerate', '1.2.1'],
    ['safetensors', '0.4.5'],
    ['einops', '0.8.0'],
    ['comfyui-frontend-package', '1.49.6'],
    ['opencv-python', '4.10.0.84'],
    ['scipy', '1.14.1'],
    ['pandas', '2.2.3'],
    ['requests', '2.32.3']
].map(([name, version]) => ({ name, version, editable: name === 'comfyui-frontend-package' }));

const NODES = [
    [
        'ComfyUI-Manager',
        'git',
        'https://github.com/ltdrdata/ComfyUI-Manager',
        'master',
        'a1b2c3d',
        '2026-09-14',
        'Manager for ComfyUI custom nodes'
    ],
    [
        'WOSAI-ComfyUI',
        'git',
        'https://github.com/xujianjian2004/WOSAI-ComfyUI',
        'main',
        'c41a7f9',
        '2026-12-06',
        'Themes, layout, wiring, favourites and highlighting'
    ],
    [
        'rgthree',
        'git',
        'https://github.com/rgthree/rgthree-comfy',
        'main',
        '5f7c1e2',
        '2026-08-30',
        'Workflow nodes for ComfyUI'
    ],
    [
        'ComfyUI-VideoHelperSuite',
        'git',
        'https://github.com/Kosinkadink/ComfyUI-VideoHelperSuite',
        'main',
        'c3d4e5f',
        '2026-09-01',
        'Video processing nodes'
    ],
    [
        'was-node-suite-comfyui',
        'git',
        'https://github.com/javaknight/was-node-suite-comfyui',
        'main',
        'e6f7a8b',
        '2026-07-22',
        'Text and image utilities'
    ]
].map(([name, kind, remote, branch, hash, date, summary]) => ({
    name,
    dirName: name,
    enabled: true,
    isGit: kind === 'git',
    remote,
    branch,
    hash,
    date,
    message: summary,
    hasRequirements: true,
    requirements: []
}));

const REGISTRY = [
    ['ComfyUI-Impact-Pack', 'ComfyUI-Impact-Pack', 'Pack with nodes for impact packs'],
    ['ComfyUI-AnimateDiff-Evolved', 'ComfyUI-AnimateDiff-Evolved', 'AnimateDiff for ComfyUI'],
    ['ComfyUI-Custom-Scripts', 'ComfyUI-Custom-Scripts', 'Various custom nodes'],
    ['ComfyUI-Advanced-ControlNet', 'ComfyUI-Advanced-ControlNet', 'ControlNet with advanced features'],
    ['ComfyUI-GGUF', 'ComfyUI-GGUF', 'Load quantized models with GGUF']
].map(([id, name, description]) => ({
    id,
    name,
    description,
    repository: `https://github.com/${id}`,
    version: '1.0.2',
    downloads: 42000,
    stars: 1800
}));

module.exports = { RELEASES, COMMITS, SETTINGS, PACKAGES, NODES, REGISTRY };
