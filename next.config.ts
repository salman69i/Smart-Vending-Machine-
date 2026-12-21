import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  serverExternalPackages: [
    '@electric-sql/pglite',
    '@electric-sql/pglite-socket',
    '@prisma/client',
    'aedes',
    'bcryptjs',
    'bullmq',
    'exceljs',
    'googleapis',
    'ioredis',
    'mqtt',
  ],
  images: {
    unoptimized: true,
  },
  async rewrites() {
    return [{ source: '/favicon.ico', destination: '/icons/icon-192.svg' }];
  },
  webpack: (config) => {
    config.resolve.extensionAlias = {
      '.js': ['.ts', '.tsx', '.js'],
      '.jsx': ['.tsx', '.jsx'],
    };
    return config;
  },
};

export default nextConfig;
