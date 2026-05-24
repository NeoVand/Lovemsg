// Single static, fully client-rendered page. WebGPU + DOM access mean we
// can't render on the server, and the message payload lives entirely in the
// URL hash so prerender produces a valid offline-capable bundle.
export const prerender = true;
export const ssr = false;
