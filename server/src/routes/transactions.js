import { Router } from 'express';
import { one, query, accessCondition } from '../db.js';
import { HttpError, isDate, toId, toMoney } from '../validate.js';

const router = Router();

const TYPES = ['Income_Payment', 'Expense_Contractor', 'Expense_Furnishing'];

router.get('/', async (req, res) => {
  const me = [req.accountId];

  const [projects, transactions, totals, archived] = await Promise.all([
    query(
      `SELECT p."Project_ID", p."LocationAddress"
       FROM project p
       LEFT JOIN client c ON p."Client_ID" = c."Client_ID"
       WHERE ${accessCondition()}
         AND p."ProjectStatus" IN ('Planning', 'In Progress', 'Approved')
       ORDER BY p."Project_ID"`,
      me,
    ),
    query(
      `SELECT fl.*, p."LocationAddress",
              c."Account_ID" AS "ClientAccount",
COALESCE(NULLIF(trim(concat(u_client."FirstName", ' ', u_client."LastName")), ''), u_client."Email") AS "ClientName",
COALESCE(NULLIF(trim(concat(u_party."FirstName", ' ', u_party."LastName")), ''), u_party."Email") AS "PartyName"
       FROM financialledger fl
       JOIN project p ON fl."Project_ID" = p."Project_ID"
       JOIN useraccount u_party ON fl."Party_ID" = u_party."Account_ID"
       LEFT JOIN client c ON p."Client_ID" = c."Client_ID"
       LEFT JOIN useraccount u_client ON c."Account_ID" = u_client."Account_ID"
       WHERE fl."ArchivedDate" IS NULL AND ${accessCondition()}
       ORDER BY fl."Transaction_ID" DESC`,
      me,
    ),
    one(
      `SELECT
         COALESCE(SUM(fl."Amount") FILTER (WHERE fl."TransactionType" = 'Income_Payment'), 0) AS "totalPayments",
         COALESCE(SUM(fl."Amount") FILTER (WHERE fl."TransactionType" IN ('Expense_Contractor', 'Expense_Furnishing')), 0) AS "totalExpenses"
       FROM financialledger fl
       JOIN project p ON fl."Project_ID" = p."Project_ID"
       LEFT JOIN client c ON p."Client_ID" = c."Client_ID"
       WHERE fl."ApprovalStatus" = 'Approved' AND fl."ArchivedDate" IS NULL AND ${accessCondition()}`,
      me,
    ),
    query(
      `SELECT fl."Transaction_ID", fl."Project_ID", fl."TransactionType", fl."Amount",
              fl."TransactionDate", fl."ApprovalStatus", fl."ArchivedDate", p."LocationAddress",
              COALESCE(NULLIF(trim(concat(u_party."FirstName", ' ', u_party."LastName")), ''), u_party."Email") AS "PartyName"
       FROM financialledger fl
       JOIN project p ON fl."Project_ID" = p."Project_ID"
       JOIN useraccount u_party ON fl."Party_ID" = u_party."Account_ID"
       LEFT JOIN client c ON p."Client_ID" = c."Client_ID"
       WHERE fl."ArchivedDate" IS NOT NULL AND ${accessCondition()}
       ORDER BY fl."Transaction_ID" DESC`,
      me,
    ),
  ]);

  res.json({
    projects,
    transactions,
    archived,
    totals: {
      totalPayments: totals.totalPayments,
      totalExpenses: totals.totalExpenses,
      balance: totals.totalPayments - totals.totalExpenses,
    },
  });
});
router.post('/', async (req, res) => {
  const projectId = toId(req.body.projectId);
  const type = req.body.transactionType;
  const amount = toMoney(req.body.amount);
  const date = req.body.transactionDate;

  if (!projectId || !TYPES.includes(type) || amount === null || !isDate(date)) {
    throw new HttpError(400, 'Please pick a project, type, amount and date.');
  }

  const allowed = await one(
    `SELECT p."Project_ID"
     FROM project p
     LEFT JOIN client c ON p."Client_ID" = c."Client_ID"
     WHERE p."Project_ID" = $2 AND ${accessCondition()}`,
    [req.accountId, projectId],
  );
  if (!allowed) throw new HttpError(403, 'You are not part of that project.');

  const transaction = await one(
    `INSERT INTO financialledger ("Project_ID", "Party_ID", "TransactionType", "Amount", "TransactionDate", "ApprovalStatus")
     VALUES ($1, $2, $3, $4, $5, 'Pending')
     RETURNING "Transaction_ID"`,
    [projectId, req.accountId, type, amount, date],
  );
  res.status(201).json({ transaction });
});

router.patch('/:id/status', async (req, res) => {
  const transactionId = toId(req.params.id);
  const status = req.body.status;
  if (!transactionId || !['Approved', 'Rejected'].includes(status)) {
    throw new HttpError(400, 'Invalid status.');
  }

  const updated = await query(
    `UPDATE financialledger fl
     SET "ApprovalStatus" = $1
     FROM project p
     JOIN client c ON p."Client_ID" = c."Client_ID"
     WHERE fl."Transaction_ID" = $2
       AND fl."Project_ID" = p."Project_ID"
       AND c."Account_ID" = $3
       AND fl."ApprovalStatus" = 'Pending'
       AND fl."ArchivedDate" IS NULL
     RETURNING fl."Transaction_ID"`,
    [status, transactionId, req.accountId],
  );
  if (updated.length === 0) {
    throw new HttpError(403, 'Only the client can approve or reject a pending transaction.');
  }
  res.json({ ok: true });
});


async function findTransaction(transactionId, accountId) {
  if (!transactionId) return null;
  return one(
    `SELECT fl."Transaction_ID", fl."ArchivedDate", fl."ApprovalStatus"
     FROM financialledger fl
     JOIN project p ON fl."Project_ID" = p."Project_ID"
     LEFT JOIN client c ON p."Client_ID" = c."Client_ID"
     WHERE fl."Transaction_ID" = $2 AND ${accessCondition()}`,
    [accountId, transactionId],
  );
}

router.post('/:id/archive', async (req, res) => {
  const transactionId = toId(req.params.id);
  const row = await findTransaction(transactionId, req.accountId);
  if (!row || row.ArchivedDate) throw new HttpError(404, 'Transaction not found, or it is already archived.');
  if (row.ApprovalStatus === 'Pending') {
    throw new HttpError(409, 'A pending transaction can only be hidden after the client reviews it.');
  }
  await query(`UPDATE financialledger SET "ArchivedDate" = now() WHERE "Transaction_ID" = $1`, [transactionId]);
  res.json({ ok: true });
});

router.post('/:id/restore', async (req, res) => {
  const transactionId = toId(req.params.id);
  const row = await findTransaction(transactionId, req.accountId);
  if (!row || !row.ArchivedDate) throw new HttpError(404, 'Archived transaction not found.');
  await query(`UPDATE financialledger SET "ArchivedDate" = NULL WHERE "Transaction_ID" = $1`, [transactionId]);
  res.json({ ok: true });
});

export default router;
