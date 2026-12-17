import { Router } from 'express';
import multer from 'multer';
import { one, query, withTransaction } from '../db.js';
import { saveProposalFile } from '../storage.js';
import { HttpError, isDate, text, toId, toMoney } from '../validate.js';

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });

const TASK_STATUSES = ['Pending', 'In Progress', 'Completed'];
export const ARCHIVED_STATUSES = ['Completed', 'Rejected'];
const PRIORITIES = ['Low', 'Medium', 'High'];

router.post('/proposals', upload.single('proposal_file'), async (req, res) => {
  const clientEmail = text(req.body.client_email);
  const address = text(req.body.location_address);
  const startDate = req.body.start_date;
  const endDate = req.body.end_date;
  const cost = toMoney(req.body.project_cost);

  if (!clientEmail || !address || !isDate(startDate) || !isDate(endDate) || cost === null) {
    throw new HttpError(400, 'Please fill in every field of the proposal.');
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clientEmail)) throw new HttpError(400, 'Please enter a valid client email.');
  if (!req.file) throw new HttpError(400, 'Please attach the proposal file.');

  const proposalFilePath = await saveProposalFile(req.file);

  const project = await withTransaction(async (db) => {
    // 1) A client account with this email that already has a client record
    const { rows: found } = await db.query(
      `SELECT u."Account_ID", c."Client_ID"
       FROM useraccount u
       JOIN client c ON u."Account_ID" = c."Account_ID"
       WHERE lower(u."Email") = lower($1)
       ORDER BY c."Client_ID"
       LIMIT 1`,
      [clientEmail],
    );
    let clientId = found[0]?.Client_ID;

    if (!clientId) {
      const { rows: users } = await db.query(
        `SELECT "Account_ID" FROM useraccount
         WHERE lower("Email") = lower($1)
         ORDER BY "Account_ID" LIMIT 1`,
        [clientEmail],
      );
      let clientAccountId = users[0]?.Account_ID;


      if (!clientAccountId) {
        const { rows: inserted } = await db.query(
          `INSERT INTO useraccount ("Email", "AccountStatus")
           VALUES ($1, 'Active') RETURNING "Account_ID"`,
          [clientEmail],
        );
        clientAccountId = inserted[0].Account_ID;
      }

      const { rows: newClient } = await db.query(
        `INSERT INTO client ("Account_ID", "CreatedBy_ID", "BudgetAllocation")
         VALUES ($1, $2, 0.00) RETURNING "Client_ID"`,
        [clientAccountId, req.accountId],
      );
      clientId = newClient[0].Client_ID;
    }

    const { rows } = await db.query(
      `INSERT INTO project ("Client_ID", "CreatedBy_ID", "LocationAddress", "StartDate", "EndDate",
                            "ProjectTotalCost", "ProjectProposalFile", "ProjectStatus")
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'Pending')
       RETURNING "Project_ID"`,
      [clientId, req.accountId, address, startDate, endDate, cost, proposalFilePath],
    );
    return rows[0];
  });

  res.status(201).json({ project });
});

const projectRouter = Router({ mergeParams: true });
router.use('/:id', loadProject, projectRouter);

async function loadProject(req, res, next) {
  const projectId = toId(req.params.id);
  if (!projectId) throw new HttpError(400, 'Invalid project ID.');

  const row = await one(
    `SELECT p."Project_ID", p."Client_ID", p."CreatedBy_ID", p."ProjectStatus",
            c."Account_ID" AS "ClientAccount_ID",
            EXISTS (SELECT 1 FROM projectassignment pa
                    WHERE pa."Project_ID" = p."Project_ID" AND pa."Account_ID" = $2) AS "isAssigned"
     FROM project p
     LEFT JOIN client c ON p."Client_ID" = c."Client_ID"
     WHERE p."Project_ID" = $1`,
    [projectId, req.accountId],
  );
  if (!row) throw new HttpError(404, 'Project details not found.');

  const isClient = row.ClientAccount_ID === req.accountId;
  const isProjectCreator = row.CreatedBy_ID === req.accountId;
  if (!isClient && !isProjectCreator && !row.isAssigned) {
    throw new HttpError(403, 'You do not have access to this project.');
  }

  req.project = {
    id: projectId,
    status: row.ProjectStatus,
    clientId: row.Client_ID,
    isClient,
    isProjectCreator,
    isArchived: ARCHIVED_STATUSES.includes(row.ProjectStatus),
  };
  next();
}

function clientOnly(req, res, next) {
  if (!req.project.isClient) throw new HttpError(403, 'Only the client can do this.');
  next();
}

