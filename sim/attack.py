"""attack.py: CyberStage controlled attack SIMULATION (Phase 8).

A deterministic generator of clearly labelled SYNTHETIC security events. It writes one JSON file that the dashboard's
Attack Simulation screen plays back. It does nothing else:

  * no packet is sent, no socket is opened, no process is started, no host is contacted;
  * every address belongs to the IETF documentation ranges (RFC 5737): 198.51.100.0/24 (TEST-NET-2) for the fictitious
    lab and 203.0.113.0/24 (TEST-NET-3) for the simulated attacker, so no event can name a real device;
  * nothing here is, or is derived from, an AIT-ADS record. The three templates follow only the documented case-A
    action ORDERS (reports/attack_label_mapping.md §2.1) and the documented tool per action (§2); event contents are
    invented, illustrative and labelled "simulation".

The output is never an input to the research model (models/rf_recency_v1). Its features are counts of the real
AIT-ADS alert types seen in training; synthetic events would have to copy those types per action, i.e. encode the label,
which would make any prediction circular (reports/phase8_command_platform.md §9).

Usage:
  python sim/attack.py                 # writes app/sim/attack_simulation.v1.json
  python sim/attack.py --check         # exit 1 if that file differs from a fresh generation
"""
import argparse
import json
import random
import sys
from pathlib import Path

SCHEMA = "cyberstage.sim.v1"
SEED = 2040
ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "app" / "sim" / "attack_simulation.v1.json"

NOTICE = ("SIMULATED DATA. Synthetic events from sim/attack.py for a fictitious lab on documentation-only addresses "
          "(RFC 5737). Not AIT-ADS telemetry, not observed traffic, and never an input to the research model.")

ATTACKER = "203.0.113.66"
WEB, DNS, MAIL, FILES, ADMIN = "198.51.100.20", "198.51.100.2", "198.51.100.25", "198.51.100.30", "198.51.100.5"
EMPLOYEES = [f"198.51.100.{i}" for i in range(50, 58)]
HOSTS = [
    {"ip": ATTACKER, "name": "sim-attacker", "role": "Simulated attacker (outside the lab)", "zone": "external"},
    {"ip": WEB, "name": "sim-web-01", "role": "Intranet WordPress server", "zone": "lab"},
    {"ip": DNS, "name": "sim-dns-01", "role": "DNS server", "zone": "lab"},
    {"ip": MAIL, "name": "sim-mail-01", "role": "Mail server", "zone": "lab"},
    {"ip": FILES, "name": "sim-files-01", "role": "File server", "zone": "lab"},
    {"ip": ADMIN, "name": "sim-admin-01", "role": "Administrator workstation", "zone": "lab"},
    *({"ip": ip, "name": f"sim-ws-{ip.rsplit('.', 1)[1]}", "role": "Employee workstation", "zone": "lab"} for ip in EMPLOYEES),
]

# documented case-A action orders, reports/attack_label_mapping.md §2.1 (sim/test_attack.py parses that table)
BASIC = ["network_scans", "service_scans", "wpscan", "dirb", "webshell", "cracking", "reverse_shell", "privilege_escalation"]
DIRB_FIRST = ["network_scans", "service_scans", "dirb", "wpscan", "webshell", "cracking", "reverse_shell", "privilege_escalation"]
TEMPLATES = [
    {"key": "order-a", "title": "Web intrusion, WordPress scan first", "order": BASIC,
     "modelled_on": ["fox", "harrison", "shaw", "wardbeck"]},
    {"key": "order-b", "title": "Web intrusion, directory scan first", "order": DIRB_FIRST,
     "modelled_on": ["russellmitchell", "santos", "wilson"]},
    {"key": "order-c", "title": "Web intrusion without password cracking", "order": [a for a in DIRB_FIRST if a != "cracking"],
     "modelled_on": ["wheeler"]},
]
SOURCE = "reports/attack_label_mapping.md §2.1 (action order), §2 (tool per action)"
STAGE_OF = {"network_scans": "RECON", "service_scans": "RECON", "wpscan": "RECON", "dirb": "RECON",
            "webshell": "INITIAL_ACCESS", "cracking": "CREDENTIAL_ACCESS", "reverse_shell": "EXECUTION",
            "privilege_escalation": "PRIV_ESC"}
DURATION = {"network_scans": 150, "service_scans": 210, "wpscan": 240, "dirb": 300, "webshell": 120,
            "cracking": 540, "reverse_shell": 150, "privilege_escalation": 240}
