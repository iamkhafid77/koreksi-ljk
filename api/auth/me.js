/**
 * GET /api/auth/me
 * Validates the signed HttpOnly session cookie and returns the authenticated Google user.
 */

import {
  SESSION_COOKIE_NAME,
  parseCookies,
  verifySessionToken,
} from '../_session.js';

export async function GET(request) {
  try {
    const cookies = parseCookies(request.headers.get('cookie') || '');
    const token = cookies[SESSION_COOKIE_NAME];
    const user = verifySessionToken(token);

    if (!user) {
      return Response.json(
        { authenticated: false, user: null },
        { status: 200, headers: { 'Cache-Control': 'no-store, max-age=0' } }
      );
    }

    return Response.json(
      { authenticated: true, user },
      { status: 200, headers: { 'Cache-Control': 'no-store, max-age=0' } }
    );
  } catch (err) {
    console.error('[auth/me] error reading session:', err);
    return Response.json(
      { authenticated: false, user: null },
      { status: 200, headers: { 'Cache-Control': 'no-store, max-age=0' } }
    );
  }
}
