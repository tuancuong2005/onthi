import { Hono } from 'hono';
import type { AppEnv } from './types';

const app = new Hono<AppEnv>();

// Kiểm tra sức khỏe hệ thống & kết nối D1
app.get('/api/health', async (c) => {
  try {
    const row = await c.env.DB.prepare('SELECT COUNT(*) AS count FROM students').first<{
      count: number;
    }>();

    return c.json({
      ok: true,
      students_count: Number(row?.count ?? 0),
    });
  } catch (err) {
    console.error('Health check failed:', err);
    return c.json(
      {
        ok: false,
        error: 'Không thể kết nối cơ sở dữ liệu.',
      },
      500
    );
  }
});

// Trả về JSON 404 cho các đường dẫn API chưa tồn tại
app.all('/api/*', (c) => {
  return c.json(
    {
      ok: false,
      error: 'Không tìm thấy yêu cầu này.',
    },
    404
  );
});

// Fallback phục vụ giao diện SPA từ Cloudflare Static Assets
app.all('*', async (c) => {
  return c.env.ASSETS.fetch(c.req.raw);
});

export default app;
