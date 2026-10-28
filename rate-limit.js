// Per-process limiter for a single application instance. A shared store is needed
// before running multiple instances behind a load balancer.
function createRateLimit({ limit, windowMs, maxKeys = 10000, now = Date.now }) {
  const buckets = new Map();
  return (req, res, next) => {
    const time = now();
    for (const [key, bucket] of buckets) {
      if (bucket.expires <= time) buckets.delete(key);
    }
    const key = req.ip || req.socket.remoteAddress || 'unknown';
    let bucket = buckets.get(key);
    if (!bucket) {
      // Fail closed when full; never evict an active limit to admit a new key.
      if (buckets.size >= maxKeys) {
        res.set('Retry-After', String(Math.ceil(windowMs / 1000)));
        if (req.path?.startsWith('/api/')) return res.status(429).json({ error: 'Too many requests. Please try again later.' });
        return res.status(429).render('error', { message: 'Too many requests. Please try again later.' });
      }
      bucket = { count: 0, expires: time + windowMs };
      buckets.set(key, bucket);
    }
    if (++bucket.count > limit) {
      res.set('Retry-After', String(Math.max(1, Math.ceil((bucket.expires - time) / 1000))));
      if (req.path?.startsWith('/api/')) return res.status(429).json({ error: 'Too many attempts. Please try again later.' });
      return res.status(429).render('error', { message: 'Too many attempts. Please try again later.' });
    }
    next();
  };
}
module.exports = { createRateLimit };
