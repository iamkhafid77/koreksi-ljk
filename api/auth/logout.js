/**
 * POST /api/auth/logout
 * Clears the HttpOnly TeKo session cookie.
 */

import {
  buildClearSessionCookie,
  isHttpsRequest,
} from '../_session.js';

export async function POST(request) {
  try {
    const cookie = buildClearSessionCookie(isHttpsRequest(request));
    return Response.json(
      { ok: true },
      {
        status: 200,
        headers: {
          'Set-Cookie': cookie,
          'Cache-Control': 'no-store, max-age=0',
        },
      }
    );
  } catch (err) {
    console.error('[auth/logout] error:', err);
    return Response.json({ ok: false, error: 'Gagal keluar dari sesi.' }, { status: 500 });
  }
}
