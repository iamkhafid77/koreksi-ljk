/**
 * POST /api/auth/google
 * Verifies Google Identity Services ID Token server-side against Google's tokeninfo API,
 * checks audience/issuer/expiry/email_verified, and issues a signed HttpOnly session cookie.
 */

import {
  createSessionToken,
  buildSessionCookie,
  isHttpsRequest,
} from '../_session.js';

const VALID_ISSUERS = new Set(['accounts.google.com', 'https://accounts.google.com']);

export async function POST(request) {
  try {
    const clientId = (process.env.GOOGLE_CLIENT_ID || '').trim();
    if (!clientId) {
      console.error('[auth/google] GOOGLE_CLIENT_ID environment variable is not set');
      return Response.json(
        { error: 'GOOGLE_CLIENT_ID belum dikonfigurasi di Vercel Environment Variables.' },
        { status: 503 }
      );
    }

    let body;
    try {
      body = await request.json();
    } catch {
      return Response.json({ error: 'Payload permintaan tidak valid.' }, { status: 400 });
    }

    const credential = typeof body?.credential === 'string' ? body.credential.trim() : '';
    if (!credential) {
      return Response.json({ error: 'Token kredensial Google tidak ditemukan.' }, { status: 400 });
    }

    // Verify ID token directly with Google OAuth2 tokeninfo endpoint
    const verifyUrl = `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`;
    const googleRes = await fetch(verifyUrl, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });

    if (!googleRes.ok) {
      const detail = await googleRes.text().catch(() => '');
      console.error('[auth/google] tokeninfo verification rejected:', googleRes.status, detail);
      return Response.json(
        { error: 'Token login Google tidak valid atau sudah kedaluwarsa.' },
        { status: 401 }
      );
    }

    const info = await googleRes.json();

    // Validate audience, issuer, email verification, and expiration
    if (info.aud !== clientId) {
      console.error('[auth/google] audience mismatch');
      return Response.json(
        { error: 'Client ID Google tidak cocok dengan konfigurasi aplikasi ini.' },
        { status: 401 }
      );
    }

    if (!VALID_ISSUERS.has(info.iss)) {
      console.error('[auth/google] invalid issuer:', info.iss);
      return Response.json({ error: 'Penerbit token Google tidak valid.' }, { status: 401 });
    }

    const emailVerified = info.email_verified === true || info.email_verified === 'true';
    if (!emailVerified || !info.email || !info.sub) {
      return Response.json(
        { error: 'Akun Google harus memiliki alamat email yang terverifikasi.' },
        { status: 403 }
      );
    }

    const expMs = Number(info.exp) * 1000;
    if (!Number.isFinite(expMs) || expMs <= Date.now()) {
      return Response.json({ error: 'Sesi token Google sudah berakhir, silakan coba lagi.' }, { status: 401 });
    }

    const user = {
      sub: String(info.sub),
      name: String(info.name || info.given_name || info.email.split('@')[0]),
      email: String(info.email),
      picture: String(info.picture || ''),
    };

    const sessionToken = createSessionToken(user);
    const cookie = buildSessionCookie(sessionToken, isHttpsRequest(request));

    return Response.json(
      { ok: true, user },
      {
        status: 200,
        headers: {
          'Set-Cookie': cookie,
          'Cache-Control': 'no-store, max-age=0',
        },
      }
    );
  } catch (err) {
    console.error('[auth/google] server error:', err);
    return Response.json(
      { error: 'Terjadi kesalahan server saat memverifikasi akun Google.' },
      { status: 500 }
    );
  }
}
