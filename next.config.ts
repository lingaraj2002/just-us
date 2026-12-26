import type { NextConfig } from 'next';

const config: NextConfig = {
  poweredByHeader: false,
  devIndicators: false,
  // Compile only the backend selection flag. Credentials always stay server-side.
  ...(process.env.JUST_US_VERCEL_BUILD === '1' && { env: { JUST_US_CLOUD: '1' } }),
  output: process.env.JUST_US_STANDALONE === '1' ? 'standalone' : undefined,
  async headers() {
    return [{
      source: '/:path*',
      headers: [
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        { key: 'Content-Security-Policy', value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'" },
      ],
    }];
  },
};
export default config;
