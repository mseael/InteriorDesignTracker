
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { one, query } from '../db.js';
import { text } from '../validate.js';

const router = Router();

function publicUser(row) {
  return {
    Account_ID: row.Account_ID,
    FirstName: row.FirstName,
    LastName: row.LastName,
    Email: row.Email,
  };
}

router.post('/register', async (req, res) => {
  const email = text(req.body.email);
  const firstName = text(req.body.firstName);
  const lastName = text(req.body.lastName);
  const password = typeof req.body.password === 'string' ? req.body.password : '';
  const confirm = typeof req.body.confirmPassword === 'string' ? req.body.confirmPassword : '';

  const errors = [];
  if (!email || !firstName || !lastName || !password) errors.push('All fields are required');
  if (confirm !== password) errors.push('Wrong password confirmation');
  if (password.length < 6) errors.push('Password must be at least 6 characters');

    let existing = null;
  if (errors.length === 0) {
    existing = await one(
      'SELECT "Account_ID", "Password" FROM useraccount WHERE lower("Email") = lower($1) LIMIT 1',
      [email],
    );
    if (existing && existing.Password) errors.push('Email already exists');
  }

  if (errors.length > 0) return res.status(400).json({ errors });

  const hashedPassword = await bcrypt.hash(password, 10);
  if (existing) {
    await query(
      'UPDATE useraccount SET "FirstName" = $1, "LastName" = $2, "Password" = $3 WHERE "Account_ID" = $4',
      [firstName, lastName, hashedPassword, existing.Account_ID],
    );
  } else {
    await query(
      'INSERT INTO useraccount ("FirstName", "LastName", "Email", "Password") VALUES ($1, $2, $3, $4)',
      [firstName, lastName, email, hashedPassword],
    );
  }

  res.status(201).json({ ok: true });
});

// POST /api/auth/login
router.post('/login', async (req, res) => {
  const email = text(req.body.email);
  const password = typeof req.body.password === 'string' ? req.body.password : '';

  if (!email || !password) {
    return res.status(400).json({ errors: ['Email and Password are required'] });
  }

  const user = await one('SELECT * FROM useraccount WHERE lower("Email") = lower($1) LIMIT 1', [email]);

  let passwordOk = false;
  if (user && user.Password) {
    const storedHash = user.Password;
    if (/^\$2[aby]\$/.test(storedHash)) {
      // bcrypt hash (PHP password_hash() makes these too, so old accounts still work)
      passwordOk = await bcrypt.compare(password, storedHash);
    } else if (storedHash === password) {
      // Legacy plaintext row: accept once, then upgrade it to a real hash (same as the PHP version)
      passwordOk = true;
      const newHash = await bcrypt.hash(password, 10);
      await query('UPDATE useraccount SET "Password" = $1 WHERE "Account_ID" = $2', [newHash, user.Account_ID]);
    }
  }

  if (!passwordOk) {
    return res.status(401).json({ errors: ['Wrong email/password combination'] });
  }


  req.session.accountId = user.Account_ID;
  res.json({ user: publicUser(user) });
});


router.post('/logout', (req, res) => {
  req.session = null;
  res.status(204).end();
});


router.get('/me', async (req, res) => {
  const accountId = req.session?.accountId;
  if (!accountId) return res.status(401).json({ error: 'Not logged in' });

  const user = await one(
    'SELECT "Account_ID", "FirstName", "LastName", "Email" FROM useraccount WHERE "Account_ID" = $1',
    [accountId],
  );
  if (!user) {
    req.session = null;
    return res.status(401).json({ error: 'Not logged in' });
  }
  res.json({ user: publicUser(user) });
});

export default router;
