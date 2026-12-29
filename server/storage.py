import json
import os
import sqlite3
import threading
from contextlib import contextmanager
from pathlib import Path

from config import CONFIG, ROOT, root_path


class ConversationStore:
    def __init__(self, path, import_legacy=True):
        self.path = Path(path)
        self._lock = threading.RLock()
        self._ready = False
        self.import_legacy = import_legacy

    @contextmanager
    def connect(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        db = sqlite3.connect(self.path, timeout=5)
        db.row_factory = sqlite3.Row
        db.execute('PRAGMA busy_timeout=5000')
        try:
            with db:
                yield db
        finally:
            db.close()

    def initialize(self):
        with self._lock:
            if self._ready:
                return
            with self.connect() as db:
                db.execute('PRAGMA journal_mode=WAL')
                db.executescript('''
                    CREATE TABLE IF NOT EXISTS messages (
                        id INTEGER PRIMARY KEY, role TEXT NOT NULL, content TEXT NOT NULL,
                        turn_id TEXT, interrupted INTEGER NOT NULL DEFAULT 0,
                        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
                    );
                    CREATE TABLE IF NOT EXISTS facts (
                        id INTEGER PRIMARY KEY, content TEXT NOT NULL COLLATE NOCASE UNIQUE,
                        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
                    );
                    CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
                    INSERT OR IGNORE INTO metadata VALUES ('revision', '0');
                ''')
                if not db.execute("SELECT 1 FROM metadata WHERE key='legacy_imported'").fetchone():
                    history = root_path(CONFIG.get('history_file', 'chat_history.json'))
                    memory = root_path(CONFIG.get('memory', {}).get('file', 'raiden_memory.json'))
                    try:
                        data = json.loads(history.read_text(encoding='utf-8-sig')) if self.import_legacy else []
                        for entry in data if isinstance(data, list) else []:
                            if isinstance(entry, dict) and entry.get('role') in ('user', 'assistant'):
                                content = entry.get('content', '')
                                if isinstance(content, list):
                                    content = ' '.join(str(p.get('text', '')) for p in content if isinstance(p, dict))
                                db.execute('INSERT INTO messages(role,content) VALUES (?,?)', (entry['role'], str(content)))
                    except (OSError, ValueError, TypeError):
                        pass
                    try:
                        facts = json.loads(memory.read_text(encoding='utf-8-sig')) if self.import_legacy else []
                        for fact in facts if isinstance(facts, list) else []:
                            if isinstance(fact, str) and fact.strip():
                                db.execute('INSERT OR IGNORE INTO facts(content) VALUES (?)', (fact.strip()[:400],))
                    except (OSError, ValueError, TypeError):
                        pass
                    db.execute("INSERT INTO metadata VALUES ('legacy_imported','1')")
                db.execute('PRAGMA user_version=1')
            self._ready = True

    def history(self, limit=40):
        self.initialize()
        with self._lock, self.connect() as db:
            rows = db.execute('SELECT role,content,interrupted FROM messages ORDER BY id DESC LIMIT ?', (limit,)).fetchall()
            revision = int(db.execute("SELECT value FROM metadata WHERE key='revision'").fetchone()[0])
        return [dict(row) for row in reversed(rows)], revision

    def append_turn(self, user, assistant, turn_id, revision, interrupted=False):
        self.initialize()
        with self._lock, self.connect() as db:
            current = int(db.execute("SELECT value FROM metadata WHERE key='revision'").fetchone()[0])
            if current != revision or db.execute('SELECT 1 FROM messages WHERE turn_id=?', (turn_id,)).fetchone():
                return False
            db.executemany('INSERT INTO messages(role,content,turn_id,interrupted) VALUES (?,?,?,?)', [
                ('user', user, turn_id, 0), ('assistant', assistant, turn_id, int(interrupted))])
            db.execute('DELETE FROM messages WHERE id NOT IN (SELECT id FROM messages ORDER BY id DESC LIMIT 400)')
        return True

    def clear(self):
        self.initialize()
        with self._lock, self.connect() as db:
            db.execute('DELETE FROM messages')
            db.execute("UPDATE metadata SET value=CAST(value AS INTEGER)+1 WHERE key='revision'")

    def facts(self):
        self.initialize()
        with self._lock, self.connect() as db:
            return [dict(r) for r in db.execute('SELECT id,content FROM facts ORDER BY id DESC LIMIT 40')]

    def remember(self, facts):
        self.initialize()
        with self._lock, self.connect() as db:
            for fact in facts:
                if isinstance(fact, str) and fact.strip():
                    db.execute('INSERT OR IGNORE INTO facts(content) VALUES (?)', (fact.strip()[:400],))
            db.execute('DELETE FROM facts WHERE id NOT IN (SELECT id FROM facts ORDER BY id DESC LIMIT 40)')

    def forget(self, fact_id):
        self.initialize()
        with self._lock, self.connect() as db:
            db.execute('DELETE FROM facts WHERE id=?', (fact_id,))


STORE = ConversationStore(os.environ.get('RAIDEN_DATABASE', str(ROOT / 'server' / 'data' / 'companion.sqlite3')),
                          import_legacy=os.environ.get('RAIDEN_IMPORT_LEGACY', '1') != '0')
