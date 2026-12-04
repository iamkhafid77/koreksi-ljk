/**
 * GET /api/auth/config
 * Exposes public Google OAuth Client ID (safe to expose to browsers)
 * so the frontend can initialize Google Identity Services without hardcoding credentials.
 */

export async function GET() {
  try {
    const clientId = (process.env.GOOGLE_CLIENT_ID || '').trim();
    return Response.json(
      {
        configured: Boolean(clientId),
        clientId,
      },
      {
        status: 200,
        headers: {
          'Cache-Control': 'no-store, max-age=0',
        },
      }
    );
  } catch (err) {
    console.error('[auth/config] unexpected error:', err);
    return Response.json(
      { configured: false, clientId: '', error: 'Konfigurasi autentikasi gagal dimuat.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