function designerOnly(req, res, next) {
  if (req.project.isClient) throw new HttpError(403, 'Clients cannot edit the project.');
  next();
}

// GET /api/projects/:id  -> everything Project.php showed
projectRouter.get('/', async (req, res) => {
  const { id: projectId, isClient, isProjectCreator } = req.project;

  const project = await one(
    `SELECT p.*, u."FirstName" AS "ClientFirst", u."LastName" AS "ClientLast", u."Email" AS "ClientEmail"
     FROM project p
     LEFT JOIN client c ON p."Client_ID" = c."Client_ID"
     LEFT JOIN useraccount u ON c."Account_ID" = u."Account_ID"
     WHERE p."Project_ID" = $1`,
    [projectId],
  );

  const rooms = await query(
    `SELECT r.*, rc."FirstName" AS "ContractorFirst", rc."LastName" AS "ContractorLast",
            rc."Email" AS "ContractorEmail"
     FROM room r
     LEFT JOIN LATERAL (
       SELECT u."FirstName", u."LastName", u."Email"
       FROM roomcontractor x
       JOIN useraccount u ON x."Contractor_ID" = u."Account_ID"
       WHERE x."Room_ID" = r."Room_ID"
       ORDER BY x."RoomContractor_ID" DESC
       LIMIT 1
     ) rc ON true
     WHERE r."Project_ID" = $1 AND r."ArchivedDate" IS NULL
     ORDER BY r."RoomName" ASC`,
    [projectId],
  );

  const furnishings = await query(
    `SELECT rf.*, fi."ItemName", fi."ItemPrice"
     FROM roomfurnishings rf
     JOIN furnishinginventory fi ON rf."Item_ID" = fi."Item_ID"
     JOIN room r ON rf."Room_ID" = r."Room_ID"
     WHERE r."Project_ID" = $1 AND r."ArchivedDate" IS NULL AND rf."ArchivedDate" IS NULL
     ORDER BY rf."RoomFurnishing_ID"`,
    [projectId],
  );
  for (const room of rooms) {
    room.furnishings = furnishings.filter((f) => f.Room_ID === room.Room_ID);
  }

  const milestones = await query(
    `SELECT * FROM milestone WHERE "Project_ID" = $1 ORDER BY "StartDate" ASC, "Milestone_ID" ASC`,
    [projectId],
  );
  const tasks = await query(
    `SELECT t.*, CASE WHEN r."ArchivedDate" IS NOT NULL THEN r."RoomName" || ' (archived)' ELSE r."RoomName" END AS "RoomName"
     FROM task t
     JOIN milestone m ON t."Milestone_ID" = m."Milestone_ID"
     LEFT JOIN room r ON t."Room_ID" = r."Room_ID"
     WHERE m."Project_ID" = $1
     ORDER BY t."StartDate" ASC, t."Task_ID" ASC`,
    [projectId],
  );
  for (const milestone of milestones) {
    milestone.tasks = tasks.filter((t) => t.Milestone_ID === milestone.Milestone_ID);
  }


  let inventory = [];
  if (!isClient) {
    inventory = await query(
      `SELECT "Item_ID", "ItemName", "ItemPrice" FROM furnishinginventory ORDER BY "ItemName" ASC`,
    );
  }

  res.json({ project, rooms, milestones, inventory, isClient, isProjectCreator, isArchived: req.project.isArchived });
});

projectRouter.use((req, res, next) => {
  if (req.method !== 'GET' && req.project.isArchived) {
    throw new HttpError(409, 'This project is archived, so it can no longer be changed.');
  }
  next();
});

projectRouter.post('/proposal', clientOnly, async (req, res) => {
  const action = req.body.action;
  if (!['accept', 'decline'].includes(action)) throw new HttpError(400, 'Unknown action.');
  if (req.project.status !== 'Pending') throw new HttpError(409, 'This proposal was already answered.');

  const newStatus = action === 'accept' ? 'Approved' : 'Rejected';
  await query(
    `UPDATE project SET "ProjectStatus" = $1 WHERE "Project_ID" = $2 AND "Client_ID" = $3`,
    [newStatus, req.project.id, req.project.clientId],
  );
  res.json({ ok: true, status: newStatus });
});

