/**
 * The stylesheet of a protocol page (`protocolText.ts`), the exact text
 * between its `<style>` tags. It is a file of its own because the build reads
 * it too: the app's Content-Security-Policy (item 163, #473) allows inline
 * styles only by hash, and the protocol preview is an iframe that inherits
 * that policy, so `vite.config.ts` hashes this string. Change it freely; the
 * hash follows.
 */
export const PROTOCOL_STYLE = `body{font:15px/1.5 system-ui,sans-serif;max-width:60rem;margin:2rem auto;padding:0 1rem;color:#1b1b1b}
table{border-collapse:collapse;margin:.5rem 0 1rem}th,td{border:1px solid #bbb;padding:.25rem .6rem;text-align:left;vertical-align:top}
td:nth-child(2){font-family:ui-monospace,monospace;word-break:break-all}h2{margin-top:2rem;border-bottom:1px solid #bbb}`;
