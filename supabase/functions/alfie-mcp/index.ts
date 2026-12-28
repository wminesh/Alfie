import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const SUPPORTED_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"];

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Authorization, x-api-key, Mcp-Session-Id, MCP-Protocol-Version, Accept",
  "Access-Control-Expose-Headers": "Mcp-Session-Id",
};

function jsonResponse(
  body: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...CORS_HEADERS,
      ...extraHeaders,
    },
  });
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function isAuthorized(req: Request): boolean {
  const expected = Deno.env.get("ALFIE_MCP_API_KEY");
  if (!expected) {
    console.error("ALFIE_MCP_API_KEY secret is not configured");
    return false;
  }
  const authHeader = req.headers.get("authorization") ?? "";
  const bearer = authHeader.toLowerCase().startsWith("bearer ")
    ? authHeader.slice(7).trim()
    : "";
  const apiKeyHeader = (req.headers.get("x-api-key") ?? "").trim();
  const provided = bearer || apiKeyHeader;
  if (!provided) return false;
  return timingSafeEqual(provided, expected);
}

function getSupabase() {
  const url = Deno.env.get("SUPABASE_URL")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

type ToolDef = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
};

const TOOLS: ToolDef[] = [
  {
    name: "get_state",
    description:
      "Read-only snapshot of Alfie: household members, active rules, recent/upcoming week_board, available/reserved leftovers, pantry stock, active recipes, groceries (with 3-day window), and daily check-ins.",
    inputSchema: {
      type: "object",
      properties: {
        days_ahead: {
          type: "integer",
          description: "Number of days ahead to include in week_board (default 7).",
        },
      },
    },
  },
  {
    name: "get_rules",
    description: "Read-only list of household_members and household_rules.",
    inputSchema: {
      type: "object",
      properties: {
        include_inactive: { type: "boolean" },
      },
    },
  },
  {
    name: "get_week_board",
    description: "Read-only query of week_board meals for a date range.",
    inputSchema: {
      type: "object",
      properties: {
        start_date: { type: "string", description: "YYYY-MM-DD" },
        end_date: { type: "string", description: "YYYY-MM-DD" },
      },
    },
  },
  {
    name: "get_leftovers",
    description: "Read-only list of leftovers in fridge/freezer.",
    inputSchema: {
      type: "object",
      properties: {
        status: {
          type: "string",
          enum: ["available", "reserved", "consumed", "discarded", "all"],
        },
      },
    },
  },
  {
    name: "get_pantry",
    description: "Read-only list of pantry items and confirmed stock status.",
    inputSchema: {
      type: "object",
      properties: {
        stock_status: {
          type: "string",
          enum: ["confirmed", "low", "out", "unconfirmed", "all"],
        },
      },
    },
  },
  {
    name: "get_recipes",
    description: "Read-only list of household recipes.",
    inputSchema: {
      type: "object",
      properties: {
        is_veg: { type: "boolean" },
        include_inactive: { type: "boolean" },
      },
    },
  },
  {
    name: "get_groceries",
    description: "Read-only list of grocery items.",
    inputSchema: {
      type: "object",
      properties: {
        status: {
          type: "string",
          enum: ["needed", "ordered", "delivered", "cancelled", "all"],
        },
      },
    },
  },
  {
    name: "upsert_member",
    description: "Create or update a household member (office days, exclusions, dietary notes).",
    inputSchema: {
      type: "object",
      required: ["name"],
      properties: {
        name: { type: "string" },
        role: { type: "string" },
        office_days: { type: "array", items: { type: "string" } },
        dietary_notes: { type: "string" },
        excluded_ingredients: { type: "array", items: { type: "string" } },
        active: { type: "boolean" },
      },
    },
  },
  {
    name: "upsert_rule",
    description: "Create or update a dynamic household rule by rule_key.",
    inputSchema: {
      type: "object",
      required: ["rule_key", "title", "description"],
      properties: {
        rule_key: { type: "string" },
        title: { type: "string" },
        category: { type: "string" },
        description: { type: "string" },
        config: { type: "object" },
        active: { type: "boolean" },
        sort_order: { type: "integer" },
      },
    },
  },
  {
    name: "upsert_checkin",
    description: "Create or update a daily 9 AM check-in (who is eating, status, summary).",
    inputSchema: {
      type: "object",
      required: ["checkin_date"],
      properties: {
        checkin_date: { type: "string", description: "YYYY-MM-DD" },
        status: {
          type: "string",
          enum: ["pending", "suggested", "approved", "completed"],
        },
        who_is_eating: { type: "object" },
        summary: { type: "string" },
        approved_by: { type: "string" },
      },
    },
  },
  {
    name: "upsert_meal",
    description:
      "Propose or update a meal on week_board (unique per plan_date + meal_slot). Defaults status to 'proposed' for suggest-then-approve.",
    inputSchema: {
      type: "object",
      required: ["plan_date", "meal_slot", "title"],
      properties: {
        plan_date: { type: "string", description: "YYYY-MM-DD" },
        meal_slot: {
          type: "string",
          enum: ["breakfast", "lunch", "dinner", "snack"],
        },
        title: { type: "string" },
        recipe_id: { type: "string" },
        who_eating: { type: "array", items: { type: "string" } },
        cook_assigned: { type: "string" },
        source_type: {
          type: "string",
          enum: ["fresh", "leftover", "rotation", "no_cook", "eat_out"],
        },
        status: {
          type: "string",
          enum: ["proposed", "approved", "cooked", "skipped"],
        },
        is_veg: { type: "boolean" },
        notes: { type: "string" },
      },
    },
  },
  {
    name: "approve_plan",
    description:
      "Approve proposed meals for a given date (all slots or specific meal_slots) and mark daily_checkins as approved.",
    inputSchema: {
      type: "object",
      required: ["plan_date"],
      properties: {
        plan_date: { type: "string", description: "YYYY-MM-DD" },
        meal_slots: {
          type: "array",
          items: { type: "string", enum: ["breakfast", "lunch", "dinner", "snack"] },
        },
        approved_by: { type: "string" },
      },
    },
  },
  {
    name: "add_leftover",
    description: "Log a new leftover dish in the fridge or freezer.",
    inputSchema: {
      type: "object",
      required: ["dish_name"],
      properties: {
        dish_name: { type: "string" },
        portions: { type: "number" },
        cooked_date: { type: "string", description: "YYYY-MM-DD" },
        expires_on: { type: "string", description: "YYYY-MM-DD" },
        is_veg: { type: "boolean" },
        storage: { type: "string", enum: ["fridge", "freezer"] },
        notes: { type: "string" },
      },
    },
  },
  {
    name: "update_leftover",
    description: "Update leftover portions, status (available/reserved/consumed/discarded), or notes by id.",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: {
        id: { type: "string" },
        portions: { type: "number" },
        status: {
          type: "string",
          enum: ["available", "reserved", "consumed", "discarded"],
        },
        notes: { type: "string" },
      },
    },
  },
  {
    name: "upsert_pantry_item",
    description: "Confirm or update stock for a pantry item by item_name.",
    inputSchema: {
      type: "object",
      required: ["item_name"],
      properties: {
        item_name: { type: "string" },
        category: { type: "string" },
        quantity: { type: "string" },
        stock_status: {
          type: "string",
          enum: ["confirmed", "low", "out", "unconfirmed"],
        },
        notes: { type: "string" },
      },
    },
  },
  {
    name: "upsert_recipe",
    description: "Create or update a household recipe by name.",
    inputSchema: {
      type: "object",
      required: ["name"],
      properties: {
        name: { type: "string" },
        meal_types: { type: "array", items: { type: "string" } },
        is_veg: { type: "boolean" },
        ingredients: { type: "array", items: { type: "object" } },
        tags: { type: "array", items: { type: "string" } },
        prep_time_mins: { type: "integer" },
        default_servings: { type: "integer" },
        notes: { type: "string" },
        active: { type: "boolean" },
      },
    },
  },
  {
    name: "upsert_grocery_item",
    description: "Add or update a grocery item (provide id to update an existing row, or omit id to insert).",
    inputSchema: {
      type: "object",
      required: ["item_name"],
      properties: {
        id: { type: "string" },
        item_name: { type: "string" },
        quantity: { type: "string" },
        category: { type: "string" },
        needed_by: { type: "string", description: "YYYY-MM-DD" },
        status: {
          type: "string",
          enum: ["needed", "ordered", "delivered", "cancelled"],
        },
        linked_meal_date: { type: "string", description: "YYYY-MM-DD" },
        notes: { type: "string" },
      },
    },
  },
];