NOTE = {
    "network_scans": "Host discovery across the lab subnet (documented tool: nmap).",
    "service_scans": "Port and service-version scan of the web server (documented tool: nmap).",
    "wpscan": "WordPress vulnerability scan (documented tool: WPScan).",
    "dirb": "Wordlist guessing of hidden web paths (documented tool: dirb).",
    "webshell": "PHP web shell uploaded through the vulnerable wpDiscuz plugin (documented: CVE-2020-24186).",
    "cracking": "Offline password cracking on the attacker's own machine (documented tool: John the Ripper). "
                "It leaves few victim-side traces (attack_label_mapping §2), so the lab records nothing.",
    "reverse_shell": "The web shell opens a reverse shell from the web server to the attacker.",
    "privilege_escalation": "su to a local user with a cracked password, then sudo to root (documented: su, sudo).",
}
WP_PATHS = ["/wp-json/", "/wp-json/wp/v2/users", "/readme.html", "/wp-login.php", "/xmlrpc.php", "/wp-cron.php",
            "/wp-content/plugins/wpdiscuz/readme.txt", "/wp-content/plugins/akismet/readme.txt",
            "/wp-content/themes/twentytwenty/style.css", "/wp-includes/js/jquery/jquery.js", "/feed/", "/?author=1"]
WORDLIST = ["admin", "backup", "old", "test", "dev", "images", "uploads", "config", "db", "files", "private", "tmp",
            "cgi-bin", "server-status", "phpmyadmin", "panel", "login", "logs", "secret", "data", "api", "v1", "include",
            "scripts", "static", "assets", "download", "docs", "staff", "portal", "intranet", "mail", "stats", "js",
            "css", "media", "archive", "cache", "install", "setup"]
INTRANET = ["/", "/news/", "/team/", "/wp-content/uploads/2022/01/handbook.pdf", "/events/", "/contact/", "/?s=holiday"]
BROWSER_UA = "Mozilla/5.0 (X11; Linux x86_64) Firefox/96.0"
WPSCAN_UA = "WPScan v3.8 (https://wpscan.com/wordpress-security-scanner)"


class Gen:
    def __init__(self, rng):
        self.rng, self.events = rng, []

    def add(self, t, kind, src, dst, summary, proto=None, dport=None, **fields):
        self.events.append({"t": round(t, 1), "kind": kind, "src": src, "dst": dst, "proto": proto, "dport": dport,
                            "summary": summary, "fields": fields, "origin": "simulation"})

    def spread(self, t0, t1, n):
        return sorted(self.rng.uniform(t0, t1) for _ in range(n))

    # ---- benign background: the lab's ordinary day, present before, during and after the attack ----
    def background(self, t_end):
        r = self.rng
        for t in self.spread(0, t_end, int(t_end / 22)):
            ws = r.choice(EMPLOYEES)
            if r.random() < 0.55:
                path = r.choice(INTRANET)
                status = 404 if r.random() < 0.03 else 200
                self.add(t, "http.request", ws, WEB, f"GET {path} → {status}", "tcp", 443,
                         method="GET", path=path, status=status, ua=BROWSER_UA)
            elif r.random() < 0.7:
                name = r.choice(["intranet.sim.example", "mail.sim.example", "files.sim.example", "updates.sim.example"])
                self.add(t, "dns.query", ws, DNS, f"DNS A {name}", "udp", 53, name=name)
            else:
                self.add(t, "net.conn", ws, r.choice([MAIL, FILES]), "connection established", "tcp", r.choice([993, 445]),
                         flags="SYN", result="established", direction="internal")
        for t in self.spread(0, t_end, 3):          # routine administration, including a legitimate sudo
            self.add(t, "auth.login", ADMIN, WEB, "SSH login admin → success", "tcp", 22, user="admin", result="success")
            self.add(t + 40, "auth.sudo", WEB, None, "sudo admin → root: systemctl status nginx", user="admin",
                     target="root", cmd="systemctl status nginx", first_time=False, result="success")

    # ---- attack actions: observable effects only, as a lab's sensors could record them ----
    def network_scans(self, t0, t1):
        hosts = [DNS, ADMIN, MAIL, FILES, WEB, *EMPLOYEES, *(f"198.51.100.{i}" for i in (3, 7, 12, 40, 41, 60, 61, 70))]
        for t, ip in zip(self.spread(t0 + 5, t0 + 50, len(hosts)), hosts):   # a sweep is a burst, as scanners send it
            port = self.rng.choice([22, 80, 443])
            live = ip in {h["ip"] for h in HOSTS}
            self.add(t, "net.conn", ATTACKER, ip, f"TCP SYN → {ip}:{port} ({'reply' if live else 'no reply'})", "tcp", port,
                     flags="SYN", result="rst" if live else "no_reply", direction="inbound")

    def service_scans(self, t0, t1):
        ports = [21, 22, 23, 25, 53, 80, 110, 111, 135, 139, 143, 443, 445, 993, 995, 1433, 1723, 3306, 3389, 5432,
                 5900, 6379, 8000, 8080, 8443, 9200]
        open_ = {22: "ssh", 80: "http", 443: "https", 3306: "mysql"}
        times = self.spread(t0 + 5, t0 + 45, len(ports)) + self.spread(t0 + 50, t1, len(open_))
        for t, p in zip(times, ports):
            self.add(t, "net.conn", ATTACKER, WEB, f"TCP SYN → web:{p} ({'open' if p in open_ else 'closed'})", "tcp", p,
                     flags="SYN", result="open" if p in open_ else "closed", direction="inbound")
        for t, (p, svc) in zip(times[len(ports):], open_.items()):
            self.add(t, "net.probe", ATTACKER, WEB, f"service version probe → web:{p} ({svc})", "tcp", p,
                     service=svc, probe="version banner request")

    def wpscan(self, t0, t1):
        for t in self.spread(t0, t1, 34):
            path = self.rng.choice(WP_PATHS)
            status = self.rng.choice([200, 200, 301, 404])
            self.add(t, "http.request", ATTACKER, WEB, f"GET {path} → {status}", "tcp", 443,
                     method="GET", path=path, status=status, ua=WPSCAN_UA)

    def dirb(self, t0, t1):
        for t in self.spread(t0 + 5, t0 + 105, 64):
            word = self.rng.choice(WORDLIST)
            status = 200 if word in ("uploads", "images") else 404
            self.add(t, "http.request", ATTACKER, WEB, f"GET /{word}/ → {status}", "tcp", 443,
                     method="GET", path=f"/{word}/", status=status, ua=BROWSER_UA)

    def webshell(self, t0, t1):
        shell = f"/wp-content/uploads/2022/01/img-{self.rng.randrange(16**6):06x}.php"
        self.add(t0 + 5, "http.request", ATTACKER, WEB, "POST /wp-admin/admin-ajax.php (wmuUploadFiles) → 200", "tcp", 443,
                 method="POST", path="/wp-admin/admin-ajax.php", status=200, ua=BROWSER_UA, action="wmuUploadFiles", upload="img.php")
        for t in self.spread(t0 + 20, t1, 4):
            self.add(t, "http.request", ATTACKER, WEB, f"GET {shell}?cmd=… → 200", "tcp", 443,
                     method="GET", path=shell, query="cmd=<redacted>", status=200, ua=BROWSER_UA)
        self.shell = shell

    def cracking(self, t0, t1):
        pass                                        # offline on the attacker's machine: nothing reaches the lab

    def reverse_shell(self, t0, t1):
        self.add(t0 + 4, "http.request", ATTACKER, WEB, f"GET {self.shell}?cmd=… → 200", "tcp", 443,
                 method="GET", path=self.shell, query="cmd=<redacted>", status=200, ua=BROWSER_UA)
        self.add(t0 + 5, "proc.exec", WEB, None, "www-data started /bin/sh (parent: php-fpm)",
                 user="www-data", parent="php-fpm", cmd="/bin/sh -i")
        self.add(t0 + 6, "net.conn", WEB, ATTACKER, f"TCP → {ATTACKER}:4444 (outbound, established)", "tcp", 4444,
                 flags="SYN", result="established", direction="outbound")
        for t in self.spread(t0 + 10, t1, 5):
            self.add(t, "proc.exec", WEB, None, "www-data ran a shell command", user="www-data", parent="sh", cmd="<redacted>")

    def privilege_escalation(self, t0, t1):
        self.add(t0 + 8, "auth.su", WEB, None, "su www-data → alice: success", user="www-data", target="alice", result="success")
        self.add(t0 + 70, "auth.sudo", WEB, None, "sudo alice → root: /bin/bash (first time)", user="alice", target="root",
                 cmd="/bin/bash", first_time=True, result="success")
        self.add(t0 + 75, "proc.exec", WEB, None, "root started /bin/bash (parent: sudo)", user="root", parent="sudo", cmd="/bin/bash")


