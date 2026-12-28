declare module "readable-stream" {
  const streams: typeof import("node:stream");
  export default streams;
}
