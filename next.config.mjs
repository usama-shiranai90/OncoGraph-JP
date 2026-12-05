export default {
  serverExternalPackages: ["exceljs", "pg"],
  devIndicators: false,
  // Link-only test deployment: keep every page out of search engines.
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }],
      },
    ];
  },
};
