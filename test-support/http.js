const http = require('node:http');
const { Duplex } = require('node:stream');

// Exercise the real HTTP middleware/session pipeline without binding a network port.
function createClient(app, { encrypted = false } = {}) {
  let cookie = '';
  return {
    get cookie() { return cookie; },
    set cookie(value) { cookie = value; },
    async request(method, url, body, headers = {}) {
      return new Promise((resolve, reject) => {
        const chunks = [];
        const socket = new Duplex({ read() {}, write(chunk, encoding, callback) { chunks.push(Buffer.from(chunk));callback(); } });
        socket.remoteAddress = '127.0.0.1';
        socket.encrypted = encrypted;
        const req = new http.IncomingMessage(socket);
        req.method = method;req.url = url;req.httpVersion = '1.1';req.complete = true;
        req.headers = { host: 'localhost', connection: 'close', ...headers };
        if (cookie) req.headers.cookie = cookie;
        const encoded = body === undefined ? '' : new URLSearchParams(body).toString();
        if (body !== undefined) {
          req.headers['content-type'] = 'application/x-www-form-urlencoded';
          req.headers['content-length'] = String(Buffer.byteLength(encoded));
        }
        const res = new http.ServerResponse(req);
        res.assignSocket(socket);
        const timeout = setTimeout(() => reject(new Error(`Request timed out: ${method} ${url}`)), 10000);
        res.once('finish', () => {
          clearTimeout(timeout);
          const responseHeaders = res.getHeaders();
          const cookies = responseHeaders['set-cookie'] ? [].concat(responseHeaders['set-cookie']) : null;
          if (cookies) responseHeaders['set-cookie'] = cookies;
          if (cookies) cookie = cookies.at(-1).split(';')[0];
          const raw = Buffer.concat(chunks).toString();
          const html = raw.slice(raw.indexOf('\r\n\r\n') + 4);
          socket.destroy();
          resolve({ status: res.statusCode, headers: responseHeaders, html });
        });
        res.once('error', error => { clearTimeout(timeout);reject(error); });
        app.handle(req, res);
        req.push(encoded || null);
        if (encoded) req.push(null);
      });
    },
    get(url, headers) { return this.request('GET', url, undefined, headers); },
    post(url, body) { return this.request('POST', url, body); }
  };
}
function token(response) {
  const match = response.html.match(/name="_csrf" value="([a-f0-9]{64})"/);
  if (!match) throw new Error('No form token in response');
  return match[1];
}
function bookingToken(response) {
  const match = response.html.match(/name="booking_token" value="([a-f0-9]{64}\.[a-f0-9]{64})"/);
  if (!match) throw new Error('No booking token in response');
  return match[1];
}
function fareQuote(response) {
  const match=response.html.match(/name="fare_quote" value="([a-f0-9]{64}\.[a-f0-9]{64})"/);
  if(!match) throw new Error('No fare quote in response');
  return match[1];
}
module.exports = { createClient, token, bookingToken, fareQuote };
