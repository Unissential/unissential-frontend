const apiUrl = process.env.NEXT_PUBLIC_API_URL;
const appUrl = process.env.NEXT_PUBLIC_APP_URL;
if (process.env.NODE_ENV === 'production') {
  let parsed;
  try {
    parsed = new URL(apiUrl);
  } catch {
    throw new Error('NEXT_PUBLIC_API_URL must be a valid HTTPS URL in production');
  }
  if (
    parsed.protocol !== 'https:' ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash
  ) {
    throw new Error('NEXT_PUBLIC_API_URL must be a valid HTTPS URL in production');
  }
  try {
    parsed = new URL(appUrl);
  } catch {
    throw new Error('NEXT_PUBLIC_APP_URL must be an exact HTTPS origin in production');
  }
  if (parsed.protocol !== 'https:' || parsed.origin !== appUrl) {
    throw new Error('NEXT_PUBLIC_APP_URL must be an exact HTTPS origin in production');
  }
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  reactStrictMode: true,
  typescript: {
    tsconfigPath: './tsconfig.json',
  },
  images: {
    remotePatterns: [
      { hostname: 'images.unsplash.com' },
      { hostname: 'images.pexels.com' },
      { hostname: 'api.dicebear.com' },
    ],
  },
  async rewrites() {
    const apiBaseUrl = (apiUrl || 'http://localhost:5000/api').replace(/\/+$/, '');
    return [
      {
        source: '/api/uploads/images/:id',
        destination: `${apiBaseUrl}/uploads/images/:id`,
      },
    ];
  },
};

module.exports = nextConfig;
