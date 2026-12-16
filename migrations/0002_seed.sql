-- Du lieu mau ban dau cho 2 ho so hoc sinh (Lop 2 va Lop 6)
INSERT INTO students (name, grade)
SELECT 'Bé Út', 2
WHERE NOT EXISTS (SELECT 1 FROM students WHERE name = 'Bé Út' AND grade = 2);

INSERT INTO students (name, grade)
SELECT 'Thuận Phát', 6
WHERE NOT EXISTS (SELECT 1 FROM students WHERE name = 'Thuận Phát' AND grade = 6);
