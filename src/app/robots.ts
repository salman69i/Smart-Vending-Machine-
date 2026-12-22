import type { MetadataRoute } from 'next';

export default function robots(): MetadataRoute.Robots {
  const baseUrl = (process.env.NEXT_PUBLIC_APP_URL || process.env.APP_URL || 'https://washflowbd.com').replace(
    /\/+$/,
    ''
  );
  return {
    rules: [
      {
        userAgent: '*',
        allow: ['/', '/terms', '/privacy', '/refund-policy', '/contact'],
        disallow: ['/admin', '/api/', '/dashboard', '/wallet'],
      },
    ],
    sitemap: `${baseUrl}/sitemap.xml`,
  };
}
