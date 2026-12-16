import { Hono } from 'hono';
import type { AppEnv } from './types';
import { ensureD1Schema } from './db/ensureSchema';
import authRoutes from './routes/auth';
import adminRoutes from './routes/admin';
import publicRoutes from './routes/public';

const app = new Hono<AppEnv>();

// Đảm bảo D1 luôn được khởi tạo bảng tự động trước khi xử lý API
app.use('/api/*', async (c, next) => {
  if (!c.env.DB) {
    return c.json(
      {
        ok: false,
        code: 'MISSING_DB_BINDING',
        error: 'Chưa gắn kết nối cơ sở dữ liệu D1 (binding DB) trên Cloudflare.',
      },
      500
    );
  }

  try {
    await ensureD1Schema(c.env.DB);
  } catch (err) {
    console.error('D1 auto-init failed:', err);
    return c.json(
      {
        ok: false,
        code: 'DB_INIT_FAILED',
        error: 'Không thể khởi tạo bảng dữ liệu D1.',
      },
      500
    );
  }

  await next();
});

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
        code: 'DB_QUERY_FAILED',
        error: 'Không thể truy vấn cơ sở dữ liệu.',
      },
      500
    );
  }
});

// Mount các nhóm route API
app.route('/api/auth', authRoutes);
app.route('/api/admin', adminRoutes);
app.route('/api', publicRoutes);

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
