import jwt from 'jsonwebtoken';
export function authenticate(req, res, next) {
  const raw = req.headers.authorization || '';
  const cookieToken = (req.headers.cookie || '').split(';').map(x=>x.trim())
    .find(x=>x.startsWith('access_token='))?.slice('access_token='.length);
  const token = raw.startsWith('Bearer ') ? raw.slice(7) : decodeURIComponent(cookieToken || '');
  if (!token) return res.status(401).json({ error: 'Bearer token required' });
  try {
    const claims = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
    if (claims.type !== 'access' || !claims.sub || !claims.exp || !['ADMIN','USER'].includes(claims.role))
      return res.status(401).json({ error: 'Invalid access token' });
    req.user = { username: claims.sub, role: claims.role, jti: claims.jti };
    req.accessToken = token;
    next();
  } catch {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
}
export const adminOnly = (req,res,next) =>
  req.user?.role === 'ADMIN' ? next() : res.status(403).json({error:'ADMIN role required'});
