use anyhow::{Context, Result};
use arch_core::FileSymbols;
use rusqlite::{params, Connection};
use std::collections::HashMap;
use std::path::Path;
use std::sync::Mutex;

/// SQLite-backed file hash and symbol cache stored at `.arch-lens/cache.db`.
pub struct SqliteCache {
    conn: Mutex<Connection>,
}

impl SqliteCache {
    pub fn open_for_workspace(workspace_root: &Path) -> Result<Self> {
        let dir = workspace_root.join(".arch-lens");
        std::fs::create_dir_all(&dir)
            .with_context(|| format!("failed to create cache directory {}", dir.display()))?;
        let db_path = dir.join("cache.db");
        Self::open(&db_path)
    }

    pub fn open(db_path: &Path) -> Result<Self> {
        let conn = Connection::open(db_path)
            .with_context(|| format!("failed to open sqlite cache {}", db_path.display()))?;
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA synchronous = NORMAL;
             CREATE TABLE IF NOT EXISTS file_cache (
                 file_path TEXT PRIMARY KEY,
                 blake3_hash TEXT NOT NULL,
                 symbols_json TEXT NOT NULL,
                 updated_at INTEGER NOT NULL
             );",
        )
        .context("failed to initialize sqlite cache schema")?;
        Ok(Self {
            conn: Mutex::new(conn),
        })
    }

    pub fn hash_bytes(bytes: &[u8]) -> String {
        blake3::hash(bytes).to_hex().to_string()
    }

    /// Load all cached entries into memory for lock-free parallel lookup during cold start.
    pub fn load_all_hashes(&self) -> Result<HashMap<String, (String, String)>> {
        let conn = self.conn.lock().expect("sqlite cache mutex poisoned");
        let mut stmt = conn.prepare("SELECT file_path, blake3_hash, symbols_json FROM file_cache")?;
        let rows = stmt.query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
            ))
        })?;
        let mut map = HashMap::new();
        for row in rows {
            let (path, hash, json) = row?;
            map.insert(path, (hash, json));
        }
        Ok(map)
    }

    pub fn get_if_fresh(&self, file_path: &str, hash: &str) -> Result<Option<FileSymbols>> {
        let conn = self.conn.lock().expect("sqlite cache mutex poisoned");
        let mut stmt = conn.prepare(
            "SELECT symbols_json FROM file_cache WHERE file_path = ?1 AND blake3_hash = ?2",
        )?;
        let mut rows = stmt.query(params![file_path, hash])?;
        if let Some(row) = rows.next()? {
            let json: String = row.get(0)?;
            if let Ok(symbols) = serde_json::from_str::<FileSymbols>(&json) {
                return Ok(Some(symbols));
            }
        }
        Ok(None)
    }

    pub fn put_batch(&self, entries: &[(String, String, FileSymbols)]) -> Result<()> {
        if entries.is_empty() {
            return Ok(());
        }
        let mut conn = self.conn.lock().expect("sqlite cache mutex poisoned");
        let tx = conn.transaction()?;
        let now = chrono::Utc::now().timestamp();
        {
            let mut stmt = tx.prepare(
                "INSERT INTO file_cache (file_path, blake3_hash, symbols_json, updated_at)
                 VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT(file_path) DO UPDATE SET
                   blake3_hash = excluded.blake3_hash,
                   symbols_json = excluded.symbols_json,
                   updated_at = excluded.updated_at",
            )?;
            for (path, hash, symbols) in entries {
                let json = serde_json::to_string(symbols)?;
                stmt.execute(params![path, hash, json, now])?;
            }
        }
        tx.commit()?;
        Ok(())
    }

    pub fn put_one(&self, file_path: &str, hash: &str, symbols: &FileSymbols) -> Result<()> {
        self.put_batch(&[(file_path.to_string(), hash.to_string(), symbols.clone())])
    }

    pub fn remove(&self, file_path: &str) -> Result<()> {
        let conn = self.conn.lock().expect("sqlite cache mutex poisoned");
        conn.execute("DELETE FROM file_cache WHERE file_path = ?1", params![file_path])?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use arch_core::NodeId;

    #[test]
    fn roundtrips_cached_file_symbols() {
        let dir = tempfile::tempdir().unwrap();
        let cache = SqliteCache::open(&dir.path().join("cache.db")).unwrap();
        let sym = FileSymbols {
            file_path: "crates/a/src/lib.rs".into(),
            crate_id: "a".into(),
            crate_ident: "a".into(),
            module_id: NodeId::new("a"),
            file_loc: 42,
            pub_item_count: 1,
            total_item_count: 2,
            nodes: vec![],
            raw_edges: vec![],
        };
        let hash = SqliteCache::hash_bytes(b"pub struct Foo;");
        cache.put_one(&sym.file_path, &hash, &sym).unwrap();

        let hit = cache.get_if_fresh(&sym.file_path, &hash).unwrap();
        assert_eq!(hit, Some(sym));

        let miss = cache.get_if_fresh("crates/a/src/lib.rs", "different-hash").unwrap();
        assert!(miss.is_none());
    }
}
