"""Map alert host IPs to scenario-independent host roles using the official server_configs.

Role = the host's config key (e.g. intranet_server, webserver, mail), except hosts in group 'ext_mail',
whose keys are person-specific (e.g. 'davey_mail') and would identify the scenario -> role 'ext_mail'.
IPs are used only for this lookup and are never emitted as features.
"""
import os

import yaml

UNMAPPED = "unmapped"


def role_of(key, entry):
    if "ext_mail" in (entry.get("groups") or []):
        return "ext_mail"
    return key.replace("-", "_")


def load_ip_roles(server_configs_dir, scenario):
    with open(os.path.join(server_configs_dir, f"{scenario}.yaml")) as fh:
        cfg = yaml.safe_load(fh)
    roles = {}
    for key, entry in cfg.items():
        for ip in entry.get("ipv4_addresses") or []:
            r = role_of(key, entry)
            if roles.get(ip, r) != r:
                raise ValueError(f"{scenario}: IP {ip} maps to two roles")
            roles[ip] = r
    return roles
