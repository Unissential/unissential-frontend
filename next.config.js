/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  typescript: {
    tsconfigPath: './tsconfig.json',
    ignoreBuildErrors: true,
  },
  eslint: {
    ignoreDuringBuilds: true,
  },
  images: {
    domains: ['images.unsplash.com', 'images.pexels.com', 'api.dicebear.com'],
  },
  async rewrites() {
    const apiBaseUrl = (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5000/api').replace(
      /\/+$/,
      ''
    );
    return [
      {
        source: '/api/uploads/images/:id',
        destination: `${apiBaseUrl}/uploads/images/:id`,
      },
    ];
  },
};

module.exports = nextConfig;
