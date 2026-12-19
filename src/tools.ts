/**
 * The MCP tools. Every tool is read-only: each one maps to GET requests on the
 * Garmin Connect Personal API and nothing is stored by this Worker.
 */
import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { Env } from "./env";
import { GarminError, garminGet, splitRange, type Query } from "./garmin";

const MAX_RESPONSE_CHARS = 400_000;
/** Longest range a single tool call may cover. */
const MAX_RANGE_DAYS = 366;
/** Garmin caps range requests at 28 to 32 days depending on the endpoint; 28 fits them all. */
const WINDOW_DAYS = 28;

const date = (what: string) =>
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
    .describe(`${what}, as YYYY-MM-DD in the watch's local time zone`);

const range = {
  start_date: date("First day"),
  end_date: date("Last day (inclusive)"),
};

type ToolResult = { content: Array<{ type: "text"; text: string }>; isError?: boolean };

function ok(data: unknown): ToolResult {
  let text = JSON.stringify(data ?? { result: "No data recorded for this request." });
  if (text.length > MAX_RESPONSE_CHARS) {
    text = `${text.slice(0, MAX_RESPONSE_CHARS)}\n[Truncated: the response was too large. Ask for a shorter date range.]`;
  }
  return { content: [{ type: "text", text }] };
}

async function run(work: () => Promise<unknown>): Promise<ToolResult> {
  try {
    return ok(await work());
  } catch (error) {
    const message = error instanceof GarminError ? error.message : "Unexpected error while contacting Garmin.";
    return { content: [{ type: "text", text: message }], isError: true };
  }
}

/** Fetch a date range in windows Garmin accepts. One window returns Garmin's JSON unchanged. */
async function ranged(
  env: Env,
  start: string,
  end: string,
  request: (window: { start: string; end: string }) => { path: string; query?: Query },
): Promise<unknown> {
  const windows = splitRange(start, end, WINDOW_DAYS);
  if (windows.length * WINDOW_DAYS > MAX_RANGE_DAYS + WINDOW_DAYS) {
    throw new GarminError(`Ask for at most ${MAX_RANGE_DAYS} days at a time.`);
  }
  const results = [];
  for (const window of windows) {
    const { path, query } = request(window);
    results.push({ start_date: window.start, end_date: window.end, data: await garminGet(env, path, query) });
  }
  return results.length === 1 ? results[0].data : results;
}

