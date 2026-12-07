const path = require('path');

const isCapacitorExport = process.env.CAPACITOR_EXPORT === 'true';

/** @type {import('next/dist/shared/lib/config-shared').NextConfig} */
const nextConfig = {
  ...(isCapacitorExport ? { output: 'export', images: { unoptimized: true } } : {}),
  // Explicitly set Turbopack root to the monorepo root to silence warnings
  turbopack: {
    root: path.join(__dirname, '..', '..'),
  },
  typescript: {
    ignoreBuildErrors: true,
  },
  // Temporarily disable Turbopack filesystem cache in dev to avoid persistence panics
  experimental: {
    turbopackFileSystemCacheForDev: false,
  },
};

module.exports = nextConfig;
