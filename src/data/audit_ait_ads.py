"""Streaming audit of the AIT Alert Data Set (AIT-ADS).

Reads every <scenario>_{wazuh,aminer}.json line by line (JSONL), never holding a file in memory,
and writes aggregate statistics only. Read-only with respect to data/raw/.

Alert time follows the official analyze.py of github.com/ait-aecid/alert-data-set:
  Wazuh : data.timestamp -> predecoder.timestamp (year 2022 assumed, UTC) -> timestamp parsed from full_log
  AMiner: LogData.DetectionTimestamp[-1]
Phases are matched to labels.csv intervals as half-open [start, end), as in attacktimes.get_phase.

Usage: python -I src/data/audit_ait_ads.py data/raw/ait_ads reports results
"""
import csv
import hashlib
import json
import os
import sys
from collections import Counter, defaultdict
from concurrent.futures import ProcessPoolExecutor
from datetime import datetime, timezone

UTC = timezone.utc
OUTSIDE = "__outside_labelled_intervals__"


def _syslog(line):
    return datetime.strptime("2022 " + line[:15], "%Y %b %d %H:%M:%S").replace(tzinfo=UTC)


def _audit(line):
    return datetime.fromtimestamp(int(line.split(" ")[1].split(".")[0][10:]), UTC)


def _exim(line):
    p = line.split(" ")
    return datetime.strptime(p[0] + " " + p[1], "%Y-%m-%d %H:%M:%S").replace(tzinfo=UTC)


def _access(line):
    p = line.split(" ")
    if p[3][0] == "[":
        return datetime.strptime(p[3][1:] + " " + p[4][:-1], "%d/%b/%Y:%H:%M:%S %z")
    return datetime.strptime(p[4][1:] + " " + p[5][:-1], "%d/%b/%Y:%H:%M:%S %z")


def _error(line):
    return datetime.strptime(line[5:32], "%b %d %H:%M:%S.%f %Y").replace(tzinfo=UTC)


def _eve(line):
    return datetime.strptime(line[14:45], "%Y-%m-%dT%H:%M:%S.%f%z")


def _fast(line):
    return datetime.strptime(line[:26], "%m/%d/%Y-%H:%M:%S.%f").replace(tzinfo=UTC)


# Subset of the official timestampExtractor table, keyed the same way as analyze.py.
EXTRACTORS = {
    "/audit.log": _audit, "/auth.log": _syslog, "/mail.log": _syslog, "/mail.info": _syslog,
    "/mail.warn": _syslog, "/messages": _syslog, "/daemon.log": _syslog, "logs/syslog": _syslog,
    "/user.log": _syslog, "/kern.log": _syslog, "/dnsmasq.log": _syslog, "/mainlog": _exim,
    "/openvpn.log": _exim, "-access.log": _access, "/access.log": _access,
    "/other_vhosts_access.log": _access, "-error.log": _error, "/error.log": _error,
    "/eve.json": _eve, "/fast.log": _fast,
}


def extractor_key(location):
    f = location.split("/")[-1]
    if f.endswith("-access.log"):
        return "-access.log"
    if f.endswith("-error.log"):
        return "-error.log"
    if f.endswith("syslog"):
        return "logs/syslog"
    return "/" + f


def load_labels(path):
    labels = defaultdict(list)
    with open(path, newline="") as fh:
        for r in csv.DictReader(fh):
            labels[r["scenario"]].append((r["attack"], float(r["start"]), float(r["end"])))
    return labels


def phases_at(intervals, t):
    return [a for a, s, e in intervals if s <= t < e]


def wazuh_time(j):
    """Return (official_epoch, branch_name)."""
    d = j.get("data")
    if isinstance(d, dict) and "timestamp" in d:
        return datetime.strptime(d["timestamp"], "%Y-%m-%dT%H:%M:%S.%f%z").replace(tzinfo=UTC).timestamp(), "data.timestamp"
    pre = j.get("predecoder", {})
    if "timestamp" in pre:
        ts = pre["timestamp"]
        if "/" in ts:
            return datetime.strptime(ts, "%m/%d/%Y-%H:%M:%S.%f").replace(tzinfo=UTC).timestamp(), "predecoder.fast"
        return _syslog(ts).timestamp(), "predecoder.syslog"
    key = extractor_key(j["location"])
    return EXTRACTORS[key](j["full_log"]).timestamp(), "full_log:" + key


