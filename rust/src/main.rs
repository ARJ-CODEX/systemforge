// SystemForge disk scanner by A.R.J.
// Modes:
//   sizes <path>...        -> one JSON object per path:
//                             {"path":...,"bytes":N,"files":N,"truncated":bool}
//   largest <path> <count> -> JSON lines for the largest regular files,
//                             each with the same "truncated" flag
// Symlinks are never followed, including a symlinked root. Unreadable
// entries are skipped, never fatal, and set "truncated" so a partial
// measurement is never presented as exact.
use std::collections::BinaryHeap;
use std::cmp::Reverse;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::ExitCode;

fn json_escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 8);
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out
}

fn scan(root: &Path, largest: Option<usize>) -> (u64, u64, Vec<(u64, PathBuf)>, bool) {
    // A symlinked root is never followed: read_dir would otherwise walk
    // the link target and report (or later help delete) outside data.
    if root.is_symlink() { return (0, 0, Vec::new(), false); }
    if let Ok(meta) = fs::symlink_metadata(root) {
        if meta.is_file() {
            let len = meta.len();
            let top = if largest.map(|n| n > 0).unwrap_or(false) {
                vec![(len, root.to_path_buf())]
            } else { Vec::new() };
            return (len, 1, top, false);
        }
    }
    let mut bytes: u64 = 0;
    let mut files: u64 = 0;
    let mut heap: BinaryHeap<Reverse<(u64, PathBuf)>> = BinaryHeap::new();
    let mut stack: Vec<PathBuf> = vec![root.to_path_buf()];
    let mut guard: u64 = 0;
    let mut truncated = false;
    while let Some(dir) = stack.pop() {
        guard += 1;
        if guard > 4_000_000 { truncated = true; break; }
        let entries = match fs::read_dir(&dir) {
            Ok(e) => e,
            Err(e) => {
                if e.kind() != std::io::ErrorKind::NotFound { truncated = true; }
                continue;
            }
        };
        for entry in entries {
            let entry = match entry { Ok(e) => e, Err(_) => { truncated = true; continue; } };
            let ft = match entry.file_type() { Ok(f) => f, Err(_) => { truncated = true; continue; } };
            if ft.is_symlink() { continue; }
            if ft.is_dir() {
                // No name-based skipping: a user folder literally named
                // proc/sys/dev under home is real data and must be counted.
                stack.push(entry.path());
            } else if ft.is_file() {
                match entry.metadata() { Ok(meta) => {
                    let len = meta.len();
                    bytes = bytes.saturating_add(len);
                    files += 1;
                    if let Some(n) = largest {
                        if n > 0 {
                            if heap.len() < n {
                                heap.push(Reverse((len, entry.path())));
                            } else if let Some(Reverse((min, _))) = heap.peek() {
                                if len > *min {
                                    heap.pop();
                                    heap.push(Reverse((len, entry.path())));
                                }
                            }
                        }
                    }
                } Err(_) => { truncated = true; } }
            }
        }
    }
    let mut top: Vec<(u64, PathBuf)> = heap.into_iter().map(|Reverse(v)| v).collect();
    top.sort_by(|a, b| b.0.cmp(&a.0));
    (bytes, files, top, truncated)
}

fn main() -> ExitCode {
    // args_os, not args: std::env::args panics on a non-UTF-8 path
    // (a home folder with legacy-encoding bytes), killing the scan.
    let args: Vec<std::ffi::OsString> = std::env::args_os().collect();
    if args.len() < 3 {
        eprintln!("usage: systemforge-scan sizes <path>... | largest <path> <count>");
        return ExitCode::from(2);
    }
    match args[1].to_str() {
        Some("sizes") => {
            for p in &args[2..] {
                let path = Path::new(p);
                let (bytes, files, _, truncated) = scan(path, None);
                println!("{{\"path\":\"{}\",\"bytes\":{},\"files\":{},\"truncated\":{}}}",
                    json_escape(&p.to_string_lossy()), bytes, files, truncated);
            }
            ExitCode::SUCCESS
        }
        Some("largest") => {
            let count: usize = args.get(3)
                .and_then(|s| s.to_str())
                .and_then(|s| s.parse().ok()).unwrap_or(25).min(200);
            let (_, _, top, truncated) = scan(Path::new(&args[2]), Some(count));
            for (bytes, path) in top {
                println!("{{\"path\":\"{}\",\"bytes\":{},\"truncated\":{}}}",
                    json_escape(&path.to_string_lossy()), bytes, truncated);
            }
            ExitCode::SUCCESS
        }
        _ => ExitCode::from(2),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn escapes_json() {
        assert_eq!(json_escape("a\"b\\c"), "a\\\"b\\\\c");
    }
    #[test]
    fn scans_temp_tree() {
        let dir = std::env::temp_dir().join(format!("sf-scan-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("sub")).unwrap();
        fs::write(dir.join("a.bin"), vec![0u8; 100]).unwrap();
        fs::write(dir.join("sub/b.bin"), vec![0u8; 300]).unwrap();
        let (bytes, files, top, truncated) = scan(&dir, Some(1));
        assert!(!truncated);
        assert_eq!(bytes, 400);
        assert_eq!(files, 2);
        assert_eq!(top[0].0, 300);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn counts_folders_named_like_pseudo_mounts() {
        let dir = std::env::temp_dir().join(format!("sf-scan-proc-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        for name in ["proc", "sys", "dev"] {
            fs::create_dir_all(dir.join(name)).unwrap();
            fs::write(dir.join(name).join("a.bin"), vec![0u8; 10]).unwrap();
        }
        let (bytes, files, _, truncated) = scan(&dir, None);
        assert_eq!((bytes, files, truncated), (30, 3, false));
        let _ = fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn symlinked_root_is_never_followed() {
        let dir = std::env::temp_dir().join(format!("sf-scan-link-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("real")).unwrap();
        fs::write(dir.join("real/a.bin"), vec![0u8; 50]).unwrap();
        std::os::unix::fs::symlink(dir.join("real"), dir.join("link")).unwrap();
        let (bytes, files, top, _) = scan(&dir.join("link"), Some(5));
        assert_eq!((bytes, files, top.len()), (0, 0, 0));
        let _ = fs::remove_dir_all(&dir);
    }
}