def template(tpl, seed):
    rng = random.Random(f"{seed}:{tpl['key']}")
    g = Gen(rng)
    t, script = 300.0, []                         # five quiet minutes before the attack starts
    for action in tpl["order"]:
        t0, t1 = t, t + DURATION[action]
        getattr(g, action)(t0, t1)
        script.append({"step": action, "stage": STAGE_OF[action], "t0": round(t0, 1), "t1": round(t1, 1), "note": NOTE[action]})
        t = t1 + rng.uniform(60, 180)
    end = round(t + 300, 1)
    g.background(end)
    g.events.sort(key=lambda e: e["t"])
    for i, e in enumerate(g.events):
        e["id"] = f"{tpl['key']}-{i:04d}"
    return {**tpl, "source": SOURCE, "duration_s": end, "script": script, "events": g.events}


def generate(seed=SEED):
    return {"schema": SCHEMA, "synthetic": True, "generator": "sim/attack.py", "seed": seed, "notice": NOTICE,
            "lab": {"subnet": "198.51.100.0/24", "external": "203.0.113.0/24", "hosts": HOSTS},
            "templates": [template(t, seed) for t in TEMPLATES]}


def dumps(doc):
    return json.dumps(doc, ensure_ascii=False, separators=(",", ":"), sort_keys=True) + "\n"


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--check", action="store_true", help="verify the committed file instead of writing it")
    args = ap.parse_args(argv)
    text = dumps(generate())
    if args.check:
        ok = OUT.exists() and OUT.read_text(encoding="utf-8") == text
        print("up to date" if ok else f"{OUT} differs from sim/attack.py; regenerate it")
        return 0 if ok else 1
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(text, encoding="utf-8")
    print(f"wrote {OUT.relative_to(ROOT)} ({len(text)} bytes)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
