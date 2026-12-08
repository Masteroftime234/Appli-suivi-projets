// Migrations exécutées automatiquement au démarrage, dans l'ordre, une seule fois chacune.
// Pour modifier la base : 1) modifier prisma/schema.prisma  2) ajouter une migration ici (ne jamais modifier une ancienne).
// Ce fichier n'importe rien d'Electron : il peut être testé seul.

export interface Migration {
  version: number
  name: string
  statements: string[]
}

export function splitStatements(sql: string): string[] {
  return sql.split(';').map((s) => s.trim()).filter((s) => s.length > 0)
}

const INIT_SQL = `
CREATE TABLE "Project" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "color" TEXT NOT NULL DEFAULT '#6366f1',
    "startDate" DATETIME,
    "dueDate" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
CREATE TABLE "Task" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'TODO',
    "priority" TEXT NOT NULL DEFAULT 'MEDIUM',
    "dueDate" DATETIME,
    "completedAt" DATETIME,
    "position" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "projectId" TEXT NOT NULL,
    CONSTRAINT "Task_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE TABLE "Session" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tool" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "url" TEXT NOT NULL DEFAULT '',
    "summary" TEXT NOT NULL DEFAULT '',
    "nextSteps" TEXT NOT NULL DEFAULT '',
    "occurredAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "projectId" TEXT,
    CONSTRAINT "Session_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE TABLE "Note" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "title" TEXT NOT NULL,
    "content" TEXT NOT NULL DEFAULT '',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "projectId" TEXT,
    CONSTRAINT "Note_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE TABLE "Document" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'FILE',
    "location" TEXT NOT NULL DEFAULT '',
    "mimeType" TEXT NOT NULL DEFAULT '',
    "sizeBytes" INTEGER NOT NULL DEFAULT 0,
    "description" TEXT NOT NULL DEFAULT '',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "projectId" TEXT,
    CONSTRAINT "Document_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE TABLE "CalendarEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "startsAt" DATETIME NOT NULL,
    "endsAt" DATETIME,
    "allDay" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "projectId" TEXT,
    CONSTRAINT "CalendarEvent_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE TABLE "Setting" (
    "key" TEXT NOT NULL PRIMARY KEY,
    "value" TEXT NOT NULL,
    "updatedAt" DATETIME NOT NULL
);
CREATE INDEX "Project_status_idx" ON "Project"("status");
CREATE INDEX "Task_projectId_status_idx" ON "Task"("projectId", "status");
CREATE INDEX "Session_projectId_idx" ON "Session"("projectId");
CREATE INDEX "Session_tool_idx" ON "Session"("tool");
CREATE INDEX "Note_projectId_idx" ON "Note"("projectId");
CREATE INDEX "Document_projectId_idx" ON "Document"("projectId");
CREATE INDEX "CalendarEvent_startsAt_idx" ON "CalendarEvent"("startsAt");
CREATE INDEX "CalendarEvent_projectId_idx" ON "CalendarEvent"("projectId");
`

const PROJECTS_SQL = `
CREATE TABLE "Category" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "color" TEXT NOT NULL DEFAULT '#6366f1',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
CREATE UNIQUE INDEX "Category_name_key" ON "Category"("name");
ALTER TABLE "Project" ADD COLUMN "priority" TEXT NOT NULL DEFAULT 'NORMAL';
ALTER TABLE "Project" ADD COLUMN "icon" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Project" ADD COLUMN "image" TEXT;
ALTER TABLE "Project" ADD COLUMN "archivedAt" DATETIME;
ALTER TABLE "Project" ADD COLUMN "categoryId" TEXT CONSTRAINT "Project_categoryId_fkey" REFERENCES "Category" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
UPDATE "Project" SET "archivedAt" = "updatedAt" WHERE "status" = 'ARCHIVED';
UPDATE "Project" SET "status" = 'ACTIVE' WHERE "status" NOT IN ('ACTIVE', 'ON_HOLD', 'COMPLETED');
CREATE INDEX "Project_categoryId_idx" ON "Project"("categoryId");
CREATE INDEX "Project_archivedAt_idx" ON "Project"("archivedAt");
`

// SQLite ne sait pas modifier une valeur par défaut : on reconstruit la table (rien ne la référence) en convertissant les données.
const TASKS_SQL = `
CREATE TABLE "Task_new" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "notes" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'TODO',
    "priority" TEXT NOT NULL DEFAULT 'NORMAL',
    "dueDate" DATETIME,
    "completedAt" DATETIME,
    "position" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "projectId" TEXT NOT NULL,
    CONSTRAINT "Task_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "Task_new" ("id", "title", "description", "notes", "status", "priority", "dueDate", "completedAt", "position", "createdAt", "updatedAt", "projectId")
SELECT "id", "title", "description", '',
    CASE WHEN "status" IN ('TODO', 'IN_PROGRESS', 'ON_HOLD', 'DONE') THEN "status" ELSE 'TODO' END,
    CASE "priority" WHEN 'LOW' THEN 'LOW' WHEN 'HIGH' THEN 'HIGH' WHEN 'URGENT' THEN 'URGENT' ELSE 'NORMAL' END,
    "dueDate",
    CASE WHEN "status" = 'DONE' THEN COALESCE("completedAt", "updatedAt") ELSE NULL END,
    "position", "createdAt", "updatedAt", "projectId"
FROM "Task";
DROP TABLE "Task";
ALTER TABLE "Task_new" RENAME TO "Task";
CREATE INDEX "Task_projectId_status_idx" ON "Task"("projectId", "status");
CREATE INDEX "Task_dueDate_idx" ON "Task"("dueDate");
`

