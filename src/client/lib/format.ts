export function formatScoreVi(score: number): string {
  const rounded = Math.round(score * 100) / 100;
  return rounded.toString().replace('.', ',');
}

export function formatDateTimeVi(sqliteDateTime: string): string {
  // SQLite datetime('now') trả về dạng "YYYY-MM-DD HH:MM:SS" theo UTC
  const normalized = sqliteDateTime.includes('T')
    ? sqliteDateTime
    : `${sqliteDateTime.replace(' ', 'T')}Z`;

  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) {
    return sqliteDateTime;
  }

  const day = String(date.getDate()).padStart(2, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const year = date.getFullYear();
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');

  return `${day}/${month}/${year} ${hours}:${minutes}`;
}

export function formatTimeLimitVi(minutes: number): string {
  if (!minutes || minutes <= 0) {
    return 'Không giới hạn giờ';
  }
  return `${minutes} phút`;
}

export function getScoreColorClasses(score: number): string {
  if (score >= 8) {
    return 'bg-[#DCFCE7] text-[#16A34A] border-[#86EFAC]';
  }
  if (score >= 5) {
    return 'bg-[#FEF3C7] text-[#D97706] border-[#FCD34D]';
  }
  return 'bg-[#FEE2E2] text-[#DC2626] border-[#FCA5A5]';
}

const SUBJECT_PALETTES = [
  'bg-blue-50 text-blue-700 border-blue-200',
  'bg-emerald-50 text-emerald-700 border-emerald-200',
  'bg-amber-50 text-amber-700 border-amber-200',
  'bg-purple-50 text-purple-700 border-purple-200',
  'bg-rose-50 text-rose-700 border-rose-200',
  'bg-cyan-50 text-cyan-700 border-cyan-200',
];

export function getSubjectBadgeClasses(subject: string): string {
  let hash = 0;
  for (let i = 0; i < subject.length; i += 1) {
    hash = (hash * 31 + subject.charCodeAt(i)) % 997;
  }
  return SUBJECT_PALETTES[Math.abs(hash) % SUBJECT_PALETTES.length];
}

const AVATAR_STYLES = [
  { bg: 'bg-[#DBEAFE]', text: 'text-[#1D4ED8]', ring: 'border-[#BFDBFE]' },
  { bg: 'bg-[#DCFCE7]', text: 'text-[#15803D]', ring: 'border-[#BBF7D0]' },
  { bg: 'bg-[#FEF3C7]', text: 'text-[#B45309]', ring: 'border-[#FDE68A]' },
  { bg: 'bg-[#FCE7F3]', text: 'text-[#BE185D]', ring: 'border-[#FBCFE8]' },
  { bg: 'bg-[#EDE9FE]', text: 'text-[#6D28D9]', ring: 'border-[#DDD6FE]' },
];

export function getStudentAvatarStyle(studentId: number): {
  bg: string;
  text: string;
  ring: string;
} {
  return AVATAR_STYLES[Math.abs(studentId - 1) % AVATAR_STYLES.length];
}

export function getStudentInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}
