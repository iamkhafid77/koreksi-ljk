/**
 * Google Sign-In Client Controller for TeKo — Teman Koreksi
 * Integrates Google Identity Services (GIS) with Vercel Serverless Auth API (/api/auth/*).
 */

const GIS_SCRIPT_URL = 'https://accounts.google.com/gsi/client';
let gisLoadPromise = null;

function loadGisScript() {
  if (window.google && window.google.accounts && window.google.accounts.id) {
    return Promise.resolve(window.google);
  }
  if (gisLoadPromise) return gisLoadPromise;

  gisLoadPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${GIS_SCRIPT_URL}"]`);
    if (existing) {
      existing.addEventListener('load', () => resolve(window.google));
      existing.addEventListener('error', () => reject(new Error('Gagal memuat skrip Google Sign-In.')));
      return;
    }

    const script = document.createElement('script');
    script.src = GIS_SCRIPT_URL;
    script.async = true;
    script.defer = true;
    script.onload = () => {
      if (window.google?.accounts?.id) {
        resolve(window.google);
      } else {
        gisLoadPromise = null;
        reject(new Error('Google Identity Services tidak tersedia di browser.'));
      }
    };
    script.onerror = () => {
      gisLoadPromise = null;
      script.remove();
      reject(new Error('Gagal memuat layanan Login Google. Pastikan koneksi internet aktif.'));
    };
    document.head.appendChild(script);
  });

  return gisLoadPromise;
}

/**
 * Fetch current authenticated user session from /api/auth/me.
 */
export async function fetchSessionUser() {
  try {
    const res = await fetch('/api/auth/me', {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
    });
    if (!res.ok) return { authenticated: false, user: null, apiAvailable: false };
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      return { authenticated: false, user: null, apiAvailable: false };
    }
    const data = await res.json();
    return {
      authenticated: Boolean(data?.authenticated && data?.user),
      user: data?.user || null,
      apiAvailable: true,
    };
  } catch {
    return { authenticated: false, user: null, apiAvailable: false };
  }
}

/**
 * Fetch public Google OAuth Client ID configuration from /api/auth/config.
 */
export async function fetchAuthConfig() {
  try {
    const res = await fetch('/api/auth/config', {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
    });
    if (!res.ok) {
      return { configured: false, clientId: '', apiAvailable: false };
    }
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      return { configured: false, clientId: '', apiAvailable: false };
    }
    const data = await res.json();
    return {
      configured: Boolean(data?.configured && data?.clientId),
      clientId: String(data?.clientId || ''),
      apiAvailable: true,
    };
  } catch {
    return { configured: false, clientId: '', apiAvailable: false };
  }
}

/**
 * Send Google ID Token credential to Vercel API for cryptographic verification & HttpOnly session cookie.
 */
async function verifyGoogleCredential(credential) {
  const res = await fetch('/api/auth/google', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ credential }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.ok || !data?.user) {
    throw new Error(data?.error || 'Verifikasi login Google gagal. Silakan coba lagi.');
  }
  return data.user;
}

/**
 * Mount the official Google Sign-In button inside `containerEl`.
 */
export async function mountGoogleSignInButton({
  clientId,
  containerEl,
  onSuccess,
  onError,
  onBusyChange = () => {},
}) {
  const googleObj = await loadGisScript();
  containerEl.innerHTML = '';

  googleObj.accounts.id.initialize({
    client_id: clientId,
    auto_select: false,
    cancel_on_tap_outside: true,
    context: 'signin',
    callback: async (response) => {
      if (!response?.credential) {
        onError('Login Google dibatalkan atau token tidak diterima.');
        return;
      }
      onBusyChange(true);
      try {
        const user = await verifyGoogleCredential(response.credential);
        onSuccess(user);
      } catch (err) {
        onError(err?.message || 'Gagal memverifikasi akun Google.');
      } finally {
        onBusyChange(false);
      }
    },
  });

  const btnWidth = Math.min(340, Math.max(240, (containerEl.clientWidth || 320)));
  googleObj.accounts.id.renderButton(containerEl, {
    type: 'standard',
    theme: 'outline',
    size: 'large',
    text: 'signin_with',
    shape: 'pill',
    logo_alignment: 'left',
    width: btnWidth,
    locale: 'id',
  });
}

/**
 * Sign out user, clear HttpOnly session cookie, and disable Google auto-select.
 */
export async function logoutGoogleSession() {
  try {
    if (window.google?.accounts?.id) {
      window.google.accounts.id.disableAutoSelect();
    }
  } catch {
    // Ignore GIS cleanup errors
  }

  try {
    await fetch('/api/auth/logout', {
      method: 'POST',
      credentials: 'same-origin',
    });
  } catch {
    // Best-effort clear
  }
}

export function getUserInitials(name = '', email = '') {
  const src = (name || email || 'G').trim();
  const parts = src.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return src.slice(0, 2).toUpperCase();
}
