// SystemForge disk scanner by A.R.J.
// Modes:
//   sizes <path>...        -> one JSON object per path: {"path":...,"bytes":N,"files":N}
//   largest <path> <count> -> JSON lines for the largest regular files
// Symlinks are never followed. Unreadable entries are skipped, never fatal.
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

fn scan(root: &Path, largest: Option<usize>) -> (u64, u64, Vec<(u64, PathBuf)>) {
    let mut bytes: u64 = 0;
    let mut files: u64 = 0;
    let mut heap: BinaryHeap<Reverse<(u64, PathBuf)>> = BinaryHeap::new();
    let mut stack: Vec<PathBuf> = vec![root.to_path_buf()];
    let mut guard: u64 = 0;
    while let Some(dir) = stack.pop() {
        guard += 1;
        if guard > 4_000_000 { break; }
        let entries = match fs::read_dir(&dir) { Ok(e) => e, Err(_) => continue };
        for entry in entries.flatten() {
            let ft = match entry.file_type() { Ok(f) => f, Err(_) => continue };
            if ft.is_symlink() { continue; }
            if ft.is_dir() {
                // Stay on the same filesystem view of home: skip pseudo mounts by name.
                let name = entry.file_name();
                if name == "proc" || name == "sys" || name == "dev" { continue; }
                stack.push(entry.path());
            } else if ft.is_file() {
                if let Ok(meta) = entry.metadata() {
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
                }
            }
        }
    }
    let mut top: Vec<(u64, PathBuf)> = heap.into_iter().map(|Reverse(v)| v).collect();
    top.sort_by(|a, b| b.0.cmp(&a.0));
    (bytes, files, top)
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().collect();
    if args.len() < 3 {
        eprintln!("usage: systemforge-scan sizes <path>... | largest <path> <count>");
        return ExitCode::from(2);
    }
    match args[1].as_str() {
        "sizes" => {
            for p in &args[2..] {
                let path = Path::new(p);
                let (bytes, files, _) = if path.is_file() && !path.is_symlink() {
                    (fs::metadata(path).map(|m| m.len()).unwrap_or(0), 1, Vec::new())
                } else { scan(path, None) };
                println!("{{\"path\":\"{}\",\"bytes\":{},\"files\":{}}}",
                    json_escape(p), bytes, files);
            }
            ExitCode::SUCCESS
        }
        "largest" => {
            let count: usize = args.get(3).and_then(|s| s.parse().ok()).unwrap_or(25).min(200);
            let (_, _, top) = scan(Path::new(&args[2]), Some(count));
            for (bytes, path) in top {
                println!("{{\"path\":\"{}\",\"bytes\":{}}}",
                    json_escape(&path.to_string_lossy()), bytes);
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
        let (bytes, files, top) = scan(&dir, Some(1));
        assert_eq!(bytes, 400);
        assert_eq!(files, 2);
        assert_eq!(top[0].0, 300);
        let _ = fs::remove_dir_all(&dir);
    }
}