function todayIST(): string {
  const now = new Date();
  const ist = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
  return ist.toISOString().slice(0, 10);
}

function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

async function callTool(
  name: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  const sb = getSupabase();
  const today = todayIST();

  switch (name) {
    case "get_state": {
      const daysAhead = typeof args.days_ahead === "number" ? args.days_ahead : 7;
      const start = addDays(today, -1);
      const end = addDays(today, daysAhead);

      const [members, rules, weekBoard, leftovers, pantry, recipes, groceries, checkins] =
        await Promise.all([
          sb.from("household_members").select("*").order("name"),
          sb.from("household_rules").select("*").order("sort_order"),
          sb
            .from("week_board")
            .select("*")
            .gte("plan_date", start)
            .lte("plan_date", end)
            .order("plan_date")
            .order("meal_slot"),
          sb
            .from("leftovers")
            .select("*")
            .in("status", ["available", "reserved"])
            .order("expires_on", { ascending: true, nullsFirst: false }),
          sb.from("pantry").select("*").order("category").order("item_name"),
          sb.from("recipes").select("*").eq("active", true).order("name"),
          sb
            .from("groceries")
            .select("*")
            .in("status", ["needed", "ordered"])
            .order("needed_by", { ascending: true, nullsFirst: false }),
          sb
            .from("daily_checkins")
            .select("*")
            .gte("checkin_date", start)
            .order("checkin_date", { ascending: false })
            .limit(7),
        ]);

      return {
        today_ist: today,
        three_day_window_end: addDays(today, 3),
        household_members: members.data ?? [],
        household_rules: rules.data ?? [],
        week_board: weekBoard.data ?? [],
        leftovers: leftovers.data ?? [],
        pantry: pantry.data ?? [],
        recipes: recipes.data ?? [],
        groceries: groceries.data ?? [],
        daily_checkins: checkins.data ?? [],
      };
    }

    case "get_rules": {
      const includeInactive = Boolean(args.include_inactive);
      const mq = sb.from("household_members").select("*").order("name");
      const rq = sb.from("household_rules").select("*").order("sort_order");
      const [members, rules] = await Promise.all([
        includeInactive ? mq : mq.eq("active", true),
        includeInactive ? rq : rq.eq("active", true),
      ]);
      return { members: members.data ?? [], rules: rules.data ?? [] };
    }

    case "get_week_board": {
      const start = (args.start_date as string) || today;
      const end = (args.end_date as string) || addDays(start, 6);
      const { data, error } = await sb
        .from("week_board")
        .select("*")
        .gte("plan_date", start)
        .lte("plan_date", end)
        .order("plan_date")
        .order("meal_slot");
      if (error) throw new Error(error.message);
      return data;
    }

    case "get_leftovers": {
      let q = sb
        .from("leftovers")
        .select("*")
        .order("expires_on", { ascending: true, nullsFirst: false });
      const status = (args.status as string) || "available";
      if (status !== "all") q = q.eq("status", status);
      const { data, error } = await q;
      if (error) throw new Error(error.message);
      return data;
    }

    case "get_pantry": {
      let q = sb.from("pantry").select("*").order("category").order("item_name");
      const stockStatus = (args.stock_status as string) || "all";
      if (stockStatus !== "all") q = q.eq("stock_status", stockStatus);
      const { data, error } = await q;
      if (error) throw new Error(error.message);
      return data;
    }

    case "get_recipes": {
      let q = sb.from("recipes").select("*").order("name");
      if (!args.include_inactive) q = q.eq("active", true);
      if (typeof args.is_veg === "boolean") q = q.eq("is_veg", args.is_veg);
      const { data, error } = await q;
      if (error) throw new Error(error.message);
      return data;
    }

    case "get_groceries": {
      let q = sb
        .from("groceries")
        .select("*")
        .order("needed_by", { ascending: true, nullsFirst: false });
      const status = (args.status as string) || "all";
      if (status !== "all") q = q.eq("status", status);
      const { data, error } = await q;
      if (error) throw new Error(error.message);
      return data;
    }

    case "upsert_member": {
      const payload: Record<string, unknown> = { name: args.name };
      for (const k of ["role", "office_days", "dietary_notes", "excluded_ingredients", "active"]) {
        if (args[k] !== undefined) payload[k] = args[k];
      }
      const { data, error } = await sb
        .from("household_members")
        .upsert(payload, { onConflict: "name" })
        .select()
        .single();
      if (error) throw new Error(error.message);
      return data;
    }

    case "upsert_rule": {
      const payload: Record<string, unknown> = {
        rule_key: args.rule_key,
        title: args.title,
        description: args.description,
      };
      for (const k of ["category", "config", "active", "sort_order"]) {
        if (args[k] !== undefined) payload[k] = args[k];
      }
      const { data, error } = await sb
        .from("household_rules")
        .upsert(payload, { onConflict: "rule_key" })
        .select()
        .single();
      if (error) throw new Error(error.message);
      return data;
    }

    case "upsert_checkin": {
      const payload: Record<string, unknown> = { checkin_date: args.checkin_date };
      for (const k of ["status", "who_is_eating", "summary", "approved_by"]) {
        if (args[k] !== undefined) payload[k] = args[k];
      }
      if (args.status === "approved") {
        payload.approved_at = new Date().toISOString();
      }
      const { data, error } = await sb
        .from("daily_checkins")
        .upsert(payload, { onConflict: "checkin_date" })
        .select()
        .single();
      if (error) throw new Error(error.message);
      return data;
    }

    case "upsert_meal": {
      const payload: Record<string, unknown> = {
        plan_date: args.plan_date,
        meal_slot: args.meal_slot,
        title: args.title,
      };
      for (const k of [
        "recipe_id",
        "who_eating",
        "cook_assigned",
        "source_type",
        "status",
        "is_veg",
        "notes",
      ]) {
        if (args[k] !== undefined) payload[k] = args[k];
      }
      const { data, error } = await sb
        .from("week_board")
        .upsert(payload, { onConflict: "plan_date,meal_slot" })
        .select()
        .single();
      if (error) throw new Error(error.message);
      return data;
    }

    case "approve_plan": {
      const planDate = args.plan_date as string;
      let q = sb
        .from("week_board")
        .update({ status: "approved" })
        .eq("plan_date", planDate)
        .eq("status", "proposed");
      if (Array.isArray(args.meal_slots) && args.meal_slots.length > 0) {
        q = q.in("meal_slot", args.meal_slots as string[]);
      }
      const { data: meals, error } = await q.select();
      if (error) throw new Error(error.message);

      await sb.from("daily_checkins").upsert(
        {
          checkin_date: planDate,
          status: "approved",
          approved_at: new Date().toISOString(),
          approved_by: (args.approved_by as string) || "Household",
        },
        { onConflict: "checkin_date" },
      );
      return { approved_meals: meals ?? [] };
    }

    case "add_leftover": {
      const payload: Record<string, unknown> = { dish_name: args.dish_name };
      for (const k of [
        "portions",
        "cooked_date",
        "expires_on",
        "is_veg",
        "storage",
        "notes",
      ]) {
        if (args[k] !== undefined) payload[k] = args[k];
      }
      const { data, error } = await sb
        .from("leftovers")
        .insert(payload)
        .select()
        .single();
      if (error) throw new Error(error.message);
      return data;
    }

    case "update_leftover": {
      const payload: Record<string, unknown> = {};
      for (const k of ["portions", "status", "notes"]) {
        if (args[k] !== undefined) payload[k] = args[k];
      }
      const { data, error } = await sb
        .from("leftovers")
        .update(payload)
        .eq("id", args.id as string)
        .select()
        .single();
      if (error) throw new Error(error.message);
      return data;
    }

    case "upsert_pantry_item": {
      const payload: Record<string, unknown> = {
        item_name: args.item_name,
        last_confirmed_at: new Date().toISOString(),
      };
      for (const k of ["category", "quantity", "stock_status", "notes"]) {
        if (args[k] !== undefined) payload[k] = args[k];
      }
      const { data, error } = await sb
        .from("pantry")
        .upsert(payload, { onConflict: "item_name" })
        .select()
        .single();
      if (error) throw new Error(error.message);
      return data;
    }

    case "upsert_recipe": {
      const payload: Record<string, unknown> = { name: args.name };
      for (const k of [
        "meal_types",
        "is_veg",
        "ingredients",
        "tags",
        "prep_time_mins",
        "default_servings",
        "notes",
        "active",
      ]) {
        if (args[k] !== undefined) payload[k] = args[k];
      }
      const { data, error } = await sb
        .from("recipes")
        .upsert(payload, { onConflict: "name" })
        .select()
        .single();
      if (error) throw new Error(error.message);
      return data;
    }

    case "upsert_grocery_item": {
      const payload: Record<string, unknown> = { item_name: args.item_name };
      for (const k of [
        "quantity",
        "category",
        "needed_by",
        "status",
        "linked_meal_date",
        "notes",
      ]) {
        if (args[k] !== undefined) payload[k] = args[k];
      }
      if (args.id) {
        const { data, error } = await sb
          .from("groceries")
          .update(payload)
          .eq("id", args.id as string)
          .select()
          .single();
        if (error) throw new Error(error.message);
        return data;
      } else {
        const { data, error } = await sb
          .from("groceries")
          .insert(payload)
          .select()
          .single();
        if (error) throw new Error(error.message);
        return data;
      }
    }

    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  if (!isAuthorized(req)) {
    return jsonResponse(
      {
        jsonrpc: "2.0",
        error: { code: -32001, message: "Unauthorized" },
        id: null,
      },
      401,
    );
  }

  if (req.method === "DELETE") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  if (req.method === "GET") {
    return jsonResponse(
      {
        jsonrpc: "2.0",
        error: { code: -32000, message: "SSE stream not offered; use POST JSON-RPC" },
        id: null,
      },
      405,
    );
  }

  if (req.method !== "POST") {
    return jsonResponse(
      { jsonrpc: "2.0", error: { code: -32600, message: "Method not allowed" }, id: null },
      405,
    );
  }

  let body: {
    jsonrpc?: string;
    id?: string | number | null;
    method?: string;
    params?: Record<string, unknown>;
  };

  try {
    body = await req.json();
  } catch {
    return jsonResponse(
      { jsonrpc: "2.0", error: { code: -32700, message: "Parse error" }, id: null },
      400,
    );
  }

  const sessionId = req.headers.get("mcp-session-id") ?? crypto.randomUUID();
  const sessionHeaders = { "Mcp-Session-Id": sessionId };

  // Notifications have no id -> return 202 Accepted per Streamable HTTP spec
  if (body.id === undefined || body.id === null) {
    if (body.method?.startsWith("notifications/")) {
      return new Response(null, {
        status: 202,
        headers: { ...CORS_HEADERS, ...sessionHeaders },
      });
    }
  }

  const id = body.id ?? null;

  try {
    switch (body.method) {
      case "initialize": {
        const requestedVersion =
          (body.params?.protocolVersion as string | undefined) ?? "2025-06-18";
        const protocolVersion = SUPPORTED_VERSIONS.includes(requestedVersion)
          ? requestedVersion
          : "2025-06-18";

        return jsonResponse(
          {
            jsonrpc: "2.0",
            id,
            result: {
              protocolVersion,
              capabilities: {
                tools: { listChanged: false },
              },
              serverInfo: {
                name: "alfie-mcp",
                version: "1.0.0",
              },
            },
          },
          200,
          sessionHeaders,
        );
      }

      case "ping": {
        return jsonResponse({ jsonrpc: "2.0", id, result: {} }, 200, sessionHeaders);
      }

      case "tools/list": {
        return jsonResponse(
          {
            jsonrpc: "2.0",
            id,
            result: { tools: TOOLS },
          },
          200,
          sessionHeaders,
        );
      }

      case "tools/call": {
        const toolName = body.params?.name as string | undefined;
        const toolArgs = (body.params?.arguments as Record<string, unknown>) ?? {};
        if (!toolName) {
          return jsonResponse(
            {
              jsonrpc: "2.0",
              id,
              error: { code: -32602, message: "Missing tool name" },
            },
            400,
            sessionHeaders,
          );
        }

        try {
          const result = await callTool(toolName, toolArgs);
          return jsonResponse(
            {
              jsonrpc: "2.0",
              id,
              result: {
                content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
                isError: false,
              },
            },
            200,
            sessionHeaders,
          );
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          return jsonResponse(
            {
              jsonrpc: "2.0",
              id,
              result: {
                content: [{ type: "text", text: `Error: ${message}` }],
                isError: true,
              },
            },
            200,
            sessionHeaders,
          );
        }
      }

      default:
        return jsonResponse(
          {
            jsonrpc: "2.0",
            id,
            error: { code: -32601, message: `Method not found: ${body.method}` },
          },
          200,
          sessionHeaders,
        );
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return jsonResponse(
      {
        jsonrpc: "2.0",
        id,
        error: { code: -32603, message },
      },
      500,
      sessionHeaders,
    );
  }
});
