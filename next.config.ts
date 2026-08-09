import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The floating dev badge sits over the book's bottom-left corner, which makes
  // design review harder than it needs to be. It never ships to production.
  devIndicators: false,
};

export default nextConfig;
