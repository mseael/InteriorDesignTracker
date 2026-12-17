
export function requireAuth(req, res, next) {
  const accountId = req.session?.accountId;
  if (!accountId) {
    return res.status(401).json({ error: 'Please log in first.' });
  }
  req.accountId = accountId;
  next();
}