projectRouter.post('/milestones/:milestoneId/review', clientOnly, async (req, res) => {
  const milestoneId = toId(req.params.milestoneId);
  const action = req.body.action;
  const feedback = text(req.body.feedback) || null;
  if (!milestoneId || !['approve', 'reject'].includes(action)) throw new HttpError(400, 'Invalid request.');

  const milestone = await one(
    `SELECT m."Milestone_ID", m."MilestoneStatus",
            COUNT(t."Task_ID") AS "taskCount",
            COUNT(t."Task_ID") FILTER (WHERE t."TaskStatus" = 'Completed') AS "doneCount"
     FROM milestone m
     LEFT JOIN task t ON t."Milestone_ID" = m."Milestone_ID"
     WHERE m."Milestone_ID" = $1 AND m."Project_ID" = $2
     GROUP BY m."Milestone_ID"`,
    [milestoneId, req.project.id],
  );
  if (!milestone) throw new HttpError(404, 'Milestone not found in this project.');
  if (milestone.MilestoneStatus === 'Completed') throw new HttpError(409, 'This milestone is already completed.');
  if (milestone.taskCount === 0 || milestone.doneCount !== milestone.taskCount) {
    throw new HttpError(409, 'Milestone cannot be reviewed yet because some tasks are still in progress.');
  }

  await withTransaction(async (db) => {
    if (action === 'approve') {
      await db.query(
        `UPDATE milestone
         SET "MilestoneStatus" = 'Completed', "Feedback" = $1,
             "ApprovalStatus" = 'Approved', "ApprovalDate" = CURRENT_DATE
         WHERE "Milestone_ID" = $2`,
        [feedback, milestoneId],
      );
    } else {
      await db.query(
        `UPDATE milestone
         SET "MilestoneStatus" = 'In Progress', "Feedback" = $1, "ApprovalStatus" = 'Rejected'
         WHERE "Milestone_ID" = $2`,
        [feedback, milestoneId],
      );
      await db.query(`UPDATE task SET "TaskStatus" = 'In Progress' WHERE "Milestone_ID" = $1`, [milestoneId]);
    }
  });

  res.json({ ok: true });
});


projectRouter.post('/rooms', designerOnly, async (req, res) => {
  const roomName = text(req.body.roomName);
  const contractorEmail = text(req.body.contractorEmail);
  const laborCost = toMoney(req.body.laborCost);
  if (!roomName) throw new HttpError(400, 'Room name is required.');
  
  // Contractor is optional. If an email is typed, it must belong to an existing account.
  let contractorId = null;
  if (contractorEmail) {
    const contractor = await one(
      `SELECT "Account_ID" FROM useraccount WHERE lower("Email") = lower($1) LIMIT 1`,
      [contractorEmail],
    );
    if (!contractor) throw new HttpError(400, `No account found with the email ${contractorEmail}.`);
    contractorId = contractor.Account_ID;
  }

  const room = await withTransaction(async (db) => {
    const { rows } = await db.query(
      `INSERT INTO room ("Project_ID", "RoomName", "RoomCost", "RoomStatus")
       VALUES ($1, $2, $3, 'In Progress') RETURNING "Room_ID"`,
      [req.project.id, roomName, laborCost],
    );
    const newRoomId = rows[0].Room_ID;

    if (contractorId) {
      await db.query(
        `INSERT INTO roomcontractor ("Room_ID", "Contractor_ID", "AssignedDate", "ContractorStatus")
         VALUES ($1, $2, CURRENT_DATE, 'Assigned')`,
        [newRoomId, contractorId],
      );
    }
    return rows[0];
  });

  res.status(201).json({ room });
});

projectRouter.post('/rooms/:roomId/archive', designerOnly, async (req, res) => {
  const roomId = toId(req.params.roomId);
  const updated = roomId
    ? await query(
        `UPDATE room SET "ArchivedDate" = now()
         WHERE "Room_ID" = $1 AND "Project_ID" = $2 AND "ArchivedDate" IS NULL
         RETURNING "Room_ID"`,
        [roomId, req.project.id],
      )
    : [];
  if (updated.length === 0) throw new HttpError(404, 'Room not found in this project, or it is already archived.');
  res.json({ ok: true });
});


projectRouter.post('/rooms/:roomId/restore', designerOnly, async (req, res) => {
  const roomId = toId(req.params.roomId);
  const updated = roomId
    ? await query(
        `UPDATE room SET "ArchivedDate" = NULL
         WHERE "Room_ID" = $1 AND "Project_ID" = $2 AND "ArchivedDate" IS NOT NULL
         RETURNING "Room_ID"`,
        [roomId, req.project.id],
      )
    : [];
  if (updated.length === 0) throw new HttpError(404, 'Archived room not found in this project.');
  res.json({ ok: true });
});


