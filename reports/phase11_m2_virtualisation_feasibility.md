# Phase 11, M2: UTM versus VMware Fusion, feasibility research

**Date:** 2026-12-18. **Scope:** documentation and non-invasive research only, as approved. No software was installed,
no VM was created, and nothing was downloaded. Every statement below is marked as **sourced** (public documentation or
a reputable report, linked in the Sources section) or as **to measure in the M3 spike** (cannot be known without
installing).

**Host:** MacBook Air, Apple M4 (10 cores), 16 GB RAM, macOS 27.2.1, internal disk 228 GiB with 27 GiB available on
the day of writing (`df -h /`). The audit recorded 21 GiB on 2026-12-17.

## Summary

| Criterion | UTM (QEMU backend) | VMware Fusion Pro 13.x | Edge |
|---|---|---|---|
| Apple Silicon compatibility | Native app, macOS 11.3 or later; hardware-accelerated (Hypervisor.framework) for Arm guests. Sourced. | Native on Apple Silicon; needs a Mac that runs macOS 13 or later. Sourced. **macOS 27 support is not confirmed** in any source found. To verify before install. | UTM (open source, current releases; Fusion's macOS 27 status unknown) |
| ARM64 guest support | Yes (Ubuntu and Debian arm64; Kali publishes an official UTM guide). x86 guests only by slow emulation. Sourced. | Only 64-bit Arm guests; x86 guests are impossible on Apple Silicon. Sourced. | Tie for this lab (all planned guests are arm64) |
| CLI capabilities | `utmctl`: list, status, start, stop (with a forced-kill option), suspend, and a few guest operations. Sourced from third-party write-ups, **not from the official docs**; one open issue reports name lookup failing from scripts (UUIDs suggested). | `vmrun`: start, stop (soft or hard), suspend, snapshot, listSnapshots, revertToSnapshot, deleteSnapshot, guest commands. Long-standing, documented by VMware. Sourced. | Fusion |
| Snapshot and restoration | **No snapshot command in `utmctl`** in any source found (an open feature request exists). Works through `qemu-img snapshot -c/-a/-l` on an **uncompressed qcow2** disk while the VM is **off**. Sourced (community; to measure). | Built in: `vmrun snapshot` and `revertToSnapshot` while running or stopped. Sourced. | Fusion |
| VM lifecycle control | Start, stop, kill and suspend scriptable via `utmctl`; hard-kill fallback is ending the QEMU process. Kill time to measure. | Start, stop hard, suspend, reset via `vmrun`. Kill time to measure. | Fusion (documented, single tool) |
| Network isolation | "Host Only" mode: like shared networking but WAN blocked; guests reach the host and each other. Sourced (UTM docs). The host has an address on that bridge, so a host firewall (pf) is still required (audit §8). | Custom host-only networks (vmnetN) with no NAT. Sourced. `vmrun` network-adapter commands are documented as Pro-only; since Nov 2024 Fusion Pro is the only edition and is free. Same host-side pf requirement. | Tie (both need the pf anchor; to prove with `isolation_check` at M3) |
| Host-only networking | Yes ("Host Only", QEMU vmnet host mode). Whether several host-only VMs share one subnet by default, and whether the subnet can be pinned to 10.66.0.0/24, is **to measure**. | Yes; custom vmnet with chosen subnet and optional DHCP off. Sourced. | Fusion (subnet control is documented) |
| Resource usage | Not measurable without installing. App is light; QEMU per-VM overhead to measure (audit budget: about 6 GB for three VMs). | Not measurable without installing. To measure under the same load. | Unknown until M3 |
| Storage requirements | App about 190 to 250 MB (App Store and mirror listings, version-dependent). VM bundles (`.utm`) can live on any volume; qcow2 thin disks grow with use; internal snapshots grow the same file. | App size not stated in the sources found (to record at install). `.vmwarevm` bundles can live on any volume; thin (growable) disks; snapshots add delta files. | Tie; both fit the external-SSD plan |
| Licence and cost | Free, open source (Apache 2.0); the App Store build is paid but identical. | Free for personal, educational and commercial use since 11 Nov 2024; proprietary; sales and paid support ended. | UTM (open source, no vendor dependency) |

**Recommendation for the M3 spike (unchanged from the audit, now with reasons).** Try **UTM with the QEMU backend
first**: it is open source, current on new macOS releases and needs no account. Keep **VMware Fusion Pro as the
fallback**, and switch if UTM fails either of the two criteria where it is weakest:

1. **Snapshots:** `qemu-img snapshot` revert of a powered-off VM must be scriptable and complete in a measured,
   recorded time. If it is unreliable, Fusion's `vmrun revertToSnapshot` wins outright.
2. **Subnet control:** the three VMs must share one host-only subnet we choose (10.66.0.0/24), with no route to the
   internet or the LAN. If UTM cannot pin it, Fusion's custom vmnet does.

Fusion has a separate risk: no source found confirms support for macOS 27. Check Broadcom's current release notes
before any install.

## What the M3 spike must measure (pass or fail, with command output)

These are the roadmap's M2 acceptance questions. They need a hypervisor installed, so they move to the spike once
you approve it:

1. Host-only: each VM reaches the host bridge address and the other VMs, but not 1.1.1.1, the LAN gateway or a LAN host.
2. Snapshot then revert: time taken, and the exact CLI command.
3. Start, stop and hard-kill from the CLI; hard-kill under 5 s.
4. Idle and loaded RAM and disk per VM.

## Storage (external SSD)

The internal disk is not used for VM storage (your decision). The template `lab/range.example.yaml` puts every lab
file under `/Volumes/<LAB_SSD>/cyberstage-lab/` and lists the checks M3 must pass before creating anything:
- the volume is mounted;
- it is APFS (exFAT has no sparse files, so thin disks would inflate to full size);
- it is not the boot volume;
- at least 100 GiB is free.

The file lives in `lab/`, not `configs/`, because `src/experiments/phase3d.py` hashes every `configs/*.yaml` into its
preservation record.

**Sizing (estimates, to replace with measurements at M3):**

| Item | Estimate |
|---|---|
| Three VM disks (thin caps 10 + 10 + 8 GB, audit §7) | up to 28 GB |
| "Clean" snapshot per VM, plus one working snapshot | up to about 28 GB more in the worst case |
| Installer images (Ubuntu Server arm64, Debian arm64 netinst) | about 4 GB |
| Pulled sensor logs for a few exercises | under 5 GB |
| **Total, worst case** | **about 65 GB** |

**Recommended drive:** a dedicated SSD of **at least 250 GB**, formatted APFS, on USB 3.2 Gen 2 (10 Gbit/s) or
Thunderbolt. Exclude the lab folder from Spotlight and Time Machine. The 100 GiB free-space floor in the template
leaves headroom over the 65 GB worst case.

**Unverified for UTM:** whether VMs stored outside UTM's default container folder keep working after the drive is
unplugged and re-attached (UTM keeps a bookmark to the bundle). Test this at M3. Fusion opens a `.vmwarevm` bundle by
path, so `vmrun` takes the SSD path directly.

## Boundaries kept

- No hypervisor, sensor or attack tool installed; no VM, image or download.
- No change to the model, dataset, feature pipeline or any protected file. `lab/range.example.yaml` is read by nothing.

## Sources

- UTM network modes (Host Only): https://docs.getutm.app/settings-qemu/devices/network/network
- UTM on the Mac App Store (requirements, size): https://apps.apple.com/us/app/utm-virtual-machines/id1538878817?mt=12
- UTM releases: https://github.com/utmapp/UTM/releases/
- UTM snapshot feature request: https://github.com/utmapp/UTM/issues/5484 ; snapshots for Apple Virtualization (PR): https://www.github.com/utmapp/UTM/pull/3893
- qcow2 compression and snapshots (UTM discussion): https://github.com/utmapp/UTM/discussions/3607 ; `qemu-img` snapshot wrapper: https://gist.github.com/giper45/813e9b5e99b28ca6a99423125ef54ef1
- `utmctl` usage (third-party): https://himmallright.gitlab.io/post/utmctl-nearly-headless-vms ; Vagrant UTM provider command map: https://naveenrajm7.github.io/vagrant_utm/commands.html ; `utmctl` name-lookup issue: https://github.com/utmapp/UTM/issues/6346
- QEMU vmnet host and shared modes: https://patchwork.kernel.org/project/qemu-devel/patch/20210218134947.1860-1-phillip.ennen@gmail.com/
- Fusion `vmrun` commands: https://docs.vmware.com/en/VMware-Fusion/13/com.vmware.fusion.using.doc/GUID-24F54E24-EFB0-4E94-8A07-2AD791F0E497.html
- Fusion on Apple Silicon (Arm guests only): https://kb.vmware.com/s/article/90364
- Fusion 13.6.1 release notes (host requirements): https://docs.vmware.com/en/VMware-Fusion/13.6.1/rn/vmware-fusion-1361-release-notes/index.html
- Fusion system requirements (Broadcom KB): https://knowledge.broadcom.com/external/article/315608/system-requirements-for-vmware-fusion-13.html
- Fusion Pro free for commercial use (Broadcom KB): https://knowledge.broadcom.com/external/article/368667/download-and-license-vmware-desktop-hyp.html ; report: https://www.tomshardware.com/software/despite-brutal-price-hikes-on-many-products-vmware-makes-fusion-pro-and-workstation-pro-free-for-all-users
