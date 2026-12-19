"""Stage 4.6.6: docs/api.md matches the code -- routes, every error code the backend can emit, every warning code."""
import ast
import os
import re

from src.backend.app import create_app
from src.backend.settings import load_settings
from src.data.labels import ROOT

DOC = os.path.join(ROOT, "docs", "api.md")
CODE = re.compile(r"[a-z]+(_[a-z]+)+")
RAISERS = {"error", "StoreError", "RequestError", "JobError", "IntegrityError", "OverlayError", "verify_before"}


def read(rel):
    with open(os.path.join(ROOT, rel)) as fh:
        return fh.read()


def section(title):
    """Lines of the doc section starting at '## <title>' up to the next '## '."""
    text = read("docs/api.md").split("\n## ")
    (body,) = [s for s in text if s.startswith(title)]
    return body.splitlines()


def first_column_codes(title):
    return {m.group(1) for l in section(title) if (m := re.match(r"\| `([a-z_.:<>]+)` \|", l))}


def _constants(node):
    """String constants in an expression, skipping comparison operands (e.g. the test of a conditional) and
    dictionary keys (subscripts, .get(...))."""
    if isinstance(node, (ast.Compare, ast.Subscript)) or \
            isinstance(node, ast.Call) and getattr(node.func, "attr", None) == "get":
        return
    if isinstance(node, ast.Constant) and isinstance(node.value, str):
        yield node.value
    for child in ast.iter_child_nodes(node):
        yield from _constants(child)


def emitted_codes():
    """Every error code handed to an error constructor/helper, assigned to a local `code`, or stored as
    {"code": ...} in src/backend (and src/range/api.py, mounted on the same app)."""
    out = set()
    files = [f"src/backend/{f}" for f in sorted(os.listdir(os.path.join(ROOT, "src", "backend"))) if f.endswith(".py")]
    for rel in files + ["src/range/api.py"]:                    # Phase 12: the range routes mounted on the same app
        tree = ast.parse(read(rel))
        for n in ast.walk(tree):
            if isinstance(n, ast.Call):
                name = n.func.id if isinstance(n.func, ast.Name) else getattr(n.func, "attr", None)
                if name in RAISERS:
                    for a in [*n.args, *(k.value for k in n.keywords)]:
                        out |= {c for c in _constants(a) if CODE.fullmatch(c)}
                        for c in ast.walk(a):
                            if isinstance(c, ast.JoinedStr) and any(isinstance(v, ast.Constant)
                                                                    and v.value == "_lost_on_restart" for v in c.values):
                                out |= {"session_lost_on_restart", "job_lost_on_restart"}
            if isinstance(n, ast.Assign) and any(isinstance(t, ast.Name) and t.id == "code" for t in n.targets):
                out |= {c for c in _constants(n.value) if CODE.fullmatch(c)}
            if isinstance(n, ast.Dict):
                for k, v in zip(n.keys, n.values):
                    if isinstance(k, ast.Constant) and k.value == "code" and isinstance(v, ast.Constant) \
                            and CODE.fullmatch(v.value):
                        out.add(v.value)
    return out


def test_endpoint_table_equals_the_registered_routes():
    app = create_app(load_settings())
    routes = {(m, r.path) for r in app.routes for m in r.methods if m != "HEAD"}
    doc = {(m.group(1), m.group(2)) for l in section("Endpoints")
           if (m := re.match(r"\| (GET|POST|DELETE|PUT|PATCH) \| `([^`]+)` \|", l))}
    assert doc == routes and len(doc) == 16             # Stage 4.8.0 added /activity; Phase 12 the two read-only /range routes; expo /alerts


def test_documented_error_codes_equal_the_codes_the_backend_can_emit():
    documented = first_column_codes("Error codes (HTTP)") | first_column_codes("Error codes (jobs)")
    assert documented == emitted_codes()


def test_backend_warning_codes_are_documented():
    in_code = set(re.findall(r'"(backend\.[a-z_]+)"', read("src/backend/service.py")))
    assert first_column_codes("Warning codes") & {c for c in first_column_codes("Warning codes")
                                                  if c.startswith("backend.")} == in_code and len(in_code) == 4   # Phase 11: + insufficient_history


def test_predictor_warning_codes_are_documented():
    src = read("src/predict/predictor.py")
    in_code = set(re.findall(r'"code": "([a-z_]+)"', src))
    assert 'f"detector_not_observed:{s}"' in src
    doc = {c for c in first_column_codes("Warning codes") if not c.startswith("backend.")}
    assert doc == in_code | {"detector_not_observed:<source>"}


def test_documented_limits_match_the_committed_settings():
    s, text = load_settings(), read("docs/api.md")
    assert s.max_body_bytes == 64 * 1024 and "64 KiB" in text
    assert s.max_taus_per_timeline == 500 and "1–500" in text
    assert (s.idle_ttl_s, s.job_result_ttl_s) == (3600, 3600) and "`idle_ttl_s` (1 h)" in text
    assert s.evaluation_overlay is False and "off unless `evaluation_overlay: true`" in text
