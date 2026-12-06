const PRIVATE_HOST_PATTERNS = [
  /^localhost$/i,
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /^0\.0\.0\.0$/,
  /^::1$/,
  /\.local$/i,
];

export interface NormalizedAppUrl {
  canonicalUrl: string;
  hostname: string;
  origin: string;
}

/**
 * Validates and normalizes an external company website URL.
 * Rejects non-HTTPS URLs (except when explicitly allowed in test/dev), embedded credentials, and private/loopback hosts.
 */
export function normalizeWebsiteUrl(
  rawUrl: string,
  options: { allowHttpInDev?: boolean } = {}
): NormalizedAppUrl {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Invalid website URL format');
  }

  const isHttps = parsed.protocol === 'https:';
  const isAllowedHttp = options.allowHttpInDev === true && parsed.protocol === 'http:';
  if (!isHttps && !isAllowedHttp) {
    throw new Error('Website URL must use https://');
  }

  if (parsed.username || parsed.password) {
    throw new Error('Website URL must not contain embedded credentials');
  }

  const hostname = parsed.hostname.toLowerCase();
  if (!hostname.includes('.') && !options.allowHttpInDev) {
    throw new Error('Website URL must contain a valid public domain name');
  }

  if (!options.allowHttpInDev && PRIVATE_HOST_PATTERNS.some((re) => re.test(hostname))) {
    throw new Error('Private or loopback hostnames are not permitted');
  }

  const normalizedPort = parsed.port ? `:${parsed.port}` : '';
  const origin = `${parsed.protocol}//${hostname}${normalizedPort}`;

  return {
    canonicalUrl: origin,
    hostname,
    origin,
  };
}

/**
 * Checks whether a URL looks like a raw hosting provider endpoint that should only serve as an origin,
 * never as the preserved public company URL.
 */
export function isRawHostingOriginHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return (
    lower.endsWith('.vercel.app') ||
    lower.endsWith('.amazonaws.com') ||
    lower.endsWith('.cloudfront.net') ||
    lower.endsWith('.amplifyapp.com') ||
    lower.endsWith('.awsapprunner.com')
  );
}
