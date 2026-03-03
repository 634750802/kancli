#!/usr/bin/env node
import process from "node:process";
import path from "node:path";
import { Command } from "commander";
import { z } from "zod";
import { getDb9DbId, sqlFile, sqlQuery, withTransaction } from "./db9";
import { parsePsqlLike, printTable } from "./format";

const idSchema = z.coerce.number().int().positive();
const nameSchema = z.string().trim().min(1).max(120);
const titleSchema = z.string().trim().min(1).max(200);
const descriptionSchema = z.string().trim().max(4000);
const positionSchema = z.coerce.number().int().min(0);
const statusSchema = z.enum(["todo", "in_progress", "done"]);

function parseValue<T>(schema: z.ZodType<T>, value: unknown, label: string): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new Error(`Invalid ${label}: ${issue?.message ?? "validation error"}`);
  }
  return parsed.data;
}

function printResult(output: string): void {
  const rows = parsePsqlLike(output);
  if (rows.length) {
    printTable(rows);
  } else {
    console.log(output.trim());
  }
}

function handler(fn: (...args: any[]) => Promise<void>) {
  return async (...args: any[]) => {
    try {
      await fn(...args);
    } catch (err: any) {
      console.error(err?.message ? String(err.message) : String(err));
      process.exitCode = 1;
    }
  };
}

