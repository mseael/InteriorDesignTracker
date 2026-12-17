
import { Router } from 'express';
import { query, accessCondition } from '../db.js';

const router = Router();


router.get('/', async (req, res) => {
  const me = [req.accountId];

  const [projects, rooms, furnishings] = await Promise.all([
    query(
      `SELECT p."Project_ID", p."LocationAddress", p."StartDate", p."EndDate",
              p."ProjectTotalCost", p."ProjectStatus",
              u."FirstName" AS "ClientFirst", u."LastName" AS "ClientLast", u."Email" AS "ClientEmail"
       FROM project p
       LEFT JOIN client c ON p."Client_ID" = c."Client_ID"
       LEFT JOIN useraccount u ON c."Account_ID" = u."Account_ID"
       WHERE p."ProjectStatus" IN ('Completed', 'Rejected') AND ${accessCondition()}
       ORDER BY p."EndDate" DESC`,
      me,
    ),
    query(
      `SELECT r."Room_ID", r."RoomName", r."ArchivedDate",
              p."Project_ID", p."LocationAddress",
              (p."ProjectStatus" IN ('Completed', 'Rejected')) AS "projectArchived",
              (SELECT COUNT(*) FROM roomfurnishings rf
               WHERE rf."Room_ID" = r."Room_ID" AND rf."ArchivedDate" IS NULL) AS "furnishingCount",
              COALESCE(c."Account_ID" = $1, false) AS "isClient"
       FROM room r
       JOIN project p ON r."Project_ID" = p."Project_ID"
       LEFT JOIN client c ON p."Client_ID" = c."Client_ID"
       WHERE r."ArchivedDate" IS NOT NULL AND ${accessCondition()}
       ORDER BY r."ArchivedDate" DESC`,
      me,
    ),
    query(
      `SELECT rf."RoomFurnishing_ID", rf."ItemQuantity", rf."ArchivedDate",
              fi."ItemName", fi."ItemPrice",
              r."RoomName", (r."ArchivedDate" IS NOT NULL) AS "roomArchived",
              p."Project_ID", p."LocationAddress",
              (p."ProjectStatus" IN ('Completed', 'Rejected')) AS "projectArchived",
              COALESCE(c."Account_ID" = $1, false) AS "isClient"
       FROM roomfurnishings rf
       JOIN furnishinginventory fi ON rf."Item_ID" = fi."Item_ID"
       JOIN room r ON rf."Room_ID" = r."Room_ID"
       JOIN project p ON r."Project_ID" = p."Project_ID"
       LEFT JOIN client c ON p."Client_ID" = c."Client_ID"
       WHERE rf."ArchivedDate" IS NOT NULL AND ${accessCondition()}
       ORDER BY rf."ArchivedDate" DESC`,
      me,
    ),
  ]);

  res.json({ projects, rooms, furnishings });
});

export default router;