def audit_file(args):
    path, scenario, source, intervals = args
    s = Counter()                    # scalar counters
    present = Counter()              # field presence
    branch = Counter()               # time-source branch
    diff_bucket = Counter()          # (branch, bucket) of @timestamp - official
    tz_offsets = Counter()
    step_counts = Counter()          # (step, subsource)
    step_types = Counter()           # (step, subsource, alert_type)
    step_hosts = defaultdict(set)
    step_first, step_last = {}, {}
    phase_disagree = Counter()       # official phase vs @timestamp phase
    training_mode = Counter()
    seen_line, seen_id, seen_sem = set(), set(), set()
    tmin, tmax = float("inf"), float("-inf")

    with open(path, "rb") as fh:
        for raw in fh:
            s["lines"] += 1
            if not raw.strip():
                s["blank_lines"] += 1
                continue
            h = hashlib.blake2b(raw.rstrip(b"\r\n"), digest_size=8).digest()
            if h in seen_line:
                s["exact_duplicate_lines"] += 1
            seen_line.add(h)
            try:
                j = json.loads(raw)
            except ValueError:
                s["json_errors"] += 1
                continue
            if source == "wazuh":
                if b"The average number" in raw:
                    s["skipped_average_number_alerts"] += 1   # analyze.py skips these
                    continue
                rule = j.get("rule", {})
                for f in ("@timestamp", "id", "location", "full_log", "predecoder", "data", "decoder"):
                    present[f] += f in j
                for f in ("id", "description", "level", "groups", "mitre"):
                    present["rule." + f] += f in rule
                for f in ("ip", "name", "id"):
                    present["agent." + f] += f in j.get("agent", {})
                desc = rule.get("description", "?")
                sub = "suricata" if desc.startswith("Suricata: ") else "wazuh"
                atype = f"{sub}|{rule.get('id', '?')}|{desc}"
                host = j.get("agent", {}).get("ip", "?")
                try:
                    t, br = wazuh_time(j)
                except (KeyError, ValueError, IndexError) as e:
                    s["official_time_unparsable"] += 1
                    branch["unparsable:" + type(e).__name__] += 1
                    continue
                branch[br] += 1
                if br.startswith("full_log:-access") or br == "full_log:/access.log" or br.endswith("other_vhosts_access.log"):
                    tz_offsets[j["full_log"].split("]")[0][-5:]] += 1
                if "id" in j:
                    if j["id"] in seen_id:
                        s["duplicate_wazuh_id"] += 1
                    seen_id.add(j["id"])
                # content duplicate: identical record apart from Wazuh's per-ingest id and firing counter
                k = {key: v for key, v in j.items() if key != "id"}
                k["rule"] = {key: v for key, v in rule.items() if key != "firedtimes"}
                sem = hashlib.blake2b(json.dumps(k, sort_keys=True).encode(), digest_size=8).digest()
                if sem in seen_sem:
                    s["duplicate_time_rule_host_log"] += 1
                seen_sem.add(sem)
                at = j.get("@timestamp")
                if at:
                    try:
                        ta = datetime.strptime(at, "%Y-%m-%dT%H:%M:%S.%fZ").replace(tzinfo=UTC).timestamp()
                        d = ta - t
                        b = ("eq(<1s)" if abs(d) < 1 else "<60s" if abs(d) < 60 else
                             "exact_hours" if abs(d) % 3600 < 1 else ">=60s_other")
                        diff_bucket[(br, b)] += 1
                        if b != "eq(<1s)":
                            s["max_abs_atts_minus_official_s"] = max(s["max_abs_atts_minus_official_s"], int(abs(d)))
                        po, pa = phases_at(intervals, t), phases_at(intervals, ta)
                        if po != pa:
                            phase_disagree[(po[0] if po else OUTSIDE, pa[0] if pa else OUTSIDE)] += 1
                    except ValueError:
                        s["@timestamp_unparsable"] += 1
            else:
                ac, ld = j.get("AnalysisComponent", {}), j.get("LogData", {})
                for f in ("AnalysisComponentName", "AnalysisComponentType", "AnalysisComponentIdentifier", "TrainingMode"):
                    present["AnalysisComponent." + f] += f in ac
                for f in ("Timestamps", "DetectionTimestamp", "RawLogData", "LogResources"):
                    present["LogData." + f] += f in ld
                present["AMiner.ID"] += "ID" in j.get("AMiner", {})
                training_mode[str(ac.get("TrainingMode"))] += 1
                sub = "aminer"
                atype = f"aminer|{ac.get('AnalysisComponentType', '?')}|{ac.get('AnalysisComponentName', '?')}"
                host = j.get("AMiner", {}).get("ID", "?")
                try:
                    t = float(ld["DetectionTimestamp"][-1])
                except (KeyError, IndexError, TypeError, ValueError):
                    s["official_time_unparsable"] += 1
                    continue
                branch["DetectionTimestamp[-1]"] += 1
                if len(ld.get("DetectionTimestamp", [])) > 1:
                    s["multi_detection_timestamps"] += 1
                ts = ld.get("Timestamps") or []
                if ts:
                    d = float(ts[-1]) - t
                    diff_bucket[("Timestamps[-1]-Detection", "eq(<1s)" if abs(d) < 1 else "<60s" if abs(d) < 60 else ">=60s")] += 1
                sem = (int(t), atype, host, hashlib.blake2b(str(ld.get("RawLogData")).encode(), digest_size=8).digest())
                if sem in seen_sem:
                    s["duplicate_time_rule_host_log"] += 1
                seen_sem.add(sem)

            s["alerts"] += 1
            tmin, tmax = min(tmin, t), max(tmax, t)
            ph = phases_at(intervals, t)
            if len(ph) > 1:
                s["alerts_in_overlapping_intervals"] += 1
            step = ph[0] if ph else OUTSIDE
            step_counts[(step, sub)] += 1
            step_types[(step, sub, atype)] += 1
            step_hosts[step].add(host)
            step_first[step] = min(step_first.get(step, t), t)
            step_last[step] = max(step_last.get(step, t), t)

    return {
        "path": os.path.basename(path), "scenario": scenario, "source": source,
        "bytes": os.path.getsize(path), "scalars": dict(s), "present": dict(present),
        "branch": dict(branch), "diff_bucket": {"|".join(k): v for k, v in diff_bucket.items()},
        "tz_offsets": dict(tz_offsets), "training_mode": dict(training_mode),
        "phase_disagree": {"->".join(k): v for k, v in phase_disagree.items()},
        "tmin": tmin, "tmax": tmax,
        "step_counts": [[*k, v] for k, v in step_counts.items()],
        "step_types": [[*k, v] for k, v in step_types.items()],
        "step_hosts": {k: sorted(v) for k, v in step_hosts.items()},
        "step_first": step_first, "step_last": step_last,
    }


