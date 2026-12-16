# Rust Assessment — SystemForge

Date: 2026-12-16. Owner: A.R.J.

## Candidate

Directory-size and largest-file scanning over the home tree: the one workload
in SystemForge that walks tens of thousands of files and directly decides
whether Cleaner and Disk feel instant or stuck.

## Measurement

Same tree (14,785 files, 1,636,893,397 bytes), three runs each, identical
byte/file results from both implementations:

| Implementation | Run 1 | Run 2 | Run 3 |
| --- | ---: | ---: | ---: |
| Node async walk (fallback) | 8,431 ms | 4,849 ms | 10,532 ms |
| Rust scanner (`systemforge-scan`) | 161 ms | 247 ms | 707 ms |

Rust is roughly 15–50x faster here because the walk is syscall- and
allocation-bound and the Node version pays per-entry promise/stat overhead.

## Decision

Ship the Rust scanner as a bundled native binary (`extraResources`), with the
Node walk retained as an automatic fallback if the binary is missing or
fails. The scanner never follows symbolic links, skips unreadable entries,
and emits JSON lines validated by the main process.

Everything else (parsing, health score, UI) stays in JavaScript: those paths
measure far below frame budget and Rust would add boundary cost without
benefit, consistent with the standing measure-first rule.
