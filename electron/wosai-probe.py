"""Read-only compatibility probe, executed by the ComfyUI Python selected in WOSAI Launcher."""
from __future__ import annotations

import importlib.util
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
mode, comfy_root, *node_paths = sys.argv[1:]
sys.argv = [sys.argv[0], "--cpu"]
root_path = Path(comfy_root).resolve()
sys.path.insert(0, str(root_path))
if sys.version_info < (3, 9):
    raise RuntimeError("Python 3.9 or newer is required")

if mode == "nodes":
    root = Path(node_paths[0]).resolve()
    # WOSAI-ComfyUI imports its sibling packages (``wosai_core``) as top-level
    # modules, so the package directory itself has to be importable too.
    sys.path.insert(0, str(root))
    spec = importlib.util.spec_from_file_location(
        "vlauncher_wosai_nodes_probe",
        root / "__init__.py",
        submodule_search_locations=[str(root)],
    )
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)

    mapping = getattr(module, "NODE_CLASS_MAPPINGS", None)
    if not isinstance(mapping, dict) or not mapping:
        raise RuntimeError("WOSAI-ComfyUI registered no nodes")
    if any(not isinstance(name, str) or not name for name in mapping):
        raise RuntimeError("WOSAI-ComfyUI registered an invalid node id")
    print(json.dumps({"ok": True, "nodes": sorted(mapping)}, ensure_ascii=False))
elif mode == "environment":
    if not (root_path / "main.py").exists() and not (root_path / "comfy").is_dir():
        raise RuntimeError("The selected directory is not a ComfyUI installation")
    print(json.dumps({"ok": True, "python": sys.version.split()[0]}, ensure_ascii=False))
else:
    raise RuntimeError("Unknown probe mode")