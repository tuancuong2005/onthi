-- CR_002: Bổ sung cột nguồn tạo dặn dò (Additive-only)
-- Bản ghi hiện có tự động nhận giá trị mặc định 'parent'
ALTER TABLE teacher_notes
  ADD COLUMN created_by TEXT NOT NULL DEFAULT 'parent'
  CHECK (created_by IN ('parent', 'student'));
