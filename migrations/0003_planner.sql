-- CR_001: Quản lý Dặn dò GVCN, Thời khóa biểu & Việc mỗi ngày (Additive-only)

-- 5. Thời khóa biểu theo học sinh (1 bản ghi / học sinh)
CREATE TABLE IF NOT EXISTS student_timetables (
  student_id INTEGER PRIMARY KEY,
  class_name TEXT NOT NULL DEFAULT '',
  schedule_json TEXT NOT NULL DEFAULT '{}',
  subject_notes TEXT NOT NULL DEFAULT '',
  updated_at TEXT DEFAULT (datetime('now')),
  FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
);

-- 6. Danh sách Việc mỗi ngày (cố định)
CREATE TABLE IF NOT EXISTS daily_habits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  order_index INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT DEFAULT (datetime('now')),
  FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
);

-- 7. Nhật ký tick Việc mỗi ngày theo ngày (YYYY-MM-DD, múi giờ Việt Nam UTC+7)
CREATE TABLE IF NOT EXISTS daily_habit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  habit_id INTEGER NOT NULL,
  student_id INTEGER NOT NULL,
  log_date TEXT NOT NULL,
  completed_at TEXT DEFAULT (datetime('now')),
  UNIQUE (habit_id, log_date),
  FOREIGN KEY (habit_id) REFERENCES daily_habits(id) ON DELETE CASCADE,
  FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
);

-- 8. Sổ Dặn dò của GVCN (từng đầu việc checklist)
CREATE TABLE IF NOT EXISTS teacher_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL,
  assigned_date TEXT NOT NULL,
  due_date TEXT,
  subject TEXT,
  category TEXT NOT NULL DEFAULT 'homework'
    CHECK (category IN ('homework', 'exam', 'bring', 'other')),
  content TEXT NOT NULL,
  is_done INTEGER NOT NULL DEFAULT 0,
  done_at TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')),
  FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_daily_habits_student ON daily_habits(student_id, order_index);
CREATE INDEX IF NOT EXISTS idx_daily_habit_logs_student_date ON daily_habit_logs(student_id, log_date);
CREATE INDEX IF NOT EXISTS idx_teacher_notes_student_date ON teacher_notes(student_id, assigned_date DESC, is_done);
