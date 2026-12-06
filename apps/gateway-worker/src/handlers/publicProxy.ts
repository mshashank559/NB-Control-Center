import {
  decryptOriginSecretAesGcm,
  GATEWAY_SECRET_HEADER,
  type GatewayAppState,
} from '@netbounce/shared';
import type { WorkerEnv } from '../types.js';
import { buildUnavailableResponse } from './unavailablePage.js';

const STRIP_CLOUDFLARE_HEADERS = [
  'cf-connecting-ip',
  'cf-ray',
  'cf-visitor',
  'cf-ipcountry',
  'cf-ew-via',
];

function parseOriginSecrets(env: WorkerEnv): Record<string, string> {
  if (!env.APP_ORIGIN_SECRETS_JSON) return {};
  try {
    return JSON.parse(env.APP_ORIGIN_SECRETS_JSON) as Record<string, string>;
  } catch {
    return {};
  }
}

async function resolveOriginSecret(
  appState: GatewayAppState,
  env: WorkerEnv
): Promise<string | null> {
  if (appState.encryptedOriginSecret && env.ORIGIN_SECRET_ENCRYPTION_KEY) {
    return decryptOriginSecretAesGcm(
      env.ORIGIN_SECRET_ENCRYPTION_KEY,
      appState.encryptedOriginSecret
    );
  }
  const fallbackMap = parseOriginSecrets(env);
  return fallbackMap[appState.originSecretRef] ?? null;
}

function rewriteSetCookieDomain(
  cookieHeader: string,
  originHostname: string,
  publicHostname: string
): string {
  const escapedOrigin = originHostname.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return cookieHeader.replace(
    new RegExp(`(;\\s*Domain=)\\.?${escapedOrigin}`, 'gi'),
    `$1${publicHostname}`
  );
}

export async function handlePublicProxy(
  request: Request,
  env: WorkerEnv,
  fetchImpl: typeof fetch = fetch
): Promise<Response> {
  const incomingUrl = new URL(request.url);
  const hostname = incomingUrl.hostname.toLowerCase();

  let stateRes: Response;
  try {
    const doId = env.APP_STATE_DO.idFromName(hostname);
    const stub = env.APP_STATE_DO.get(doId);
    stateRes = await stub.fetch('https://do.internal/state');
  } catch {
    // Never silently assume ON or OFF if Durable Object state cannot be read
    return buildUnavailableResponse(request, {
      hostname,
      title: hostname,
      message: `${hostname} refused to connect.`,
      statusCode: 503,
    });
  }

  if (stateRes.status === 404) {
    return buildUnavailableResponse(request, {
      hostname,
      title: hostname,
      message: `${hostname} refused to connect.`,
      statusCode: 503,
    });
  }

  if (!stateRes.ok) {
    return buildUnavailableResponse(request, {
      hostname,
      title: hostname,
      message: `${hostname} refused to connect.`,
      statusCode: 503,
    });
  }

  const appState = (await stateRes.json()) as GatewayAppState;

  if (appState.accessStatus === 'OFF') {
    return buildUnavailableResponse(request, {
      hostname,
      title: hostname,
      message: appState.unavailableMessage,
      statusCode: appState.unavailableStatusCode ?? 503,
    });
  }

  // Application is ON: resolve origin secret and forward request
  let originSecret: string | null = null;
  try {
    originSecret = await resolveOriginSecret(appState, env);
  } catch {
    return buildUnavailableResponse(request, {
      hostname,
      title: hostname,
      message: `${hostname} refused to connect.`,
      statusCode: 502,
    });
  }

  const originBase = new URL(appState.originTarget);
  const upstreamUrl = new URL(
    `${incomingUrl.pathname}${incomingUrl.search}`,
    originBase.origin
  );

  const headers = new Headers(request.headers);
  for (const h of STRIP_CLOUDFLARE_HEADERS) {
    headers.delete(h);
  }
  // Always strip client-supplied proxy/secret/host headers before injecting trusted values
  headers.delete('host');
  headers.delete(GATEWAY_SECRET_HEADER);
  headers.delete('x-forwarded-host');
  headers.delete('x-forwarded-proto');

  headers.set('x-forwarded-host', incomingUrl.host);
  headers.set('x-forwarded-proto', incomingUrl.protocol.replace(':', ''));

  if (originSecret) {
    headers.set(GATEWAY_SECRET_HEADER, originSecret);
  }

  const isWebSocket = headers.get('upgrade')?.toLowerCase() === 'websocket';
  const init: RequestInit = {
    method: request.method,
    headers,
    redirect: 'manual',
    ...(isWebSocket ? {} : { signal: AbortSignal.timeout(30_000) }),
  };

  if (request.method !== 'GET' && request.method !== 'HEAD' && request.body) {
    init.body = request.body;
  }

  try {
    const upstreamRes = await fetchImpl(upstreamUrl.toString(), init);

    // WebSocket 101 upgrades must be returned directly with their webSocket handle intact
    if (upstreamRes.status === 101) {
      return upstreamRes;
    }

    const rewrittenHeaders = new Headers(upstreamRes.headers);
    let mutated = false;

    const location = rewrittenHeaders.get('location');
    if (location && location.startsWith(originBase.origin)) {
      rewrittenHeaders.set(
        'location',
        `${incomingUrl.origin}${location.slice(originBase.origin.length)}`
      );
      mutated = true;
    }

    const setCookie = rewrittenHeaders.get('set-cookie');
    if (setCookie && setCookie.toLowerCase().includes(originBase.hostname.toLowerCase())) {
      rewrittenHeaders.set(
        'set-cookie',
        rewriteSetCookieDomain(setCookie, originBase.hostname, incomingUrl.hostname)
      );
      mutated = true;
    }

    if (!mutated) {
      return upstreamRes;
    }

    return new Response(upstreamRes.body, {
      status: upstreamRes.status,
      statusText: upstreamRes.statusText,
      headers: rewrittenHeaders,
    });
  } catch {
    return buildUnavailableResponse(request, {
      hostname,
      title: hostname,
      message: `${hostname} refused to connect.`,
      statusCode: 502,
    });
  }
}