def main(raw_dir, reports_dir, results_dir):
    labels = load_labels(os.path.join(raw_dir, "labels.csv"))
    jobs = [(os.path.join(raw_dir, f"{sc}_{src}.json"), sc, src, labels[sc])
            for sc in sorted(labels) for src in ("wazuh", "aminer")]
    with ProcessPoolExecutor(max_workers=4) as ex:
        results = list(ex.map(audit_file, jobs))

    os.makedirs(results_dir, exist_ok=True)
    with open(os.path.join(results_dir, "audit_raw_summary.json"), "w") as fh:
        json.dump([{k: v for k, v in r.items() if k != "step_types"} for r in results], fh, indent=1)

    # Per (scenario, attack step) statistics.
    by = defaultdict(Counter)
    hosts, first, last = defaultdict(set), {}, {}
    ntypes = defaultdict(set)
    for r in results:
        sc = r["scenario"]
        for step, sub, n in r["step_counts"]:
            by[(sc, step)][sub] += n
        for step, sub, at, n in r["step_types"]:
            ntypes[(sc, step)].add(at)
        for step, hs in r["step_hosts"].items():
            hosts[(sc, step)].update(hs)
        for step, t in r["step_first"].items():
            first[(sc, step)] = min(first.get((sc, step), t), t)
        for step, t in r["step_last"].items():
            last[(sc, step)] = max(last.get((sc, step), t), t)

    rows = []
    for sc in sorted(labels):
        chron = sorted(labels[sc], key=lambda x: x[1])
        for rank, (a, st, en) in enumerate(chron, 1):
            c = by[(sc, a)]
            rows.append({
                "scenario": sc, "attack_step": a, "csv_order": [x[0] for x in labels[sc]].index(a) + 1,
                "chronological_order": rank, "start_epoch": st, "end_epoch": en,
                "start_utc": datetime.fromtimestamp(st, UTC).isoformat(), "end_utc": datetime.fromtimestamp(en, UTC).isoformat(),
                "duration_s": en - st, "wazuh_alerts": c["wazuh"], "suricata_alerts": c["suricata"],
                "aminer_alerts": c["aminer"], "total_alerts": sum(c.values()),
                "distinct_alert_types": len(ntypes[(sc, a)]), "distinct_hosts": len(hosts[(sc, a)]),
                "first_alert_offset_s": round(first[(sc, a)] - st, 3) if (sc, a) in first else "",
                "last_alert_offset_from_end_s": round(en - last[(sc, a)], 3) if (sc, a) in last else "",
            })
        c = by[(sc, OUTSIDE)]
        rows.append({"scenario": sc, "attack_step": OUTSIDE, "wazuh_alerts": c["wazuh"], "suricata_alerts": c["suricata"],
                     "aminer_alerts": c["aminer"], "total_alerts": sum(c.values()),
                     "distinct_alert_types": len(ntypes[(sc, OUTSIDE)]), "distinct_hosts": len(hosts[(sc, OUTSIDE)])})
    os.makedirs(reports_dir, exist_ok=True)
    with open(os.path.join(reports_dir, "dataset_statistics.csv"), "w", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=list(rows[0].keys()))
        w.writeheader()
        w.writerows(rows)

    # Alert types per step, pooled across files, with the count of the same type outside any interval.
    outside = Counter()
    typ = Counter()
    for r in results:
        for step, sub, at, n in r["step_types"]:
            if step == OUTSIDE:
                outside[(r["scenario"], at)] += n
            else:
                typ[(r["scenario"], step, at)] += n
    with open(os.path.join(results_dir, "alert_types_by_step.csv"), "w", newline="") as fh:
        w = csv.writer(fh)
        w.writerow(["scenario", "attack_step", "source", "rule_id_or_component", "description", "count", "same_type_outside_intervals"])
        for (sc, step, at), n in sorted(typ.items(), key=lambda x: (x[0][0], x[0][1], -x[1])):
            src, rid, desc = at.split("|", 2)
            w.writerow([sc, step, src, rid, desc, n, outside[(sc, at)]])
    print("done:", len(results), "files")


if __name__ == "__main__":
    main(*sys.argv[1:4])
