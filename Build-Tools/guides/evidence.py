# Collects the results of the checks into evidence.json, for the topics in docs_trust.py:   python evidence.py <folder with held*.json>
import json, os, re, subprocess, sys, glob
HERE = os.path.dirname(os.path.abspath(__file__)); M = os.path.join(HERE, "..", ".."); F = os.path.join(HERE, "evidence.json")
E = json.load(open(F, encoding="utf-8")) if os.path.exists(F) else {}
E.setdefault("heldout", {"date": "29 December 2026", "runs": {}})
for f in glob.glob(os.path.join(sys.argv[1], "held1-*.json")) if len(sys.argv) > 1 else []:
    k = os.path.basename(f)[6:-5]; g = f.replace("held1-", "held2-")
    if not os.path.exists(g): continue
    a, b = json.load(open(f, encoding="utf-8")), json.load(open(g, encoding="utf-8")); t = {}
    for r in (a, b):
        for kind, v in r["totals"].items():
            for x, n in v.items(): t.setdefault(kind, {}); t[kind][x] = t[kind].get(x, 0) + n
    t["aiMedianS"] = a["aiMedianS"]; t["readByCode"] = a["readByCode"] + b["readByCode"]; E["heldout"]["runs"][k] = t
if "--checks" in sys.argv:
    out = lambda *c, **k: subprocess.run(c, capture_output=True, text=True, encoding="utf-8", errors="replace", **k).stdout
    s = out("node", os.path.join(M, "Build-Tools/tools/security-proof/prove.js"), os.path.join(M, "Service/Source/docs/SECURITY-PROOF.md")); m = re.search(r"security proof: (\d+) as they must be, (\d+) not", s); E["signing"] = {"ok": int(m[1]), "n": int(m[1]) + int(m[2])}
    s = out("node", os.path.join(M, "Build-Tools/tools/recovery-drill/drill.js")); m = re.search(r"recovery drill: (\d+) passed, (\d+) failed", s); E["drill"] = {"ok": int(m[1]), "n": int(m[1]) + int(m[2]), "refused": len(re.findall(r"ok    (?:a backup|an archive)", s)), "date": "29 December 2026"}
    s = out("powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", os.path.join(M, "Server-Kit/Source-Windows/tests/test-check.ps1")); m = re.search(r"check.ps1 tests: (\d+) passed, 0 failed", s); E["wincheck"] = {"faults": int(m[1]) - 1}
    s = out("node", os.path.join(M, "Service/Source/tests/rls-check.test.js")); E["rights"] = {"ok": int(re.search(r"rls-check tests: (\d+) passed", s)[1])}
json.dump(E, open(F, "w", encoding="utf-8", newline="\n"), indent=1); print(json.dumps(E)[:900])
