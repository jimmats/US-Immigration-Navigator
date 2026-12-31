// A small stand-in for fetch(). Node's built-in fetch loads WebAssembly, which fails on
// hosts that cap address space (CloudLinux cPanel). node:https does not.
import { createRequire } from 'node:module';
import https from 'node:https';
import zlib from 'node:zlib';

// require, not import: an ES import of node:http would load WebAssembly too.
const http = createRequire(import.meta.url)('node:http');
const MAX_BYTES = 15_000_000;
const DECODERS = { gzip: zlib.gunzipSync, deflate: zlib.inflateSync, br: zlib.brotliDecompressSync };

function request(url, { method = 'GET', headers = {}, body, signal } = {}, redirects = 5) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const lib = target.protocol === 'http:' ? http : https;
    const length = body === undefined ? {} : { 'content-length': Buffer.byteLength(body) };
    const req = lib.request(target, { method, headers: { ...headers, ...length }, signal }, res => {
      const { statusCode: status, headers: received } = res;
      // Only plain page reads follow redirects, so an API key is never forwarded elsewhere.
      if (method === 'GET' && [301, 302, 303, 307, 308].includes(status) && received.location) {
        res.resume();
        if (!redirects) return reject(new Error('Too many redirects'));
        const next = new URL(received.location, target);
        const forwarded = { ...headers };
        if (next.host !== target.host) delete forwarded.authorization;
        if (target.protocol === 'https:' && next.protocol !== 'https:') return reject(new Error('Insecure redirect'));
        return resolve(request(next, { method, headers: forwarded, signal }, redirects - 1));
      }
      const parts = [];
      let size = 0;
      res.on('data', part => {
        size += part.length;
        if (size > MAX_BYTES) req.destroy(new Error('Response too large'));
        else parts.push(part);
      });
      res.on('error', reject);
      res.on('end', () => {
        try {
          let data = Buffer.concat(parts);
          const decode = DECODERS[received['content-encoding']];
          if (decode && data.length) data = decode(data, { maxOutputLength: MAX_BYTES });
          const text = data.toString('utf8');
          resolve({
            ok: status >= 200 && status < 300,
            status,
            url: target.href,
            headers: { get: name => received[name.toLowerCase()] ?? null },
            text: async () => text,
            json: async () => JSON.parse(text),
          });
        } catch (error) { reject(error); }
      });
    });
    req.on('error', reject);
    req.end(body);
  });
}

// An object so that tests can substitute a fake.
export const transport = { fetch: request };
