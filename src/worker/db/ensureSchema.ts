let schemaReady = false;
let schemaInitPromise: Promise<void> | null = null;

const SCHEMA_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS students (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    grade INTEGER NOT NULL,
    created_at TEXT DEFAULT (datetime('now'))
  )`,
  `CREATE TABLE IF NOT EXISTS exams (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    student_id INTEGER NOT NULL,
    subject TEXT NOT NULL,
    title TEXT NOT NULL,
    time_limit INTEGER NOT NULL DEFAULT 0,
    question_count INTEGER NOT NULL DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS questions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    exam_id INTEGER NOT NULL,
    order_index INTEGER NOT NULL,
    type TEXT NOT NULL CHECK (type IN ('single', 'multi', 'tf', 'essay')),
    content TEXT NOT NULL,
    image_url TEXT,
    payload_json TEXT NOT NULL,
    explain TEXT,
    FOREIGN KEY (exam_id) REFERENCES exams(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS attempts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    exam_id INTEGER NOT NULL,
    student_id INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'graded' CHECK (status IN ('graded', 'pending_ai')),
    score REAL NOT NULL DEFAULT 0,
    earned_points REAL NOT NULL DEFAULT 0,
    max_points REAL NOT NULL DEFAULT 0,
    duration_sec INTEGER DEFAULT 0,
    answers_json TEXT NOT NULL,
    created_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (exam_id) REFERENCES exams(id) ON DELETE CASCADE,
    FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS idx_exams_student ON exams(student_id)`,
  `CREATE INDEX IF NOT EXISTS idx_questions_exam ON questions(exam_id, order_index)`,
  `CREATE INDEX IF NOT EXISTS idx_attempts_student_exam ON attempts(student_id, exam_id, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS student_timetables (
    student_id INTEGER PRIMARY KEY,
    class_name TEXT NOT NULL DEFAULT '',
    schedule_json TEXT NOT NULL DEFAULT '{}',
    subject_notes TEXT NOT NULL DEFAULT '',
    updated_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS daily_habits (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    student_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    order_index INTEGER NOT NULL DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS daily_habit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    habit_id INTEGER NOT NULL,
    student_id INTEGER NOT NULL,
    log_date TEXT NOT NULL,
    completed_at TEXT DEFAULT (datetime('now')),
    UNIQUE (habit_id, log_date),
    FOREIGN KEY (habit_id) REFERENCES daily_habits(id) ON DELETE CASCADE,
    FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS teacher_notes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    student_id INTEGER NOT NULL,
    assigned_date TEXT NOT NULL,
    due_date TEXT,
    subject TEXT,
    category TEXT NOT NULL DEFAULT 'homework' CHECK (category IN ('homework', 'exam', 'bring', 'other')),
    content TEXT NOT NULL,
    is_done INTEGER NOT NULL DEFAULT 0,
    done_at TEXT,
    created_by TEXT NOT NULL DEFAULT 'parent' CHECK (created_by IN ('parent', 'student')),
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS idx_daily_habits_student ON daily_habits(student_id, order_index)`,
  `CREATE INDEX IF NOT EXISTS idx_daily_habit_logs_student_date ON daily_habit_logs(student_id, log_date)`,
  `CREATE INDEX IF NOT EXISTS idx_teacher_notes_student_date ON teacher_notes(student_id, assigned_date DESC, is_done)`,
];

async function ensureTeacherNotesCreatedByColumn(db: D1Database): Promise<void> {
  const tableInfo = await db
    .prepare('PRAGMA table_info(teacher_notes)')
    .all<{ name: string }>();

  const hasCreatedBy = (tableInfo.results ?? []).some((col) => col.name === 'created_by');
  if (!hasCreatedBy) {
    await db
      .prepare("ALTER TABLE teacher_notes ADD COLUMN created_by TEXT NOT NULL DEFAULT 'parent'")
      .run();
  }
}

async function runBootstrap(db: D1Database): Promise<void> {
  await db.batch(SCHEMA_STATEMENTS.map((sql) => db.prepare(sql)));
  await ensureTeacherNotesCreatedByColumn(db);

  const existing = await db
    .prepare('SELECT COUNT(*) AS count FROM students')
    .first<{ count: number }>();

  if (Number(existing?.count ?? 0) === 0) {
    await db.batch([
      db.prepare('INSERT INTO students (name, grade) VALUES (?, ?)').bind('Bé Út', 2),
      db.prepare('INSERT INTO students (name, grade) VALUES (?, ?)').bind('Thuận Phát', 6),
    ]);
  }

  schemaReady = true;
}

export async function ensureD1Schema(db: D1Database): Promise<void> {
  if (schemaReady) {
    return;
  }

  if (!schemaInitPromise) {
    schemaInitPromise = runBootstrap(db).catch((err) => {
      schemaInitPromise = null;
      throw err;
    });
  }

  await schemaInitPromise;
}