export function createServer(env: Env): McpServer {
  const server = new McpServer({ name: "garmin-mcp", version: "1.0.0" });
  const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };

  server.registerTool(
    "garmin_list_activities",
    {
      title: "List activities",
      description:
        "Search recorded activities (runs, rides, strength, hikes and so on), newest first. Returns summaries with activity IDs, type, start time, duration, distance, heart rate and training load.",
      inputSchema: {
        start_date: date("Only activities on or after this day").optional(),
        end_date: date("Only activities on or before this day").optional(),
        activity_type: z.string().optional().describe("Garmin activity type key, for example running, cycling, strength_training"),
        limit: z.number().int().min(1).max(100).default(20).describe("How many activities to return"),
        offset: z.number().int().min(0).default(0).describe("How many activities to skip, for paging"),
      },
      annotations: readOnly,
    },
    ({ start_date, end_date, activity_type, limit, offset }) =>
      run(() =>
        garminGet(env, "/activitylist-service/activities/search/activities", {
          start: offset,
          limit,
          startDate: start_date,
          endDate: end_date,
          activityType: activity_type,
        }),
      ),
  );

  server.registerTool(
    "garmin_get_activity",
    {
      title: "Get activity details",
      description: "Full details for one activity by its ID (from garmin_list_activities): summary metrics, training effect, load and perceived effort.",
      inputSchema: { activity_id: z.number().int().positive().describe("The activity ID") },
      annotations: readOnly,
    },
    ({ activity_id }) => run(() => garminGet(env, `/activity-service/activity/${activity_id}`)),
  );

  server.registerTool(
    "garmin_get_sleep",
    {
      title: "Get sleep for one night",
      description: "Detailed sleep for the night ending on the given date: stages, sleep score, sleep need and naps.",
      inputSchema: { date: date("The morning the sleep ended") },
      annotations: readOnly,
    },
    ({ date }) => run(() => garminGet(env, "/sleep-service/sleep/dailySleep", { date })),
  );

  server.registerTool(
    "garmin_get_sleep_summaries",
    {
      title: "Get sleep summaries for a date range",
      description: "Nightly sleep summaries (duration, stages, score) across a date range. Use for trends.",
      inputSchema: range,
      annotations: readOnly,
    },
    ({ start_date, end_date }) =>
      run(() =>
        ranged(env, start_date, end_date, (w) => ({
          path: "/sleep-service/sleep/dailySleepSummariesByDate",
          query: { startDate: w.start, endDate: w.end },
        })),
      ),
  );

  server.registerTool(
    "garmin_get_hrv",
    {
      title: "Get HRV for one night",
      description: "Overnight heart rate variability for one date: nightly average, baseline, status and the individual readings.",
      inputSchema: { date: date("The day") },
      annotations: readOnly,
    },
    ({ date }) => run(() => garminGet(env, `/hrv-service/hrv/${date}`)),
  );

  server.registerTool(
    "garmin_get_hrv_summaries",
    {
      title: "Get HRV summaries for a date range",
      description: "Daily HRV summaries (nightly average, weekly average, baseline, status) across a date range. Use for trends.",
      inputSchema: range,
      annotations: readOnly,
    },
    ({ start_date, end_date }) =>
      run(() => ranged(env, start_date, end_date, (w) => ({ path: `/hrv-service/hrv/daily/${w.start}/${w.end}` }))),
  );

  server.registerTool(
    "garmin_get_heart_rate",
    {
      title: "Get heart rate for one day",
      description: "All-day heart rate for one date: resting, minimum and maximum heart rate plus the day's readings.",
      inputSchema: { date: date("The day") },
      annotations: readOnly,
    },
    ({ date }) => run(() => garminGet(env, "/wellness-service/wellness/dailyHeartRate", { date })),
  );

  server.registerTool(
    "garmin_get_stress",
    {
      title: "Get daily stress for a date range",
      description: "Daily stress levels across a date range.",
      inputSchema: range,
      annotations: readOnly,
    },
    ({ start_date, end_date }) =>
      run(() =>
        ranged(env, start_date, end_date, (w) => ({ path: `/usersummary-service/stats/stress/daily/${w.start}/${w.end}` })),
      ),
  );

  server.registerTool(
    "garmin_get_body_battery",
    {
      title: "Get Body Battery for a date range",
      description: "Daily Body Battery (charged, drained, highest and lowest) and the events that affected it, across a date range.",
      inputSchema: range,
      annotations: readOnly,
    },
    ({ start_date, end_date }) =>
      run(() =>
        ranged(env, start_date, end_date, (w) => ({
          path: "/wellness-service/wellness/bodyBattery/reports/daily",
          query: { startDate: w.start, endDate: w.end },
        })),
      ),
  );

  server.registerTool(
    "garmin_get_weight",
    {
      title: "Get weight measurements for a date range",
      description: "Weight and body composition measurements across a date range. Garmin reports weight in grams.",
      inputSchema: range,
      annotations: readOnly,
    },
    ({ start_date, end_date }) =>
      run(() =>
        ranged(env, start_date, end_date, (w) => ({
          path: `/weight-service/weight/range/${w.start}/${w.end}`,
          query: { includeAll: true },
        })),
      ),
  );

  server.registerTool(
    "garmin_get_daily_summaries",
    {
      title: "Get daily summaries for a date range",
      description:
        "One overview per day across a date range: steps, calories, resting heart rate, stress, Body Battery, intensity minutes and respiration. A good first call for a general picture of a period.",
      inputSchema: range,
      annotations: readOnly,
    },
    ({ start_date, end_date }) =>
      run(() =>
        ranged(env, start_date, end_date, (w) => ({
          path: "/usersummary-service/v2/dailysummaries",
          query: { startDate: w.start, endDate: w.end },
        })),
      ),
  );

  return server;
}
