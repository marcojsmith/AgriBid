/**
 * The libraries every page downloads, each in a file of its own. A file's name
 * holds a hash of its contents, so after a deploy that only changes app code a
 * returning visitor keeps these from the browser's cache. Read by
 * `vite.config.ts`.
 *
 * Only libraries that are part of every first load belong here: a group is
 * downloaded whole, so adding one that only some pages use would hand it to
 * all of them.
 */
export const VENDOR_GROUPS = [
  {
    name: "vendor-react",
    test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/,
  },
  {
    name: "vendor-router",
    test: /node_modules[\\/](react-router|react-router-dom)[\\/]/,
  },
  { name: "vendor-convex", test: /node_modules[\\/]convex[\\/]/ },
  {
    name: "vendor-clerk",
    test: /node_modules[\\/](@clerk|swr|dequal|use-sync-external-store)[\\/]/,
  },
  { name: "vendor-sonner", test: /node_modules[\\/]sonner[\\/]/ },
];
