import http from 'node:http';

const PORT = Number(process.env.DEMO_CRM_PORT ?? 4100);
const EXPECTED_SECRET = process.env.DEMO_CRM_ORIGIN_SECRET ?? 'nb-local-demo-crm-secret-2026';

const server = http.createServer((req, res) => {
  const incomingSecret = req.headers['x-netbounce-gateway-secret'];

  if (incomingSecret !== EXPECTED_SECRET) {
    res.writeHead(401, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>401 Direct Bypass Blocked — NetBounce Demo CRM</title>
  <style>
    body { margin: 0; font-family: system-ui, sans-serif; background: #FF6B5E; color: #171717; display: grid; place-items: center; min-height: 100vh; padding: 24px; }
    .card { max-width: 520px; background: #FFF5E8; border: 3px solid #171717; border-radius: 20px; padding: 28px; box-shadow: 8px 8px 0 #171717; }
    h1 { margin: 0 0 10px; font-size: 22px; }
    code { background: #FFC928; padding: 2px 6px; border: 1.5px solid #171717; border-radius: 6px; font-weight: 700; }
  </style>
</head>
<body>
  <div class="card">
    <h1>401 Unauthorized — Direct Bypass Blocked</h1>
    <p>Direct access to the CRM origin server without the Cloudflare Gateway secret (<code>x-netbounce-gateway-secret</code>) is blocked.</p>
    <p>Access the CRM through the Gateway URL instead: <strong>http://localhost:8787</strong></p>
  </div>
</body>
</html>`);
    return;
  }

  const forwardedHost = req.headers['x-forwarded-host'] ?? req.headers.host ?? 'localhost:8787';
  const now = new Date().toLocaleTimeString();

  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>NetBounce Demo CRM — Active</title>
  <style>
    body { margin: 0; font-family: system-ui, sans-serif; background: #FFF5E8; color: #171717; padding: 32px; }
    .wrap { max-width: 780px; margin: 0 auto; }
    .hero { background: #8050F6; color: #fff; border: 3px solid #171717; border-radius: 22px; padding: 24px 28px; box-shadow: 8px 8px 0 #171717; display: flex; justify-content: space-between; align-items: center; gap: 16px; }
    .badge { background: #C8FF3D; color: #171717; border: 2.5px solid #171717; border-radius: 999px; padding: 6px 14px; font-weight: 800; font-size: 13px; box-shadow: 3px 3px 0 #171717; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 16px; margin-top: 22px; }
    .card { background: #fff; border: 3px solid #171717; border-radius: 18px; padding: 18px; box-shadow: 6px 6px 0 #171717; }
    .num { font-size: 28px; font-weight: 900; margin-top: 6px; }
    .note { margin-top: 22px; background: #FFC928; border: 3px solid #171717; border-radius: 16px; padding: 16px 20px; box-shadow: 5px 5px 0 #171717; font-size: 14px; font-weight: 600; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="hero">
      <div>
        <div style="font-size: 12px; font-weight: 700; opacity: 0.9;">INTERNAL COMPANY APPLICATION</div>
        <h1 style="margin: 4px 0 0; font-size: 26px;">NetBounce Demo CRM</h1>
      </div>
      <div class="badge">GATEWAY ACCESS: ON (200 OK)</div>
    </div>
    <div class="grid">
      <div class="card"><div style="font-size:12px;font-weight:700;">ACTIVE LEADS</div><div class="num">142</div></div>
      <div class="card"><div style="font-size:12px;font-weight:700;">OPEN DEALS</div><div class="num">38</div></div>
      <div class="card"><div style="font-size:12px;font-weight:700;">SERVER TIME</div><div class="num" style="font-size:20px;">${now}</div></div>
    </div>
    <div class="note">
      Served securely through NetBounce Gateway (<code>${String(forwardedHost)}</code>).<br/>
      Turn this app <strong>OFF</strong> in NetBounce Control Center and refresh this tab to see the live <code>503 Service Temporarily Unavailable</code> block!
    </div>
  </div>
</body>
</html>`);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`NetBounce Demo CRM Origin listening on http://127.0.0.1:${PORT}`);
});
