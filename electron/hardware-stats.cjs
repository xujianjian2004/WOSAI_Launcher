'use strict';

/**
 * Hardware metrics for the dashboard panel.
 *
 * Mirrors what the WOSAI-ComfyUI device panel shows, but sampled from the
 * launcher process instead of ComfyUI's Python runtime: CPU/RAM come from Node,
 * the disk from statfs, the GPU from nvidia-smi, and the PyTorch reservation
 * from ComfyUI's own /system_stats when it happens to be running.
 */

const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const fsp = require('fs').promises;

const MIB = 1024 * 1024;

function run(exe, args, timeoutMs = 4000) {
  return new Promise(resolve => {
    execFile(exe, args, { timeout: timeoutMs, windowsHide: true, maxBuffer: 1 << 20 }, (error, stdout) => {
      resolve(error ? null : String(stdout || '').trim());
    });
  });
}

// Aggregate idle/total jiffies across every core. The usage percentage is the
// drop in idle share between two samples, so it is a true load figure rather
// than the instantaneous clock speed.
function cpuTimes() {
  let idle = 0;
  let total = 0;
  for (const cpu of os.cpus()) {
    for (const key of Object.keys(cpu.times)) total += cpu.times[key];
    idle += cpu.times.idle || 0;
  }
  return { idle, total };
}

// Kept between collect() calls (the dashboard polls every five seconds) so the
// delta spans the poll interval; the first call seeds with a short sample.
let prevCpuTimes = null;

async function cpuInfo() {
  const cpu = os.cpus()[0];
  const name = cpu ? String(cpu.model || '').replace(/\s+/g, ' ').trim() : '';
  const ghz = cpu && cpu.speed ? Math.round(cpu.speed) / 1000 : 0;
  if (!prevCpuTimes) {
    prevCpuTimes = cpuTimes();
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  const current = cpuTimes();
  const deltaTotal = current.total - prevCpuTimes.total;
  const deltaIdle = current.idle - prevCpuTimes.idle;
  prevCpuTimes = current;
  const percent = deltaTotal > 0
    ? Number(Math.min(100, Math.max(0, (1 - deltaIdle / deltaTotal) * 100)).toFixed(1))
    : 0;
  return { name, ghz, percent };
}

function memoryInfo() {
  const total = os.totalmem();
  const free = os.freemem();
  const used = Math.max(total - free, 0);
  return {
    used,
    total,
    percent: total ? Number(((used / total) * 100).toFixed(1)) : 0
  };
}

async function diskInfo(target) {
  const drive = (path.parse(target || process.cwd()).root || 'C:\\');
  try {
    const stats = await fsp.statfs(drive);
    const total = Number(stats.bsize) * Number(stats.blocks);
    const free = Number(stats.bsize) * Number(stats.bfree);
    const used = Math.max(total - free, 0);
    return {
      path: drive.replace(/\\$/, ''),
      used,
      total,
      percent: total ? Number(((used / total) * 100).toFixed(1)) : 0
    };
  } catch (_error) {
    return null;
  }
}

let smiPath = '';

async function resolveSmi() {
  if (smiPath) return smiPath;
  const candidate = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'nvidia-smi.exe');
  const output = await run(candidate, ['--query-gpu=name', '--format=csv,noheader'], 2500);
  if (output) {
    smiPath = candidate;
    return smiPath;
  }
  const onPath = await run('nvidia-smi', ['--query-gpu=name', '--format=csv,noheader'], 2500);
  if (onPath) {
    smiPath = 'nvidia-smi';
    return smiPath;
  }
  return '';
}

function shortGpuName(name) {
  return String(name || '')
    .replace(/^(NVIDIA|AMD|Intel)\s+(GeForce|Radeon|Arc)?\s*/i, '')
    .trim();
}

