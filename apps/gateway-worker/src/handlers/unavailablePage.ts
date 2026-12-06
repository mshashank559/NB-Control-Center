function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function buildUnavailableResponse(
  request: Request,
  options?: {
    hostname?: string;
    title?: string;
    message?: string;
    statusCode?: number;
  }
): Response {
  const status = options?.statusCode ?? 503;
  const hostname =
    options?.hostname ??
    (() => {
      try {
        return new URL(request.url).hostname;
      } catch {
        return 'this site';
      }
    })();

  const title = options?.title ?? `${hostname}`;
  const defaultDetail = `${hostname} unexpectedly closed the connection.`;
  const detailMessage =
    options?.message && !/netbounce/i.test(options.message)
      ? options.message
      : defaultDetail;

  const accept = request.headers.get('accept') ?? '';
  const headers = new Headers({
    'cache-control': 'no-store, no-cache, must-revalidate, max-age=0',
    pragma: 'no-cache',
    'x-content-type-options': 'nosniff',
    'x-robots-tag': 'noindex, nofollow',
  });

  if (accept.includes('application/json') && !accept.includes('text/html')) {
    headers.set('content-type', 'application/json; charset=utf-8');
    return new Response(
      JSON.stringify({
        error: 'ERR_CONNECTION_REFUSED',
        message: `${hostname} refused to connect.`,
      }),
      { status, headers }
    );
  }

  headers.set('content-type', 'text/html; charset=utf-8');
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)}</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      background: #ffffff;
      color: #5f6368;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    }
    .interstitial-wrapper {
      max-width: 600px;
      margin: 12vh auto 0;
      padding: 0 24px 48px;
    }
    .icon {
      width: 48px;
      height: 48px;
      margin-bottom: 24px;
      color: #5f6368;
    }
    h1 {
      margin: 0 0 14px;
      font-size: 24px;
      font-weight: 500;
      line-height: 1.3;
      color: #202124;
    }
    .subtitle {
      margin: 0 0 18px;
      font-size: 15px;
      line-height: 1.55;
      color: #5f6368;
    }
    .subtitle strong {
      font-weight: 600;
      color: #202124;
    }
    .suggestions {
      font-size: 14px;
      line-height: 1.6;
      color: #5f6368;
    }
    .suggestions p {
      margin: 0 0 6px;
    }
    .suggestions ul {
      margin: 0;
      padding-left: 24px;
    }
    .suggestions a {
      color: #1a73e8;
      text-decoration: none;
    }
    .suggestions a:hover {
      text-decoration: underline;
    }
    .error-code {
      margin: 18px 0 36px;
      font-size: 12px;
      letter-spacing: 0.02em;
      color: #5f6368;
      text-transform: uppercase;
    }
    .nav-wrapper {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }
    .btn-secondary {
      background: #ffffff;
      color: #5f6368;
      border: 1px solid #dadce0;
      border-radius: 4px;
      padding: 8px 18px;
      font-size: 14px;
      font-weight: 500;
      cursor: pointer;
    }
    .btn-secondary:hover {
      background: #f8f9fa;
      color: #202124;
    }
    .btn-primary {
      background: #1a73e8;
      color: #ffffff;
      border: 1px solid #1a73e8;
      border-radius: 4px;
      padding: 8px 22px;
      font-size: 14px;
      font-weight: 500;
      cursor: pointer;
    }
    .btn-primary:hover {
      background: #1765cc;
    }
    .details-box {
      margin-top: 24px;
      padding: 14px 16px;
      border-radius: 4px;
      background: #f8f9fa;
      border: 1px solid #e8eaed;
      font-size: 13px;
      line-height: 1.5;
      color: #5f6368;
    }
  </style>
</head>
<body>
  <main class="interstitial-wrapper">
    <svg class="icon" viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M12 6h16l10 10v26a2 2 0 0 1-2 2H12a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z" />
      <path d="M28 6v10h10" />
      <rect x="17" y="21" width="3" height="3" fill="currentColor" stroke="none" />
      <rect x="28" y="21" width="3" height="3" fill="currentColor" stroke="none" />
      <path d="M18 33c2-3 10-3 12 0" />
    </svg>
    <h1>This site can&#8217;t be reached</h1>
    <p class="subtitle"><strong>${escapeHtml(hostname)}</strong> refused to connect.</p>
    <div class="suggestions">
      <p>Try:</p>
      <ul>
        <li>Checking the connection</li>
        <li><a href="#details" id="proxy-link">Checking the proxy and the firewall</a></li>
      </ul>
    </div>
    <div class="error-code">ERR_CONNECTION_REFUSED</div>
    <div class="nav-wrapper">
      <button type="button" class="btn-secondary" id="details-btn">Details</button>
      <button type="button" class="btn-primary" onclick="window.location.reload()">Reload</button>
    </div>
    <div class="details-box" id="details-box" hidden>
      <p style="margin: 0 0 6px;"><strong>Search your connection settings</strong></p>
      <p style="margin: 0;">${escapeHtml(detailMessage)}</p>
    </div>
  </main>
  <script>
    (function () {
      var box = document.getElementById('details-box');
      var btn = document.getElementById('details-btn');
      var link = document.getElementById('proxy-link');
      function toggle(e) {
        if (e) e.preventDefault();
        var isHidden = box.hasAttribute('hidden');
        if (isHidden) {
          box.removeAttribute('hidden');
          btn.textContent = 'Hide details';
        } else {
          box.setAttribute('hidden', '');
          btn.textContent = 'Details';
        }
      }
      btn.addEventListener('click', toggle);
      link.addEventListener('click', toggle);
    })();
  </script>
</body>
</html>`;

  return new Response(html, { status, headers });
}
