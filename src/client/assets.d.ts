// Vite turns an imported image into its built URL (under /assets/, which guests can load).
declare module "*.svg" {
  const url: string;
  export default url;
}