async function gpuInfo() {
  const exe = await resolveSmi();
  if (!exe) return null;
  const output = await run(exe, [
    '--query-gpu=name,memory.used,memory.total,temperature.gpu,power.draw,driver_version',
    '--format=csv,noheader,nounits'
  ], 4000);
  if (!output) return null;

  const first = output.split(/\r?\n/)[0] || '';
  const [name, used, total, temperature, power, driver] = first.split(',').map(part => part.trim());
  const totalMiB = Number(total);
  const usedMiB = Number(used);
  if (!Number.isFinite(totalMiB) || totalMiB <= 0 || !Number.isFinite(usedMiB)) return null;

  const percent = Number(((usedMiB / totalMiB) * 100).toFixed(1));
  return {
    name,
    shortName: shortGpuName(name),
    used: usedMiB * MIB,
    total: totalMiB * MIB,
    percent,
    temperature: Number.isFinite(Number(temperature)) ? Number(temperature) : null,
    power: Number.isFinite(Number(power)) ? Number(power) : null,
    driver: driver && driver !== '[N/A]' ? driver : ''
  };
}

/** PyTorch's reservation is only visible from inside ComfyUI. */
async function pytorchInfo(port) {
  if (!port) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 900);
  try {
    const response = await fetch(`http://127.0.0.1:${port}/system_stats`, { signal: controller.signal });
    if (!response.ok) return null;
    const payload = await response.json();
    const device = (payload.devices || [])[0];
    if (!device || !device.torch_vram_total) return null;
    return { reserved: Number(device.torch_vram_total) || 0, total: Number(device.vram_total) || 0 };
  } catch (_error) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Versions of the runtime ComfyUI actually uses. One Python start gives torch,
 * CUDA and cuDNN together, and the result is cached: the dashboard polls every
 * five seconds, and spawning an interpreter that often would be silly.
 */
const RUNTIME_TTL_MS = 5 * 60 * 1000;
let runtimeCache = { at: 0, value: null };

const PROBE = [
  'import json, sys',
  'data = {"python": sys.version.split()[0]}',
  'try:',
  '    import torch',
  '    data["torch"] = torch.__version__',
  '    data["cuda"] = torch.version.cuda or ""',
  '    data["cudnn"] = str(torch.backends.cudnn.version() or "")',
  'except Exception:',
  '    pass',
  'try:',
  '    from importlib.metadata import version',
  '    data["transformers"] = version("transformers")',
  'except Exception:',
  '    pass',
  'print(json.dumps(data))'
].join('\n');

async function runtimeInfo(comfyDir) {
  if (runtimeCache.value && Date.now() - runtimeCache.at < RUNTIME_TTL_MS) return runtimeCache.value;

  const fsSync = require('fs');
  const environment = require('./environment.cjs');
  const python = environment.resolvePython(comfyDir, {}, fsSync).executable;
  const git = environment.resolveGit(comfyDir, {}, fsSync, process.env).executable;
  const comfySource = path.join(comfyDir || '', 'ComfyUI');

  const [probe, comfyVersion, gitVersion] = await Promise.all([
    python ? run(python, ['-c', PROBE], 20000) : null,
    git ? run(git, ['-C', comfySource, 'rev-parse', '--short=8', 'HEAD'], 8000) : null,
    git ? run(git, ['--version'], 5000) : null
  ]);

  let parsed = {};
  try { parsed = probe ? JSON.parse(probe) : {}; } catch (_error) { parsed = {}; }

  const runtime = {
    python: parsed.python || null,
    torch: parsed.torch || null,
    cuda: parsed.cuda || null,
    cudnn: parsed.cudnn || null,
    transformers: parsed.transformers || null,
    comfy: comfyVersion || null,
    git: gitVersion ? gitVersion.replace(/^git version\s+/i, '').split('.windows')[0] : null
  };
  // A missing interpreter is a setup problem, not a transient one: cache it too
  // but retry sooner so installing Python shows up without a restart.
  runtimeCache = { at: Date.now(), value: runtime };
  return runtime;
}

async function collect({ comfyDir, port, comfyRunning } = {}) {
  const [gpu, disk, cpu] = await Promise.all([
    gpuInfo(),
    diskInfo(comfyDir),
    cpuInfo()
  ]);
  const pytorch = comfyRunning ? await pytorchInfo(port) : null;
  const runtime = await runtimeInfo(comfyDir);
  return {
    ok: true,
    at: new Date().toISOString(),
    cpu,
    memory: memoryInfo(),
    disk,
    gpu,
    pytorch,
    runtime
  };
}

module.exports = { collect, cpuInfo, memoryInfo, diskInfo, gpuInfo, pytorchInfo, runtimeInfo };
