declare module "*.svg" {
  const src: string;
  export default src;
}

declare module "*.jpg" {
  const src: string;
  export default src;
}

// Project-root wallpaper, exposed to the renderer via the "@wallpaper"
// alias in electron.vite.config.ts (build-time bundled copy of wallpaper.jpg).
declare module "@wallpaper" {
  const src: string;
  export default src;
}

declare module "*.woff2" {
  const src: string;
  export default src;
}