projectRouter.post('/rooms/:roomId/furnishings', designerOnly, async (req, res) => {
  const roomId = toId(req.params.roomId);
  const existingItemId = toId(req.body.existingItemId);
  const itemName = text(req.body.itemName);
  const itemPrice = toMoney(req.body.itemPrice);
  const quantity = toId(req.body.quantity);

  if (!quantity) throw new HttpError(400, 'Quantity must be at least 1.');
  const room = roomId && (await one(
    `SELECT "Room_ID" FROM room WHERE "Room_ID" = $1 AND "Project_ID" = $2 AND "ArchivedDate" IS NULL`,
    [roomId, req.project.id],
  ));
  if (!room) throw new HttpError(404, 'Room not found in this project.');

  if (existingItemId) {
    await query(
      `INSERT INTO roomfurnishings ("Room_ID", "Item_ID", "ItemQuantity") VALUES ($1, $2, $3)`,
      [roomId, existingItemId, quantity],
    );
  } else {
    if (!itemName || itemPrice === null || itemPrice < 0) {
      throw new HttpError(400, 'Enter an item name and a price, or pick an existing item.');
    }
    await withTransaction(async (db) => {
      const { rows } = await db.query(
        `INSERT INTO furnishinginventory ("ItemName", "ItemPrice") VALUES ($1, $2) RETURNING "Item_ID"`,
        [itemName, itemPrice],
      );
      await db.query(
        `INSERT INTO roomfurnishings ("Room_ID", "Item_ID", "ItemQuantity") VALUES ($1, $2, $3)`,
        [roomId, rows[0].Item_ID, quantity],
      );
    });
  }

  res.status(201).json({ ok: true });
});

async function assertFurnishingInProject(roomFurnishingId, projectId) {
  const row = roomFurnishingId && (await one(
    `SELECT rf."RoomFurnishing_ID"
     FROM roomfurnishings rf
     JOIN room r ON rf."Room_ID" = r."Room_ID"
     WHERE rf."RoomFurnishing_ID" = $1 AND r."Project_ID" = $2
       AND rf."ArchivedDate" IS NULL AND r."ArchivedDate" IS NULL`,
    [roomFurnishingId, projectId],
  ));
  if (!row) throw new HttpError(404, 'Furnishing not found in this project.');
}

projectRouter.put('/furnishings/:furnishingId', designerOnly, async (req, res) => {
  const roomFurnishingId = toId(req.params.furnishingId);
  const itemId = toId(req.body.itemId);
  const quantity = toId(req.body.quantity);
  if (!itemId || !quantity) throw new HttpError(400, 'Pick an item and a quantity of at least 1.');

  await assertFurnishingInProject(roomFurnishingId, req.project.id);
  await query(
    `UPDATE roomfurnishings SET "Item_ID" = $1, "ItemQuantity" = $2 WHERE "RoomFurnishing_ID" = $3`,
    [itemId, quantity, roomFurnishingId],
  );
  res.json({ ok: true });
});

projectRouter.post('/furnishings/:furnishingId/archive', designerOnly, async (req, res) => {
  const roomFurnishingId = toId(req.params.furnishingId);
  await assertFurnishingInProject(roomFurnishingId, req.project.id);
  await query(`UPDATE roomfurnishings SET "ArchivedDate" = now() WHERE "RoomFurnishing_ID" = $1`, [roomFurnishingId]);
  res.json({ ok: true });
});

projectRouter.post('/furnishings/:furnishingId/restore', designerOnly, async (req, res) => {
  const roomFurnishingId = toId(req.params.furnishingId);
  const row = roomFurnishingId && (await one(
    `SELECT rf."ArchivedDate", r."RoomName", r."ArchivedDate" AS "RoomArchivedDate"
     FROM roomfurnishings rf
     JOIN room r ON rf."Room_ID" = r."Room_ID"
     WHERE rf."RoomFurnishing_ID" = $1 AND r."Project_ID" = $2`,
    [roomFurnishingId, req.project.id],
  ));
  if (!row || !row.ArchivedDate) throw new HttpError(404, 'Archived furnishing not found in this project.');
  if (row.RoomArchivedDate) {
    throw new HttpError(409, `Restore the room "${row.RoomName}" first. It is archived too.`);
  }
  await query(`UPDATE roomfurnishings SET "ArchivedDate" = NULL WHERE "RoomFurnishing_ID" = $1`, [roomFurnishingId]);
  res.json({ ok: true });
});

