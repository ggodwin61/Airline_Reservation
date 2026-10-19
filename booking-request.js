const crypto = require('node:crypto');
const sign = (nonce, secret) => crypto.createHmac('sha256', secret).update(nonce).digest('hex');
function issueBookingToken(secret) {
  const nonce = crypto.randomBytes(32).toString('hex');
  return `${nonce}.${sign('booking:'+nonce, secret)}`;
}
function bookingRequestKey(token, secret) {
  if (typeof token !== 'string' || !/^[a-f0-9]{64}\.[a-f0-9]{64}$/.test(token)) return null;
  const [nonce, signature] = token.split('.');
  if (!crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(sign('booking:'+nonce, secret)))) return null;
  return crypto.createHash('sha256').update(secret).update(token).digest('hex');
}
module.exports = { issueBookingToken, bookingRequestKey };
function issueFareQuote(fingerprint, secret) {
  return `${fingerprint}.${sign('fare:'+fingerprint, secret)}`;
}
function readFareQuote(quote, secret) {
  if (typeof quote!=='string' || !/^[a-f0-9]{64}\.[a-f0-9]{64}$/.test(quote)) return null;
  const [fingerprint, signature]=quote.split('.');
  return crypto.timingSafeEqual(Buffer.from(signature),Buffer.from(sign('fare:'+fingerprint,secret))) ? fingerprint : null;
}
module.exports.issueFareQuote=issueFareQuote;
module.exports.readFareQuote=readFareQuote;
