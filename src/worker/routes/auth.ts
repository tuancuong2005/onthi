import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../types';
import {
  clearParentSessionCookie,
  createParentSessionToken,
  isParentAuthenticated,
  setParentSessionCookie,
  timingSafeEqualText,
} from '../middleware/auth';

const authRoutes = new Hono<AppEnv>();

const loginSchema = z.object({
  pin: z
    .union([z.string(), z.number()])
    .transform((val) => String(val).trim())
    .refine((val) => val.length > 0, {
      message: 'Vui lòng nhập mã PIN Phụ huynh.',
    }),
});

authRoutes.post('/login', async (c) => {
  if (!c.env.PARENT_PIN || !c.env.SESSION_SECRET) {
    return c.json(
      {
        ok: false,
        error: 'Chưa cấu hình mã PIN hoặc khóa phiên trên máy chủ Cloudflare.',
      },
      500
    );
  }

  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json(
      {
        ok: false,
        error: 'Dữ liệu gửi lên không đúng định dạng.',
      },
      400
    );
  }

  const parsed = loginSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      {
        ok: false,
        error: parsed.error.issues[0]?.message ?? 'Vui lòng nhập mã PIN Phụ huynh.',
      },
      400
    );
  }

  const expectedPin = String(c.env.PARENT_PIN).trim();
  const isMatched = await timingSafeEqualText(parsed.data.pin, expectedPin);

  if (!isMatched) {
    return c.json(
      {
        ok: false,
        error: 'Mã PIN chưa đúng, vui lòng thử lại.',
      },
      401
    );
  }

  const token = await createParentSessionToken(c.env.SESSION_SECRET);
  setParentSessionCookie(c, token);

  return c.json({ ok: true });
});

authRoutes.post('/logout', (c) => {
  clearParentSessionCookie(c);
  return c.json({ ok: true });
});

authRoutes.get('/me', async (c) => {
  const isParent = await isParentAuthenticated(c);
  return c.json({
    ok: true,
    isParent,
  });
});

export default authRoutes;