projectRouter.post('/milestones', designerOnly, async (req, res) => {
  const milestoneName = text(req.body.milestoneName);
  const { startDate, dueDate } = req.body;
  const tasks = Array.isArray(req.body.tasks) ? req.body.tasks : [];

  if (!milestoneName || !isDate(startDate) || !isDate(dueDate)) {
    throw new HttpError(400, 'Milestone name, start date and due date are required.');
  }

  const projectRooms = await query(
    `SELECT "Room_ID" FROM room WHERE "Project_ID" = $1 AND "ArchivedDate" IS NULL`,
    [req.project.id],
  );
  const roomIds = new Set(projectRooms.map((r) => r.Room_ID));

  const cleanTasks = tasks
    .map((t) => ({
      name: text(t?.name),
      roomId: toId(t?.roomId),
      priority: PRIORITIES.includes(t?.priority) ? t.priority : 'Medium',
      dueDate: isDate(t?.dueDate) ? t.dueDate : dueDate,
    }))
    .filter((t) => t.name);

  for (const t of cleanTasks) {
    if (!t.roomId || !roomIds.has(t.roomId)) {
      throw new HttpError(400, `Task "${t.name}" needs a room from this project.`);
    }
  }

  const milestone = await withTransaction(async (db) => {
    const { rows } = await db.query(
      `INSERT INTO milestone ("Project_ID", "MilestoneName", "StartDate", "DueDate", "MilestoneStatus", "ApprovalStatus")
       VALUES ($1, $2, $3, $4, 'In Progress', 'Pending') RETURNING "Milestone_ID"`,
      [req.project.id, milestoneName, startDate, dueDate],
    );
    const newMilestoneId = rows[0].Milestone_ID;

    for (const t of cleanTasks) {
      await db.query(
        `INSERT INTO task ("Milestone_ID", "Room_ID", "TaskName", "StartDate", "DueDate", "TaskStatus", "PriorityLabel")
         VALUES ($1, $2, $3, $4, $5, 'Pending', $6)`,
        [newMilestoneId, t.roomId, t.name, startDate, t.dueDate, t.priority],
      );
    }
    return rows[0];
  });

  res.status(201).json({ milestone });
});

projectRouter.patch('/tasks/:taskId', designerOnly, async (req, res) => {
  const taskId = toId(req.params.taskId);
  const status = text(req.body.status);
  if (!taskId || !TASK_STATUSES.includes(status)) throw new HttpError(400, 'Invalid task status.');

  const task = await one(
    `SELECT t."Task_ID", m."MilestoneStatus"
     FROM task t
     JOIN milestone m ON t."Milestone_ID" = m."Milestone_ID"
     WHERE t."Task_ID" = $1 AND m."Project_ID" = $2`,
    [taskId, req.project.id],
  );
  if (!task) throw new HttpError(404, 'Task not found in this project.');
  if (task.MilestoneStatus === 'Completed') {
    throw new HttpError(409, 'This milestone is already approved, so its tasks are locked.');
  }

  await query(`UPDATE task SET "TaskStatus" = $1 WHERE "Task_ID" = $2`, [status, taskId]);
  res.json({ ok: true });
});

projectRouter.post('/status', async (req, res) => {
  if (!req.project.isProjectCreator) throw new HttpError(403, 'Only the project creator can change the project status.');
  const requested = text(req.body.status);
  if (!['In Progress', 'Completed'].includes(requested)) throw new HttpError(400, 'Invalid project status.');
  if (req.project.status === 'Pending') {
    throw new HttpError(409, 'The client has not accepted this proposal yet.');
  }

  const counts = await one(
    `SELECT COUNT(*) AS total,
            COUNT(*) FILTER (WHERE "MilestoneStatus" = 'Completed') AS done
     FROM milestone WHERE "Project_ID" = $1`,
    [req.project.id],
  );
  if (counts.total === 0 || counts.done !== counts.total) {
    throw new HttpError(409, 'All milestones must be completed before updating the project status.');
  }

  const newStatus = requested === 'Completed' ? 'Pending Completion' : 'In Progress';
  await query(`UPDATE project SET "ProjectStatus" = $1 WHERE "Project_ID" = $2`, [newStatus, req.project.id]);
  res.json({ ok: true, status: newStatus });
});

projectRouter.post('/completion', clientOnly, async (req, res) => {
  const action = req.body.action;
  if (!['approve', 'reject'].includes(action)) throw new HttpError(400, 'Unknown action.');
  if (req.project.status !== 'Pending Completion') {
    throw new HttpError(409, 'This project is not waiting for completion approval.');
  }

  const newStatus = action === 'approve' ? 'Completed' : 'In Progress';
  await query(
    `UPDATE project SET "ProjectStatus" = $1 WHERE "Project_ID" = $2 AND "Client_ID" = $3`,
    [newStatus, req.project.id, req.project.clientId],
  );
  res.json({ ok: true, status: newStatus });
});

export default router;
