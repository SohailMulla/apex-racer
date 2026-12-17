/**
 * The app is a single client-side page, so it exports cleanly as static HTML.
 * For GitHub Pages project sites the site lives under /<repo-name>/, which is
 * what NEXT_PUBLIC_BASE_PATH is for: the workflow sets it, local builds leave
 * it empty and run at the root.
 */
const basePath = process.env.NEXT_PUBLIC_BASE_PATH || '';

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'export',
  trailingSlash: true,
  basePath,
  assetPrefix: basePath || undefined,
  images: { unoptimized: true },
  reactStrictMode: false,
};

export default nextConfig;
