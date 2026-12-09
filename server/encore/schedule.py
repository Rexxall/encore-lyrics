"""When background (playlist) jobs may run. Videos the user opens always run.

mode: "paused" | "night" (01:00–07:00) | "idle" (no keyboard/mouse for 10 min and memory pressure normal)
      | "night_or_idle" | "always"
Whatever the mode, nothing starts while macOS reports memory pressure above normal.
"""
import json
import re
import subprocess
import time

from .config import CACHE

FILE = CACHE / "batch_mode.json"
MODES = ("paused", "night", "idle", "night_or_idle", "always")
NIGHT = (1, 7)
IDLE_MIN = 10


def get():
    try:
        m = json.loads(FILE.read_text()).get("mode")
        return m if m in MODES else "night_or_idle"
    except Exception:
        return "night_or_idle"


def set_mode(m):
    if m not in MODES:
        raise ValueError(m)
    FILE.parent.mkdir(parents=True, exist_ok=True)
    FILE.write_text(json.dumps({"mode": m, "set_at": time.time()}))


def memory_ok():
    try:  # 1 = normal, 2 = warning, 4 = critical
        return int(subprocess.run(["sysctl", "-n", "kern.memorystatus_vm_pressure_level"],
                                  capture_output=True, text=True, timeout=5).stdout.strip() or 1) <= 1
    except Exception:
        return True


def idle_minutes():
    try:
        out = subprocess.run(["ioreg", "-c", "IOHIDSystem"], capture_output=True, text=True, timeout=5).stdout
        return int(re.search(r'"HIDIdleTime" = (\d+)', out).group(1)) / 1e9 / 60
    except Exception:
        return 0.0


def night():
    h = time.localtime().tm_hour
    return NIGHT[0] <= h < NIGHT[1]


def allowed():
    """-> (may a background job start now?, reason in Chinese)"""
    m = get()
    if m == "paused":
        return False, "已暂停"
    if not memory_ok():
        return False, "内存紧张，等它降下来"
    if m == "always":
        return True, "随时"
    if m in ("night", "night_or_idle") and night():
        return True, "夜里"
    if m in ("idle", "night_or_idle") and idle_minutes() >= IDLE_MIN:
        return True, "电脑空闲"
    return False, {"night": "等到夜里 1 点", "idle": "等电脑空闲 10 分钟", "night_or_idle": "等夜里或电脑空闲"}[m]
