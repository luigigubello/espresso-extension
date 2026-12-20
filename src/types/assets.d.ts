// esbuild bundles these files as plain strings (see scripts/build.mjs).
declare module '*.dat' {
  const text: string;
  export default text;
}
