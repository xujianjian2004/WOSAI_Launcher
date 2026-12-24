'use strict';

/**
 * Built-in offline catalog (Astral-style 内置离线清单): a small curated set of
 * popular custom nodes the registry search falls back to when the network (or
 * the ComfyUI registry itself) is unreachable, so the 安装插件 page keeps
 * offering something useful instead of an error wall.
 *
 * `repo` is the GitHub home used by the existing git-install flow; descriptions
 * are what the launcher shows offline (zh, matching the app's default locale).
 */

const OFFLINE_NODES = [
    {
        name: 'ComfyUI-Manager',
        repo: 'ltdrdata/ComfyUI-Manager',
        description: '插件管理 / 快照 / 节点数据库'
    },
    {
        name: 'ComfyUI-Impact-Pack',
        repo: 'darkr4gs/comfyui-impact-pack',
        description: '检测、分割、细节修复等常用工作流节点'
    },
    {
        name: 'ComfyUI-IPAdapter-Plus',
        repo: 'cubiq/ComfyUI_IPAdapter_plus',
        description: 'IPAdapter 风格迁移与参考图生成'
    },
    {
        name: 'ComfyUI-ControlNet-Preprocessor',
        repo: 'Fannovel16/comfyui_controlnet_aux',
        description: 'ControlNet 全套预处理器'
    },
    { name: 'ComfyUI-KJNodes', repo: 'kijai/ComfyUI-KJNodes', description: '视频、张量、条件等实用小工具集' },
    {
        name: 'ComfyUI-VideoHelperSuite',
        repo: 'Kosinkadink/ComfyUI-VideoHelperSuite',
        description: '视频加载与合成'
    },
    {
        name: 'ComfyUI-Advanced-ControlNet',
        repo: 'Kosinkadink/ComfyUI-Advanced-ControlNet',
        description: '分步/时段控制的进阶 ControlNet'
    },
    { name: 'ComfyUI-WD14-Tagger', repo: 'pythongosssss/ComfyUI-WD14-Tagger', description: 'WD14 反推标签' },
    {
        name: 'ComfyUI-Custom-Scripts',
        repo: 'pythongosssss/ComfyUI-Custom-Scripts',
        description: '界面增强：显示、搜索、批量脚本'
    },
    { name: 'ComfyUI-Easy-Use', repo: 'yolain/ComfyUI-Easy-Use', description: '简化节点与常用工作流封装' },
    { name: 'ComfyUI-LLM-Party', repo: 'aegis1230/ComfyUI-LLM-Party', description: '大语言模型节点合集' },
    {
        name: 'ComfyUI-Frame-Interpolation',
        repo: 'Fannovel16/ComfyUI-Frame-Interpolation',
        description: '视频补帧（RIFE/FILM 等）'
    },
    {
        name: 'ComfyUI-Upscale',
        repo: 'Cubiest/ComfyUI-UltimateUpscale',
        description: '分块放大（Tiled Upscale）'
    },
    { name: 'ComfyUI-rgthree', repo: 'rgthree/comfyui-rgthree', description: '布线、进度、性能等效率节点' },
    {
        name: 'ComfyUI-StoryMaker',
        repo: 'Finlandia-Finland/ComfyUI-StoryMaker',
        description: '角色一致性换装/换背景'
    }
];

/** Filter by name/repo substring; empty query returns the full list. */
function search(query, limit = 20) {
    const q = String(query || '')
        .trim()
        .toLowerCase();
    const hits = q
        ? OFFLINE_NODES.filter(
              (node) => node.name.toLowerCase().includes(q) || node.repo.toLowerCase().includes(q)
          )
        : OFFLINE_NODES;
    return hits.slice(0, limit).map((node) => ({
        id: node.repo,
        name: node.name,
        repository: `https://github.com/${node.repo}`,
        description: node.description,
        // Same shape as the live registry result, so the page renders it unchanged.
        version: '',
        downloads: 0,
        stars: 0,
        offline: true
    }));
}

module.exports = { OFFLINE_NODES, search };