async function main() {
  const program = new Command()
    .name("kancli")
    .description("Kanban-style task manager CLI backed by db9")
    .version("0.1.0");

  const opts = { dbId: getDb9DbId() };

  program
    .command("init")
    .description("Initialize database schema")
    .action(
      handler(async () => {
        // dist/ does not include schema.sql (we keep SQL in src/ and reference it via project root)
        const schemaPath = path.resolve(process.cwd(), "src", "sql", "schema.sql");
        const out = await sqlFile(schemaPath, opts);
        printResult(out || "Schema initialized.");
      })
    );

  const board = program.command("board").description("Board commands");

  board
    .command("list")
    .description("List boards")
    .action(
      handler(async () => {
        const out = await sqlQuery(
          `SELECT id, name, created_at FROM boards ORDER BY id;`,
          opts
        );
        printResult(out);
      })
    );

  board
    .command("create")
    .description("Create a board")
    .argument("<name>", "Board name")
    .action(
      handler(async (nameRaw: string) => {
        const name = parseValue(nameSchema, nameRaw, "board name");
        const out = await sqlQuery(
          `INSERT INTO boards (name) VALUES (${escapeLiteral(
            name
          )}) RETURNING id, name, created_at;`,
          opts
        );
        printResult(out);
      })
    );

  board
    .command("delete")
    .description("Delete a board (cascades columns/tasks)")
    .argument("<boardId>", "Board id")
    .action(
      handler(async (boardIdRaw: string) => {
        const boardId = parseValue(idSchema, boardIdRaw, "board id");
        const out = await sqlQuery(
          `DELETE FROM boards WHERE id = ${boardId} RETURNING id, name;`,
          opts
        );
        printResult(out);
      })
    );

  const column = program.command("column").description("Column commands");

  column
    .command("add")
    .description("Add a column to a board")
    .argument("<boardId>", "Board id")
    .argument("<name>", "Column name")
    .option("-p, --position <position>", "Zero-based position")
    .action(
      handler(async (boardIdRaw: string, nameRaw: string, options: any) => {
        const boardId = parseValue(idSchema, boardIdRaw, "board id");
        const name = parseValue(nameSchema, nameRaw, "column name");
        const requestedPosition =
          options.position === undefined
            ? null
            : parseValue(positionSchema, options.position, "position");

        const out = await withTransaction(async (q) => {
          if (requestedPosition !== null) {
            await q(
              `UPDATE board_columns SET position = position + 1 WHERE board_id = ${boardId} AND position >= ${requestedPosition};`
            );
          }

          const positionSql =
            requestedPosition === null
              ? `(SELECT COALESCE(MAX(position) + 1, 0) FROM board_columns WHERE board_id = ${boardId})`
              : String(requestedPosition);

          return q(
            `INSERT INTO board_columns (board_id, name, position)
             VALUES (${boardId}, ${escapeLiteral(name)}, ${positionSql})
             RETURNING id, board_id, name, position;`
          );
        }, opts);

        printResult(out);
      })
    );

  column
    .command("list")
    .description("List columns for a board")
    .argument("<boardId>", "Board id")
    .action(
      handler(async (boardIdRaw: string) => {
        const boardId = parseValue(idSchema, boardIdRaw, "board id");
        const out = await sqlQuery(
          `SELECT id, board_id, name, position, created_at
           FROM board_columns
           WHERE board_id = ${boardId}
           ORDER BY position, id;`,
          opts
        );
        printResult(out);
      })
    );

  const task = program.command("task").description("Task commands");

  task
    .command("add")
    .description("Add a task to a column")
    .argument("<columnId>", "Column id")
    .argument("<title>", "Task title")
    .option("-d, --description <description>", "Task description", "")
    .option("-s, --status <status>", "todo|in_progress|done", "todo")
    .action(
      handler(async (columnIdRaw: string, titleRaw: string, options: any) => {
        const columnId = parseValue(idSchema, columnIdRaw, "column id");
        const title = parseValue(titleSchema, titleRaw, "task title");
        const description = parseValue(
          descriptionSchema,
          options.description ?? "",
          "description"
        );
        const status = parseValue(statusSchema, options.status, "status");

        const out = await withTransaction(async (q) => {
          const posOut = await q(
            `SELECT COALESCE(MAX(position) + 1, 0) AS next_position FROM tasks WHERE column_id = ${columnId};`
          );
          const posRows = parsePsqlLike(posOut);
          const nextPos = Number(posRows[0]?.next_position ?? 0);

          // Lookup board_id for the column
          const colOut = await q(
            `SELECT board_id FROM board_columns WHERE id = ${columnId};`
          );
          const colRows = parsePsqlLike(colOut);
          const boardId = Number(colRows[0]?.board_id);
          if (!boardId) {
            throw new Error(`Column ${columnId} not found.`);
          }

          return q(
            `INSERT INTO tasks (board_id, column_id, title, description, status, position)
             VALUES (${boardId}, ${columnId}, ${escapeLiteral(title)}, ${escapeLiteral(
              description
            )}, ${escapeLiteral(status)}::public.task_status, ${nextPos})
             RETURNING id, board_id, column_id, title, status, position;`
          );
        }, opts);

        printResult(out);
      })
    );

  task
    .command("list")
    .description("List tasks for a board")
    .argument("<boardId>", "Board id")
    .option("-s, --status <status>", "todo|in_progress|done")
    .action(
      handler(async (boardIdRaw: string, options: any) => {
        const boardId = parseValue(idSchema, boardIdRaw, "board id");
        const status =
          options.status === undefined
            ? null
            : parseValue(statusSchema, options.status, "status");

        const filter = status
          ? `AND t.status = ${escapeLiteral(status)}::public.task_status`
          : "";

        const out = await sqlQuery(
          `SELECT t.id, t.title, t.status, t.position, t.updated_at,
                  c.id AS column_id, c.name AS column
           FROM tasks t
           JOIN board_columns c ON c.id = t.column_id
           WHERE t.board_id = ${boardId}
             ${filter}
           ORDER BY c.position, t.position, t.id;`,
          opts
        );
        printResult(out);
      })
    );

  task
    .command("move")
    .description("Move task to another column")
    .argument("<taskId>", "Task id")
    .argument("<columnId>", "Destination column id")
    .option("-p, --position <position>", "Zero-based position")
    .action(
      handler(async (taskIdRaw: string, columnIdRaw: string, options: any) => {
        const taskId = parseValue(idSchema, taskIdRaw, "task id");
        const columnId = parseValue(idSchema, columnIdRaw, "column id");
        const requestedPosition =
          options.position === undefined
            ? null
            : parseValue(positionSchema, options.position, "position");

        const out = await withTransaction(async (q) => {
          // Make room if inserting into a specific position
          if (requestedPosition !== null) {
            await q(
              `UPDATE tasks SET position = position + 1 WHERE column_id = ${columnId} AND position >= ${requestedPosition};`
            );
          }

          const destPosSql =
            requestedPosition === null
              ? `(SELECT COALESCE(MAX(position) + 1, 0) FROM tasks WHERE column_id = ${columnId})`
              : String(requestedPosition);

          // db9 SQL frontend seems to not support UPDATE ... WITH.
          // So we do it in 2 steps.
          const boardOut = await q(
            `SELECT board_id FROM board_columns WHERE id = ${columnId};`
          );
          const boardRows = parsePsqlLike(boardOut);
          const boardId = Number(boardRows[0]?.board_id);
          if (!boardId) {
            throw new Error(`Column ${columnId} not found.`);
          }

          return q(
            `UPDATE tasks
             SET column_id = ${columnId},
                 board_id = ${boardId},
                 position = ${destPosSql},
                 updated_at = NOW()
             WHERE id = ${taskId}
             RETURNING id, board_id, column_id, title, status, position;`
          );
        }, opts);

        printResult(out);
      })
    );

  task
    .command("done")
    .description("Mark task as done")
    .argument("<taskId>", "Task id")
    .action(
      handler(async (taskIdRaw: string) => {
        const taskId = parseValue(idSchema, taskIdRaw, "task id");
        const out = await sqlQuery(
          `UPDATE tasks
           SET status = 'done'::public.task_status,
               updated_at = NOW()
           WHERE id = ${taskId}
           RETURNING id, board_id, column_id, title, status, updated_at;`,
          opts
        );
        printResult(out);
      })
    );

  await program.parseAsync(process.argv);
}

function escapeLiteral(value: string): string {
  // Safe-ish SQL string literal escaping: wrap in single quotes and double any single quotes.
  // We avoid parameter APIs because we are using db9 CLI.
  const escaped = value.replace(/'/g, "''");
  return `'${escaped}'`;
}

main().catch((err) => {
  console.error(err?.message ? String(err.message) : String(err));
  process.exit(1);
});