const SESSIONS_SQL = `
ALTER TABLE "Session" ADD COLUMN "changes" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Project" ADD COLUMN "currentGoal" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Project" ADD COLUMN "knownIssues" TEXT NOT NULL DEFAULT '';
CREATE INDEX "Session_occurredAt_idx" ON "Session"("occurredAt");
`

// Notes et documents sont unifiés dans une seule table « Document » (note, fichier ou lien). Les anciennes lignes sont converties.
const DOCUMENTS_SQL = `
CREATE TABLE "Folder" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "parentId" TEXT,
    "projectId" TEXT,
    CONSTRAINT "Folder_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "Folder" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Folder_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE TABLE "Document_new" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "kind" TEXT NOT NULL DEFAULT 'NOTE',
    "docType" TEXT NOT NULL DEFAULT 'DEVNOTES',
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "content" TEXT NOT NULL DEFAULT '',
    "url" TEXT NOT NULL DEFAULT '',
    "storedPath" TEXT NOT NULL DEFAULT '',
    "originalName" TEXT NOT NULL DEFAULT '',
    "mimeType" TEXT NOT NULL DEFAULT '',
    "sizeBytes" INTEGER NOT NULL DEFAULT 0,
    "sha256" TEXT NOT NULL DEFAULT '',
    "favorite" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "projectId" TEXT,
    "folderId" TEXT,
    "categoryId" TEXT,
    CONSTRAINT "Document_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Document_folderId_fkey" FOREIGN KEY ("folderId") REFERENCES "Folder" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Document_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "Category" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "Document_new" ("id", "kind", "docType", "title", "description", "content", "url", "mimeType", "sizeBytes", "createdAt", "updatedAt", "projectId")
SELECT "id",
    CASE WHEN "kind" = 'LINK' THEN 'LINK' ELSE 'NOTE' END,
    CASE WHEN "kind" = 'LINK' THEN 'LINKS' ELSE 'OTHER' END,
    "name", "description",
    CASE WHEN "kind" = 'FILE' THEN 'Ancienne référence de fichier : ' || "location" ELSE '' END,
    CASE WHEN "kind" = 'LINK' THEN "location" ELSE '' END,
    "mimeType", "sizeBytes", "createdAt", "updatedAt", "projectId"
FROM "Document";
INSERT INTO "Document_new" ("id", "kind", "docType", "title", "content", "createdAt", "updatedAt", "projectId")
SELECT "id", 'NOTE', 'DEVNOTES', "title", "content", "createdAt", "updatedAt", "projectId" FROM "Note";
DROP TABLE "Note";
DROP TABLE "Document";
ALTER TABLE "Document_new" RENAME TO "Document";
CREATE INDEX "Folder_projectId_idx" ON "Folder"("projectId");
CREATE INDEX "Folder_parentId_idx" ON "Folder"("parentId");
CREATE INDEX "Document_projectId_idx" ON "Document"("projectId");
CREATE INDEX "Document_folderId_idx" ON "Document"("folderId");
CREATE INDEX "Document_categoryId_idx" ON "Document"("categoryId");
CREATE INDEX "Document_kind_idx" ON "Document"("kind");
CREATE INDEX "Document_favorite_idx" ON "Document"("favorite");
CREATE INDEX "Document_sha256_idx" ON "Document"("sha256");
`

const CALENDAR_SQL = `
ALTER TABLE "CalendarEvent" ADD COLUMN "categoryId" TEXT CONSTRAINT "CalendarEvent_categoryId_fkey" REFERENCES "Category" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "CalendarEvent" ADD COLUMN "reminderMinutes" INTEGER;
ALTER TABLE "CalendarEvent" ADD COLUMN "remindedAt" DATETIME;
CREATE INDEX "CalendarEvent_categoryId_idx" ON "CalendarEvent"("categoryId");
`

export const MIGRATIONS: Migration[] = [
  { version: 1, name: 'init', statements: splitStatements(INIT_SQL) },
  { version: 2, name: 'projects', statements: splitStatements(PROJECTS_SQL) },
  { version: 3, name: 'tasks', statements: splitStatements(TASKS_SQL) },
  { version: 4, name: 'sessions', statements: splitStatements(SESSIONS_SQL) },
  { version: 5, name: 'documents', statements: splitStatements(DOCUMENTS_SQL) },
  { version: 6, name: 'calendar', statements: splitStatements(CALENDAR_SQL) }
]

export const LATEST_VERSION = MIGRATIONS[MIGRATIONS.length - 1].version
